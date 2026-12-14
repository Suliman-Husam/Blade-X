// ============================================================
// Blade X — Robrun Manager · Feature persistence
// ============================================================
// Additive tables only. Existing Robrun tables/settings are untouched.
// Every migration is CREATE IF NOT EXISTS, so it is safe on every boot.
// ============================================================
import { dbClient } from '../database.js';
import { config } from '../config.js';
import {
  DEFAULT_ROBRUN_FEATURES,
  normalizeRobrunFeatures,
  type RobrunFeatureConfig,
} from './features.js';

function nowMs(): number {
  return Date.now();
}

function str(value: unknown, fallback = ''): string {
  return value == null ? fallback : String(value);
}

function num(value: unknown, fallback = 0): number {
  return value == null ? fallback : Number(value);
}

// ============================================================
// Schema
// ============================================================
export async function initRobrunFeatureDatabase(): Promise<void> {
  await dbClient.executeMultiple(`
    CREATE TABLE IF NOT EXISTS robrun_feature_settings (
      guild_id TEXT PRIMARY KEY,
      config_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS robrun_session_channels (
      session_id INTEGER PRIMARY KEY,
      guild_id TEXT NOT NULL,
      text_channel_id TEXT,
      forum_channel_id TEXT,
      forum_thread_id TEXT,
      created_at INTEGER NOT NULL,
      locked_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS robrun_autojoin_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      granted_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_robrun_autojoin_unique
      ON robrun_autojoin_grants(session_id, user_id, role_id);
    CREATE INDEX IF NOT EXISTS idx_robrun_autojoin_session
      ON robrun_autojoin_grants(session_id);

    CREATE TABLE IF NOT EXISTS robrun_help_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      session_id INTEGER,
      user_id TEXT NOT NULL,
      username TEXT,
      avatar_url TEXT,
      type TEXT NOT NULL,
      details TEXT,
      channel_id TEXT,
      message_id TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_robrun_help_user
      ON robrun_help_requests(guild_id, user_id, created_at);

    CREATE TABLE IF NOT EXISTS robrun_clan_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      session_id INTEGER,
      discord_id TEXT NOT NULL,
      username TEXT,
      display_name TEXT,
      avatar_url TEXT,
      game_player_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      channel_id TEXT,
      message_id TEXT,
      reviewed_by TEXT,
      reviewed_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_robrun_clan_unique
      ON robrun_clan_requests(session_id, game_player_id);
    CREATE INDEX IF NOT EXISTS idx_robrun_clan_status
      ON robrun_clan_requests(guild_id, status, created_at);

    CREATE TABLE IF NOT EXISTS robrun_announcements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      image_url TEXT,
      emoji TEXT,
      channel_id TEXT,
      mention TEXT,
      message_id TEXT,
      sent_at INTEGER,
      created_by TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_robrun_announcements
      ON robrun_announcements(guild_id, created_at);

    CREATE TABLE IF NOT EXISTS robrun_voice_invites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id INTEGER NOT NULL,
      guild_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      dm_message_id TEXT,
      created_at INTEGER NOT NULL,
      responded_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_robrun_voice_invites_unique
      ON robrun_voice_invites(session_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_robrun_voice_invites_status
      ON robrun_voice_invites(guild_id, status, created_at);

    CREATE TABLE IF NOT EXISTS robrun_session_settlement (
      session_id INTEGER PRIMARY KEY,
      guild_id TEXT NOT NULL,
      level TEXT NOT NULL DEFAULT '',
      areas_json TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      cleared_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS robrun_info_images (
      guild_id TEXT NOT NULL,
      page_id TEXT NOT NULL,
      mime TEXT,
      data BLOB,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, page_id)
    );

    CREATE TABLE IF NOT EXISTS robrun_wipe_settings (
      guild_id TEXT PRIMARY KEY,
      config_json TEXT NOT NULL DEFAULT '{}',
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS robrun_wipe_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      session_id INTEGER,
      trigger TEXT NOT NULL,
      channel_id TEXT,
      channel_type TEXT,
      deleted_count INTEGER NOT NULL DEFAULT 0,
      failed_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      details TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_robrun_wipe_logs
      ON robrun_wipe_logs(guild_id, created_at);
  `);

  await dbClient.execute({
    sql: `INSERT OR IGNORE INTO robrun_feature_settings (guild_id, config_json, updated_at)
          VALUES (?, ?, ?)`,
    args: [config.guildId, JSON.stringify(DEFAULT_ROBRUN_FEATURES), nowMs()],
  });
}

