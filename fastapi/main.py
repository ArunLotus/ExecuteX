import asyncio
import base64
import json
import os
import shutil
import tempfile
import uuid

import uvicorn
import docker
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

# --- Docker Configuration (via environment variables) ---
DOCKER_HOST = os.getenv("DOCKER_HOST")
DOCKER_PORT = os.getenv("DOCKER_PORT")
DOCKER_PROTOCOL = os.getenv("DOCKER_PROTOCOL", "unix")
DOCKER_VERSION = os.getenv("DOCKER_VERSION")
CA_PUBLIC = os.getenv("CA_PUBLIC")
CLIENT_CERT = os.getenv("CLIENT_CERT")
CLIENT_KEY = os.getenv("CLIENT_KEY")


def get_docker_client() -> docker.DockerClient:
    """Build a Docker client supporting Unix socket, plain TCP, or TCP+TLS."""
    try:
        if DOCKER_HOST and DOCKER_PROTOCOL == "tcp":
            tls_config = None
            if CA_PUBLIC and CLIENT_CERT and CLIENT_KEY:
                tls_config = docker.tls.TLSConfig(
                    ca_cert=CA_PUBLIC,
                    client_cert=(CLIENT_CERT, CLIENT_KEY),
                    verify=True,
                )
            else:
                print("Warning: TCP mode but TLS certs not provided — connecting without TLS.")
            base_url = f"tcp://{DOCKER_HOST}:{DOCKER_PORT}"
            return docker.DockerClient(
                base_url=base_url,
                tls=tls_config,
                version=DOCKER_VERSION,
            )
        else:
            # Default: local Unix socket  (docker.from_env() honours DOCKER_HOST too)
            return docker.from_env()
    except Exception as e:
        print(f"Error initialising Docker client: {e}")
        raise


app = FastAPI(title="Code Executor")


@app.on_event("startup")
async def startup_event():
    """Verify Docker connectivity and pre-pull all language images."""
    try:
        client = get_docker_client()
        info = client.info()
        print(f"✅ Connected to Docker: {info.get('Name')} (Version: {info.get('ServerVersion')})")
        for lang, config in LANGUAGES.items():
            image_name = config["image"]
            print(f"📦 Ensuring image '{image_name}' ({lang}) is available...")
            try:
                client.images.pull(image_name)
                print(f"✅ {image_name} ready.")
            except Exception as pull_err:
                print(f"⚠️  Could not pull {image_name}: {pull_err}")
        client.close()
    except Exception as e:
        print(f"❌ Docker startup error: {e}")


app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

DOCKER_BINARY = shutil.which("docker") or "/usr/bin/docker"

LANGUAGES = {
    "python": {
        "image": "coderunner-python:latest",
        "filename": "script.py",
        "cmd": ["python", "-u", "script.py"],
    },
    "javascript": {
        "image": "node:20-slim",
        "filename": "script.js",
        "cmd": ["node", "script.js"],
    },
    "java": {
        "image": "eclipse-temurin:21-jdk-alpine",
        "filename": "Main.java",
        "cmd": ["sh", "-c", "javac Main.java && java Main"],
    },
    "php": {
        "image": "php:8.2-cli",
        "filename": "script.php",
        "cmd": ["php", "script.php"],
    },
    "c": {
        "image": "gcc:13",
        "filename": "main.c",
        "cmd": ["sh", "-c", "gcc -o main main.c && ./main"],
    },
    "cpp": {
        "image": "gcc:13",
        "filename": "main.cpp",
        "cmd": ["sh", "-c", "g++ -o main main.cpp && ./main"],
    },
}


@app.get("/health")
async def health():
    return {"status": "ok"}


