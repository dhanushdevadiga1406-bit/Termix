import { app, safeStorage } from 'electron'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface TermixSettings {
  fontSize: number
  cursorBlink: boolean
  crtScanlines: boolean
  crtGlow: boolean
  lastDirectory: string
}

export interface AppConnectionRecord {
  appId: string
  provider: string | null
  connected: boolean
  accountLabel: string | null
  accessToken: string | null
  refreshToken: string | null
  expiresAt: string | null
  scopes: string | null
  connectedAt: string | null
  updatedAt: string | null
}

const DEFAULT_SETTINGS: TermixSettings = {
  fontSize: 15,
  cursorBlink: true,
  crtScanlines: true,
  crtGlow: true,
  lastDirectory: 'C:\\User',
}

function encryptSecret(value: string | null): string | null {
  if (!value) return null
  if (safeStorage.isEncryptionAvailable()) {
    return safeStorage.encryptString(value).toString('base64')
  }
  return Buffer.from(value, 'utf8').toString('base64')
}

function decryptSecret(encoded: string | null): string | null {
  if (!encoded) return null
  try {
    const buf = Buffer.from(encoded, 'base64')
    if (safeStorage.isEncryptionAvailable()) {
      return safeStorage.decryptString(buf)
    }
    return buf.toString('utf8')
  } catch {
    return null
  }
}

export class TermixDatabase {
  private readonly db: DatabaseSync

