// ============================================================
// Blade X — Robrun Manager · Turso persistence layer
// ============================================================
// Adds ONLY independent tables prefixed with `robrun_`.
// No existing table is altered or deleted.
// ============================================================
import { dbClient } from '../database.js';
import { config } from '../config.js';
import {
  DEFAULT_EMOJIS,
  DEFAULT_TEXTS,
  ROBRUN_DURATION_MS,
  type RobrunParticipant,
  type RobrunSession,
  type RobrunSessionStatus,
  type RobrunSettings,
  type RobrunSettingsPatch,
} from './types.js';

function nowMs(): number {
  return Date.now();
}

function parseJsonObject(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === 'string') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

function mergeDefaults(current: Record<string, string>, defaults: Record<string, string>): Record<string, string> {
  return { ...defaults, ...current };
}

function mapSession(row: Record<string, unknown>): RobrunSession {
  return {
    id: Number(row.id),
    guild_id: String(row.guild_id ?? ''),
    server_code: String(row.server_code ?? ''),
    status: String(row.status ?? 'active') as RobrunSessionStatus,
    started_at: Number(row.started_at ?? 0),
    expires_at: Number(row.expires_at ?? 0),
    duration_ms: row.duration_ms != null
      ? Number(row.duration_ms)
      : Math.max(0, Number(row.expires_at ?? 0) - Number(row.started_at ?? 0)),
    ended_at: row.ended_at != null ? Number(row.ended_at) : null,
    end_reason: row.end_reason != null ? String(row.end_reason) : null,
    panel_channel_id: row.panel_channel_id != null ? String(row.panel_channel_id) : null,
    panel_message_id: row.panel_message_id != null ? String(row.panel_message_id) : null,
    created_by: row.created_by != null ? String(row.created_by) : null,
    created_at: Number(row.created_at ?? 0),
    participant_count: row.participant_count != null ? Number(row.participant_count) : undefined,
  };
}

function mapParticipant(row: Record<string, unknown>): RobrunParticipant {
  return {
    id: row.id != null ? Number(row.id) : undefined,
    session_id: Number(row.session_id ?? 0),
    guild_id: String(row.guild_id ?? ''),
    user_id: String(row.user_id ?? ''),
    username: row.username != null ? String(row.username) : null,
    display_name: row.display_name != null ? String(row.display_name) : null,
    avatar_url: row.avatar_url != null ? String(row.avatar_url) : null,
    joined_at: Number(row.joined_at ?? 0),
    added_by: row.added_by != null ? String(row.added_by) : null,
    registration_source: String(row.registration_source ?? 'join'),
  };
}

function blobToBuffer(value: unknown): Buffer | null {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  if (typeof value === 'string') {
    try { return Buffer.from(value, 'base64'); } catch { return null; }
  }
  return null;
}

