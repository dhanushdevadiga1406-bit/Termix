# TERMIX

**TERMIX** is a command-line-based personal desktop environment built with Electron, React, TypeScript, Vite, `xterm.js`, `node-pty`, SQLite, and OAuth 2.0. It provides a full-screen vintage CRT terminal interface where users can manage directories and launch external applications directly from the command line.

## Screenshots

### 1. TERMIX Terminal
![TERMIX Terminal](docs/images/termix-terminal.jpg)

### 2. Google (`/google`)
![Google](docs/images/google.jpg)

### 3. Google Maps (`/googlemap`)
![Google Maps](docs/images/google-maps.jpg)

### 4. ChatGPT (`/chatgpt`)
![ChatGPT](docs/images/chatgpt.png)

## Features

- **CRT Terminal Engine**: Full-screen `#000000` background, bright green `#00ff41` monospace text, blinking green block cursor, scanlines, and phosphor glow.
- **Filesystem Management**: `mkdir`, `cd`, `dir`, `cls`, `echo` (`>` / `>>`), `type`, `del`, `rmdir`, `ren`, `copy`, `move`, `settings`, `help`, and `exit` restricted to the authorized `C:\User` root.
- **Real Terminal Execution**: External OS commands run via `node-pty`.
- **Application Integration**: `/google`, `/gmail`, `/chatgpt`, `/googlemap`, `/youtube`, `/github`, `/apps`, `/auth`, and `/disconnect`.
- **Authentication & Persistence**: OAuth 2.0 PKCE / isolated persistent sessions and SQLite storage (`node:sqlite` + Electron `safeStorage`) for directories, connected apps, and terminal preferences.

## Running TERMIX

```powershell
npm install
npm run electron:dev
```

To build for production:

```powershell
npm run build
```