  constructor() {
    const userDataDir = app.getPath('userData')
    mkdirSync(userDataDir, { recursive: true })
    const dbPath = join(userDataDir, 'termix.db')
    this.db = new DatabaseSync(dbPath)
    this.initSchema()
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS directories (
        path TEXT PRIMARY KEY,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_connections (
        app_id TEXT PRIMARY KEY,
        provider TEXT,
        connected INTEGER NOT NULL DEFAULT 0,
        account_label TEXT,
        access_token_enc TEXT,
        refresh_token_enc TEXT,
        expires_at TEXT,
        scopes TEXT,
        connected_at TEXT,
        updated_at TEXT
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `)
  }

  getSettings(): TermixSettings {
    const rows = this.db.prepare('SELECT key, value FROM settings').all() as Array<{
      key: string
      value: string
    }>
    const map = new Map(rows.map((r) => [r.key, r.value]))

    return {
      fontSize: Number(map.get('fontSize') ?? DEFAULT_SETTINGS.fontSize),
      cursorBlink: (map.get('cursorBlink') ?? String(DEFAULT_SETTINGS.cursorBlink)) === 'true',
      crtScanlines: (map.get('crtScanlines') ?? String(DEFAULT_SETTINGS.crtScanlines)) === 'true',
      crtGlow: (map.get('crtGlow') ?? String(DEFAULT_SETTINGS.crtGlow)) === 'true',
      lastDirectory: map.get('lastDirectory') ?? DEFAULT_SETTINGS.lastDirectory,
    }
  }

  updateSettings(partial: Partial<TermixSettings>): TermixSettings {
    const current = this.getSettings()
    const next: TermixSettings = {
      fontSize:
        typeof partial.fontSize === 'number' && partial.fontSize >= 10 && partial.fontSize <= 28
          ? Math.round(partial.fontSize)
          : current.fontSize,
      cursorBlink: typeof partial.cursorBlink === 'boolean' ? partial.cursorBlink : current.cursorBlink,
      crtScanlines: typeof partial.crtScanlines === 'boolean' ? partial.crtScanlines : current.crtScanlines,
      crtGlow: typeof partial.crtGlow === 'boolean' ? partial.crtGlow : current.crtGlow,
      lastDirectory: typeof partial.lastDirectory === 'string' && partial.lastDirectory.length > 0
        ? partial.lastDirectory
        : current.lastDirectory,
    }

    const stmt = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    )
    stmt.run('fontSize', String(next.fontSize))
    stmt.run('cursorBlink', String(next.cursorBlink))
    stmt.run('crtScanlines', String(next.crtScanlines))
    stmt.run('crtGlow', String(next.crtGlow))
    stmt.run('lastDirectory', next.lastDirectory)

    return next
  }

  recordDirectory(virtualPath: string): void {
    this.db
      .prepare('INSERT OR IGNORE INTO directories (path, created_at) VALUES (?, ?)')
      .run(virtualPath, new Date().toISOString())
  }

  removeDirectory(virtualPath: string): void {
    const prefix = virtualPath.endsWith('\\') ? virtualPath : `${virtualPath}\\`
    this.db
      .prepare('DELETE FROM directories WHERE path = ? OR path LIKE ?')
      .run(virtualPath, `${prefix}%`)
  }

  renameDirectory(oldVirtualPath: string, newVirtualPath: string): void {
    const all = this.listDirectories()
    const oldPrefix = `${oldVirtualPath}\\`
    const updateStmt = this.db.prepare('UPDATE directories SET path = ? WHERE path = ?')
    for (const dir of all) {
      if (dir === oldVirtualPath) {
        updateStmt.run(newVirtualPath, dir)
      } else if (dir.startsWith(oldPrefix)) {
        updateStmt.run(`${newVirtualPath}${dir.slice(oldVirtualPath.length)}`, dir)
      }
    }
  }

  listDirectories(): string[] {
    const rows = this.db.prepare('SELECT path FROM directories ORDER BY path ASC').all() as Array<{
      path: string
    }>
    return rows.map((r) => r.path)
  }

  getAppConnection(appId: string): AppConnectionRecord | null {
    const row = this.db
      .prepare('SELECT * FROM app_connections WHERE app_id = ?')
      .get(appId) as
      | {
          app_id: string
          provider: string | null
          connected: number
          account_label: string | null
          access_token_enc: string | null
          refresh_token_enc: string | null
          expires_at: string | null
          scopes: string | null
          connected_at: string | null
          updated_at: string | null
        }
      | undefined

    if (!row) return null

    return {
      appId: row.app_id,
      provider: row.provider,
      connected: row.connected === 1,
      accountLabel: row.account_label,
      accessToken: decryptSecret(row.access_token_enc),
      refreshToken: decryptSecret(row.refresh_token_enc),
      expiresAt: row.expires_at,
      scopes: row.scopes,
      connectedAt: row.connected_at,
      updatedAt: row.updated_at,
    }
  }

  saveAppConnection(record: {
    appId: string
    provider: string | null
    connected: boolean
    accountLabel: string | null
    accessToken?: string | null
    refreshToken?: string | null
    expiresAt?: string | null
    scopes?: string | null
  }): void {
    const now = new Date().toISOString()
    this.db
      .prepare(
        `INSERT INTO app_connections (
          app_id, provider, connected, account_label,
          access_token_enc, refresh_token_enc, expires_at, scopes,
          connected_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(app_id) DO UPDATE SET
          provider = excluded.provider,
          connected = excluded.connected,
          account_label = excluded.account_label,
          access_token_enc = COALESCE(excluded.access_token_enc, app_connections.access_token_enc),
          refresh_token_enc = COALESCE(excluded.refresh_token_enc, app_connections.refresh_token_enc),
          expires_at = COALESCE(excluded.expires_at, app_connections.expires_at),
          scopes = COALESCE(excluded.scopes, app_connections.scopes),
          connected_at = COALESCE(app_connections.connected_at, excluded.connected_at),
          updated_at = excluded.updated_at`,
      )
      .run(
        record.appId,
        record.provider,
        record.connected ? 1 : 0,
        record.accountLabel,
        encryptSecret(record.accessToken ?? null),
        encryptSecret(record.refreshToken ?? null),
        record.expiresAt ?? null,
        record.scopes ?? null,
        record.connected ? now : null,
        now,
      )
  }

  disconnectApp(appId: string): void {
    this.db.prepare('DELETE FROM app_connections WHERE app_id = ?').run(appId)
  }

  close(): void {
    this.db.close()
  }
}
