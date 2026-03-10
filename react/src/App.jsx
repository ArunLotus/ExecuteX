import { useState, useRef, useEffect, useCallback } from 'react'

const WS_URL = 'ws://localhost:8001/ws/run'

const LANGUAGES = {
  python: {
    label: 'Python',
    color: '#3572A5',
    filename: 'script.py',
    ext: '.py',
    monoIcon: '🐍',
    defaultCode: `name = input("Enter your name: ")
print(f"Hello, {name}!")
`,
  },
  javascript: {
    label: 'JavaScript',
    color: '#F1E05A',
    filename: 'script.js',
    ext: '.js',
    monoIcon: '⚡',
    defaultCode: `const readline = require('readline');
const rl = readline.createInterface({ input: process.stdin });
rl.question('Enter your name: ', (name) => {
  console.log(\`Hello, \${name}!\`);
  rl.close();
});
`,
  },
  java: {
    label: 'Java',
    color: '#B07219',
    filename: 'Main.java',
    ext: '.java',
    monoIcon: '☕',
    defaultCode: `import java.util.Scanner;
public class Main {
  public static void main(String[] args) {
    Scanner sc = new Scanner(System.in);
    System.out.print("Enter your name: ");
    System.out.flush();
    String name = sc.nextLine();
    System.out.println("Hello, " + name + "!");
  }
}
`,
  },
  php: {
    label: 'PHP',
    color: '#4F5D95',
    filename: 'script.php',
    ext: '.php',
    monoIcon: '🐘',
    defaultCode: `<?php
echo "Enter your name: ";
$name = trim(fgets(STDIN));
echo "Hello, " . $name . "!\\n";
`,
  },
  c: {
    label: 'C',
    color: '#555555',
    filename: 'main.c',
    ext: '.c',
    monoIcon: '⚙',
    defaultCode: `#include <stdio.h>
int main() {
  char name[100];
  printf("Enter your name: ");
  fflush(stdout);
  fgets(name, sizeof(name), stdin);
  printf("Hello, %s", name);
  return 0;
}
`,
  },
  cpp: {
    label: 'C++',
    color: '#F34B7D',
    filename: 'main.cpp',
    ext: '.cpp',
    monoIcon: '🔧',
    defaultCode: `#include <iostream>
#include <string>
using namespace std;
int main() {
  string name;
  cout << "Enter your name: " << flush;
  getline(cin, name);
  cout << "Hello, " << name << "!" << endl;
  return 0;
}
`,
  },
}

const COMPILED_LANGS = ['java', 'c', 'cpp']

