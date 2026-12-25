import { app } from 'electron';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
const VIRTUAL_ROOT = 'C:\\User';
function tokenizeArgs(input) {
    const tokens = [];
    let current = '';
    let inQuotes = false;
    let quoteChar = '';
    for (let i = 0; i < input.length; i += 1) {
        const ch = input[i];
        if (inQuotes) {
            if (ch === quoteChar) {
                inQuotes = false;
            }
            else {
                current += ch;
            }
        }
        else if (ch === '"' || ch === "'") {
            inQuotes = true;
            quoteChar = ch;
        }
        else if (/\s/.test(ch)) {
            if (current.length > 0) {
                tokens.push(current);
                current = '';
            }
        }
        else {
            current += ch;
        }
    }
    if (current.length > 0) {
        tokens.push(current);
    }
    return tokens;
}
function formatDosDate(date) {
    const pad = (n) => String(n).padStart(2, '0');
    const month = pad(date.getMonth() + 1);
    const day = pad(date.getDate());
    const year = date.getFullYear();
    const hours = pad(date.getHours());
    const mins = pad(date.getMinutes());
    return `${year}-${month}-${day}  ${hours}:${mins}`;
}
export class TermixFilesystem {
    rootRealPath;
    db;
    currentRealPath;
    constructor(db) {
        this.db = db;
        this.rootRealPath = resolve(join(app.getPath('userData'), 'termix-fs', 'User'));
        mkdirSync(this.rootRealPath, { recursive: true });
        this.db.recordDirectory(VIRTUAL_ROOT);
        // Restore persisted user directories
        for (const virtualDir of this.db.listDirectories()) {
            const resolved = this.resolveVirtualToReal(virtualDir);
            if (resolved) {
                mkdirSync(resolved, { recursive: true });
            }
        }
        // Restore last working directory
        const settings = this.db.getSettings();
        const restored = this.resolveVirtualToReal(settings.lastDirectory);
        if (restored && existsSync(restored) && statSync(restored).isDirectory()) {
            this.currentRealPath = restored;
        }
        else {
            this.currentRealPath = this.rootRealPath;
            this.db.updateSettings({ lastDirectory: VIRTUAL_ROOT });
        }
    }
    getRealCwd() {
        return this.currentRealPath;
    }
    getVirtualCwd() {
        return this.realToVirtual(this.currentRealPath);
    }
    getPrompt() {
        return `${this.getVirtualCwd()}> `;
    }
    realToVirtual(realPath) {
        const rel = relative(this.rootRealPath, realPath);
        if (!rel || rel === '.') {
            return VIRTUAL_ROOT;
        }
        return `${VIRTUAL_ROOT}\\${rel.split(sep).join('\\')}`;
    }
    resolveVirtualToReal(inputPath) {
        const normalized = inputPath.trim().replace(/\//g, '\\');
        if (normalized.toLowerCase() === 'c:\\user' ||
            normalized.toLowerCase() === 'c:\\user\\' ||
            normalized === '\\') {
            return this.rootRealPath;
        }
        if (/^c:\\user\\/i.test(normalized)) {
            const sub = normalized.slice('C:\\User\\'.length);
            return this.resolveRelativeFrom(this.rootRealPath, sub);
        }
        return null;
    }
    resolveRelativeFrom(baseDir, target) {
        const cleaned = target.trim().replace(/\//g, '\\');
        if (!cleaned || cleaned === '.')
            return baseDir;
        if (cleaned === '\\')
            return this.rootRealPath;
        // Reject drive letters other than C:\User
        if (/^[a-zA-Z]:/.test(cleaned)) {
            return this.resolveVirtualToReal(cleaned);
        }
        const segments = cleaned.split('\\').filter((s) => s.length > 0);
        const candidate = resolve(baseDir, ...segments);
        if (candidate !== this.rootRealPath && !candidate.startsWith(this.rootRealPath + sep)) {
            return null;
        }
        return candidate;
    }
    resolveSafePath(target) {
        const trimmed = target.trim();
        if (!trimmed)
            return this.currentRealPath;
        if (/^[a-zA-Z]:/.test(trimmed) || trimmed.startsWith('\\') || trimmed.startsWith('/')) {
            return this.resolveVirtualToReal(trimmed);
        }
        return this.resolveRelativeFrom(this.currentRealPath, trimmed);
    }
    execute(rawLine) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
            return { handled: true, output: '', cwd: this.getVirtualCwd(), prompt: this.getPrompt() };
        }
        // Handle `cd..` and `cd\` shorthand
        if (/^cd\.\.$/i.test(trimmed)) {
            return this.cmdCd(['..']);
        }
        if (/^cd\\$/i.test(trimmed)) {
            return this.cmdCd(['\\']);
        }
        // Handle echo redirection: echo text > file or echo text >> file
        const echoRedirect = /^echo\s+([\s\S]*?)\s*(>>|>)\s*(.+)$/i.exec(trimmed);
        if (echoRedirect) {
            const [, text, op, targetFile] = echoRedirect;
            return this.cmdEchoRedirect(text, op === '>>', targetFile.trim().replace(/^["']|["']$/g, ''));
        }
        const tokens = tokenizeArgs(trimmed);
        if (tokens.length === 0) {
            return { handled: true, output: '', cwd: this.getVirtualCwd(), prompt: this.getPrompt() };
        }
        const cmd = tokens[0].toLowerCase();
        const args = tokens.slice(1);
        switch (cmd) {
            case 'mkdir':
            case 'md':
                return this.cmdMkdir(args);
            case 'cd':
            case 'chdir':
                return this.cmdCd(args);
            case 'dir':
            case 'ls':
                return this.cmdDir(args);
            case 'cls':
            case 'clear':
                return { handled: true, clear: true, cwd: this.getVirtualCwd(), prompt: this.getPrompt() };
            case 'echo':
                return this.cmdEcho(trimmed);
            case 'type':
            case 'cat':
                return this.cmdType(args);
            case 'del':
            case 'erase':
                return this.cmdDel(args);
            case 'rmdir':
            case 'rd':
                return this.cmdRmdir(args);
            case 'ren':
            case 'rename':
                return this.cmdRen(args);
            case 'copy':
            case 'cp':
                return this.cmdCopy(args);
            case 'move':
            case 'mv':
                return this.cmdMove(args);
            case 'help':
                return this.cmdHelp();
            case 'exit':
            case 'quit':
                return { handled: true, exit: true };
            case 'settings':
                return this.cmdSettings(args);
            default:
                return null;
        }
    }
    ok(output = '', extra) {
        return {
            handled: true,
            output,
            cwd: this.getVirtualCwd(),
            prompt: this.getPrompt(),
            ...extra,
        };
    }
    cmdMkdir(args) {
        if (args.length === 0) {
            return this.ok('The syntax of the command is incorrect.\nUsage: MKDIR <directory>');
        }
        const messages = [];
        for (const arg of args) {
            const target = this.resolveSafePath(arg);
            if (!target) {
                messages.push(`Access denied: "${arg}" is outside authorized C:\\User root.`);
                continue;
            }
            if (existsSync(target)) {
                messages.push(`A subdirectory or file ${this.realToVirtual(target)} already exists.`);
                continue;
            }
            mkdirSync(target, { recursive: true });
            this.db.recordDirectory(this.realToVirtual(target));
        }
        return this.ok(messages.join('\n'));
    }
    cmdCd(args) {
        if (args.length === 0) {
            return this.ok(this.getVirtualCwd());
        }
        const target = this.resolveSafePath(args.join(' '));
        if (!target) {
            return this.ok('Access denied: cannot navigate outside C:\\User.');
        }
        if (!existsSync(target)) {
            return this.ok('The system cannot find the path specified.');
        }
        if (!statSync(target).isDirectory()) {
            return this.ok('The directory name is invalid.');
        }
        this.currentRealPath = target;
        const virtual = this.getVirtualCwd();
        this.db.updateSettings({ lastDirectory: virtual });
        return this.ok('', { cwd: virtual, prompt: this.getPrompt() });
    }
    cmdDir(args) {
        const target = args.length > 0 ? this.resolveSafePath(args[0]) : this.currentRealPath;
        if (!target) {
            return this.ok('Access denied: path is outside C:\\User.');
        }
        if (!existsSync(target)) {
            return this.ok('File Not Found');
        }
        const stat = statSync(target);
        if (!stat.isDirectory()) {
            return this.ok(`${formatDosDate(stat.mtime)}    ${String(stat.size).padStart(14, ' ')} ${args[0]}`);
        }
        const entries = readdirSync(target, { withFileTypes: true }).sort((a, b) => {
            if (a.isDirectory() !== b.isDirectory())
                return a.isDirectory() ? -1 : 1;
            return a.name.localeCompare(b.name);
        });
        const lines = [
            ` Volume in drive C is TERMIX`,
            ` Directory of ${this.realToVirtual(target)}`,
            '',
        ];
        let fileCount = 0;
        let dirCount = 0;
        let totalBytes = 0;
        for (const entry of entries) {
            const full = join(target, entry.name);
            const entryStat = statSync(full);
            const dateStr = formatDosDate(entryStat.mtime);
            if (entry.isDirectory()) {
                dirCount += 1;
                lines.push(`${dateStr}    <DIR>          ${entry.name}`);
            }
            else {
                fileCount += 1;
                totalBytes += entryStat.size;
                lines.push(`${dateStr}    ${String(entryStat.size).padStart(14, ' ')} ${entry.name}`);
            }
        }
        lines.push(`               ${fileCount} File(s)    ${totalBytes.toLocaleString()} bytes`);
        lines.push(`               ${dirCount} Dir(s)`);
        return this.ok(lines.join('\n'));
    }
    cmdEcho(rawLine) {
        const match = /^echo(?:\s+([\s\S]*))?$/i.exec(rawLine.trim());
        const text = match?.[1] ?? '';
        if (!text) {
            return this.ok('ECHO is on.');
        }
        return this.ok(text);
    }
    cmdEchoRedirect(text, append, targetArg) {
        const target = this.resolveSafePath(targetArg);
        if (!target) {
            return this.ok('Access denied: cannot write outside C:\\User.');
        }
        mkdirSync(dirname(target), { recursive: true });
        if (append) {
            appendFileSync(target, `${text}\n`, 'utf8');
        }
        else {
            writeFileSync(target, `${text}\n`, 'utf8');
        }
        return this.ok('');
    }
    cmdType(args) {
        if (args.length === 0) {
            return this.ok('The syntax of the command is incorrect.\nUsage: TYPE <filename>');
        }
        const target = this.resolveSafePath(args[0]);
        if (!target) {
            return this.ok('Access denied: path is outside C:\\User.');
        }
        if (!existsSync(target)) {
            return this.ok('The system cannot find the file specified.');
        }
        if (statSync(target).isDirectory()) {
            return this.ok('Access is denied. Target is a directory.');
        }
        const content = readFileSync(target, 'utf8');
        return this.ok(content);
    }
    cmdDel(args) {
        if (args.length === 0) {
            return this.ok('The syntax of the command is incorrect.\nUsage: DEL <filename>');
        }
        const messages = [];
        for (const arg of args) {
            const target = this.resolveSafePath(arg);
            if (!target) {
                messages.push(`Access denied: "${arg}" is outside C:\\User.`);
                continue;
            }
            if (!existsSync(target)) {
                messages.push(`Could Not Find ${this.realToVirtual(target)}`);
                continue;
            }
            if (statSync(target).isDirectory()) {
                messages.push(`"${arg}" is a directory. Use RMDIR to remove directories.`);
                continue;
            }
            unlinkSync(target);
        }
        return this.ok(messages.join('\n'));
    }
    cmdRmdir(args) {
        if (args.length === 0) {
            return this.ok('The syntax of the command is incorrect.\nUsage: RMDIR [/S] <directory>');
        }
        let recursive = false;
        const targets = [];
        for (const arg of args) {
            if (arg.toLowerCase() === '/s' || arg.toLowerCase() === '/q') {
                recursive = true;
            }
            else {
                targets.push(arg);
            }
        }
        if (targets.length === 0) {
            return this.ok('The syntax of the command is incorrect.');
        }
        const messages = [];
        for (const arg of targets) {
            const target = this.resolveSafePath(arg);
            if (!target || target === this.rootRealPath) {
                messages.push('Access denied: cannot remove C:\\User root or path outside C:\\User.');
                continue;
            }
            if (!existsSync(target)) {
                messages.push('The system cannot find the file specified.');
                continue;
            }
            if (!statSync(target).isDirectory()) {
                messages.push('The directory name is invalid.');
                continue;
            }
            if (this.currentRealPath === target || this.currentRealPath.startsWith(target + sep)) {
                messages.push('The process cannot access the file because it is being used by the current directory.');
                continue;
            }
            const children = readdirSync(target);
            if (children.length > 0 && !recursive) {
                messages.push('The directory is not empty. Use RMDIR /S <directory> to remove recursively.');
                continue;
            }
            rmSync(target, { recursive, force: recursive });
            this.db.removeDirectory(this.realToVirtual(target));
        }
        return this.ok(messages.join('\n'));
    }
    cmdRen(args) {
        if (args.length < 2) {
            return this.ok('The syntax of the command is incorrect.\nUsage: REN <source> <newname>');
        }
        const src = this.resolveSafePath(args[0]);
        if (!src) {
            return this.ok('Access denied: source is outside C:\\User.');
        }
        if (!existsSync(src)) {
            return this.ok('The system cannot find the file specified.');
        }
        const dst = args[1].includes('\\') || args[1].includes('/')
            ? this.resolveSafePath(args[1])
            : this.resolveRelativeFrom(dirname(src), args[1]);
        if (!dst || src === this.rootRealPath) {
            return this.ok('Access denied: target is outside C:\\User.');
        }
        if (existsSync(dst)) {
            return this.ok('A duplicate file name exists, or the file cannot be found.');
        }
        const isDir = statSync(src).isDirectory();
        renameSync(src, dst);
        if (isDir) {
            this.db.renameDirectory(this.realToVirtual(src), this.realToVirtual(dst));
        }
        return this.ok('');
    }
    cmdCopy(args) {
        if (args.length < 2) {
            return this.ok('The syntax of the command is incorrect.\nUsage: COPY <source> <destination>');
        }
        const src = this.resolveSafePath(args[0]);
        let dst = this.resolveSafePath(args[1]);
        if (!src || !dst) {
            return this.ok('Access denied: paths must remain inside C:\\User.');
        }
        if (!existsSync(src) || statSync(src).isDirectory()) {
            return this.ok('The system cannot find the file specified.');
        }
        if (existsSync(dst) && statSync(dst).isDirectory()) {
            const name = src.split(sep).pop() ?? 'copy';
            dst = join(dst, name);
        }
        mkdirSync(dirname(dst), { recursive: true });
        copyFileSync(src, dst);
        return this.ok('        1 file(s) copied.');
    }
    cmdMove(args) {
        if (args.length < 2) {
            return this.ok('The syntax of the command is incorrect.\nUsage: MOVE <source> <destination>');
        }
        const src = this.resolveSafePath(args[0]);
        let dst = this.resolveSafePath(args[1]);
        if (!src || !dst || src === this.rootRealPath) {
            return this.ok('Access denied: paths must remain inside C:\\User.');
        }
        if (!existsSync(src)) {
            return this.ok('The system cannot find the file specified.');
        }
        if (existsSync(dst) && statSync(dst).isDirectory()) {
            const name = src.split(sep).pop() ?? 'moved';
            dst = join(dst, name);
        }
        const isDir = statSync(src).isDirectory();
        mkdirSync(dirname(dst), { recursive: true });
        renameSync(src, dst);
        if (isDir) {
            this.db.renameDirectory(this.realToVirtual(src), this.realToVirtual(dst));
        }
        return this.ok('        1 item(s) moved.');
    }
    cmdSettings(args) {
        const current = this.db.getSettings();
        if (args.length === 0) {
            return this.ok([
                'TERMIX TERMINAL SETTINGS:',
                `  fontSize     : ${current.fontSize}`,
                `  cursorBlink  : ${current.cursorBlink ? 'on' : 'off'}`,
                `  crtScanlines : ${current.crtScanlines ? 'on' : 'off'}`,
                `  crtGlow      : ${current.crtGlow ? 'on' : 'off'}`,
                `  lastDirectory: ${current.lastDirectory}`,
                '',
                'Usage: SETTINGS font <10-28> | blink <on|off> | scanlines <on|off> | glow <on|off>',
            ].join('\n'));
        }
        const key = args[0].toLowerCase();
        const val = (args[1] ?? '').toLowerCase();
        let updated = current;
        if (key === 'font' || key === 'fontsize') {
            const size = Number(val);
            if (!Number.isFinite(size) || size < 10 || size > 28) {
                return this.ok('Invalid font size. Choose a number between 10 and 28.');
            }
            updated = this.db.updateSettings({ fontSize: size });
        }
        else if (key === 'blink') {
            updated = this.db.updateSettings({ cursorBlink: val === 'on' || val === 'true' });
        }
        else if (key === 'scanlines') {
            updated = this.db.updateSettings({ crtScanlines: val === 'on' || val === 'true' });
        }
        else if (key === 'glow') {
            updated = this.db.updateSettings({ crtGlow: val === 'on' || val === 'true' });
        }
        else {
            return this.ok('Unknown setting. Use: font, blink, scanlines, glow.');
        }
        return this.ok('Settings updated and saved.', { settings: updated });
    }
    cmdHelp() {
        return this.ok([
            'TERMIX COMMAND REFERENCE',
            '',
            'FILESYSTEM & SHELL COMMANDS:',
            '  MKDIR <dir>            Create a directory',
            '  CD [dir]               Display or change current directory (C:\\User)',
            '  DIR [dir]              List files and subdirectories',
            '  CLS                    Clear the terminal screen',
            '  ECHO <text> [> file]   Display message or write/append (>>) to file',
            '  TYPE <file>            Display the contents of a text file',
            '  DEL <file>             Delete one or more files',
            '  RMDIR [/S] <dir>       Remove a directory (/S removes recursively)',
            '  REN <old> <new>        Rename a file or directory',
            '  COPY <src> <dst>       Copy a file',
            '  MOVE <src> <dst>       Move a file or directory',
            '  SETTINGS               View or update CRT terminal settings',
            '  HELP                   Show this help message',
            '  EXIT                   Close TERMIX',
            '',
            'APPLICATION COMMANDS:',
            '  /google                Open Google',
            '  /gmail                 Open Gmail (OAuth 2.0 / Google account)',
            '  /chatgpt               Open ChatGPT',
            '  /googlemap             Open Google Maps',
            '  /youtube               Open YouTube',
            '  /github                Open GitHub (OAuth 2.0 / GitHub account)',
            '  /apps                  List applications and connection status',
            '  /disconnect <app>      Disconnect an authenticated application',
            '  /oauth <app> <cid>     Configure OAuth 2.0 Client ID for google/github',
            '',
            'EXTERNAL COMMANDS:',
            '  Any other command runs in the real Windows PTY shell (node-pty).',
        ].join('\n'));
    }
}