// ============================================================
// Feature configuration
// ============================================================
export async function getRobrunFeatures(): Promise<RobrunFeatureConfig> {
  const res = await dbClient.execute({
    sql: 'SELECT config_json FROM robrun_feature_settings WHERE guild_id = ?',
    args: [config.guildId],
  });
  const raw = res.rows[0]?.config_json;
  let parsed: unknown = {};
  if (typeof raw === 'string' && raw.trim()) {
    try { parsed = JSON.parse(raw); } catch { parsed = {}; }
  }
  return normalizeRobrunFeatures(parsed);
}

export async function saveRobrunFeatures(patch: unknown): Promise<RobrunFeatureConfig> {
  const current = await getRobrunFeatures();
  const next = normalizeRobrunFeatures(patch, current);
  await dbClient.execute({
    sql: `INSERT INTO robrun_feature_settings (guild_id, config_json, updated_at)
          VALUES (?, ?, ?)
          ON CONFLICT(guild_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    args: [config.guildId, JSON.stringify(next), nowMs()],
  });
  return next;
}

// ============================================================
// Session channels
// ============================================================
export interface RobrunSessionChannels {
  session_id: number;
  guild_id: string;
  text_channel_id: string | null;
  forum_channel_id: string | null;
  forum_thread_id: string | null;
  created_at: number;
  locked_at: number | null;
}

function mapSessionChannels(row: Record<string, unknown>): RobrunSessionChannels {
  return {
    session_id: num(row.session_id),
    guild_id: str(row.guild_id),
    text_channel_id: row.text_channel_id == null ? null : str(row.text_channel_id),
    forum_channel_id: row.forum_channel_id == null ? null : str(row.forum_channel_id),
    forum_thread_id: row.forum_thread_id == null ? null : str(row.forum_thread_id),
    created_at: num(row.created_at),
    locked_at: row.locked_at == null ? null : num(row.locked_at),
  };
}

export async function getSessionChannels(sessionId: number): Promise<RobrunSessionChannels | undefined> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_session_channels WHERE session_id = ?',
    args: [sessionId],
  });
  return res.rows[0] ? mapSessionChannels(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function getLatestSessionChannels(guildId = config.guildId): Promise<RobrunSessionChannels | undefined> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_session_channels WHERE guild_id = ? ORDER BY session_id DESC LIMIT 1',
    args: [guildId],
  });
  return res.rows[0] ? mapSessionChannels(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function upsertSessionChannels(input: {
  sessionId: number;
  guildId?: string;
  textChannelId?: string | null;
  forumChannelId?: string | null;
  forumThreadId?: string | null;
}): Promise<void> {
  const current = await getSessionChannels(input.sessionId);
  await dbClient.execute({
    sql: `INSERT INTO robrun_session_channels
      (session_id, guild_id, text_channel_id, forum_channel_id, forum_thread_id, created_at, locked_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(session_id) DO UPDATE SET
        text_channel_id = excluded.text_channel_id,
        forum_channel_id = excluded.forum_channel_id,
        forum_thread_id = excluded.forum_thread_id`,
    args: [
      input.sessionId,
      input.guildId ?? config.guildId,
      input.textChannelId !== undefined ? input.textChannelId : current?.text_channel_id ?? null,
      input.forumChannelId !== undefined ? input.forumChannelId : current?.forum_channel_id ?? null,
      input.forumThreadId !== undefined ? input.forumThreadId : current?.forum_thread_id ?? null,
      current?.created_at ?? nowMs(),
      current?.locked_at ?? null,
    ],
  });
}

export async function markSessionChannelsLocked(sessionId: number): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_session_channels SET locked_at = ? WHERE session_id = ? AND locked_at IS NULL',
    args: [nowMs(), sessionId],
  });
}

// ============================================================
// Auto-join role grants
// ============================================================
export interface RobrunAutoJoinGrant {
  id: number;
  session_id: number;
  guild_id: string;
  user_id: string;
  role_id: string;
  granted_at: number;
}

export async function addAutoJoinGrant(input: {
  sessionId: number;
  userId: string;
  roleId: string;
}): Promise<boolean> {
  const res = await dbClient.execute({
    sql: `INSERT OR IGNORE INTO robrun_autojoin_grants
      (session_id, guild_id, user_id, role_id, granted_at) VALUES (?, ?, ?, ?, ?)`,
    args: [input.sessionId, config.guildId, input.userId, input.roleId, nowMs()],
  });
  return Number(res.rowsAffected ?? 0) > 0;
}

export async function listAutoJoinGrants(sessionId: number): Promise<RobrunAutoJoinGrant[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_autojoin_grants WHERE session_id = ? ORDER BY id ASC',
    args: [sessionId],
  });
  return res.rows.map((row) => {
    const r = row as unknown as Record<string, unknown>;
    return {
      id: num(r.id),
      session_id: num(r.session_id),
      guild_id: str(r.guild_id),
      user_id: str(r.user_id),
      role_id: str(r.role_id),
      granted_at: num(r.granted_at),
    };
  });
}

export async function deleteAutoJoinGrant(sessionId: number, userId: string, roleId?: string): Promise<void> {
  if (roleId) {
    await dbClient.execute({
      sql: 'DELETE FROM robrun_autojoin_grants WHERE session_id = ? AND user_id = ? AND role_id = ?',
      args: [sessionId, userId, roleId],
    });
  } else {
    await dbClient.execute({
      sql: 'DELETE FROM robrun_autojoin_grants WHERE session_id = ? AND user_id = ?',
      args: [sessionId, userId],
    });
  }
}

export async function clearAutoJoinGrants(sessionId: number): Promise<void> {
  await dbClient.execute({
    sql: 'DELETE FROM robrun_autojoin_grants WHERE session_id = ?',
    args: [sessionId],
  });
}

// ============================================================
// Help requests
// ============================================================
export interface RobrunHelpRequest {
  id: number;
  guild_id: string;
  session_id: number | null;
  user_id: string;
  username: string | null;
  avatar_url: string | null;
  type: string;
  details: string | null;
  channel_id: string | null;
  message_id: string | null;
  created_at: number;
}

function mapHelp(row: Record<string, unknown>): RobrunHelpRequest {
  return {
    id: num(row.id),
    guild_id: str(row.guild_id),
    session_id: row.session_id == null ? null : num(row.session_id),
    user_id: str(row.user_id),
    username: row.username == null ? null : str(row.username),
    avatar_url: row.avatar_url == null ? null : str(row.avatar_url),
    type: str(row.type),
    details: row.details == null ? null : str(row.details),
    channel_id: row.channel_id == null ? null : str(row.channel_id),
    message_id: row.message_id == null ? null : str(row.message_id),
    created_at: num(row.created_at),
  };
}

export async function createHelpRequest(input: {
  sessionId?: number | null;
  userId: string;
  username?: string | null;
  avatarUrl?: string | null;
  type: string;
  details?: string | null;
}): Promise<RobrunHelpRequest> {
  const createdAt = nowMs();
  const res = await dbClient.execute({
    sql: `INSERT INTO robrun_help_requests
      (guild_id, session_id, user_id, username, avatar_url, type, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      config.guildId,
      input.sessionId ?? null,
      input.userId,
      input.username ?? null,
      input.avatarUrl ?? null,
      input.type,
      input.details ?? null,
      createdAt,
    ],
  });
  return {
    id: Number(res.lastInsertRowid),
    guild_id: config.guildId,
    session_id: input.sessionId ?? null,
    user_id: input.userId,
    username: input.username ?? null,
    avatar_url: input.avatarUrl ?? null,
    type: input.type,
    details: input.details ?? null,
    channel_id: null,
    message_id: null,
    created_at: createdAt,
  };
}

export async function updateHelpRequestMessage(id: number, channelId: string, messageId: string): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_help_requests SET channel_id = ?, message_id = ? WHERE id = ?',
    args: [channelId, messageId, id],
  });
}

