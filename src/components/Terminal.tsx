import { useEffect, useRef, useState } from 'react'
import { Terminal as XTerm } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import '../styles/terminal.css'
import type { TermixSettings } from '../types/termix'
import { executeBrowserCommand, loadBrowserSettings } from '../utils/browserTerminalEngine'

const DEFAULT_SETTINGS: TermixSettings = {
  fontSize: 15,
  cursorBlink: true,
  crtScanlines: true,
  crtGlow: true,
  lastDirectory: 'C:\\User',
}

const BANNER_LINES = [
  ' ████████  ███████  ██████   ███    ███  ██████  ██   ██',
  '    ██     ██       ██   ██  ████  ████    ██     ██ ██ ',
  '    ██     █████    ██████   ██ ████ ██    ██      ███  ',
  '    ██     ██       ██   ██  ██  ██  ██    ██     ██ ██ ',
  '    ██     ███████  ██   ██  ██      ██  ██████  ██   ██',
  '',
  ' TERMIX v1.0.0 - COMMAND INTERFACE',
  ' -------------------------------------------------------',
  ' SYSTEM INITIALIZED.',
  ' Type HELP for available commands, or /help for applications.',
  '',
]

export default function Terminal() {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [settings, setSettings] = useState<TermixSettings>(DEFAULT_SETTINGS)

  useEffect(() => {
    const host = containerRef.current
    if (!host) return

    let disposed = false
    let currentPrompt = 'C:\\User> '
    let lineBuffer = ''
    let cursorPos = 0
    const history: string[] = []
    let historyIndex = -1
    let ptyActive = false
    let isExecuting = false

    const term = new XTerm({
      cursorBlink: true,
      cursorStyle: 'block',
      fontFamily: '"Cascadia Mono", "Consolas", "JetBrains Mono", "Courier New", monospace',
      fontSize: DEFAULT_SETTINGS.fontSize,
      lineHeight: 1.25,
      letterSpacing: 0.3,
      scrollback: 5000,
      convertEol: true,
      theme: {
        background: '#000000',
        foreground: '#00ff41',
        cursor: '#00ff41',
        cursorAccent: '#000000',
        selectionBackground: 'rgba(0, 255, 65, 0.25)',
        selectionForeground: '#00ff41',
        black: '#000000',
        brightBlack: '#00661a',
        green: '#00cc33',
        brightGreen: '#00ff41',
        white: '#00ff41',
        brightWhite: '#66ff88',
        red: '#ff3333',
        brightRed: '#ff5555',
        yellow: '#ccff00',
        brightYellow: '#eeff41',
        cyan: '#00ffcc',
        brightCyan: '#66ffdd',
      },
    })

    const fitAddon = new FitAddon()
    term.loadAddon(fitAddon)
    term.open(host)
    fitAddon.fit()
    term.focus()

    const writePrompt = () => {
      term.write(`\r\n${currentPrompt}`)
    }

    const redrawInputLine = () => {
      // Clear current line from start of prompt, rewrite prompt + buffer, reposition cursor
      term.write(`\r\x1b[K${currentPrompt}${lineBuffer}`)
      const back = lineBuffer.length - cursorPos
      if (back > 0) {
        term.write(`\x1b[${back}D`)
      }
    }

    const printBanner = () => {
      for (const line of BANNER_LINES) {
        term.writeln(line)
      }
    }

    const applySettings = (next: TermixSettings) => {
      setSettings(next)
      term.options.fontSize = next.fontSize
      term.options.cursorBlink = next.cursorBlink
      fitAddon.fit()
    }

    const init = async () => {
      printBanner()

      if (window.termix) {
        try {
          const [loadedSettings, promptInfo] = await Promise.all([
            window.termix.getSettings(),
            window.termix.getPrompt(),
          ])
          if (disposed) return
          applySettings(loadedSettings)
          currentPrompt = promptInfo.prompt
        } catch {
          // Fallback to defaults if IPC is unavailable
        }
      } else {
        const browserSettings = loadBrowserSettings()
        if (!disposed) {
          applySettings(browserSettings)
          currentPrompt = `${browserSettings.lastDirectory}> `
        }
      }

      if (!disposed) {
        term.write(currentPrompt)
      }
    }

    void init()

    const handleCommandSubmit = async (rawLine: string) => {
      const trimmed = rawLine.trim()
      if (trimmed.length > 0) {
        if (history[history.length - 1] !== trimmed) {
          history.push(trimmed)
        }
        historyIndex = history.length
      }

      if (!window.termix) {
        const result = executeBrowserCommand(rawLine)
        if (result.settings) {
          applySettings(result.settings)
        }
        if (result.prompt) {
          currentPrompt = result.prompt
        }
        if (result.clear) {
          term.clear()
          term.write(currentPrompt)
          return
        }
        term.writeln('')
        if (result.output && result.output.length > 0) {
          for (const line of result.output.replace(/\r\n/g, '\n').split('\n')) {
            term.writeln(line)
          }
        }
        term.write(currentPrompt)
        return
      }

      isExecuting = true
      try {
        const result = await window.termix.executeCommand(rawLine)
        if (disposed) return

        if (result.settings) {
          applySettings(result.settings)
        }
        if (result.prompt) {
          currentPrompt = result.prompt
        }
        if (result.clear) {
          term.clear()
          term.write(currentPrompt)
          return
        }
        if (result.exit) {
          window.termix.exitApp()
          return
        }
        if (result.output && result.output.length > 0) {
          term.writeln('')
          const lines = result.output.replace(/\r\n/g, '\n').split('\n')
          for (const line of lines) {
            term.writeln(line)
          }
        } else {
          term.writeln('')
        }

        if (result.handled) {
          term.write(currentPrompt)
        } else {
          // Fallback to real node-pty shell for external/OS commands
          ptyActive = true
          const start = await window.termix.startPty(term.cols, term.rows)
          if (!start.ok) {
            ptyActive = false
            term.writeln(start.error ?? 'Failed to start terminal shell.')
            term.write(currentPrompt)
          } else {
            window.termix.writePty(`${rawLine}\r`)
          }
        }
      } catch (err) {
        term.writeln('')
        term.writeln(`Error: ${err instanceof Error ? err.message : String(err)}`)
        term.write(currentPrompt)
      } finally {
        isExecuting = false
      }
    }

    const dataDisposable = term.onData((data) => {
      if (ptyActive && window.termix) {
        // Ctrl+C or input goes straight to PTY
        window.termix.writePty(data)
        return
      }

      if (isExecuting) return

      // Handle special escape sequences (arrows, home, end, delete)
      if (data === '\x1b[A') {
        // Up arrow
        if (history.length > 0 && historyIndex > 0) {
          historyIndex -= 1
          lineBuffer = history[historyIndex]
          cursorPos = lineBuffer.length
          redrawInputLine()
        }
        return
      }
      if (data === '\x1b[B') {
        // Down arrow
        if (historyIndex < history.length - 1) {
          historyIndex += 1
          lineBuffer = history[historyIndex]
          cursorPos = lineBuffer.length
          redrawInputLine()
        } else if (historyIndex === history.length - 1) {
          historyIndex = history.length
          lineBuffer = ''
          cursorPos = 0
          redrawInputLine()
        }
        return
      }
      if (data === '\x1b[D') {
        // Left arrow
        if (cursorPos > 0) {
          cursorPos -= 1
          term.write('\x1b[D')
        }
        return
      }
      if (data === '\x1b[C') {
        // Right arrow
        if (cursorPos < lineBuffer.length) {
          cursorPos += 1
          term.write('\x1b[C')
        }
        return
      }
      if (data === '\x1b[H' || data === '\x01') {
        // Home / Ctrl+A
        if (cursorPos > 0) {
          term.write(`\x1b[${cursorPos}D`)
          cursorPos = 0
        }
        return
      }
      if (data === '\x1b[F' || data === '\x05') {
        // End / Ctrl+E
        if (cursorPos < lineBuffer.length) {
          term.write(`\x1b[${lineBuffer.length - cursorPos}C`)
          cursorPos = lineBuffer.length
        }
        return
      }
      if (data === '\x1b[3~') {
        // Delete
        if (cursorPos < lineBuffer.length) {
          lineBuffer = lineBuffer.slice(0, cursorPos) + lineBuffer.slice(cursorPos + 1)
          redrawInputLine()
        }
        return
      }

      const normalizedData = data.replace(/\r\n/g, '\r')
      for (const ch of normalizedData) {
        if (ch === '\r' || ch === '\n') {
          const submitted = lineBuffer
          lineBuffer = ''
          cursorPos = 0
          void handleCommandSubmit(submitted)
        } else if (ch === '\x7f' || ch === '\b') {
          // Backspace
          if (cursorPos > 0) {
            lineBuffer = lineBuffer.slice(0, cursorPos - 1) + lineBuffer.slice(cursorPos)
            cursorPos -= 1
            redrawInputLine()
          }
        } else if (ch === '\x03') {
          // Ctrl+C
          lineBuffer = ''
          cursorPos = 0
          term.write('^C')
          writePrompt()
        } else if (ch === '\x0c') {
          // Ctrl+L
          term.clear()
          redrawInputLine()
        } else if (ch >= ' ' && ch !== '\x7f') {
          // Printable character (or pasted text)
          lineBuffer = lineBuffer.slice(0, cursorPos) + ch + lineBuffer.slice(cursorPos)
          cursorPos += 1
          if (cursorPos === lineBuffer.length) {
            term.write(ch)
          } else {
            redrawInputLine()
          }
        }
      }
    })

    const removePtyData = window.termix?.onPtyData((chunk) => {
      if (ptyActive) {
        term.write(chunk)
      }
    })

    const removePtyExit = window.termix?.onPtyExit((code) => {
      if (ptyActive) {
        ptyActive = false
        term.writeln(`\r\n[Process exited with code ${code}]`)
        term.write(currentPrompt)
      }
    })

    const removeTerminalOutput = window.termix?.onTerminalOutput((text) => {
      term.writeln('')
      for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
        term.writeln(line)
      }
      if (!ptyActive && !isExecuting) {
        term.write(`${currentPrompt}${lineBuffer}`)
      }
    })

    const removeAuthStatus = window.termix?.onAuthStatus((payload) => {
      term.writeln('')
      term.writeln(`[AUTH:${payload.appId.toUpperCase()}] ${payload.message}`)
      if (!ptyActive && !isExecuting) {
        term.write(`${currentPrompt}${lineBuffer}`)
      }
    })

    const handleResize = () => {
      fitAddon.fit()
      if (ptyActive && window.termix) {
        window.termix.resizePty(term.cols, term.rows)
      }
    }

    const resizeObserver = new ResizeObserver(() => {
      handleResize()
    })
    resizeObserver.observe(host)
    window.addEventListener('resize', handleResize)

    const handleFocusClick = () => {
      term.focus()
    }
    host.addEventListener('click', handleFocusClick)

    return () => {
      disposed = true
      dataDisposable.dispose()
      removePtyData?.()
      removePtyExit?.()
      removeTerminalOutput?.()
      removeAuthStatus?.()
      resizeObserver.disconnect()
      window.removeEventListener('resize', handleResize)
      host.removeEventListener('click', handleFocusClick)
      term.dispose()
    }
  }, [])

  const crtClassName = [
    'terminal-crt',
    settings.crtScanlines ? 'terminal-crt--scanlines' : '',
    settings.crtGlow ? 'terminal-crt--glow' : '',
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <div className={crtClassName} aria-label="TERMIX terminal">
      <div ref={containerRef} className="terminal-host" />
    </div>
  )
}