@app.websocket("/ws/{client_id}")
async def ws_run(websocket: WebSocket, client_id: str):
    await websocket.accept()

    process = None
    io_tasks = []
    temp_dir = None
    output_dir = None
    lock = asyncio.Lock()

    try:
        # ── Receive run request ───────────────────────────────────────────
        data = await websocket.receive_json()
        if data.get("type") != "run":
            await websocket.send_json({"type": "error", "data": "Expected run message"})
            await websocket.close()
            return

        code = data.get("code", "")
        lang = data.get("language", "")
        # lang = "python"
        if lang not in LANGUAGES:
            await websocket.send_json({"type": "error", "data": f"Unsupported language: {lang}"})
            await websocket.close()
            return

        config = LANGUAGES[lang]
        image  = config["image"]
        filename = config["filename"]
        cmd    = config["cmd"]

        # ── Write code to temp dir ────────────────────────────────────────
        temp_dir = tempfile.mkdtemp()
        output_dir = tempfile.mkdtemp()
        os.chmod(output_dir, 0o777)

        code_path = os.path.join(temp_dir, filename)
        with open(code_path, "w") as f:
            f.write(code)

        await websocket.send_json({"type": "status", "data": f"Starting {lang} container..."})

        # ── Build docker run command ──────────────────────────────────────
        # Uses the Docker CLI binary directly (same as old code) so we get
        # asyncio.subprocess.PIPE for stdin — reliable, no raw socket hacks.
        docker_cmd = [
            DOCKER_BINARY, "run",
            "--rm",
            "-i",                          # keep stdin open
            "--name", f"cr-{lang}-{uuid.uuid4().hex[:12]}",
            "--network", "none",           # no network access
            "--memory", "256m",            # memory cap
            "--cpus", "0.5",               # cpu cap (cleaner than quota/period)
            "--pids-limit", "64",          # prevent fork bombs
            "-e", "PYTHONUNBUFFERED=1",
            "-e", "MPLBACKEND=Agg",
            "-v", f"{temp_dir}:/code:rw",
            "-v", f"{output_dir}:/output:rw",
            "-w", "/code",
            image,
        ] + cmd

        # ── Launch subprocess ─────────────────────────────────────────────
        process = await asyncio.create_subprocess_exec(
            *docker_cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )

        await websocket.send_json({"type": "status", "data": "Container started, running code..."})

        # ── Stream stdout / stderr to WebSocket ───────────────────────────
        # Reads up to 4096 bytes at a time so partial lines (e.g. input()
        # prompts) are forwarded immediately — identical to old code.
        async def pipe_stream(stream, msg_type: str):
            while True:
                data = await stream.read(4096)
                if not data:
                    break
                try:
                    async with lock:
                        await websocket.send_json({
                            "type": msg_type,
                            "data": data.decode("utf-8", errors="replace"),
                        })
                except Exception as e:
                    print(f"Send error ({msg_type}): {e}")
                    break

        io_tasks = [
            asyncio.create_task(pipe_stream(process.stdout, "output")),
            asyncio.create_task(pipe_stream(process.stderr, "stderr")),
        ]

        # ── Forward stdin from WebSocket → process ────────────────────────
        # Runs concurrently with the output pipes.
        # Uses process.stdin.write() + drain() — the reliable old approach.
        async def forward_stdin():
            while True:
                # If process has already exited, stop listening
                if process.returncode is not None:
                    break
                try:
                    raw = await asyncio.wait_for(websocket.receive_text(), timeout=0.1)
                    msg = json.loads(raw)
                    if msg.get("type") == "stdin":
                        value = msg.get("data", "")
                        if process.stdin and not process.stdin.is_closing():
                            process.stdin.write((value + "\n").encode("utf-8"))
                            await process.stdin.drain()
                except asyncio.TimeoutError:
                    continue   # no input right now — loop back and check process
                except WebSocketDisconnect:
                    break
                except (BrokenPipeError, ConnectionResetError):
                    break
                except Exception as e:
                    print(f"stdin forward error: {e}")
                    break

        stdin_task = asyncio.create_task(forward_stdin())

        # ── Wait for process with 60s timeout ─────────────────────────────
        try:
            await asyncio.wait_for(process.wait(), timeout=60.0)
        except asyncio.TimeoutError:
            process.kill()
            await websocket.send_json({"type": "error", "data": "Execution timed out (60s limit)"})

        # Flush remaining output
        await asyncio.gather(*io_tasks, return_exceptions=True)
        stdin_task.cancel()

        # ── Send exit code ────────────────────────────────────────────────
        exit_code = process.returncode if process.returncode is not None else -1
        await websocket.send_json({"type": "exit", "data": exit_code})

        # ── Send output images (/output volume) ───────────────────────────
        image_exts = {".png", ".jpg", ".jpeg", ".svg", ".gif"}
        if output_dir and os.path.isdir(output_dir):
            for fname in sorted(os.listdir(output_dir)):
                if os.path.splitext(fname)[1].lower() in image_exts:
                    fpath = os.path.join(output_dir, fname)
                    try:
                        with open(fpath, "rb") as img_f:
                            raw = img_f.read()
                        ext  = os.path.splitext(fname)[1].lower().lstrip(".")
                        mime = "image/svg+xml" if ext == "svg" else f"image/{ext}"
                        b64  = base64.b64encode(raw).decode()
                        await websocket.send_json({
                            "type": "image",
                            "data": f"data:{mime};base64,{b64}",
                            "filename": fname,
                        })
                    except Exception:
                        pass

    except WebSocketDisconnect:
        print("Client disconnected")
    except Exception as e:
        import traceback
        traceback.print_exc()
        try:
            await websocket.send_json({"type": "error", "data": str(e)})
        except Exception:
            pass
    finally:
        # Cancel IO tasks
        for t in io_tasks:
            t.cancel()
        # Kill process if still running
        if process and process.returncode is None:
            try:
                process.kill()
                await process.wait()
            except Exception:
                pass
        # Clean up temp dirs
        if temp_dir:
            shutil.rmtree(temp_dir, ignore_errors=True)
        if output_dir:
            shutil.rmtree(output_dir, ignore_errors=True)
        try:
            await websocket.close()
        except Exception:
            pass


if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8001)