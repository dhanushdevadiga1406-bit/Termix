import { app, BrowserWindow, ipcMain } from 'electron';
import { join } from 'node:path';
import { AuthAndAppManager } from './backend/auth.js';
import { TermixDatabase } from './backend/database.js';
import { TermixFilesystem } from './backend/filesystem.js';
import { PtyManager } from './backend/ptyManager.js';
const isDevelopment = !app.isPackaged;
let mainWindow = null;
let db = null;
let fsManager = null;
let ptyManager = null;
let authManager = null;
function createWindow() {
    const preloadPath = join(app.getAppPath(), 'electron', 'preload.cjs');
    mainWindow = new BrowserWindow({
        width: 1280,
        height: 800,
        fullscreen: true,
        autoHideMenuBar: true,
        title: 'TERMIX',
        backgroundColor: '#000000',
        webPreferences: {
            preload: preloadPath,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
        },
    });
    mainWindow.setMenuBarVisibility(false);
    // Security: prevent the main terminal renderer from navigating or opening popups
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
        const allowedOrigin = isDevelopment ? 'http://localhost:5173' : 'file://';
        if (!targetUrl.startsWith(allowedOrigin)) {
            event.preventDefault();
        }
    });
    if (isDevelopment) {
        void mainWindow.loadURL('http://localhost:5173');
        if (process.env.TERMIX_DEVTOOLS === '1') {
            mainWindow.webContents.openDevTools({ mode: 'detach' });
        }
    }
    else {
        void mainWindow.loadFile(join(app.getAppPath(), 'dist', 'index.html'));
    }
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}
function registerIpcHandlers() {
    ipcMain.handle('termix:get-prompt', () => {
        if (!fsManager)
            return { cwd: 'C:\\User', prompt: 'C:\\User> ' };
        return {
            cwd: fsManager.getVirtualCwd(),
            prompt: fsManager.getPrompt(),
        };
    });
    ipcMain.handle('termix:get-settings', () => {
        return db?.getSettings();
    });
    ipcMain.handle('termix:update-settings', (_event, partial) => {
        return db?.updateSettings(partial ?? {});
    });
    ipcMain.handle('termix:get-apps', () => {
        return authManager?.getAppsStatus() ?? [];
    });
    ipcMain.handle('termix:disconnect-app', async (_event, appId) => {
        if (!authManager)
            return { ok: false, message: 'Auth manager not initialized.' };
        return authManager.disconnectApp(String(appId ?? ''));
    });
    ipcMain.handle('termix:execute-command', async (_event, rawLine) => {
        const line = typeof rawLine === 'string' ? rawLine : '';
        if (line.length > 8192) {
            return {
                handled: true,
                output: 'Command rejected: exceeds maximum length (8192 characters).',
                cwd: fsManager?.getVirtualCwd() ?? 'C:\\User',
                prompt: fsManager?.getPrompt() ?? 'C:\\User> ',
            };
        }
        const trimmed = line.trim();
        if (trimmed.startsWith('/') && authManager) {
            const appResult = await authManager.handleCommand(trimmed);
            if (appResult.handled) {
                return {
                    handled: true,
                    output: appResult.output,
                    cwd: fsManager?.getVirtualCwd() ?? 'C:\\User',
                    prompt: fsManager?.getPrompt() ?? 'C:\\User> ',
                };
            }
        }
        if (fsManager) {
            const fsResult = fsManager.execute(line);
            if (fsResult) {
                return fsResult;
            }
        }
        return {
            handled: false,
            cwd: fsManager?.getVirtualCwd() ?? 'C:\\User',
            prompt: fsManager?.getPrompt() ?? 'C:\\User> ',
        };
    });
    ipcMain.handle('termix:pty-start', (_event, dims) => {
        if (!ptyManager || !fsManager) {
            return { ok: false, error: 'PTY backend not initialized.' };
        }
        return ptyManager.start(fsManager.getRealCwd(), dims?.cols ?? 100, dims?.rows ?? 30);
    });
    ipcMain.on('termix:pty-write', (_event, data) => {
        if (typeof data === 'string') {
            ptyManager?.write(data);
        }
    });
    ipcMain.on('termix:pty-resize', (_event, dims) => {
        if (dims && typeof dims.cols === 'number' && typeof dims.rows === 'number') {
            ptyManager?.resize(dims.cols, dims.rows);
        }
    });
    ipcMain.on('termix:pty-kill', () => {
        ptyManager?.kill();
    });
    ipcMain.on('termix:exit-app', () => {
        app.quit();
    });
}
void app.whenReady().then(() => {
    db = new TermixDatabase();
    fsManager = new TermixFilesystem(db);
    ptyManager = new PtyManager(() => mainWindow);
    authManager = new AuthAndAppManager(db, () => mainWindow);
    registerIpcHandlers();
    createWindow();
    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});
app.on('will-quit', () => {
    ptyManager?.kill();
    db?.close();
});
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