// ============================================================
// Schema (idempotent, safe to run on every boot)
// ============================================================
export async function initRobrunDatabase(): Promise<void> {
  await dbClient.executeMultiple(`
    CREATE TABLE IF NOT EXISTS robrun_settings (
      guild_id TEXT PRIMARY KEY,
      channel_id TEXT,
      panel_message_id TEXT,
      title TEXT NOT NULL DEFAULT 'Robrun',
      title_emoji TEXT NOT NULL DEFAULT '🎮',
      description TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      image_data BLOB,
      image_mime TEXT,
      button_label TEXT NOT NULL DEFAULT 'Join Server',
      button_emoji TEXT NOT NULL DEFAULT '🎮',
      button_style TEXT NOT NULL DEFAULT 'Primary',
      button_inactive_label TEXT NOT NULL DEFAULT 'Join Server',
      button_inactive_emoji TEXT NOT NULL DEFAULT '🔒',
      server_code TEXT NOT NULL DEFAULT '',
      texts_json TEXT NOT NULL DEFAULT '{}',
      emojis_json TEXT NOT NULL DEFAULT '{}',
      max_participants INTEGER NOT NULL DEFAULT 0,
      footer_text TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS robrun_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      server_code TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      started_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      ended_at INTEGER,
      end_reason TEXT,
      panel_channel_id TEXT,
      panel_message_id TEXT,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS robrun_participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      username TEXT,
      display_name TEXT,
      avatar_url TEXT,
      joined_at INTEGER NOT NULL,
      added_by TEXT,
      registration_source TEXT NOT NULL DEFAULT 'join'
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_robrun_participants_unique
      ON robrun_participants(session_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_robrun_sessions_guild
      ON robrun_sessions(guild_id, status, expires_at);
    CREATE INDEX IF NOT EXISTS idx_robrun_participants_session
      ON robrun_participants(session_id, joined_at);
  `);

  // Additive migration: custom session duration (existing rows keep 7 days).
  const columns = await dbClient.execute('PRAGMA table_info(robrun_sessions)');
  const hasDuration = columns.rows.some((row) => String((row as any).name) === 'duration_ms');
  if (!hasDuration) {
    await dbClient.execute(`ALTER TABLE robrun_sessions ADD COLUMN duration_ms INTEGER NOT NULL DEFAULT ${ROBRUN_DURATION_MS}`);
  }

  const ts = nowMs();
  await dbClient.execute({
    sql: `INSERT OR IGNORE INTO robrun_settings
      (guild_id, title, title_emoji, description, button_label, button_emoji,
       button_style, button_inactive_label, button_inactive_emoji, server_code,
       texts_json, emojis_json, max_participants, footer_text, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      config.guildId,
      'Robrun',
      DEFAULT_EMOJIS.title,
      'انضم إلى سيرفر Robrun عبر الضغط على الزر أدناه.\nJoin our Robrun server using the button below.',
      'Join Server',
      DEFAULT_EMOJIS.join,
      'Primary',
      'Join Server',
      '🔒',
      '',
      JSON.stringify(DEFAULT_TEXTS),
      JSON.stringify(DEFAULT_EMOJIS),
      0,
      DEFAULT_TEXTS.panel_footer,
      ts,
      ts,
    ],
  });
}

// ============================================================
// Settings
// ============================================================
const SETTINGS_COLUMNS = `guild_id, channel_id, panel_message_id, title, title_emoji,
  description, image_url, image_mime, (image_data IS NOT NULL) AS has_image,
  button_label, button_emoji, button_style, button_inactive_label, button_inactive_emoji,
  server_code, texts_json, emojis_json, max_participants, footer_text, created_at, updated_at`;

function mapSettings(row: Record<string, unknown>): RobrunSettings {
  const hasImageRaw = row.has_image;
  const hasImage = hasImageRaw === 1 || hasImageRaw === true || String(hasImageRaw) === '1';
  return {
    guild_id: String(row.guild_id ?? ''),
    channel_id: row.channel_id != null ? String(row.channel_id) : null,
    panel_message_id: row.panel_message_id != null ? String(row.panel_message_id) : null,
    title: String(row.title ?? 'Robrun'),
    title_emoji: String(row.title_emoji ?? ''),
    description: String(row.description ?? ''),
    image_url: row.image_url != null ? String(row.image_url) : null,
    image_mime: row.image_mime != null ? String(row.image_mime) : null,
    has_image: hasImage,
    button_label: String(row.button_label ?? 'Join Server'),
    button_emoji: String(row.button_emoji ?? ''),
    button_style: String(row.button_style ?? 'Primary'),
    button_inactive_label: String(row.button_inactive_label ?? 'Join Server'),
    button_inactive_emoji: String(row.button_inactive_emoji ?? ''),
    server_code: String(row.server_code ?? ''),
    max_participants: Number(row.max_participants ?? 0),
    footer_text: String(row.footer_text ?? ''),
    texts: mergeDefaults(parseJsonObject(row.texts_json), DEFAULT_TEXTS),
    emojis: mergeDefaults(parseJsonObject(row.emojis_json), DEFAULT_EMOJIS),
    created_at: Number(row.created_at ?? 0),
    updated_at: Number(row.updated_at ?? 0),
  };
}

export async function getRobrunSettings(): Promise<RobrunSettings> {
  const res = await dbClient.execute({
    sql: `SELECT ${SETTINGS_COLUMNS} FROM robrun_settings WHERE guild_id = ?`,
    args: [config.guildId],
  });
  if (res.rows.length === 0) {
    await initRobrunDatabase();
    const retry = await dbClient.execute({
      sql: `SELECT ${SETTINGS_COLUMNS} FROM robrun_settings WHERE guild_id = ?`,
      args: [config.guildId],
    });
    return mapSettings((retry.rows[0] ?? {}) as Record<string, unknown>);
  }
  return mapSettings(res.rows[0] as unknown as Record<string, unknown>);
}

export async function saveRobrunSettings(patch: RobrunSettingsPatch): Promise<RobrunSettings> {
  const current = await getRobrunSettings();
  const sets: string[] = [];
  const args: Array<string | number | null> = [];

  const push = (column: string, value: string | number | null): void => {
    sets.push(`${column} = ?`);
    args.push(value);
  };

  if (patch.channel_id !== undefined) push('channel_id', patch.channel_id || null);
  if (patch.panel_message_id !== undefined) push('panel_message_id', patch.panel_message_id || null);
  if (patch.title !== undefined) push('title', patch.title);
  if (patch.title_emoji !== undefined) push('title_emoji', patch.title_emoji);
  if (patch.description !== undefined) push('description', patch.description);
  if (patch.image_url !== undefined) push('image_url', patch.image_url || null);
  if (patch.image_mime !== undefined) push('image_mime', patch.image_mime || null);
  if (patch.button_label !== undefined) push('button_label', patch.button_label);
  if (patch.button_emoji !== undefined) push('button_emoji', patch.button_emoji);
  if (patch.button_style !== undefined) push('button_style', patch.button_style);
  if (patch.button_inactive_label !== undefined) push('button_inactive_label', patch.button_inactive_label);
  if (patch.button_inactive_emoji !== undefined) push('button_inactive_emoji', patch.button_inactive_emoji);
  if (patch.server_code !== undefined) push('server_code', patch.server_code);
  if (patch.max_participants !== undefined) push('max_participants', Math.max(0, Math.trunc(patch.max_participants)));
  if (patch.footer_text !== undefined) push('footer_text', patch.footer_text);

  if (patch.texts !== undefined) {
    const merged = mergeDefaults({ ...current.texts, ...patch.texts }, DEFAULT_TEXTS);
    push('texts_json', JSON.stringify(merged));
  }
  if (patch.emojis !== undefined) {
    const merged = mergeDefaults({ ...current.emojis, ...patch.emojis }, DEFAULT_EMOJIS);
    push('emojis_json', JSON.stringify(merged));
  }

  if (sets.length > 0) {
    push('updated_at', nowMs());
    args.push(config.guildId);
    await dbClient.execute({
      sql: `UPDATE robrun_settings SET ${sets.join(', ')} WHERE guild_id = ?`,
      args,
    });
  }

  return getRobrunSettings();
}

export async function setRobrunImage(data: Buffer | null, mime: string | null): Promise<void> {
  await dbClient.execute({
    sql: `UPDATE robrun_settings SET image_data = ?, image_mime = ?, image_url = NULL, updated_at = ? WHERE guild_id = ?`,
    args: [data, mime, nowMs(), config.guildId],
  });
}

export async function getRobrunImage(): Promise<{ data: Buffer | null; mime: string | null }> {
  const res = await dbClient.execute({
    sql: 'SELECT image_data, image_mime FROM robrun_settings WHERE guild_id = ?',
    args: [config.guildId],
  });
  const row = (res.rows[0] ?? {}) as Record<string, unknown>;
  return { data: blobToBuffer(row.image_data), mime: row.image_mime != null ? String(row.image_mime) : null };
}

export async function setRobrunPanelMessageId(messageId: string | null): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_settings SET panel_message_id = ?, updated_at = ? WHERE guild_id = ?',
    args: [messageId, nowMs(), config.guildId],
  });
}

// ============================================================
// Sessions
// ============================================================
export async function createRobrunSession(input: {
  guildId: string;
  serverCode: string;
  startedAt?: number;
  durationMs?: number;
  createdBy?: string | null;
  panelChannelId?: string | null;
}): Promise<RobrunSession> {
  const startedAt = input.startedAt ?? nowMs();
  const durationMs = Math.max(60_000, Math.trunc(input.durationMs ?? ROBRUN_DURATION_MS));
  const expiresAt = startedAt + durationMs;
  const res = await dbClient.execute({
    sql: `INSERT INTO robrun_sessions
      (guild_id, server_code, status, started_at, expires_at, duration_ms, panel_channel_id, created_by, created_at)
      VALUES (?, ?, 'active', ?, ?, ?, ?, ?, ?)`,
    args: [
      input.guildId,
      input.serverCode,
      startedAt,
      expiresAt,
      durationMs,
      input.panelChannelId ?? null,
      input.createdBy ?? null,
      startedAt,
    ],
  });
  const id = Number(res.lastInsertRowid);
  const session = await getRobrunSession(id);
  if (!session) throw new Error('[Robrun] failed to read newly created session');
  return session;
}

export async function getRobrunSession(id: number): Promise<RobrunSession | undefined> {
  const res = await dbClient.execute({
    sql: `SELECT s.*, (SELECT COUNT(*) FROM robrun_participants p WHERE p.session_id = s.id) AS participant_count
          FROM robrun_sessions s WHERE s.id = ?`,
    args: [id],
  });
  return res.rows[0] ? mapSession(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function getActiveRobrunSession(guildId = config.guildId): Promise<RobrunSession | undefined> {
  const res = await dbClient.execute({
    sql: `SELECT s.*, (SELECT COUNT(*) FROM robrun_participants p WHERE p.session_id = s.id) AS participant_count
          FROM robrun_sessions s WHERE s.guild_id = ? AND s.status = 'active'
          ORDER BY s.id DESC LIMIT 1`,
    args: [guildId],
  });
  return res.rows[0] ? mapSession(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function getLatestRobrunSession(guildId = config.guildId): Promise<RobrunSession | undefined> {
  const res = await dbClient.execute({
    sql: `SELECT s.*, (SELECT COUNT(*) FROM robrun_participants p WHERE p.session_id = s.id) AS participant_count
          FROM robrun_sessions s WHERE s.guild_id = ?
          ORDER BY s.id DESC LIMIT 1`,
    args: [guildId],
  });
  return res.rows[0] ? mapSession(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function listRobrunSessions(guildId = config.guildId, limit = 100): Promise<RobrunSession[]> {
  const res = await dbClient.execute({
    sql: `SELECT s.*, (SELECT COUNT(*) FROM robrun_participants p WHERE p.session_id = s.id) AS participant_count
          FROM robrun_sessions s WHERE s.guild_id = ?
          ORDER BY s.id DESC LIMIT ?`,
    args: [guildId, Math.max(1, Math.min(500, limit))],
  });
  return res.rows.map((row) => mapSession(row as unknown as Record<string, unknown>));
}

export async function endRobrunSession(
  id: number,
  status: Exclude<RobrunSessionStatus, 'active'>,
  reason: string,
  endedAt?: number,
): Promise<void> {
  await dbClient.execute({
    sql: `UPDATE robrun_sessions
          SET status = ?, ended_at = ?, end_reason = ?
          WHERE id = ? AND status = 'active'`,
    args: [status, endedAt ?? nowMs(), reason, id],
  });
}

/** Marks every active session whose 7-day window elapsed as expired. */
export async function expireDueRobrunSessions(now = nowMs()): Promise<number> {
  const res = await dbClient.execute({
    sql: `UPDATE robrun_sessions
          SET status = 'expired', ended_at = expires_at, end_reason = 'expired'
          WHERE status = 'active' AND expires_at <= ?`,
    args: [now],
  });
  return Number(res.rowsAffected ?? 0);
}

export async function updateRobrunSessionPanel(
  id: number,
  channelId: string,
  messageId: string,
): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_sessions SET panel_channel_id = ?, panel_message_id = ? WHERE id = ?',
    args: [channelId, messageId, id],
  });
}

export async function updateRobrunSessionCode(id: number, code: string): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_sessions SET server_code = ? WHERE id = ?',
    args: [code, id],
  });
}

/** Admin-only testing helper: force the active session's expiry into the past. */
export async function forceExpireRobrunSession(id: number, expireAt = Date.now() - 1_000): Promise<void> {
  await dbClient.execute({
    sql: `UPDATE robrun_sessions SET expires_at = ? WHERE id = ? AND status = 'active'`,
    args: [expireAt, id],
  });
}

// ============================================================
// Participants
// ============================================================
export async function addRobrunParticipant(input: {
  sessionId: number;
  guildId?: string;
  userId: string;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  addedBy?: string | null;
  source?: 'join' | 'dashboard' | 'auto_join';
  maxParticipants?: number;
}): Promise<'added' | 'duplicate' | 'full'> {
  const max = Math.max(0, Math.trunc(input.maxParticipants ?? 0));
  const res = await dbClient.execute({
    sql: `INSERT OR IGNORE INTO robrun_participants
      (session_id, guild_id, user_id, username, display_name, avatar_url, joined_at, added_by, registration_source)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE (? = 0 OR (SELECT COUNT(*) FROM robrun_participants WHERE session_id = ?) < ?)`,
    args: [
      input.sessionId,
      input.guildId ?? config.guildId,
      input.userId,
      input.username ?? null,
      input.displayName ?? null,
      input.avatarUrl ?? null,
      nowMs(),
      input.addedBy ?? null,
      input.source ?? 'join',
      max,
      input.sessionId,
      max,
    ],
  });

  if (Number(res.rowsAffected ?? 0) > 0) return 'added';

  const existing = await getRobrunParticipant(input.sessionId, input.userId);
  return existing ? 'duplicate' : 'full';
}

export async function getRobrunParticipant(
  sessionId: number,
  userId: string,
): Promise<RobrunParticipant | undefined> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_participants WHERE session_id = ? AND user_id = ?',
    args: [sessionId, userId],
  });
  return res.rows[0] ? mapParticipant(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function removeRobrunParticipant(sessionId: number, userId: string): Promise<boolean> {
  const res = await dbClient.execute({
    sql: 'DELETE FROM robrun_participants WHERE session_id = ? AND user_id = ?',
    args: [sessionId, userId],
  });
  return Number(res.rowsAffected ?? 0) > 0;
}

export async function listRobrunParticipants(sessionId: number): Promise<RobrunParticipant[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_participants WHERE session_id = ? ORDER BY joined_at ASC, id ASC',
    args: [sessionId],
  });
  return res.rows.map((row) => mapParticipant(row as unknown as Record<string, unknown>));
}

export async function countRobrunParticipants(sessionId: number): Promise<number> {
  const res = await dbClient.execute({
    sql: 'SELECT COUNT(*) AS n FROM robrun_participants WHERE session_id = ?',
    args: [sessionId],
  });
  return Number(res.rows[0]?.n ?? 0);
}

/** Exports a complete session snapshot for history/details screens. */
export async function getRobrunSessionDetails(id: number): Promise<{
  session: RobrunSession;
  participants: RobrunParticipant[];
} | null> {
  const session = await getRobrunSession(id);
  if (!session) return null;
  return { session, participants: await listRobrunParticipants(id) };
}