export default function App() {
  const [selectedLanguage, setSelectedLanguage] = useState('python')
  const [code, setCode] = useState(LANGUAGES['python'].defaultCode)
  const [terminalEntries, setTerminalEntries] = useState([])
  const [running, setRunning] = useState(false)
  const [waitingForInput, setWaitingForInput] = useState(false)
  const [stdinValue, setStdinValue] = useState('')

  const wsRef = useRef(null)
  const terminalRef = useRef(null)
  const stdinInputRef = useRef(null)

  // Auto-scroll terminal
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight
    }
  }, [terminalEntries])

  // Focus stdin when activated
  useEffect(() => {
    if (waitingForInput && stdinInputRef.current) {
      stdinInputRef.current.focus()
    }
  }, [waitingForInput])

  const addEntry = useCallback((type, text) => {
    setTerminalEntries(prev => [...prev, { type, text, id: Date.now() + Math.random() }])
  }, [])

  const handleLanguageChange = (lang) => {
    setSelectedLanguage(lang)
    setCode(LANGUAGES[lang].defaultCode)
    setTerminalEntries([])
    setWaitingForInput(false)
  }

  const handleRun = () => {
    if (running) return
    setTerminalEntries([])
    setWaitingForInput(false)
    setRunning(true)

    const ws = new WebSocket(WS_URL)
    wsRef.current = ws

    ws.onopen = () => {
      ws.send(JSON.stringify({ type: 'run', code, language: selectedLanguage }))
    }

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data)

        if (msg.type === 'output') {
          const text = msg.data
          addEntry('output', text)
          // Detect stdin prompt: output that doesn't end with newline
          if (!text.endsWith('\n')) {
            setWaitingForInput(true)
          }
        } else if (msg.type === 'stderr') {
          // Show compiling status for compiled languages
          if (COMPILED_LANGS.includes(selectedLanguage) && !msg._compilingShown) {
            // Compiler errors go directly to stderr display
          }
          addEntry('stderr', msg.data)
        } else if (msg.type === 'status') {
          const statusText = msg.data
          addEntry('status', statusText)
        } else if (msg.type === 'error') {
          addEntry('error', msg.data)
        } else if (msg.type === 'image') {
          // Inline plot image from /output dir
          setTerminalEntries(prev => [...prev, {
            type: 'image',
            src: msg.data,
            filename: msg.filename,
            id: Date.now() + Math.random()
          }])
        } else if (msg.type === 'exit') {
          const code = msg.data
          setRunning(false)
          setWaitingForInput(false)
          if (code === 0) {
            addEntry('exit_ok', `\nProcess exited with code ${code}`)
          } else {
            addEntry('exit_err', `\nProcess exited with code ${code}`)
          }
        }
      } catch (e) {
        addEntry('error', 'Failed to parse server message')
      }
    }

    ws.onerror = () => {
      addEntry('error', 'WebSocket connection error. Is the backend running?')
      setRunning(false)
    }

    ws.onclose = () => {
      setRunning(false)
      setWaitingForInput(false)
    }
  }

  const handleStop = () => {
    if (wsRef.current) {
      wsRef.current.close()
    }
    setRunning(false)
    setWaitingForInput(false)
    addEntry('status', 'Execution stopped by user.')
  }

  const handleSendStdin = () => {
    if (!waitingForInput || !stdinValue.trim() === undefined) return
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stdin', data: stdinValue }))
      addEntry('stdin', '› ' + stdinValue)
      setStdinValue('')
      setWaitingForInput(false)
    }
  }

  const handleStdinKeyDown = (e) => {
    if (e.key === 'Enter') {
      handleSendStdin()
    }
  }

  const handleTabInEditor = (e) => {
    if (e.key === 'Tab') {
      e.preventDefault()
      const start = e.target.selectionStart
      const end = e.target.selectionEnd
      const newCode = code.substring(0, start) + '    ' + code.substring(end)
      setCode(newCode)
      // restore cursor position
      requestAnimationFrame(() => {
        e.target.selectionStart = start + 4
        e.target.selectionEnd = start + 4
      })
    }
  }

  const lineCount = code.split('\n').length

  const langConfig = LANGUAGES[selectedLanguage]

  // Terminal entry colors
  const entryColor = (type) => {
    switch (type) {
      case 'output': return '#E2E8F0'
      case 'stderr': return '#FC8181'
      case 'error': return '#FC8181'
      case 'status': return '#68D391'
      case 'stdin': return '#90CDF4'
      case 'exit_ok': return '#68D391'
      case 'exit_err': return '#FC8181'
      default: return '#E2E8F0'
    }
  }

  // ── STYLES ────────────────────────────────────────────────────────────────

  const styles = {
    app: {
      display: 'flex',
      flexDirection: 'column',
      height: '100vh',
      background: '#0D1117',
      fontFamily: "'Inter', system-ui, sans-serif",
    },

    // HEADER
    header: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 24px',
      height: '56px',
      background: 'linear-gradient(135deg, #161B22 0%, #0D1117 100%)',
      borderBottom: '1px solid #21262D',
      flexShrink: 0,
      gap: '16px',
    },
    headerLeft: {
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
    },
    logo: {
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
    },
    logoIcon: {
      width: '32px',
      height: '32px',
      background: 'linear-gradient(135deg, #238636, #2EA043)',
      borderRadius: '8px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      fontSize: '16px',
      flexShrink: 0,
      boxShadow: '0 0 12px rgba(35,134,54,0.4)',
    },
    appName: {
      fontSize: '18px',
      fontWeight: '700',
      background: 'linear-gradient(90deg, #58A6FF, #79C0FF)',
      WebkitBackgroundClip: 'text',
      WebkitTextFillColor: 'transparent',
      backgroundClip: 'text',
      letterSpacing: '-0.3px',
    },
    tagline: {
      fontSize: '12px',
      color: '#6E7681',
      fontWeight: '400',
    },
    badge: {
      display: 'flex',
      alignItems: 'center',
      gap: '5px',
      padding: '3px 10px',
      background: 'rgba(35,134,54,0.15)',
      border: '1px solid rgba(35,134,54,0.4)',
      borderRadius: '20px',
      fontSize: '11px',
      color: '#3FB950',
      fontWeight: '600',
      letterSpacing: '0.3px',
    },

    // MAIN AREA
    main: {
      display: 'flex',
      flex: 1,
      overflow: 'hidden',
      gap: '0',
    },

    // EDITOR PANEL
    editorPanel: {
      display: 'flex',
      flexDirection: 'column',
      flex: 1,
      borderRight: '1px solid #21262D',
      overflow: 'hidden',
    },

    // Lang tabs
    langTabs: {
      display: 'flex',
      background: '#0D1117',
      borderBottom: '1px solid #21262D',
      overflowX: 'auto',
      flexShrink: 0,
    },
    langTab: (lang, isActive) => ({
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: '10px 16px',
      cursor: 'pointer',
      borderBottom: isActive ? `2px solid ${LANGUAGES[lang].color}` : '2px solid transparent',
      background: isActive ? 'rgba(255,255,255,0.04)' : 'transparent',
      fontSize: '12px',
      fontWeight: isActive ? '600' : '400',
      color: isActive ? '#E2E8F0' : '#6E7681',
      transition: 'all 0.15s ease',
      whiteSpace: 'nowrap',
      userSelect: 'none',
      flexShrink: 0,
    }),
    langDot: (lang) => ({
      width: '8px',
      height: '8px',
      borderRadius: '50%',
      background: LANGUAGES[lang].color,
      flexShrink: 0,
      boxShadow: `0 0 6px ${LANGUAGES[lang].color}60`,
    }),

    // Editor toolbar
    editorToolbar: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '8px 16px',
      background: '#161B22',
      borderBottom: '1px solid #21262D',
      flexShrink: 0,
    },
    toolbarLabel: {
      fontSize: '11px',
      fontWeight: '600',
      color: '#6E7681',
      letterSpacing: '1px',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
    },
    fileChip: {
      padding: '2px 8px',
      background: 'rgba(255,255,255,0.06)',
      border: '1px solid #30363D',
      borderRadius: '4px',
      fontSize: '11px',
      color: '#8B949E',
      fontFamily: "'JetBrains Mono', monospace",
    },
    runBtn: {
      display: 'flex',
      alignItems: 'center',
      gap: '6px',
      padding: '6px 16px',
      borderRadius: '6px',
      border: 'none',
      cursor: 'pointer',
      fontSize: '13px',
      fontWeight: '600',
      fontFamily: "'Inter', sans-serif",
      transition: 'all 0.15s ease',
    },

    // Editor with gutter
    editorWrapper: {
      display: 'flex',
      flex: 1,
      overflow: 'hidden',
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: '13px',
      lineHeight: '1.6',
    },
    gutter: {
      background: '#0D1117',
      borderRight: '1px solid #21262D',
      padding: '16px 8px 16px 12px',
      textAlign: 'right',
      color: '#30363D',
      fontSize: '12px',
      lineHeight: '1.6',
      userSelect: 'none',
      fontFamily: "'JetBrains Mono', monospace",
      minWidth: '44px',
      flexShrink: 0,
      overflowY: 'hidden',
    },
    textarea: {
      flex: 1,
      background: '#0D1117',
      color: '#E2E8F0',
      border: 'none',
      outline: 'none',
      padding: '16px',
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: '13px',
      lineHeight: '1.6',
      resize: 'none',
      overflowY: 'auto',
      tabSize: 4,
      caretColor: '#58A6FF',
    },

    // TERMINAL PANEL
    terminalPanel: {
      display: 'flex',
      flexDirection: 'column',
      width: '42%',
      minWidth: '320px',
      overflow: 'hidden',
      background: '#0D1117',
    },

    terminalToolbar: {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '8px 16px',
      background: '#161B22',
      borderBottom: '1px solid #21262D',
      flexShrink: 0,
    },
    terminalLabel: {
      fontSize: '11px',
      fontWeight: '600',
      color: '#6E7681',
      letterSpacing: '1px',
      display: 'flex',
      alignItems: 'center',
      gap: '8px',
    },
    runningDot: {
      width: '8px',
      height: '8px',
      borderRadius: '50%',
      background: '#F6851B',
      animation: 'pulse 1.2s ease-in-out infinite',
    },
    runningText: {
      fontSize: '11px',
      color: '#F6851B',
      fontWeight: '500',
    },
    clearBtn: {
      padding: '3px 10px',
      background: 'transparent',
      border: '1px solid #30363D',
      borderRadius: '4px',
      color: '#6E7681',
      fontSize: '11px',
      cursor: 'pointer',
      fontFamily: "'Inter', sans-serif",
      transition: 'all 0.15s ease',
    },

    terminalOutput: {
      flex: 1,
      overflowY: 'auto',
      padding: '16px',
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: '12.5px',
      lineHeight: '1.65',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-all',
    },

    emptyState: {
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      height: '100%',
      color: '#30363D',
      gap: '12px',
    },
    emptyIcon: {
      fontSize: '48px',
      opacity: '0.4',
    },
    emptyText: {
      fontSize: '13px',
      color: '#484F58',
    },

    // STDIN bar
    stdinBar: {
      borderTop: '1px solid #21262D',
      background: '#161B22',
      padding: '10px 16px',
      flexShrink: 0,
    },
    stdinLabel: {
      fontSize: '10px',
      color: '#6E7681',
      fontWeight: '600',
      letterSpacing: '0.8px',
      marginBottom: '6px',
    },
    stdinRow: {
      display: 'flex',
      gap: '8px',
    },
    stdinInput: (active) => ({
      flex: 1,
      background: active ? 'rgba(88, 166, 255, 0.06)' : '#0D1117',
      border: active ? '1px solid #58A6FF' : '1px solid #30363D',
      borderRadius: '6px',
      padding: '7px 12px',
      color: active ? '#E2E8F0' : '#484F58',
      fontFamily: "'JetBrains Mono', monospace",
      fontSize: '12px',
      outline: 'none',
      transition: 'all 0.2s ease',
      cursor: active ? 'text' : 'not-allowed',
    }),
    sendBtn: (active) => ({
      padding: '7px 14px',
      background: active ? '#1F6FEB' : '#21262D',
      border: '1px solid ' + (active ? '#388BFD' : '#30363D'),
      borderRadius: '6px',
      color: active ? '#FFFFFF' : '#484F58',
      fontSize: '12px',
      fontWeight: '600',
      cursor: active ? 'pointer' : 'not-allowed',
      fontFamily: "'Inter', sans-serif",
      transition: 'all 0.15s ease',
    }),

    // FOOTER
    footer: {
      height: '30px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      padding: '0 24px',
      background: '#161B22',
      borderTop: '1px solid #21262D',
      flexShrink: 0,
    },
    footerLeft: {
      display: 'flex',
      alignItems: 'center',
      gap: '16px',
    },
    footerItem: {
      fontSize: '11px',
      color: '#484F58',
      display: 'flex',
      alignItems: 'center',
      gap: '4px',
    },
    footerDot: (lang) => ({
      width: '6px',
      height: '6px',
      borderRadius: '50%',
      background: LANGUAGES[lang].color,
    }),
  }

  // ── RENDER ─────────────────────────────────────────────────────────────────

  return (
    <div style={styles.app}>
      {/* ── HEADER ── */}
      <header style={styles.header}>
        <div style={styles.headerLeft}>
          <div style={styles.logo}>
            <div style={styles.logoIcon}>▶</div>
            <span style={styles.appName}>CodeRunner</span>
          </div>
          <span style={styles.tagline}>Multi-language sandboxed execution</span>
        </div>
        <div style={styles.badge}>
          <span>🐳</span>
          <span>Docker Ready</span>
        </div>
      </header>

      {/* ── MAIN ── */}
      <div style={styles.main}>
        {/* ── EDITOR PANEL ── */}
        <div style={styles.editorPanel}>
          {/* Language tabs */}
          <div style={styles.langTabs}>
            {Object.entries(LANGUAGES).map(([lang, cfg]) => (
              <div
                key={lang}
                id={`tab-${lang}`}
                style={styles.langTab(lang, selectedLanguage === lang)}
                onClick={() => handleLanguageChange(lang)}
                title={`Switch to ${cfg.label}`}
              >
                <span style={styles.langDot(lang)} />
                {cfg.label}
              </div>
            ))}
          </div>

          {/* Editor toolbar */}
          <div style={styles.editorToolbar}>
            <div style={styles.toolbarLabel}>
              <span>EDITOR</span>
              <span style={styles.fileChip}>{langConfig.filename}</span>
            </div>
            {running ? (
              <button
                id="stop-btn"
                style={{
                  ...styles.runBtn,
                  background: 'linear-gradient(135deg, #B62324, #DA3633)',
                  color: '#FFFFFF',
                  boxShadow: '0 0 12px rgba(182,35,36,0.3)',
                }}
                onClick={handleStop}
              >
                <span>⏹</span> Stop
              </button>
            ) : (
              <button
                id="run-btn"
                style={{
                  ...styles.runBtn,
                  background: 'linear-gradient(135deg, #238636, #2EA043)',
                  color: '#FFFFFF',
                  boxShadow: '0 0 12px rgba(35,134,54,0.3)',
                }}
                onClick={handleRun}
              >
                <span>▶</span> Run
              </button>
            )}
          </div>

          {/* Editor with line numbers */}
          <div style={styles.editorWrapper}>
            <div style={styles.gutter}>
              {Array.from({ length: lineCount }, (_, i) => (
                <div key={i}>{i + 1}</div>
              ))}
            </div>
            <textarea
              id="code-editor"
              style={styles.textarea}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={handleTabInEditor}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
            />
          </div>
        </div>

        {/* ── TERMINAL PANEL ── */}
        <div style={styles.terminalPanel}>
          {/* Terminal toolbar */}
          <div style={styles.terminalToolbar}>
            <div style={styles.terminalLabel}>
              <span>TERMINAL</span>
              {running && (
                <>
                  <div style={styles.runningDot} />
                  <span style={styles.runningText}>Running</span>
                </>
              )}
            </div>
            <button
              id="clear-btn"
              style={styles.clearBtn}
              onClick={() => setTerminalEntries([])}
            >
              Clear
            </button>
          </div>

          {/* Terminal output */}
          <div style={styles.terminalOutput} ref={terminalRef}>
            {terminalEntries.length === 0 ? (
              <div style={styles.emptyState}>
                <span style={styles.emptyIcon}>{langConfig.monoIcon}</span>
                <span style={styles.emptyText}>Click Run to execute your code</span>
              </div>
            ) : (
              terminalEntries.map((entry) => (
                entry.type === 'image' ? (
                  <div
                    key={entry.id}
                    style={{ display: 'block', margin: '10px 0', animation: 'fadeIn 0.3s ease' }}
                  >
                    <div style={{
                      fontSize: '10px',
                      color: '#6E7681',
                      marginBottom: '5px',
                      fontFamily: "'JetBrains Mono', monospace",
                      letterSpacing: '0.5px',
                    }}>
                      📊 {entry.filename}
                    </div>
                    <img
                      src={entry.src}
                      alt={entry.filename}
                      style={{
                        maxWidth: '100%',
                        borderRadius: '6px',
                        border: '1px solid #30363D',
                        display: 'block',
                        background: '#fff',
                      }}
                    />
                  </div>
                ) : (
                  <span
                    key={entry.id}
                    style={{
                      color: entryColor(entry.type),
                      display: 'inline',
                      whiteSpace: 'pre-wrap',
                      animation: 'fadeIn 0.1s ease',
                    }}
                  >
                    {entry.text}
                  </span>
                )
              ))
            )}
          </div>

          {/* STDIN bar */}
          <div style={styles.stdinBar}>
            <div style={styles.stdinLabel}>STDIN INPUT</div>
            <div style={styles.stdinRow}>
              <input
                id="stdin-input"
                ref={stdinInputRef}
                type="text"
                placeholder={waitingForInput ? 'Type input and press Enter...' : 'Waiting for input prompt...'}
                style={styles.stdinInput(waitingForInput)}
                value={stdinValue}
                onChange={(e) => setStdinValue(e.target.value)}
                onKeyDown={handleStdinKeyDown}
                disabled={!waitingForInput}
              />
              <button
                id="send-btn"
                style={styles.sendBtn(waitingForInput)}
                onClick={handleSendStdin}
                disabled={!waitingForInput}
              >
                Send
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── FOOTER ── */}
      <footer style={styles.footer}>
        <div style={styles.footerLeft}>
          <span style={styles.footerItem}>
            <span style={styles.footerDot(selectedLanguage)} />
            {langConfig.label}
          </span>
          <span style={styles.footerItem}>📦 Docker Sandbox</span>
          <span style={styles.footerItem}>🔒 256 MB · 50% CPU · No Network</span>
        </div>
        <span style={styles.footerItem}>⏱ 60s timeout</span>
      </footer>
    </div>
  )
}
