import type { TermixCommandResult, TermixSettings } from '../types/termix'

interface VfsNode {
  type: 'dir' | 'file'
  content?: string
  updatedAt: string
}

interface BrowserAppDef {
  id: string
  command: string
  name: string
  url: string
  requiresAuth: boolean
}

const STORAGE_FS_KEY = 'termix_browser_vfs_v1'
const STORAGE_SETTINGS_KEY = 'termix_browser_settings_v1'
const STORAGE_APPS_KEY = 'termix_browser_apps_v1'

const DEFAULT_SETTINGS: TermixSettings = {
  fontSize: 15,
  cursorBlink: true,
  crtScanlines: true,
  crtGlow: true,
  lastDirectory: 'C:\\User',
}

const APPS: BrowserAppDef[] = [
  { id: 'google', command: '/google', name: 'Google', url: 'https://www.google.com', requiresAuth: false },
  { id: 'gmail', command: '/gmail', name: 'Gmail', url: 'https://mail.google.com', requiresAuth: true },
  { id: 'chatgpt', command: '/chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com', requiresAuth: true },
  { id: 'googlemap', command: '/googlemap', name: 'Google Maps', url: 'https://www.google.com/maps', requiresAuth: false },
  { id: 'youtube', command: '/youtube', name: 'YouTube', url: 'https://www.youtube.com', requiresAuth: false },
  { id: 'github', command: '/github', name: 'GitHub', url: 'https://github.com', requiresAuth: true },
]

function loadVfs(): Record<string, VfsNode> {
  try {
    const raw = localStorage.getItem(STORAGE_FS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, VfsNode>
      if (parsed['C:\\User']) return parsed
    }
  } catch {
    // Ignore corrupt storage
  }
  const initial: Record<string, VfsNode> = {
    'C:\\User': { type: 'dir', updatedAt: new Date().toISOString() },
  }
  localStorage.setItem(STORAGE_FS_KEY, JSON.stringify(initial))
  return initial
}

function saveVfs(vfs: Record<string, VfsNode>): void {
  localStorage.setItem(STORAGE_FS_KEY, JSON.stringify(vfs))
}

export function loadBrowserSettings(): TermixSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY)
    if (raw) {
      return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<TermixSettings>) }
    }
  } catch {
    // Ignore
  }
  return { ...DEFAULT_SETTINGS }
}

function saveBrowserSettings(settings: TermixSettings): void {
  localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings))
}

function loadAppConnections(): Record<string, { connected: boolean; connectedAt: string }> {
  try {
    const raw = localStorage.getItem(STORAGE_APPS_KEY)
    if (raw) return JSON.parse(raw) as Record<string, { connected: boolean; connectedAt: string }>
  } catch {
    // Ignore
  }
  return {}
}

function saveAppConnections(conns: Record<string, { connected: boolean; connectedAt: string }>): void {
  localStorage.setItem(STORAGE_APPS_KEY, JSON.stringify(conns))
}

function normalizeVirtualPath(cwd: string, target: string): string | null {
  const cleaned = target.trim().replace(/\//g, '\\')
  if (!cleaned || cleaned === '.') return cwd
  if (cleaned === '\\' || cleaned.toLowerCase() === 'c:\\user' || cleaned.toLowerCase() === 'c:\\user\\') {
    return 'C:\\User'
  }

  let baseParts: string[]
  let relParts: string[]

  if (/^c:\\user\\/i.test(cleaned)) {
    baseParts = []
    relParts = cleaned.slice('C:\\User\\'.length).split('\\')
  } else if (/^[a-zA-Z]:/.test(cleaned) || cleaned.startsWith('\\')) {
    return null
  } else {
    baseParts = cwd === 'C:\\User' ? [] : cwd.slice('C:\\User\\'.length).split('\\')
    relParts = cleaned.split('\\')
  }

  const stack = [...baseParts]
  for (const part of relParts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (stack.length === 0) return null
      stack.pop()
    } else {
      stack.push(part)
    }
  }

  return stack.length === 0 ? 'C:\\User' : `C:\\User\\${stack.join('\\')}`
}

function tokenize(input: string): string[] {
  const tokens: string[] = []
  let current = ''
  let quote = ''
  for (const ch of input) {
    if (quote) {
      if (ch === quote) quote = ''
      else current += ch
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
    } else {
      current += ch
    }
  }
  if (current) tokens.push(current)
  return tokens
}

