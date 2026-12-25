const { contextBridge, ipcRenderer } = require('electron')

function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

contextBridge.exposeInMainWorld(
  'termix',
  Object.freeze({
    platform: process.platform,
    executeCommand: (line) => ipcRenderer.invoke('termix:execute-command', String(line ?? '')),
    getPrompt: () => ipcRenderer.invoke('termix:get-prompt'),
    getSettings: () => ipcRenderer.invoke('termix:get-settings'),
    updateSettings: (partial) => ipcRenderer.invoke('termix:update-settings', partial ?? {}),
    getApps: () => ipcRenderer.invoke('termix:get-apps'),
    disconnectApp: (appId) => ipcRenderer.invoke('termix:disconnect-app', String(appId ?? '')),
    startPty: (cols, rows) => ipcRenderer.invoke('termix:pty-start', { cols, rows }),
    writePty: (data) => ipcRenderer.send('termix:pty-write', String(data ?? '')),
    resizePty: (cols, rows) => ipcRenderer.send('termix:pty-resize', { cols, rows }),
    killPty: () => ipcRenderer.send('termix:pty-kill'),
    onPtyData: (callback) => subscribe('termix:pty-data', callback),
    onPtyExit: (callback) => subscribe('termix:pty-exit', callback),
    onTerminalOutput: (callback) => subscribe('termix:terminal-output', callback),
    onAuthStatus: (callback) => subscribe('termix:auth-status', callback),
    exitApp: () => ipcRenderer.send('termix:exit-app'),
  }),
)
