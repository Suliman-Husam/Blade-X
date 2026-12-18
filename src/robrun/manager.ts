// ============================================================
// Blade X — Robrun Manager · Lifecycle & orchestration
// ============================================================
// Source of truth is always Turso (started_at / expires_at / status).
// In-memory timers only trigger refreshes — they never own the state.
// ============================================================
import type { Client, Guild, GuildMember, TextChannel } from 'discord.js';
import { config } from '../config.js';
import {
  addRobrunParticipant,
  countRobrunParticipants,
  createRobrunSession,
  endRobrunSession,
  expireDueRobrunSessions,
  getActiveRobrunSession,
  getLatestRobrunSession,
  getRobrunImage,
  getRobrunSession,
  getRobrunSettings,
  listRobrunParticipants,
  listRobrunSessions,
  removeRobrunParticipant,
  saveRobrunSettings,
  updateRobrunSessionCode,
  updateRobrunSessionPanel,
} from './database.js';
import {
  buildRobrunPanelPayload,
  buildRobrunPayload,
  buildSessionVariables,
  formatAgeAndRemaining,
  formatSessionDuration,
  getEffectiveStatus,
  renderTemplate,
  type RobrunPanelView,
} from './panel.js';
import type { RobrunFeatureConfig } from './features.js';
import {
  clearSessionSettlement,
  ensureSessionSettlement,
  expirePendingVoiceInvites,
  getAnnouncement,
  getRobrunFeatures,
  getSessionSettlement,
} from './featuresDatabase.js';
import { lockRobrunSessionChannels, syncParticipantChannelAccess } from './channels.js';
import { grantConfiguredAutoJoinRole, releaseAutoJoinRoles, revokeSessionAutoJoinRoles } from './autoJoin.js';
import { checkScheduledWipe, runRobrunWipe } from './wipe.js';
import {
  ROBRUN_DURATION_MS,
  type RobrunSession,
  type RobrunSettings,
  type RobrunSessionStatus,
} from './types.js';

type EffectiveStatus = 'active' | 'expired' | 'ended' | 'unavailable';

export interface RobrunOperationResult<T = unknown> {
  ok: boolean;
  error?: string;
  data?: T;
}

export interface RobrunChannelValidation {
  ok: boolean;
  error?: string;
  missing?: string[];
  channelId?: string;
  channelName?: string;
}

export interface RobrunStateSnapshot {
  now: number;
  status: EffectiveStatus;
  activeSession: RobrunSession | null;
  latestSession: RobrunSession | null;
  currentSession: RobrunSession | null;
  joinedCount: number;
  age: string;
  remaining: string;
  ageMs: number;
  remainingMs: number;
  startedAt: number | null;
  expiresAt: number | null;
  endedAt: number | null;
  panelUrl: string | null;
  settings: RobrunSettings;
}

// ============================================================
// Serialize all panel writes to prevent duplicate messages
// when several participants click Join at the same moment.
// ============================================================
let panelQueue: Promise<unknown> = Promise.resolve();
function withPanelLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = panelQueue.then(fn, fn);
  panelQueue = run.then(() => undefined, () => undefined);
  return run;
}

export function getGuild(client: Client): Guild | undefined {
  return client?.guilds?.cache?.get(config.guildId);
}

export function validateRobrunChannel(client: Client, channelId: string | null): RobrunChannelValidation {
  if (!channelId || !/^\d{17,20}$/.test(channelId)) {
    return { ok: false, error: 'اختر قناة Discord صالحة أولًا. / Choose a valid Discord channel first.' };
  }
  const guild = getGuild(client);
  if (!guild) return { ok: false, error: 'السيرفر غير متاح — البوت غير جاهز.' };

  const channel = guild.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel) return { ok: false, error: 'القناة غير موجودة أو لا يراها البوت.' };
  if (typeof channel.isTextBased === 'function' && !channel.isTextBased()) {
    return { ok: false, error: 'القناة المحددة ليست قناة نصية.' };
  }
  if (typeof channel.isDMBased === 'function' && channel.isDMBased()) {
    return { ok: false, error: 'لا يمكن استخدام قناة خاصة (DM).' };
  }

  const me = guild.members.me;
  const perms = me && typeof channel.permissionsFor === 'function' ? channel.permissionsFor(me) : null;
  const missing: string[] = [];
  if (!perms?.has('ViewChannel')) missing.push('ViewChannel');
  if (!perms?.has('SendMessages')) missing.push('SendMessages');
  if (!perms?.has('ReadMessageHistory')) missing.push('ReadMessageHistory');
  if (missing.length > 0) {
    return {
      ok: false,
      error: `البوت يفتقد صلاحيات في القناة: ${missing.join(', ')}`,
      missing,
      channelId,
      channelName: channel.name,
    };
  }
  return { ok: true, channelId, channelName: channel.name };
}