export async function getLastHelpRequest(guildId: string, userId: string): Promise<RobrunHelpRequest | undefined> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_help_requests WHERE guild_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1',
    args: [guildId, userId],
  });
  return res.rows[0] ? mapHelp(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function listHelpRequests(limit = 100): Promise<RobrunHelpRequest[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_help_requests WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
    args: [config.guildId, Math.max(1, Math.min(500, limit))],
  });
  return res.rows.map((row) => mapHelp(row as unknown as Record<string, unknown>));
}

// ============================================================
// Clan invite requests
// ============================================================
export interface RobrunClanRequest {
  id: number;
  guild_id: string;
  session_id: number | null;
  discord_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  game_player_id: string;
  status: string;
  channel_id: string | null;
  message_id: string | null;
  reviewed_by: string | null;
  reviewed_at: number | null;
  created_at: number;
}

function mapClan(row: Record<string, unknown>): RobrunClanRequest {
  return {
    id: num(row.id),
    guild_id: str(row.guild_id),
    session_id: row.session_id == null ? null : num(row.session_id),
    discord_id: str(row.discord_id),
    username: row.username == null ? null : str(row.username),
    display_name: row.display_name == null ? null : str(row.display_name),
    avatar_url: row.avatar_url == null ? null : str(row.avatar_url),
    game_player_id: str(row.game_player_id),
    status: str(row.status, 'pending'),
    channel_id: row.channel_id == null ? null : str(row.channel_id),
    message_id: row.message_id == null ? null : str(row.message_id),
    reviewed_by: row.reviewed_by == null ? null : str(row.reviewed_by),
    reviewed_at: row.reviewed_at == null ? null : num(row.reviewed_at),
    created_at: num(row.created_at),
  };
}

