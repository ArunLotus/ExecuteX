# CodeRunner

A full-stack, multi-language code runner that executes code inside isolated Docker containers directly from your browser. Real-time output streaming and interactive stdin support included.

## Supported Languages

| Language   | Docker Image          | File        | Run Command                        |
|------------|-----------------------|-------------|------------------------------------|
| Python     | python:3.11-slim      | script.py   | python -u script.py                |
| JavaScript | node:20-slim          | script.js   | node script.js                     |
| Java       | openjdk:21-slim       | Main.java   | javac Main.java && java Main       |
| PHP        | php:8.2-cli           | script.php  | php script.php                     |
| C          | gcc:13                | main.c      | gcc -o main main.c && ./main       |
| C++        | gcc:13                | main.cpp    | g++ -o main main.cpp && ./main     |

## Prerequisites

- [Docker](https://docs.docker.com/get-docker/) & [Docker Compose](https://docs.docker.com/compose/)

## Quick Start (with Docker Compose)

### 1. Pull all language images (one-time setup)

```bash
docker pull python:3.11-slim
docker pull node:20-slim
docker pull openjdk:21-slim
docker pull php:8.2-cli
docker pull gcc:13
```

### 2. Build and start

```bash
docker compose up --build
```

### 3. Open the app

Navigate to **http://localhost:5173**

---

## Without Docker Compose

### Backend (requires Python 3.11+)

```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

### Frontend (requires Node 18+)

```bash
cd frontend
npm install
npm run dev
```

---

## Troubleshooting

| Problem | Solution |
|---------|----------|
| **WebSocket connection error** | Ensure the backend is running on port 8000. Check `docker compose logs backend`. |
| **Image not found** | Pull the required image: `docker pull <image>`. See the one-time setup above. |
| **Docker permission denied** | Run with `sudo` or add your user to the `docker` group: `sudo usermod -aG docker $USER` then log out and back in. |
| **Stdin not activating** | The input bar activates when the program writes a prompt without a trailing newline. Ensure `fflush(stdout)` / `flush` / `System.out.flush()` is called before reading stdin. |
| **Java/C compile errors** | Compiler errors appear in red in the terminal. Check the language tab for syntax errors. |
| **Port conflicts** | Change the host port mapping in `docker-compose.yml` (e.g., `"8001:8000"`) and update `WS_URL` in `frontend/src/App.jsx`. |

---

## Architecture

```
Browser (React/Vite :5173)
    │  WebSocket ws://localhost:8000/ws/run
    ▼
FastAPI Backend (:8000)
    │  Docker SDK (sibling container pattern)
    ▼
Docker Engine
    │  Spawns isolated containers
    ▼
Language Container (python / node / openjdk / php / gcc)
    ├── stdout/stderr → streamed back via WebSocket
    └── stdin ← forwarded from browser input bar
```

## Security

Each execution runs in an isolated Docker container with:
- **Network disabled** (`network_disabled=True`)
- **Memory limit** 256 MB
- **CPU limit** 50% of one core
- **60-second timeout**
- Container is forcefully removed after completion or disconnect