async function fetchTextChannel(client: Client, channelId: string): Promise<TextChannel | null> {
  const guild = getGuild(client);
  const channel = guild?.channels.cache.get(channelId);
  if (!channel || !channel.isTextBased() || channel.isDMBased()) return null;
  return channel as TextChannel;
}

// ============================================================
// Panel publish / update
// ============================================================
let lastPanelSignature: string | null = null;

/** Content-only signature: skips redundant edits when nothing visible changed. */
function panelContentSignature(
  settings: RobrunSettings,
  features: RobrunFeatureConfig,
  session: RobrunSession | null,
  joinedCount: number,
  now = Date.now(),
): string {
  // Any non-active state renders the same single no-server line.
  if (!session || getEffectiveStatus(session, now) !== 'active') return 'no-server';
  // Age/remaining are displayed in days + hours, so refresh when the
  // rendered hour changes even if no other field changed.
  const endAt = session.ended_at ?? (session.status === 'active' ? Math.min(now, session.expires_at) : session.expires_at);
  const ageHours = Math.floor(Math.max(0, endAt - session.started_at) / 3_600_000);
  const remainingHours = Math.floor(Math.max(0, session.expires_at - now) / 3_600_000);
  return JSON.stringify({
    s: session.id,
    st: session.status,
    a: session.started_at,
    e: session.expires_at,
    c: session.server_code,
    n: joinedCount,
    ah: ageHours,
    rh: remainingHours,
    t: settings.title,
    te: settings.title_emoji,
    d: settings.description,
    f: settings.footer_text,
    b: [
      settings.button_label,
      settings.button_emoji,
      settings.button_style,
      settings.button_inactive_label,
      settings.button_inactive_emoji,
    ],
    m: settings.max_participants,
    i: [settings.has_image, settings.image_url],
    tx: settings.texts,
    em: settings.emojis,
    fe: features,
  });
}

async function publishPanelInner(
  client: Client,
  session: RobrunSession | null,
  opts: {
    targetChannelId?: string | null;
    forceNew?: boolean;
    previousChannelId?: string | null;
    previousMessageId?: string | null;
  } = {},
): Promise<{ ok: boolean; error?: string; messageId?: string; channelId?: string; created?: boolean }> {
  const settings = await getRobrunSettings();
  const features = await getRobrunFeatures();
  const targetChannelId = opts.targetChannelId || session?.panel_channel_id || settings.channel_id;
  const validation = validateRobrunChannel(client, targetChannelId ?? null);
  if (!validation.ok || !validation.channelId) return { ok: false, error: validation.error };

  const channel = await fetchTextChannel(client, validation.channelId);
  if (!channel) return { ok: false, error: 'تعذّر الوصول إلى القناة النصية.' };

  const [joinedCount, image] = await Promise.all([
    session ? countRobrunParticipants(session.id) : Promise.resolve(0),
    getRobrunImage(),
  ]);

  const freshSession = session ? ((await getRobrunSession(session.id)) ?? session) : null;
  const settlement = freshSession ? await getSessionSettlement(freshSession.id) : null;
  const announcement = features.announcements.activeId
    ? await getAnnouncement(features.announcements.activeId)
    : null;

  const view: RobrunPanelView = buildRobrunPanelPayload({
    client,
    settings,
    session: freshSession,
    joinedCount,
    image,
    features,
    settlement: settlement && !settlement.cleared_at
      ? { level: settlement.level, areas: settlement.areas }
      : null,
    announcement: announcement
      ? {
          title: announcement.title,
          content: announcement.content,
          imageUrl: announcement.image_url,
          emoji: announcement.emoji,
        }
      : null,
  });
  const payload = buildRobrunPayload(view);

  const candidateIds = [
    session?.panel_message_id,
    settings.panel_message_id,
  ].filter((v, i, arr): v is string => !!v && arr.indexOf(v) === i);

  let existingMessage = null;
  if (!opts.forceNew) {
    for (const id of candidateIds) {
      const msg = await channel.messages.fetch(id).catch(() => null);
      if (msg) { existingMessage = msg; break; }
    }
  }

  let messageId: string;
  let created = false;
  try {
    if (existingMessage) {
      await existingMessage.edit({
        ...(payload as any),
        attachments: [],
      });
      messageId = existingMessage.id;
    } else {
      const sent = await channel.send(payload as any);
      messageId = sent.id;
      created = true;
    }
  } catch (e: any) {
    console.error('[Robrun] ❌ panel publish failed:', e);
    return { ok: false, error: e?.message ?? 'failed to publish panel' };
  }

  if (freshSession) await updateRobrunSessionPanel(freshSession.id, validation.channelId, messageId);
  await saveRobrunSettings({ panel_message_id: messageId, channel_id: validation.channelId });
  lastPanelSignature = panelContentSignature(settings, features, freshSession, joinedCount);

  // Channel move: remove only the previously-known Robrun panel message.
  if (
    opts.previousMessageId &&
    opts.previousMessageId !== messageId &&
    opts.previousChannelId &&
    opts.previousChannelId !== validation.channelId
  ) {
    try {
      const oldChannel = await fetchTextChannel(client, opts.previousChannelId);
      const oldMsg = await oldChannel?.messages.fetch(opts.previousMessageId).catch(() => null);
      if (oldMsg) await oldMsg.delete().catch(() => {});
    } catch {
      /* never delete anything else */
    }
  }

  return { ok: true, messageId, channelId: validation.channelId, created };
}