export async function createClanRequest(input: {
  sessionId?: number | null;
  discordId: string;
  username?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  gamePlayerId: string;
}): Promise<{ request?: RobrunClanRequest; duplicate: boolean }> {
  try {
    const res = await dbClient.execute({
      sql: `INSERT INTO robrun_clan_requests
        (guild_id, session_id, discord_id, username, display_name, avatar_url, game_player_id, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      args: [
        config.guildId,
        input.sessionId ?? 0,
        input.discordId,
        input.username ?? null,
        input.displayName ?? null,
        input.avatarUrl ?? null,
        input.gamePlayerId,
        nowMs(),
      ],
    });
    const id = Number(res.lastInsertRowid);
    return { request: await getClanRequest(id), duplicate: false };
  } catch (e: any) {
    if (String(e?.message ?? '').toLowerCase().includes('unique')) return { duplicate: true };
    throw e;
  }
}

export async function getClanRequest(id: number): Promise<RobrunClanRequest | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM robrun_clan_requests WHERE id = ?', args: [id] });
  return res.rows[0] ? mapClan(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function listClanRequests(limit = 100): Promise<RobrunClanRequest[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_clan_requests WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
    args: [config.guildId, Math.max(1, Math.min(500, limit))],
  });
  return res.rows.map((row) => mapClan(row as unknown as Record<string, unknown>));
}

export async function updateClanRequestMessage(id: number, channelId: string, messageId: string): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_clan_requests SET channel_id = ?, message_id = ? WHERE id = ?',
    args: [channelId, messageId, id],
  });
}

/** Atomic pending → invited transition; returns false if already processed. */
export async function markClanRequestInvited(id: number, reviewedBy: string): Promise<boolean> {
  const res = await dbClient.execute({
    sql: `UPDATE robrun_clan_requests
          SET status = 'invited', reviewed_by = ?, reviewed_at = ?
          WHERE id = ? AND status = 'pending'`,
    args: [reviewedBy, nowMs(), id],
  });
  return Number(res.rowsAffected ?? 0) > 0;
}

// ============================================================
// Announcements
// ============================================================
export interface RobrunAnnouncement {
  id: number;
  guild_id: string;
  title: string;
  content: string;
  image_url: string | null;
  emoji: string | null;
  channel_id: string | null;
  mention: string | null;
  message_id: string | null;
  sent_at: number | null;
  created_by: string | null;
  created_at: number;
}

function mapAnnouncement(row: Record<string, unknown>): RobrunAnnouncement {
  return {
    id: num(row.id),
    guild_id: str(row.guild_id),
    title: str(row.title),
    content: str(row.content),
    image_url: row.image_url == null ? null : str(row.image_url),
    emoji: row.emoji == null ? null : str(row.emoji),
    channel_id: row.channel_id == null ? null : str(row.channel_id),
    mention: row.mention == null ? null : str(row.mention),
    message_id: row.message_id == null ? null : str(row.message_id),
    sent_at: row.sent_at == null ? null : num(row.sent_at),
    created_by: row.created_by == null ? null : str(row.created_by),
    created_at: num(row.created_at),
  };
}

export async function createAnnouncement(input: {
  title: string;
  content: string;
  imageUrl?: string | null;
  emoji?: string | null;
  channelId?: string | null;
  mention?: string | null;
  createdBy?: string | null;
}): Promise<RobrunAnnouncement> {
  const res = await dbClient.execute({
    sql: `INSERT INTO robrun_announcements
      (guild_id, title, content, image_url, emoji, channel_id, mention, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      config.guildId,
      input.title,
      input.content,
      input.imageUrl ?? null,
      input.emoji ?? null,
      input.channelId ?? null,
      input.mention ?? null,
      input.createdBy ?? null,
      nowMs(),
    ],
  });
  return (await getAnnouncement(Number(res.lastInsertRowid)))!;
}

export async function getAnnouncement(id: number): Promise<RobrunAnnouncement | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM robrun_announcements WHERE id = ?', args: [id] });
  return res.rows[0] ? mapAnnouncement(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function listAnnouncements(limit = 100): Promise<RobrunAnnouncement[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_announcements WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
    args: [config.guildId, Math.max(1, Math.min(500, limit))],
  });
  return res.rows.map((row) => mapAnnouncement(row as unknown as Record<string, unknown>));
}

