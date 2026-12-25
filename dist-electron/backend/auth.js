import { BrowserWindow, session, shell } from 'electron';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { findAppByCommand, TERMIX_APPS, validateAppUrl } from './apps.js';
const OAUTH_PROVIDERS = {
    google: {
        authUrl: 'https://accounts.google.com/o/oauth2/v2/auth',
        tokenUrl: 'https://oauth2.googleapis.com/token',
        scopes: ['openid', 'email', 'profile'],
        userInfoUrl: 'https://www.googleapis.com/oauth2/v3/userinfo',
        envClientIdKey: 'TERMIX_GOOGLE_CLIENT_ID',
        envClientSecretKey: 'TERMIX_GOOGLE_CLIENT_SECRET',
    },
    github: {
        authUrl: 'https://github.com/login/oauth/authorize',
        tokenUrl: 'https://github.com/login/oauth/access_token',
        scopes: ['read:user', 'user:email'],
        userInfoUrl: 'https://api.github.com/user',
        envClientIdKey: 'TERMIX_GITHUB_CLIENT_ID',
        envClientSecretKey: 'TERMIX_GITHUB_CLIENT_SECRET',
    },
};
function base64UrlEncode(buffer) {
    return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function createPkcePair() {
    const verifier = base64UrlEncode(randomBytes(32));
    const challenge = base64UrlEncode(createHash('sha256').update(verifier).digest());
    return { verifier, challenge };
}
export class AuthAndAppManager {
    db;
    getMainWindow;
    openAppWindows = new Map();
    oauthClientIds = new Map();
    constructor(db, getMainWindow) {
        this.db = db;
        this.getMainWindow = getMainWindow;
    }
    emitAuthStatus(appId, status, message) {
        const win = this.getMainWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send('termix:auth-status', { appId, status, message });
        }
    }
    setOAuthClientId(provider, clientId) {
        const normalized = provider.toLowerCase();
        if (normalized !== 'google' && normalized !== 'github') {
            return 'Supported OAuth 2.0 providers: google, github.';
        }
        this.oauthClientIds.set(normalized, clientId.trim());
        return `OAuth 2.0 Client ID configured for ${normalized}.`;
    }
    getClientId(provider) {
        const configured = this.oauthClientIds.get(provider);
        if (configured)
            return configured;
        const envVal = process.env[OAUTH_PROVIDERS[provider].envClientIdKey];
        return envVal && envVal.trim().length > 0 ? envVal.trim() : null;
    }
    getAppsStatus() {
        return TERMIX_APPS.map((appDef) => {
            const conn = this.db.getAppConnection(appDef.id);
            const isExpired = conn?.expiresAt ? Date.now() >= Date.parse(conn.expiresAt) : false;
            return {
                id: appDef.id,
                command: appDef.command,
                name: appDef.name,
                url: appDef.url,
                requiresAuth: appDef.requiresAuth,
                provider: appDef.provider === 'session' ? 'openai' : appDef.provider,
                connected: Boolean(conn?.connected && !isExpired),
                accountLabel: conn?.accountLabel ?? null,
                connectedAt: conn?.connectedAt ?? null,
            };
        });
    }
    async handleCommand(rawLine) {
        const trimmed = rawLine.trim();
        if (!trimmed.startsWith('/')) {
            return { handled: false, output: '' };
        }
        const parts = trimmed.split(/\s+/);
        const cmd = parts[0].toLowerCase();
        const args = parts.slice(1);
        if (cmd === '/help') {
            return {
                handled: true,
                output: [
                    'TERMIX APPLICATION COMMANDS:',
                    '  /google              Launch Google',
                    '  /gmail               Launch Gmail (checks Google account auth)',
                    '  /chatgpt             Launch ChatGPT (checks session auth)',
                    '  /googlemap           Launch Google Maps',
                    '  /youtube             Launch YouTube',
                    '  /github              Launch GitHub (checks GitHub OAuth / session)',
                    '  /apps                Show all apps and connection status',
                    '  /auth <app>          Connect/authenticate an app account',
                    '  /disconnect <app>    Disconnect and clear saved session',
                    '  /oauth <prov> <cid>  Set OAuth 2.0 Client ID (google | github)',
                ].join('\n'),
            };
        }
        if (cmd === '/apps') {
            const statuses = this.getAppsStatus();
            const lines = ['TERMIX APPLICATIONS:', ''];
            for (const s of statuses) {
                const state = s.connected
                    ? `CONNECTED (${s.accountLabel ?? 'Session Active'})`
                    : s.requiresAuth
                        ? 'NOT CONNECTED (Auth required on first launch)'
                        : 'READY';
                lines.push(`  ${s.command.padEnd(12, ' ')} ${s.name.padEnd(14, ' ')} ${state}`);
            }
            return { handled: true, output: lines.join('\n') };
        }
        if (cmd === '/oauth') {
            if (args.length < 2) {
                return { handled: true, output: 'Usage: /oauth <google|github> <client_id>' };
            }
            return { handled: true, output: this.setOAuthClientId(args[0], args[1]) };
        }
        if (cmd === '/disconnect') {
            if (args.length === 0) {
                return { handled: true, output: 'Usage: /disconnect <app>' };
            }
            const result = await this.disconnectApp(args[0]);
            return { handled: true, output: result.message };
        }
        if (cmd === '/auth' || cmd === '/connect') {
            if (args.length === 0) {
                return { handled: true, output: 'Usage: /auth <app>' };
            }
            const appDef = findAppByCommand(args[0]);
            if (!appDef) {
                return { handled: true, output: `Unknown application "${args[0]}". Type /apps to list applications.` };
            }
            return { handled: true, output: await this.authenticateAndLaunch(appDef, true) };
        }
        const appDef = findAppByCommand(cmd);
        if (!appDef) {
            return {
                handled: true,
                output: `Unknown application command "${cmd}". Type /apps or /help for available commands.`,
            };
        }
        return { handled: true, output: await this.authenticateAndLaunch(appDef, false) };
    }
    async disconnectApp(appName) {
        const appDef = findAppByCommand(appName);
        if (!appDef) {
            return { ok: false, message: `Unknown application "${appName}".` };
        }
        const existingWin = this.openAppWindows.get(appDef.id);
        if (existingWin && !existingWin.isDestroyed()) {
            existingWin.close();
        }
        this.openAppWindows.delete(appDef.id);
        const partition = `persist:termix-${appDef.id}`;
        const ses = session.fromPartition(partition);
        await ses.clearStorageData();
        await ses.clearCache();
        this.db.disconnectApp(appDef.id);
        return {
            ok: true,
            message: `Disconnected ${appDef.name}. Saved session and credentials cleared.`,
        };
    }
    async authenticateAndLaunch(appDef, forceAuth) {
        const validatedUrl = validateAppUrl(appDef.url);
        if (!validatedUrl) {
            return `Security block: invalid or untrusted URL for ${appDef.name}.`;
        }
        const conn = this.db.getAppConnection(appDef.id);
        const isExpired = conn?.expiresAt ? Date.now() >= Date.parse(conn.expiresAt) : false;
        const isConnected = Boolean(conn?.connected && !isExpired);
        if (!forceAuth && (!appDef.requiresAuth || isConnected)) {
            this.launchAppWindow(appDef, validatedUrl.toString());
            const label = conn?.accountLabel ? ` (${conn.accountLabel})` : '';
            return `Launching ${appDef.name}${label}...`;
        }
        // First-time access or explicit /auth: initiate official authentication
        if (appDef.provider === 'google' || appDef.provider === 'github') {
            const clientId = this.getClientId(appDef.provider);
            if (clientId) {
                void this.startOAuthPkceFlow(appDef, appDef.provider, clientId);
                return `Initiating official OAuth 2.0 authentication for ${appDef.name} in your browser...`;
            }
        }
        // Fallback to official isolated Electron session login window (no raw passwords stored)
        this.launchAuthSessionWindow(appDef, validatedUrl.toString());
        return `First-time access to ${appDef.name}: please sign in via the official ${appDef.name} window. Session will be preserved.`;
    }
    launchAppWindow(appDef, targetUrl) {
        const existing = this.openAppWindows.get(appDef.id);
        if (existing && !existing.isDestroyed()) {
            existing.focus();
            return;
        }
        const win = new BrowserWindow({
            width: 1200,
            height: 820,
            title: `TERMIX — ${appDef.name}`,
            backgroundColor: '#000000',
            autoHideMenuBar: true,
            webPreferences: {
                partition: `persist:termix-${appDef.id}`,
                contextIsolation: true,
                nodeIntegration: false,
                sandbox: true,
            },
        });
        win.webContents.setWindowOpenHandler(({ url }) => {
            if (validateAppUrl(url)) {
                return { action: 'allow' };
            }
            return { action: 'deny' };
        });
        win.on('closed', () => {
            this.openAppWindows.delete(appDef.id);
        });
        this.openAppWindows.set(appDef.id, win);
        void win.loadURL(targetUrl);
    }
    launchAuthSessionWindow(appDef, targetUrl) {
        this.launchAppWindow(appDef, targetUrl);
        // Record session-backed connection once the user completes official sign-in in the isolated window
        const win = this.openAppWindows.get(appDef.id);
        if (!win)
            return;
        const checkSession = async () => {
            if (win.isDestroyed())
                return;
            const ses = session.fromPartition(`persist:termix-${appDef.id}`);
            const cookies = await ses.cookies.get({});
            if (cookies.length > 0) {
                this.db.saveAppConnection({
                    appId: appDef.id,
                    provider: appDef.provider,
                    connected: true,
                    accountLabel: 'Official Web Session',
                });
            }
        };
        win.webContents.on('did-finish-load', () => {
            void checkSession();
        });
    }
    async startOAuthPkceFlow(appDef, provider, clientId) {
        const cfg = OAUTH_PROVIDERS[provider];
        const { verifier, challenge } = createPkcePair();
        const state = base64UrlEncode(randomBytes(16));
        const server = createServer();
        try {
            await new Promise((resolve, reject) => {
                server.once('error', reject);
                server.listen(0, '127.0.0.1', () => resolve());
            });
            const addr = server.address();
            if (!addr || typeof addr === 'string') {
                throw new Error('Failed to bind local OAuth callback port.');
            }
            const redirectUri = `http://127.0.0.1:${addr.port}/callback`;
            const authUrl = new URL(cfg.authUrl);
            authUrl.searchParams.set('client_id', clientId);
            authUrl.searchParams.set('redirect_uri', redirectUri);
            authUrl.searchParams.set('response_type', 'code');
            authUrl.searchParams.set('scope', cfg.scopes.join(' '));
            authUrl.searchParams.set('state', state);
            authUrl.searchParams.set('code_challenge', challenge);
            authUrl.searchParams.set('code_challenge_method', 'S256');
            const codePromise = new Promise((resolve, reject) => {
                const timeout = setTimeout(() => {
                    reject(new Error('OAuth 2.0 login timed out after 120 seconds.'));
                }, 120_000);
                server.on('request', (req, res) => {
                    if (!req.url)
                        return;
                    const reqUrl = new URL(req.url, redirectUri);
                    if (reqUrl.pathname !== '/callback') {
                        res.writeHead(404);
                        res.end('Not found');
                        return;
                    }
                    const returnedState = reqUrl.searchParams.get('state');
                    const code = reqUrl.searchParams.get('code');
                    const error = reqUrl.searchParams.get('error');
                    if (error || !code || returnedState !== state) {
                        clearTimeout(timeout);
                        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
                        res.end('<h2>TERMIX Authentication Failed</h2><p>You may close this window.</p>');
                        reject(new Error(error ? `OAuth error: ${error}` : 'Invalid OAuth callback state or code.'));
                        return;
                    }
                    clearTimeout(timeout);
                    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
                    res.end('<h2>TERMIX Authentication Complete</h2><p>You may close this window and return to TERMIX.</p>');
                    resolve(code);
                });
            });
            await shell.openExternal(authUrl.toString());
            const code = await codePromise;
            const tokenBody = new URLSearchParams({
                client_id: clientId,
                code,
                redirect_uri: redirectUri,
                grant_type: 'authorization_code',
                code_verifier: verifier,
            });
            const clientSecret = process.env[cfg.envClientSecretKey];
            if (clientSecret) {
                tokenBody.set('client_secret', clientSecret);
            }
            const tokenRes = await fetch(cfg.tokenUrl, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Accept: 'application/json',
                },
                body: tokenBody.toString(),
            });
            if (!tokenRes.ok) {
                throw new Error(`Token exchange failed with HTTP ${tokenRes.status}.`);
            }
            const tokenJson = (await tokenRes.json());
            if (!tokenJson.access_token) {
                throw new Error('OAuth server did not return an access_token.');
            }
            let accountLabel = `${provider} user`;
            try {
                const userRes = await fetch(cfg.userInfoUrl, {
                    headers: {
                        Authorization: `Bearer ${tokenJson.access_token}`,
                        Accept: 'application/json',
                        'User-Agent': 'TERMIX-Desktop',
                    },
                });
                if (userRes.ok) {
                    const userJson = (await userRes.json());
                    accountLabel = userJson.email ?? userJson.login ?? userJson.name ?? accountLabel;
                }
            }
            catch {
                // Non-fatal if userinfo fails
            }
            const expiresAt = tokenJson.expires_in
                ? new Date(Date.now() + tokenJson.expires_in * 1000).toISOString()
                : null;
            this.db.saveAppConnection({
                appId: appDef.id,
                provider,
                connected: true,
                accountLabel,
                accessToken: tokenJson.access_token,
                refreshToken: tokenJson.refresh_token ?? null,
                expiresAt,
                scopes: tokenJson.scope ?? cfg.scopes.join(' '),
            });
            this.emitAuthStatus(appDef.id, 'connected', `Authenticated as ${accountLabel}. Launching ${appDef.name}...`);
            const validated = validateAppUrl(appDef.url);
            if (validated) {
                this.launchAppWindow(appDef, validated.toString());
            }
        }
        catch (err) {
            this.emitAuthStatus(appDef.id, 'error', `Authentication failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        finally {
            server.close();
        }
    }
}