export async function publishRobrunPanel(
  client: Client,
  session: RobrunSession | null,
  opts: Parameters<typeof publishPanelInner>[2] = {},
): Promise<{ ok: boolean; error?: string; messageId?: string; channelId?: string; created?: boolean }> {
  return withPanelLock(() => publishPanelInner(client, session, opts));
}

export async function refreshRobrunPanel(client: Client): Promise<RobrunOperationResult<{
  messageId?: string;
  channelId?: string;
  status?: string;
}>> {
  await expireDueRobrunSessions();
  const latest = await getLatestRobrunSession();
  const res = await publishRobrunPanel(client, latest ?? null);
  if (!res.ok) return { ok: false, error: res.error };
  return {
    ok: true,
    data: {
      messageId: res.messageId,
      channelId: res.channelId,
      status: latest ? getEffectiveStatus(latest) : 'unavailable',
    },
  };
}

export async function moveRobrunPanel(
  client: Client,
  channelId: string,
): Promise<RobrunOperationResult<{ messageId?: string; channelId: string; created?: boolean }>> {
  const validation = validateRobrunChannel(client, channelId);
  if (!validation.ok) return { ok: false, error: validation.error };

  const settings = await getRobrunSettings();
  const previousChannelId = settings.channel_id;
  const previousMessageId = settings.panel_message_id;
  const latest = await getLatestRobrunSession();

  if (!latest) {
    // No session yet: still keep exactly one panel, in the new channel.
    const moved = await publishRobrunPanel(client, null, {
      targetChannelId: channelId,
      forceNew: previousChannelId !== channelId,
      previousChannelId,
      previousMessageId,
    });
    if (!moved.ok) return { ok: false, error: moved.error };
    return { ok: true, data: { messageId: moved.messageId, channelId, created: moved.created } };
  }

  const res = await publishRobrunPanel(client, latest, {
    targetChannelId: channelId,
    forceNew: previousChannelId !== channelId,
    previousChannelId,
    previousMessageId,
  });
  if (!res.ok) return { ok: false, error: res.error };
  return { ok: true, data: { messageId: res.messageId, channelId, created: res.created } };
}

// ============================================================
// Lifecycle
// ============================================================
// Serializes start/end/restart so two admins clicking at once can never
// create two active sessions (or two panels) for the same guild.
let lifecycleQueue: Promise<unknown> = Promise.resolve();
function withLifecycleLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lifecycleQueue.then(fn, fn);
  lifecycleQueue = run.then(() => undefined, () => undefined);
  return run;
}

export async function startRobrunServer(
  client: Client,
  actor: string | null,
  durationMs?: number,
  ageMs?: number,
): Promise<RobrunOperationResult<{ session: RobrunSession; messageId?: string }>> {
  return withLifecycleLock(() => startRobrunServerInner(client, actor, durationMs, ageMs));
}