function parentOf(path: string): string {
  const idx = path.lastIndexOf('\\')
  return idx <= 'C:'.length ? 'C:\\User' : path.slice(0, idx)
}

function nameOf(path: string): string {
  const idx = path.lastIndexOf('\\')
  return idx >= 0 ? path.slice(idx + 1) : path
}

export function executeBrowserCommand(rawLine: string): TermixCommandResult {
  const vfs = loadVfs()
  const settings = loadBrowserSettings()
  let cwd = vfs[settings.lastDirectory]?.type === 'dir' ? settings.lastDirectory : 'C:\\User'
  const prompt = () => `${cwd}> `
  const ok = (output = '', extra?: Partial<TermixCommandResult>): TermixCommandResult => ({
    handled: true,
    output,
    cwd,
    prompt: prompt(),
    ...extra,
  })

  const trimmed = rawLine.trim()
  if (!trimmed) return ok('')

  if (trimmed.startsWith('/')) {
    const parts = trimmed.split(/\s+/)
    const cmd = parts[0].toLowerCase()
    const args = parts.slice(1)
    const conns = loadAppConnections()

    if (cmd === '/help') {
      return ok(
        [
          'TERMIX APPLICATION COMMANDS:',
          '  /google              Open Google',
          '  /gmail               Open Gmail',
          '  /chatgpt             Open ChatGPT',
          '  /googlemap           Open Google Maps',
          '  /youtube             Open YouTube',
          '  /github              Open GitHub',
          '  /apps                List applications and connection status',
          '  /disconnect <app>    Disconnect an application session',
        ].join('\n'),
      )
    }

    if (cmd === '/apps') {
      const lines = ['TERMIX APPLICATIONS:', '']
      for (const app of APPS) {
        const status = conns[app.id]?.connected ? 'CONNECTED' : app.requiresAuth ? 'NOT CONNECTED' : 'READY'
        lines.push(`  ${app.command.padEnd(12, ' ')} ${app.name.padEnd(14, ' ')} ${status}`)
      }
      return ok(lines.join('\n'))
    }

    if (cmd === '/disconnect') {
      const target = (args[0] ?? '').toLowerCase().replace(/^\//, '')
      const app = APPS.find((a) => a.id === target)
      if (!app) return ok(`Usage: /disconnect <app>`)
      delete conns[app.id]
      saveAppConnections(conns)
      return ok(`Disconnected ${app.name}.`)
    }

    const app = APPS.find((a) => a.command === cmd)
    if (!app) {
      return ok(`Unknown application command "${cmd}". Type /apps or /help.`)
    }

    const firstTime = app.requiresAuth && !conns[app.id]?.connected
    if (firstTime) {
      conns[app.id] = { connected: true, connectedAt: new Date().toISOString() }
      saveAppConnections(conns)
    }
    window.open(app.url, '_blank', 'noopener,noreferrer')
    return ok(
      firstTime
        ? `First-time access to ${app.name}: opened official sign-in page (${app.url}).`
        : `Launching ${app.name} (${app.url})...`,
    )
  }

  if (/^cd\.\.$/i.test(trimmed)) return executeBrowserCommand('cd ..')
  if (/^cd\\$/i.test(trimmed)) return executeBrowserCommand('cd \\')

  const echoRedirect = /^echo\s+([\s\S]*?)\s*(>>|>)\s*(.+)$/i.exec(trimmed)
  if (echoRedirect) {
    const [, text, op, rawTarget] = echoRedirect
    const target = normalizeVirtualPath(cwd, rawTarget.replace(/^["']|["']$/g, ''))
    if (!target || !vfs[parentOf(target)]) return ok('Access denied or parent directory not found.')
    const prev = vfs[target]?.type === 'file' ? (vfs[target].content ?? '') : ''
    vfs[target] = {
      type: 'file',
      content: op === '>>' ? `${prev}${text}\n` : `${text}\n`,
      updatedAt: new Date().toISOString(),
    }
    saveVfs(vfs)
    return ok('')
  }

  const tokens = tokenize(trimmed)
  const cmd = (tokens[0] ?? '').toLowerCase()
  const args = tokens.slice(1)

  switch (cmd) {
    case 'cls':
    case 'clear':
      return ok('', { clear: true })
    case 'help':
      return ok(
        [
          'TERMIX COMMAND REFERENCE',
          '',
          'FILESYSTEM COMMANDS:',
          '  MKDIR <dir>            Create a directory',
          '  CD [dir]               Display or change directory',
          '  DIR [dir]              List files and directories',
          '  CLS                    Clear the terminal screen',
          '  ECHO <text> [> file]   Display message or write/append to file',
          '  TYPE <file>            Display file contents',
          '  DEL <file>             Delete a file',
          '  RMDIR [/S] <dir>       Remove a directory',
          '  REN <old> <new>        Rename a file or directory',
          '  COPY <src> <dst>       Copy a file',
          '  MOVE <src> <dst>       Move a file or directory',
          '  SETTINGS               View or update CRT terminal settings',
          '  HELP                   Show this help message',
          '',
          'APPLICATION COMMANDS:',
          '  /google, /gmail, /chatgpt, /googlemap, /youtube, /github, /apps, /disconnect',
        ].join('\n'),
      )
    case 'mkdir':
    case 'md': {
      if (args.length === 0) return ok('Usage: MKDIR <directory>')
      const target = normalizeVirtualPath(cwd, args[0])
      if (!target) return ok('Access denied: path is outside C:\\User.')
      if (vfs[target]) return ok(`A subdirectory or file ${target} already exists.`)
      vfs[target] = { type: 'dir', updatedAt: new Date().toISOString() }
      saveVfs(vfs)
      return ok('')
    }
    case 'cd':
    case 'chdir': {
      if (args.length === 0) return ok(cwd)
      const target = normalizeVirtualPath(cwd, args.join(' '))
      if (!target) return ok('Access denied: cannot navigate outside C:\\User.')
      if (!vfs[target]) return ok('The system cannot find the path specified.')
      if (vfs[target].type !== 'dir') return ok('The directory name is invalid.')
      cwd = target
      saveBrowserSettings({ ...settings, lastDirectory: cwd })
      return ok('')
    }
    case 'dir':
    case 'ls': {
      const target = args.length > 0 ? normalizeVirtualPath(cwd, args[0]) : cwd
      if (!target || !vfs[target]) return ok('File Not Found')
      const prefix = `${target}\\`
      const children = Object.entries(vfs)
        .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes('\\'))
        .sort(([aKey, aVal], [bKey, bVal]) => {
          if (aVal.type !== bVal.type) return aVal.type === 'dir' ? -1 : 1
          return aKey.localeCompare(bKey)
        })
      const lines = [` Volume in drive C is TERMIX`, ` Directory of ${target}`, '']
      let files = 0
      let dirs = 0
      for (const [p, node] of children) {
        const dt = node.updatedAt.slice(0, 16).replace('T', '  ')
        if (node.type === 'dir') {
          dirs += 1
          lines.push(`${dt}    <DIR>          ${nameOf(p)}`)
        } else {
          files += 1
          const size = (node.content ?? '').length
          lines.push(`${dt}    ${String(size).padStart(14, ' ')} ${nameOf(p)}`)
        }
      }
      lines.push(`               ${files} File(s)`)
      lines.push(`               ${dirs} Dir(s)`)
      return ok(lines.join('\n'))
    }
    case 'echo': {
      const match = /^echo(?:\s+([\s\S]*))?$/i.exec(trimmed)
      return ok(match?.[1] || 'ECHO is on.')
    }
    case 'type':
    case 'cat': {
      if (args.length === 0) return ok('Usage: TYPE <filename>')
      const target = normalizeVirtualPath(cwd, args[0])
      if (!target || !vfs[target]) return ok('The system cannot find the file specified.')
      if (vfs[target].type !== 'file') return ok('Access is denied. Target is a directory.')
      return ok(vfs[target].content ?? '')
    }
    case 'del':
    case 'erase': {
      if (args.length === 0) return ok('Usage: DEL <filename>')
      const target = normalizeVirtualPath(cwd, args[0])
      if (!target || !vfs[target]) return ok('Could Not Find file.')
      if (vfs[target].type !== 'file') return ok('Target is a directory. Use RMDIR.')
      delete vfs[target]
      saveVfs(vfs)
      return ok('')
    }
    case 'rmdir':
    case 'rd': {
      const recursive = args.some((a) => a.toLowerCase() === '/s' || a.toLowerCase() === '/q')
      const dirArg = args.find((a) => !a.startsWith('/'))
      if (!dirArg) return ok('Usage: RMDIR [/S] <directory>')
      const target = normalizeVirtualPath(cwd, dirArg)
      if (!target || target === 'C:\\User') return ok('Access denied.')
      if (!vfs[target] || vfs[target].type !== 'dir') return ok('The system cannot find the directory specified.')
      if (cwd === target || cwd.startsWith(`${target}\\`)) return ok('Cannot remove current directory.')
      const prefix = `${target}\\`
      const descendants = Object.keys(vfs).filter((p) => p.startsWith(prefix))
      if (descendants.length > 0 && !recursive) {
        return ok('The directory is not empty. Use RMDIR /S <directory>.')
      }
      delete vfs[target]
      for (const d of descendants) delete vfs[d]
      saveVfs(vfs)
      return ok('')
    }
    case 'ren':
    case 'rename': {
      if (args.length < 2) return ok('Usage: REN <old> <new>')
      const src = normalizeVirtualPath(cwd, args[0])
      const dst = normalizeVirtualPath(parentOf(src ?? cwd), args[1])
      if (!src || !dst || !vfs[src]) return ok('The system cannot find the file specified.')
      if (vfs[dst]) return ok('A duplicate file name exists.')
      vfs[dst] = { ...vfs[src], updatedAt: new Date().toISOString() }
      delete vfs[src]
      saveVfs(vfs)
      return ok('')
    }
    case 'copy':
    case 'cp': {
      if (args.length < 2) return ok('Usage: COPY <src> <dst>')
      const src = normalizeVirtualPath(cwd, args[0])
      let dst = normalizeVirtualPath(cwd, args[1])
      if (!src || !dst || !vfs[src] || vfs[src].type !== 'file') return ok('The system cannot find the file specified.')
      if (vfs[dst]?.type === 'dir') dst = `${dst}\\${nameOf(src)}`
      vfs[dst] = { ...vfs[src], updatedAt: new Date().toISOString() }
      saveVfs(vfs)
      return ok('        1 file(s) copied.')
    }
    case 'move':
    case 'mv': {
      if (args.length < 2) return ok('Usage: MOVE <src> <dst>')
      const src = normalizeVirtualPath(cwd, args[0])
      let dst = normalizeVirtualPath(cwd, args[1])
      if (!src || !dst || !vfs[src] || src === 'C:\\User') return ok('The system cannot find the file specified.')
      if (vfs[dst]?.type === 'dir') dst = `${dst}\\${nameOf(src)}`
      vfs[dst] = { ...vfs[src], updatedAt: new Date().toISOString() }
      delete vfs[src]
      saveVfs(vfs)
      return ok('        1 item(s) moved.')
    }
    case 'settings': {
      if (args.length === 0) {
        return ok(
          [
            'TERMIX TERMINAL SETTINGS:',
            `  fontSize     : ${settings.fontSize}`,
            `  cursorBlink  : ${settings.cursorBlink ? 'on' : 'off'}`,
            `  crtScanlines : ${settings.crtScanlines ? 'on' : 'off'}`,
            `  crtGlow      : ${settings.crtGlow ? 'on' : 'off'}`,
            `  lastDirectory: ${settings.lastDirectory}`,
          ].join('\n'),
        )
      }
      const key = args[0].toLowerCase()
      const val = (args[1] ?? '').toLowerCase()
      const next = { ...settings }
      if (key === 'font' || key === 'fontsize') {
        const n = Number(val)
        if (!Number.isFinite(n) || n < 10 || n > 28) return ok('Invalid font size (10-28).')
        next.fontSize = Math.round(n)
      } else if (key === 'blink') next.cursorBlink = val === 'on' || val === 'true'
      else if (key === 'scanlines') next.crtScanlines = val === 'on' || val === 'true'
      else if (key === 'glow') next.crtGlow = val === 'on' || val === 'true'
      else return ok('Unknown setting. Use: font, blink, scanlines, glow.')
      saveBrowserSettings(next)
      return ok('Settings updated and saved.', { settings: next })
    }
    case 'exit':
      return ok('Run TERMIX in the Electron desktop window to close the application.')
    default:
      return ok(`'${cmd}' is not recognized as an internal command. External OS commands require the Electron desktop app.`)
  }
}
