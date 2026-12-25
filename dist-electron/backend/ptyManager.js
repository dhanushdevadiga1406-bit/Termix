import * as pty from 'node-pty';
export class PtyManager {
    activePty = null;
    getWindow;
    constructor(getWindow) {
        this.getWindow = getWindow;
    }
    start(cwd, cols = 100, rows = 30) {
        this.kill();
        const shell = process.platform === 'win32' ? 'cmd.exe' : process.env.SHELL || 'bash';
        try {
            const term = pty.spawn(shell, process.platform === 'win32' ? ['/Q'] : [], {
                name: 'xterm-256color',
                cols: Math.max(20, cols),
                rows: Math.max(10, rows),
                cwd,
                env: {
                    ...process.env,
                    TERM: 'xterm-256color',
                },
            });
            this.activePty = term;
            term.onData((data) => {
                const win = this.getWindow();
                if (win && !win.isDestroyed()) {
                    win.webContents.send('termix:pty-data', data);
                }
            });
            term.onExit(({ exitCode }) => {
                if (this.activePty === term) {
                    this.activePty = null;
                }
                const win = this.getWindow();
                if (win && !win.isDestroyed()) {
                    win.webContents.send('termix:pty-exit', exitCode);
                }
            });
            return { ok: true, pid: term.pid };
        }
        catch (err) {
            return {
                ok: false,
                error: err instanceof Error ? err.message : String(err),
            };
        }
    }
    write(data) {
        this.activePty?.write(data);
    }
    resize(cols, rows) {
        if (!this.activePty)
            return;
        this.activePty.resize(Math.max(20, cols), Math.max(10, rows));
    }
    kill() {
        if (this.activePty) {
            try {
                this.activePty.kill();
            }
            catch {
                // Ignore already exited PTY
            }
            this.activePty = null;
        }
    }
}