async function startRobrunServerInner(
  client: Client,
  actor: string | null,
  durationMs?: number,
  ageMs?: number,
): Promise<RobrunOperationResult<{ session: RobrunSession; messageId?: string }>> {
  await expireDueRobrunSessions();
  const existing = await getActiveRobrunSession();
  if (existing) {
    return { ok: false, error: 'يوجد سيرفر Robrun نشط بالفعل. استخدم Restart أو End أولًا.' };
  }

  const settings = await getRobrunSettings();
  const channelId = settings.channel_id;
  const check = validateRobrunChannel(client, channelId);
  if (!check.ok) return { ok: false, error: check.error };

  const duration = durationMs ?? ROBRUN_DURATION_MS;
  // A custom age only shifts started_at; expires_at stays started_at + duration.
  const age = Math.max(0, Math.min(ageMs ?? 0, duration - 60_000));
  const session = await createRobrunSession({
    guildId: config.guildId,
    serverCode: settings.server_code,
    startedAt: Date.now() - age,
    durationMs: duration,
    createdBy: actor,
    panelChannelId: channelId,
  });

  // Reuse the existing panel message; only a missing message creates a new one.
  const res = await publishRobrunPanel(client, session, { targetChannelId: channelId });
  if (!res.ok) {
    await endRobrunSession(session.id, 'ended', 'publish_failed');
    return { ok: false, error: `تم إنشاء الجلسة لكن فشل نشر اللوحة: ${res.error}` };
  }

  await ensureSessionSettlement(session.id);
  scheduleExpiryCheck(client, session);
  void runRobrunWipe(client, 'session_start', session.id).catch(() => undefined);
  return { ok: true, data: { session: (await getRobrunSession(session.id)) ?? session, messageId: res.messageId } };
}

async function finalizeRobrunSession(client: Client, session: RobrunSession): Promise<void> {
  await lockRobrunSessionChannels(client, session).catch(() => undefined);
  await releaseAutoJoinRoles(client, session.id).catch(() => undefined);
  await expirePendingVoiceInvites(session.id).catch(() => undefined);
  await clearSessionSettlement(session.id).catch(() => undefined);
  void runRobrunWipe(client, 'session_end', session.id).catch(() => undefined);
}

export async function endRobrunServer(
  client: Client,
  reason: 'manual' | 'restarted' = 'manual',
  actor: string | null = null,
): Promise<RobrunOperationResult<{ session: RobrunSession }>> {
  return withLifecycleLock(() => endRobrunServerInner(client, reason, actor));
}

async function endRobrunServerInner(
  client: Client,
  reason: 'manual' | 'restarted' = 'manual',
  actor: string | null = null,
): Promise<RobrunOperationResult<{ session: RobrunSession }>> {
  await expireDueRobrunSessions();
  const active = await getActiveRobrunSession();
  if (!active) return { ok: false, error: 'لا يوجد سيرفر نشط لإنهائه.' };

  await endRobrunSession(active.id, 'ended', reason === 'restarted' ? 'restarted' : `manual:${actor ?? 'dashboard'}`);
  const ended = (await getRobrunSession(active.id)) ?? active;

  const refresh = await publishRobrunPanel(client, ended);
  if (!refresh.ok) {
    console.warn('[Robrun] ⚠️ end succeeded but panel refresh failed:', refresh.error);
  }
  await finalizeRobrunSession(client, ended);
  scheduleExpiryCheck(client, ended);
  return { ok: true, data: { session: ended } };
}

export async function restartRobrunServer(
  client: Client,
  actor: string | null,
  durationMs?: number,
  ageMs?: number,
): Promise<RobrunOperationResult<{ session: RobrunSession; messageId?: string }>> {
  return withLifecycleLock(() => restartRobrunServerInner(client, actor, durationMs, ageMs));
}