export async function updateAnnouncement(id: number, patch: {
  title: string;
  content: string;
  imageUrl: string | null;
  emoji: string | null;
}): Promise<RobrunAnnouncement | undefined> {
  await dbClient.execute({
    sql: 'UPDATE robrun_announcements SET title = ?, content = ?, image_url = ?, emoji = ? WHERE id = ?',
    args: [patch.title, patch.content, patch.imageUrl, patch.emoji, id],
  });
  return getAnnouncement(id);
}

export async function markAnnouncementSent(id: number, messageId: string): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE robrun_announcements SET message_id = ?, sent_at = ? WHERE id = ?',
    args: [messageId, nowMs(), id],
  });
}

export async function deleteAnnouncement(id: number): Promise<void> {
  await dbClient.execute({ sql: 'DELETE FROM robrun_announcements WHERE id = ?', args: [id] });
}

// ============================================================
// Voice verification invites
// ============================================================
export interface RobrunVoiceInvite {
  id: number;
  session_id: number;
  guild_id: string;
  user_id: string;
  status: string;
  dm_message_id: string | null;
  created_at: number;
  responded_at: number | null;
}

function mapVoiceInvite(row: Record<string, unknown>): RobrunVoiceInvite {
  return {
    id: num(row.id),
    session_id: num(row.session_id),
    guild_id: str(row.guild_id),
    user_id: str(row.user_id),
    status: str(row.status, 'pending'),
    dm_message_id: row.dm_message_id == null ? null : str(row.dm_message_id),
    created_at: num(row.created_at),
    responded_at: row.responded_at == null ? null : num(row.responded_at),
  };
}

export async function createVoiceInvite(sessionId: number, userId: string): Promise<{ invite: RobrunVoiceInvite; created: boolean }> {
  const res = await dbClient.execute({
    sql: `INSERT OR IGNORE INTO robrun_voice_invites (session_id, guild_id, user_id, status, created_at)
          VALUES (?, ?, ?, 'pending', ?)`,
    args: [sessionId, config.guildId, userId, nowMs()],
  });
  const row = await dbClient.execute({
    sql: 'SELECT * FROM robrun_voice_invites WHERE session_id = ? AND user_id = ?',
    args: [sessionId, userId],
  });
  return {
    invite: mapVoiceInvite((row.rows[0] ?? {}) as unknown as Record<string, unknown>),
    created: Number(res.rowsAffected ?? 0) > 0,
  };
}

