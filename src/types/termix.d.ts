export interface TermixAppStatus {
  id: string
  command: string
  name: string
  url: string
  requiresAuth: boolean
  provider: 'google' | 'github' | 'openai' | null
  connected: boolean
  accountLabel: string | null
  connectedAt: string | null
}

export interface TermixSettings {
  fontSize: number
  cursorBlink: boolean
  crtScanlines: boolean
  crtGlow: boolean
  lastDirectory: string
}

export interface TermixCommandResult {
  handled: boolean
  output?: string
  clear?: boolean
  exit?: boolean
  cwd?: string
  prompt?: string
  settings?: TermixSettings
}

export interface TermixPtyOutputEvent {
  data: string
}

export interface TermixApi {
  platform: string
  executeCommand: (line: string) => Promise<TermixCommandResult>
  getPrompt: () => Promise<{ cwd: string; prompt: string }>
  getSettings: () => Promise<TermixSettings>
  updateSettings: (partial: Partial<TermixSettings>) => Promise<TermixSettings>
  getApps: () => Promise<TermixAppStatus[]>
  disconnectApp: (appId: string) => Promise<{ ok: boolean; message: string }>
  startPty: (cols: number, rows: number) => Promise<{ ok: boolean; pid?: number; error?: string }>
  writePty: (data: string) => void
  resizePty: (cols: number, rows: number) => void
  killPty: () => void
  onPtyData: (callback: (data: string) => void) => () => void
  onPtyExit: (callback: (code: number) => void) => () => void
  onTerminalOutput: (callback: (text: string) => void) => () => void
  onAuthStatus: (callback: (payload: { appId: string; status: string; message: string }) => void) => () => void
  exitApp: () => void
}

declare global {
  interface Window {
    termix?: TermixApi
  }
}