async function restartRobrunServerInner(
  client: Client,
  actor: string | null,
  durationMs?: number,
  ageMs?: number,
): Promise<RobrunOperationResult<{ session: RobrunSession; messageId?: string }>> {
  await expireDueRobrunSessions();
  const active = await getActiveRobrunSession();
  if (active) {
    await endRobrunSession(active.id, 'ended', 'restarted');
    const ended = (await getRobrunSession(active.id)) ?? active;
    await publishRobrunPanel(client, ended).catch(() => undefined);
    await finalizeRobrunSession(client, ended);
  }

  const settings = await getRobrunSettings();
  const check = validateRobrunChannel(client, settings.channel_id);
  if (!check.ok) return { ok: false, error: check.error };

  const duration = durationMs ?? ROBRUN_DURATION_MS;
  const age = Math.max(0, Math.min(ageMs ?? 0, duration - 60_000));
  const session = await createRobrunSession({
    guildId: config.guildId,
    serverCode: settings.server_code,
    startedAt: Date.now() - age,
    durationMs: duration,
    createdBy: actor,
    panelChannelId: settings.channel_id,
  });

  const res = await publishRobrunPanel(client, session, { targetChannelId: settings.channel_id });
  if (!res.ok) {
    await endRobrunSession(session.id, 'ended', 'publish_failed');
    return { ok: false, error: `تم إنشاء الجلسة لكن فشل نشر اللوحة: ${res.error}` };
  }
  await ensureSessionSettlement(session.id);
  scheduleExpiryCheck(client, session);
  return { ok: true, data: { session: (await getRobrunSession(session.id)) ?? session, messageId: res.messageId } };
}

export async function setRobrunServerCode(
  client: Client,
  code: string,
): Promise<RobrunOperationResult<{ panelUpdated: boolean; panelError?: string }>> {
  const clean = (code ?? '').slice(0, 100);
  await saveRobrunSettings({ server_code: clean });
  const latest = await getLatestRobrunSession();
  if (latest && latest.status === 'active') {
    await updateRobrunSessionCode(latest.id, clean);
  }
  let panelUpdated = false;
  let panelError: string | undefined;
  if (latest) {
    const res = await publishRobrunPanel(client, latest);
    panelUpdated = res.ok;
    if (!res.ok) panelError = res.error;
  }
  return { ok: true, data: { panelUpdated, panelError } };
}

// ============================================================
// Join flow (Discord button)
// ============================================================
export type JoinOutcome = 'added' | 'duplicate' | 'full' | 'expired' | 'ended' | 'unavailable' | 'stale' | 'error';

export interface JoinResult {
  outcome: JoinOutcome;
  joinedCount: number;
  sessionId?: number;
  message: string;
}

/**
 * Renders a join-result text with the same variables used by the panel.
 * Without this, `{joined_count}` would be shown literally to the member.
 */
function renderJoinMessage(
  client: Client,
  settings: RobrunSettings,
  session: RobrunSession | null,
  joinedCount: number,
  status: 'active' | 'expired' | 'ended' | 'unavailable',
  key: string,
): string {
  const template = settings.texts[key] ?? '';
  if (!template) return '';
  const vars = buildSessionVariables({ client, settings, session, joinedCount, status });
  return renderTemplate(template, vars);
}