export async function getVoiceInvite(id: number): Promise<RobrunVoiceInvite | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM robrun_voice_invites WHERE id = ?', args: [id] });
  return res.rows[0] ? mapVoiceInvite(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function setVoiceInviteStatus(id: number, status: string, dmMessageId?: string | null): Promise<boolean> {
  const res = await dbClient.execute({
    sql: `UPDATE robrun_voice_invites
          SET status = ?,
              responded_at = CASE WHEN ? = 'pending' THEN responded_at ELSE ? END,
              dm_message_id = COALESCE(?, dm_message_id)
          WHERE id = ? AND status = 'pending'`,
    args: [status, status, nowMs(), dmMessageId ?? null, id],
  });
  return Number(res.rowsAffected ?? 0) > 0;
}

export async function listVoiceInvites(limit = 100): Promise<RobrunVoiceInvite[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_voice_invites WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
    args: [config.guildId, Math.max(1, Math.min(500, limit))],
  });
  return res.rows.map((row) => mapVoiceInvite(row as unknown as Record<string, unknown>));
}

export async function expirePendingVoiceInvites(sessionId: number): Promise<void> {
  await dbClient.execute({
    sql: `UPDATE robrun_voice_invites SET status = 'expired', responded_at = ?
          WHERE session_id = ? AND status = 'pending'`,
    args: [nowMs(), sessionId],
  });
}

// ============================================================
// Per-session settlement
// ============================================================
export interface RobrunSessionSettlement {
  session_id: number;
  guild_id: string;
  level: string;
  areas: Array<{ id: string; name: string; number: number }>;
  created_at: number;
  updated_at: number;
  cleared_at: number | null;
}

function mapSettlement(row: Record<string, unknown>): RobrunSessionSettlement {
  let areas: RobrunSessionSettlement['areas'] = [];
  try {
    const parsed = JSON.parse(str(row.areas_json, '[]'));
    if (Array.isArray(parsed)) {
      areas = parsed
        .filter((a) => a && typeof a === 'object')
        .map((a: any, i: number) => ({
          id: str(a.id, `area_${i + 1}`),
          name: str(a.name, `Area ${i + 1}`).slice(0, 120),
          number: Number(a.number) || i + 1,
        }))
        .slice(0, 100);
    }
  } catch { areas = []; }
  return {
    session_id: num(row.session_id),
    guild_id: str(row.guild_id),
    level: str(row.level),
    areas,
    created_at: num(row.created_at),
    updated_at: num(row.updated_at),
    cleared_at: row.cleared_at == null ? null : num(row.cleared_at),
  };
}

export async function getSessionSettlement(sessionId: number): Promise<RobrunSessionSettlement | undefined> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_session_settlement WHERE session_id = ?',
    args: [sessionId],
  });
  return res.rows[0] ? mapSettlement(res.rows[0] as unknown as Record<string, unknown>) : undefined;
}

export async function ensureSessionSettlement(sessionId: number): Promise<void> {
  const ts = nowMs();
  await dbClient.execute({
    sql: `INSERT OR IGNORE INTO robrun_session_settlement
          (session_id, guild_id, level, areas_json, created_at, updated_at)
          VALUES (?, ?, '', '[]', ?, ?)`,
    args: [sessionId, config.guildId, ts, ts],
  });
}

export async function saveSessionSettlement(
  sessionId: number,
  level: string,
  areas: Array<{ id: string; name: string; number: number }>,
): Promise<RobrunSessionSettlement> {
  await ensureSessionSettlement(sessionId);
  await dbClient.execute({
    sql: `UPDATE robrun_session_settlement
          SET level = ?, areas_json = ?, updated_at = ?, cleared_at = NULL
          WHERE session_id = ?`,
    args: [level.slice(0, 50), JSON.stringify(areas.slice(0, 100)), nowMs(), sessionId],
  });
  return (await getSessionSettlement(sessionId))!;
}

/** Keeps the archived row (and its data) but hides it from future panels. */
export async function clearSessionSettlement(sessionId: number): Promise<void> {
  await dbClient.execute({
    sql: `UPDATE robrun_session_settlement
          SET cleared_at = ?, updated_at = ?
          WHERE session_id = ? AND cleared_at IS NULL`,
    args: [nowMs(), nowMs(), sessionId],
  });
}