export async function joinRobrunSession(
  client: Client,
  input: {
    userId: string;
    username?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
    messageId?: string | null;
    isBot?: boolean;
    expectedSessionId?: number | null;
  },
): Promise<JoinResult> {
  if (input.isBot) {
    return { outcome: 'error', joinedCount: 0, message: 'البوتات لا يمكنها التسجيل.' };
  }

  await expireDueRobrunSessions();
  const settings = await getRobrunSettings();
  const active = await getActiveRobrunSession();
  if (!active) {
    const latest = await getLatestRobrunSession();
    const outcome: JoinOutcome = latest ? (latest.status === 'expired' ? 'expired' : 'ended') : 'unavailable';
    const status = outcome === 'unavailable' ? 'unavailable' : outcome === 'ended' ? 'ended' : 'expired';
    return {
      outcome,
      joinedCount: latest?.participant_count ?? 0,
      message: renderJoinMessage(
        client,
        settings,
        latest ?? null,
        latest?.participant_count ?? 0,
        status,
        outcome === 'unavailable' ? 'join_unavailable' : 'join_expired',
      ),
    };
  }

  if (active.expires_at <= Date.now()) {
    await endRobrunSession(active.id, 'expired', 'expired', active.expires_at);
    const ended = (await getRobrunSession(active.id)) ?? active;
    await publishRobrunPanel(client, ended).catch(() => undefined);
    const joinedCount = await countRobrunParticipants(active.id);
    return {
      outcome: 'expired',
      joinedCount,
      sessionId: active.id,
      message: renderJoinMessage(client, settings, ended, joinedCount, 'expired', 'join_expired'),
    };
  }

  // Reject confirmations/buttons that belong to an older session.
  if (input.expectedSessionId != null && active.id !== input.expectedSessionId) {
    const joinedCount = await countRobrunParticipants(active.id);
    return {
      outcome: 'stale',
      joinedCount,
      sessionId: active.id,
      message: renderJoinMessage(client, settings, active, joinedCount, 'active', 'join_stale'),
    };
  }

  // Reject buttons that belong to an older panel/session.
  if (active.panel_message_id && input.messageId && input.messageId !== active.panel_message_id) {
    const joinedCount = await countRobrunParticipants(active.id);
    return {
      outcome: 'stale',
      joinedCount,
      sessionId: active.id,
      message: renderJoinMessage(client, settings, active, joinedCount, 'active', 'join_stale'),
    };
  }

  const result = await addRobrunParticipant({
    sessionId: active.id,
    userId: input.userId,
    username: input.username ?? null,
    displayName: input.displayName ?? null,
    avatarUrl: input.avatarUrl ?? null,
    addedBy: null,
    source: 'join',
    maxParticipants: settings.max_participants,
  });

  const joinedCount = await countRobrunParticipants(active.id);
  if (result === 'added') {
    await syncParticipantChannelAccess(client, active.id, input.userId, true);
    await publishRobrunPanel(client, active).catch((e) => console.error('[Robrun] panel refresh after join:', e));
    return {
      outcome: 'added',
      joinedCount,
      sessionId: active.id,
      message: renderJoinMessage(client, settings, active, joinedCount, 'active', 'join_success'),
    };
  }
  if (result === 'duplicate') {
    return {
      outcome: 'duplicate',
      joinedCount,
      sessionId: active.id,
      message: renderJoinMessage(client, settings, active, joinedCount, 'active', 'join_already'),
    };
  }
  return {
    outcome: 'full',
    joinedCount,
    sessionId: active.id,
    message: renderJoinMessage(client, settings, active, joinedCount, 'active', 'join_full'),
  };
}

// ============================================================
// Dashboard participant management (same storage/logic as Join)
// ============================================================
export async function addParticipantFromDashboard(
  client: Client,
  userId: string,
  actor: string | null,
): Promise<RobrunOperationResult<{ joinedCount: number }>> {
  if (!/^\d{17,20}$/.test(userId)) return { ok: false, error: 'User ID غير صالح.' };
  await expireDueRobrunSessions();
  const active = await getActiveRobrunSession();
  if (!active) return { ok: false, error: 'لا يوجد سيرفر نشط. ابدأ سيرفرًا أولًا.' };
  if (active.expires_at <= Date.now()) return { ok: false, error: 'انتهت مدة الجلسة.' };

  const settings = await getRobrunSettings();
  let member: GuildMember | null = null;
  try {
    const guild = getGuild(client);
    member = guild ? await guild.members.fetch(userId).catch(() => null) : null;
  } catch { member = null; }

  const result = await addRobrunParticipant({
    sessionId: active.id,
    userId,
    username: member?.user.username ?? null,
    displayName: member?.displayName ?? null,
    avatarUrl: member?.user.displayAvatarURL({ size: 128, extension: 'png' }) ?? null,
    addedBy: actor ?? 'dashboard',
    source: 'dashboard',
    maxParticipants: settings.max_participants,
  });

  const joinedCount = await countRobrunParticipants(active.id);
  if (result === 'added') {
    // Same automatic role as the voice consent flow.
    await grantConfiguredAutoJoinRole(client, active.id, userId);
    await syncParticipantChannelAccess(client, active.id, userId, true);
    await publishRobrunPanel(client, active).catch(() => undefined);
    return { ok: true, data: { joinedCount } };
  }
  if (result === 'duplicate') return { ok: false, error: settings.texts.add_duplicate || 'العضو مضاف بالفعل.' };
  return { ok: false, error: settings.texts.add_full || 'اكتمل العدد.' };
}