// ============================================================
// Info gallery images
// ============================================================
function infoBlob(value: unknown): Buffer | null {
  if (value == null) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value instanceof ArrayBuffer) return Buffer.from(new Uint8Array(value));
  if (typeof value === 'string') {
    try { return Buffer.from(value, 'base64'); } catch { return null; }
  }
  return null;
}

export async function setInfoImage(pageId: string, data: Buffer | null, mime: string | null): Promise<void> {
  if (!data) {
    await dbClient.execute({
      sql: 'DELETE FROM robrun_info_images WHERE guild_id = ? AND page_id = ?',
      args: [config.guildId, pageId],
    });
    return;
  }
  await dbClient.execute({
    sql: `INSERT INTO robrun_info_images (guild_id, page_id, mime, data, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(guild_id, page_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, updated_at = excluded.updated_at`,
    args: [config.guildId, pageId, mime, data, nowMs()],
  });
}

export async function getInfoImage(pageId: string): Promise<{ data: Buffer | null; mime: string | null }> {
  const res = await dbClient.execute({
    sql: 'SELECT data, mime FROM robrun_info_images WHERE guild_id = ? AND page_id = ?',
    args: [config.guildId, pageId],
  });
  const row = (res.rows[0] ?? {}) as Record<string, unknown>;
  return { data: infoBlob(row.data), mime: row.mime == null ? null : str(row.mime) };
}

export async function listInfoImagePages(): Promise<string[]> {
  const res = await dbClient.execute({
    sql: 'SELECT page_id FROM robrun_info_images WHERE guild_id = ? ORDER BY page_id',
    args: [config.guildId],
  });
  return res.rows.map((row) => str((row as any).page_id));
}

// ============================================================
// Wipe Manager
// ============================================================
export async function getWipeConfigRaw(): Promise<unknown> {
  const res = await dbClient.execute({
    sql: 'SELECT config_json FROM robrun_wipe_settings WHERE guild_id = ?',
    args: [config.guildId],
  });
  const raw = res.rows[0]?.config_json;
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try { return JSON.parse(raw); } catch { return {}; }
}

export async function saveWipeConfigRaw(value: unknown): Promise<void> {
  await dbClient.execute({
    sql: `INSERT INTO robrun_wipe_settings (guild_id, config_json, updated_at) VALUES (?, ?, ?)
          ON CONFLICT(guild_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
    args: [config.guildId, JSON.stringify(value ?? {}), nowMs()],
  });
}

export interface RobrunWipeLog {
  id: number;
  guild_id: string;
  session_id: number | null;
  trigger: string;
  channel_id: string | null;
  channel_type: string | null;
  deleted_count: number;
  failed_count: number;
  status: string;
  details: string | null;
  created_at: number;
}

export async function addWipeLog(input: {
  sessionId?: number | null;
  trigger: string;
  channelId?: string | null;
  channelType?: string | null;
  deletedCount?: number;
  failedCount?: number;
  status: string;
  details?: string | null;
}): Promise<void> {
  await dbClient.execute({
    sql: `INSERT INTO robrun_wipe_logs
      (guild_id, session_id, trigger, channel_id, channel_type, deleted_count, failed_count, status, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [
      config.guildId,
      input.sessionId ?? null,
      input.trigger,
      input.channelId ?? null,
      input.channelType ?? null,
      input.deletedCount ?? 0,
      input.failedCount ?? 0,
      input.status,
      input.details ?? null,
      nowMs(),
    ],
  });
}

export async function listWipeLogs(limit = 200): Promise<RobrunWipeLog[]> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM robrun_wipe_logs WHERE guild_id = ? ORDER BY id DESC LIMIT ?',
    args: [config.guildId, Math.max(1, Math.min(500, limit))],
  });
  return res.rows.map((row) => {
    const r = row as unknown as Record<string, unknown>;
    return {
      id: num(r.id),
      guild_id: str(r.guild_id),
      session_id: r.session_id == null ? null : num(r.session_id),
      trigger: str(r.trigger),
      channel_id: r.channel_id == null ? null : str(r.channel_id),
      channel_type: r.channel_type == null ? null : str(r.channel_type),
      deleted_count: num(r.deleted_count),
      failed_count: num(r.failed_count),
      status: str(r.status),
      details: r.details == null ? null : str(r.details),
      created_at: num(r.created_at),
    };
  });
}