export async function removeParticipantFromDashboard(
  client: Client,
  userId: string,
): Promise<RobrunOperationResult<{ joinedCount: number }>> {
  const latest = await getLatestRobrunSession();
  if (!latest) return { ok: false, error: 'لا توجد جلسة.' };
  const removed = await removeRobrunParticipant(latest.id, userId);
  if (!removed) return { ok: false, error: 'العضو غير موجود في الجلسة.' };
  const joinedCount = await countRobrunParticipants(latest.id);
  // Remove the role only if this system granted it; pre-existing roles stay.
  await revokeSessionAutoJoinRoles(client, latest.id, userId);
  await syncParticipantChannelAccess(client, latest.id, userId, false);
  if (latest.status === 'active') {
    await publishRobrunPanel(client, latest).catch(() => undefined);
  }
  return { ok: true, data: { joinedCount } };
}

// ============================================================
// State for Dashboard
// ============================================================
export async function getRobrunState(): Promise<RobrunStateSnapshot> {
  await expireDueRobrunSessions();
  const now = Date.now();
  const settings = await getRobrunSettings();
  const active = (await getActiveRobrunSession()) ?? null;
  const latest = (await getLatestRobrunSession()) ?? null;
  const current = active ?? latest;
  const status = getEffectiveStatus(current, now);
  const joinedCount = current ? await countRobrunParticipants(current.id) : 0;

  const startedAt = current?.started_at ?? null;
  const expiresAt = current?.expires_at ?? null;
  const endedAt = current?.ended_at ?? (status === 'expired' ? expiresAt : null);
  const ageMs = startedAt ? Math.max(0, (endedAt ?? now) - startedAt) : 0;
  const remainingMs = expiresAt ? Math.max(0, expiresAt - now) : 0;

  const vars = buildSessionVariables({
    client: (globalThis as any).__bladeClient as Client,
    settings,
    session: current,
    joinedCount,
    status,
  });

  const panelUrl = current?.panel_channel_id && current?.panel_message_id
    ? `https://discord.com/channels/${config.guildId}/${current.panel_channel_id}/${current.panel_message_id}`
    : null;

  return {
    now,
    status,
    activeSession: active,
    latestSession: latest,
    currentSession: current,
    joinedCount,
    age: String(vars.server_age ?? ''),
    remaining: String(vars.remaining_time ?? ''),
    ageMs,
    remainingMs,
    startedAt,
    expiresAt,
    endedAt,
    panelUrl,
    settings,
  };
}

export interface RobrunLiveState {
  now: number;
  status: EffectiveStatus;
  session: RobrunSession | null;
  joinedCount: number;
  age: string;
  remaining: string;
  ageMs: number;
  remainingMs: number;
  statusText: string;
  serverCode: string;
  channelId: string | null;
  panelUrl: string | null;
  maxParticipants: number;
}

/**
 * Lightweight snapshot for automatic dashboard polling.
 * Read-only (no expiry writes): the effective status is derived from
 * `expires_at`, so a session shows Expired the moment the window ends.
 */
export async function getRobrunLiveState(): Promise<RobrunLiveState> {
  const now = Date.now();
  const [settings, active] = await Promise.all([getRobrunSettings(), getActiveRobrunSession()]);
  const session = active ?? (await getLatestRobrunSession()) ?? null;
  const status = getEffectiveStatus(session, now);
  const joinedCount = session ? await countRobrunParticipants(session.id) : 0;

  const endAt = session?.ended_at ?? (status === 'active' ? now : session?.expires_at ?? now);
  const ageMs = session ? Math.max(0, endAt - session.started_at) : 0;
  const remainingMs = session ? Math.max(0, session.expires_at - now) : 0;
  const times = formatAgeAndRemaining(ageMs, remainingMs);

  const panelUrl = session?.panel_channel_id && session?.panel_message_id
    ? `https://discord.com/channels/${config.guildId}/${session.panel_channel_id}/${session.panel_message_id}`
    : null;

  return {
    now,
    status,
    session,
    joinedCount,
    age: times.age,
    remaining: times.remaining,
    ageMs,
    remainingMs,
    statusText: renderTemplate(settings.texts[`status_${status}`] ?? '', {}),
    serverCode: session?.server_code || settings.server_code || '',
    channelId: settings.channel_id,
    panelUrl,
    maxParticipants: settings.max_participants,
  };
}

export async function getFullRobrunState(): Promise<{
  state: RobrunStateSnapshot;
  sessions: Array<RobrunSession & { duration: string }>;
  currentParticipants: Awaited<ReturnType<typeof listRobrunParticipants>>;
}> {
  const state = await getRobrunState();
  const sessions = await listRobrunSessions(config.guildId, 100);
  const currentParticipants = state.currentSession
    ? await listRobrunParticipants(state.currentSession.id)
    : [];
  return {
    state,
    sessions: sessions.map((s) => ({ ...s, duration: formatSessionDuration(s) })),
    currentParticipants,
  };
}

// ============================================================
// Scheduler — DB is the source of truth, timer only refreshes UI
// ============================================================
let scheduler: NodeJS.Timeout | null = null;
let schedulerRunning = false;
let expiryTimer: NodeJS.Timeout | null = null;

/**
 * Wakes up exactly when the active session's 7-day window ends, so the
 * Discord panel switches to Expired without waiting for the 5-minute sweep.
 */
function scheduleExpiryCheck(client: Client, session: RobrunSession | null): void {
  if (expiryTimer) { clearTimeout(expiryTimer); expiryTimer = null; }
  if (!session || session.status !== 'active') return;
  const delay = Math.min(
    Math.max(session.expires_at - Date.now() + 1_500, 1_500),
    24 * 60 * 60_000,
  );
  expiryTimer = setTimeout(() => {
    expiryTimer = null;
    void runRobrunMaintenance(client, true);
  }, delay);
  expiryTimer.unref?.();
}

export async function runRobrunMaintenance(client: Client, forceRefresh = false): Promise<void> {
  if (schedulerRunning) return;
  if (!client.isReady()) return;
  schedulerRunning = true;
  try {
    const expiredCount = await expireDueRobrunSessions();
    const latest = await getLatestRobrunSession();
    scheduleExpiryCheck(client, latest ?? null);

    const settings = await getRobrunSettings();
    const features = await getRobrunFeatures();
    const joinedCount = latest
      ? (latest.participant_count ?? (await countRobrunParticipants(latest.id)))
      : 0;

    // Expired/ended sessions keep their history but lose write access
    // and every role that this system granted them.
    if (latest && getEffectiveStatus(latest) !== 'active') {
      await finalizeRobrunSession(client, latest);
    }

    // The single panel message is tracked by the session first, then settings
    // (which survives restarts and sessions being created/ended).
    const panelChannelId = latest?.panel_channel_id ?? settings.channel_id;
    const panelMessageId = latest?.panel_message_id ?? settings.panel_message_id;

    // A deleted panel must be recreated exactly once, not duplicated.
    let panelMissing = false;
    if (panelMessageId && panelChannelId) {
      const channel = await fetchTextChannel(client, panelChannelId);
      if (!channel) panelMissing = true;
      else {
        const msg = await channel.messages.fetch(panelMessageId).catch(() => null);
        if (!msg) panelMissing = true;
      }
    } else if (settings.channel_id) {
      panelMissing = true;
    }

    const signature = panelContentSignature(settings, features, latest ?? null, joinedCount);
    const shouldRefresh =
      forceRefresh || expiredCount > 0 || panelMissing || signature !== lastPanelSignature;

    if (shouldRefresh && settings.channel_id) {
      const res = await publishRobrunPanel(client, latest ?? null);
      if (!res.ok) console.warn('[Robrun] ⚠️ maintenance panel refresh:', res.error);
    }

    // Scheduled wipe is driven by the persisted nextWipeAt, not by uptime.
    void checkScheduledWipe(client).catch(() => undefined);
  } catch (e) {
    console.error('[Robrun] ❌ maintenance failed:', e);
  } finally {
    schedulerRunning = false;
  }
}

export function startRobrunScheduler(client: Client): void {
  if (scheduler) return;
  // Restore/verify the existing panel once the bot is ready, then keep it fresh.
  setTimeout(() => { void runRobrunMaintenance(client, true); }, 3_000);
  scheduler = setInterval(() => { void runRobrunMaintenance(client); }, 5 * 60_000);
  scheduler.unref?.();
  console.log('[Blade X] ✅ Robrun Manager scheduler started (5m)');
}

export function stopRobrunScheduler(): void {
  if (scheduler) clearInterval(scheduler);
  scheduler = null;
  if (expiryTimer) clearTimeout(expiryTimer);
  expiryTimer = null;
}

export { ROBRUN_DURATION_MS };
export type { RobrunSessionStatus, EffectiveStatus };
