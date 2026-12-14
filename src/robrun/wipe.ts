// ============================================================
// Blade X — Robrun Manager · Wipe Manager
// ============================================================
// Deletes content (never channels) from explicitly selected channels.
// Runs under a single lock, logs every channel result and records the
// next scheduled run in Turso so a bot restart cannot repeat a wipe.
// ============================================================
import {
  ChannelType,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SeparatorBuilder,
  TextDisplayBuilder,
  type Client,
  type ForumChannel,
  type Guild,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import { config } from '../config.js';
import { getLatestRobrunSession, getRobrunSettings } from './database.js';
import {
  addWipeLog,
  getWipeConfigRaw,
  listWipeLogs,
  saveWipeConfigRaw,
} from './featuresDatabase.js';

export interface RobrunWipeConfig {
  enabled: boolean;
  channelIds: string[];
  intervalDays: number;
  wipeOnSessionEnd: boolean;
  wipeOnSessionStart: boolean;
  protectPanelMessage: boolean;
  lastWipeAt: number;
  nextWipeAt: number;
  lastSessionId: number | null;
  announcement: {
    enabled: boolean;
    channelId: string;
    title: string;
    text: string;
    emoji: string;
    imageUrl: string;
    accentColor: string;
    footer: string;
  };
}

export const DEFAULT_WIPE_CONFIG: RobrunWipeConfig = {
  enabled: false,
  channelIds: [],
  intervalDays: 7,
  wipeOnSessionEnd: true,
  wipeOnSessionStart: true,
  protectPanelMessage: true,
  lastWipeAt: 0,
  nextWipeAt: 0,
  lastSessionId: null,
  announcement: {
    enabled: true,
    channelId: '',
    title: 'NEW WIPE STARTED',
    text: 'بدأ أسبوع جديد!\n\nجهّزوا أنفسكم، ونظّموا مواردكم، وابدؤوا رحلتكم من جديد.\nA new ROB RUN week begins. Prepare your base, stack your resources and claim your territory.',
    emoji: '🔥',
    imageUrl: '',
    accentColor: '#f59e0b',
    footer: 'Blade X · ROB RUN Wipe Manager',
  },
};

type Dict = Record<string, unknown>;

function obj(value: unknown): Dict {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {};
}

function str(value: unknown, fallback: string, max = 2000): string {
  return typeof value === 'string' ? value.slice(0, max) : fallback;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function int(value: unknown, fallback: number, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function ids(value: unknown, fallback: string[]): string[] {
  if (!Array.isArray(value)) return fallback;
  return [...new Set(value.filter((v): v is string => typeof v === 'string' && /^\d{17,20}$/.test(v)))].slice(0, 200);
}

export function normalizeWipeConfig(raw: unknown, base: RobrunWipeConfig = DEFAULT_WIPE_CONFIG): RobrunWipeConfig {
  const root = obj(raw);
  const ann = { ...base.announcement, ...obj(root.announcement) };
  return {
    enabled: bool(root.enabled, base.enabled),
    channelIds: ids(root.channelIds, base.channelIds),
    intervalDays: int(root.intervalDays, base.intervalDays, 1, 365),
    wipeOnSessionEnd: bool(root.wipeOnSessionEnd, base.wipeOnSessionEnd),
    wipeOnSessionStart: bool(root.wipeOnSessionStart, base.wipeOnSessionStart),
    protectPanelMessage: bool(root.protectPanelMessage, base.protectPanelMessage),
    lastWipeAt: int(root.lastWipeAt, base.lastWipeAt, 0, Number.MAX_SAFE_INTEGER),
    nextWipeAt: int(root.nextWipeAt, base.nextWipeAt, 0, Number.MAX_SAFE_INTEGER),
    lastSessionId: root.lastSessionId == null ? base.lastSessionId : int(root.lastSessionId, 0, 0, Number.MAX_SAFE_INTEGER),
    announcement: {
      enabled: bool(ann.enabled, base.announcement.enabled),
      channelId: str(ann.channelId, base.announcement.channelId, 20),
      title: str(ann.title, base.announcement.title, 256),
      text: str(ann.text, base.announcement.text, 3900),
      emoji: str(ann.emoji, base.announcement.emoji, 100),
      imageUrl: str(ann.imageUrl, base.announcement.imageUrl, 2000),
      accentColor: /^#[0-9a-fA-F]{6}$/.test(str(ann.accentColor, '')) ? str(ann.accentColor, '#f59e0b') : base.announcement.accentColor,
      footer: str(ann.footer, base.announcement.footer, 200),
    },
  };
}

export async function getWipeConfig(): Promise<RobrunWipeConfig> {
  return normalizeWipeConfig(await getWipeConfigRaw());
}

export async function saveWipeConfig(patch: unknown): Promise<RobrunWipeConfig> {
  const current = await getWipeConfig();
  const next = normalizeWipeConfig(patch, current);
  if (
    next.enabled &&
    (next.nextWipeAt === 0 || next.intervalDays !== current.intervalDays || (!current.enabled && next.enabled))
  ) {
    next.nextWipeAt = (next.lastWipeAt || Date.now()) + next.intervalDays * 86_400_000;
  }
  await saveWipeConfigRaw(next);
  return next;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getGuild(client: Client): Guild | undefined {
  return client.guilds.cache.get(config.guildId);
}

async function protectedMessageIds(): Promise<Set<string>> {
  const ids = new Set<string>();
  const settings = await getRobrunSettings();
  if (settings.panel_message_id) ids.add(settings.panel_message_id);
  const latest = await getLatestRobrunSession();
  if (latest?.panel_message_id) ids.add(latest.panel_message_id);
  return ids;
}

async function wipeTextChannel(
  channel: TextChannel,
  protectedIds: Set<string>,
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  let before: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const batch = await channel.messages.fetch({ limit: 100, before }).catch(() => null);
    if (!batch || batch.size === 0) break;
    const all = [...batch.values()];
    before = all[all.length - 1]?.id;
    const candidates = all.filter((m) => !protectedIds.has(m.id));
    if (candidates.length === 0) continue;

    const cutoff = Date.now() - 14 * 86_400_000;
    const recent = candidates.filter((m) => m.createdTimestamp > cutoff);
    const old = candidates.filter((m) => m.createdTimestamp <= cutoff);

    for (let i = 0; i < recent.length; i += 100) {
      const chunk = recent.slice(i, i + 100);
      try {
        if (chunk.length === 1) await chunk[0].delete();
        else await channel.bulkDelete(chunk, true);
        deleted += chunk.length;
      } catch {
        for (const m of chunk) {
          try { await m.delete(); deleted++; } catch { failed++; }
          await sleep(250);
        }
      }
      await sleep(500);
    }
    for (const m of old) {
      try { await m.delete(); deleted++; } catch { failed++; }
      await sleep(250);
    }
  }
  return { deleted, failed };
}

async function wipeForumChannel(
  channel: ForumChannel,
): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  const remove = async (thread: ThreadChannel): Promise<void> => {
    try { await thread.delete(); deleted++; } catch { failed++; }
    await sleep(350);
  };

  const active = await channel.threads.fetchActive().catch(() => null);
  if (active) for (const thread of active.threads.values()) await remove(thread);

  for (const type of ['public', 'private'] as const) {
    let before: string | undefined;
    for (let page = 0; page < 100; page++) {
      const archived = await channel.threads.fetchArchived({ limit: 100, type, before }).catch(() => null);
      if (!archived || archived.threads.size === 0) break;
      for (const thread of archived.threads.values()) await remove(thread);
      if (!archived.hasMore) break;
      before = archived.threads.last()?.id;
    }
  }
  return { deleted, failed };
}

async function sendWipeAnnouncement(
  client: Client,
  cfg: RobrunWipeConfig,
  sessionId: number | null,
): Promise<boolean> {
  const a = cfg.announcement;
  if (!a.enabled || !a.channelId) return false;
  const guild = getGuild(client);
  const channel = guild?.channels.cache.get(a.channelId);
  if (!channel || !channel.isTextBased()) return false;
  const container = new ContainerBuilder().setAccentColor(
    /^#[0-9a-fA-F]{6}$/.test(a.accentColor) ? Number.parseInt(a.accentColor.slice(1), 16) : 0xf59e0b,
  );
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(`## ${a.emoji ? `${a.emoji} ` : ''}${a.title}`.slice(0, 4000)),
    new TextDisplayBuilder().setContent(a.text.slice(0, 3900)),
  );
  if (a.imageUrl && /^https?:\/\//i.test(a.imageUrl)) {
    try {
      container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(
          new MediaGalleryItemBuilder().setURL(a.imageUrl).setDescription('wipe'),
        ),
      );
    } catch { /* invalid image */ }
  }
  const startedAt = Math.floor(Date.now() / 1000);
  const footer = `${a.footer}${a.footer ? ' · ' : ''}<t:${startedAt}:F>${sessionId ? ` · Session #${sessionId}` : ''}`;
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(`-# ${footer}`.slice(0, 4000)));
  try {
    await (channel as any).send({
      components: [container],
      flags: MessageFlags.IsComponentsV2,
      allowedMentions: { parse: [] },
    });
    return true;
  } catch {
    return false;
  }
}

export interface WipeResult {
  ok: boolean;
  running?: boolean;
  deleted: number;
  failed: number;
  channels: number;
  announcementSent: boolean;
  error?: string;
}

let wipeRunning = false;

export async function runRobrunWipe(
  client: Client,
  trigger: 'manual' | 'scheduled' | 'session_start' | 'session_end',
  sessionId?: number | null,
): Promise<WipeResult> {
  if (wipeRunning) return { ok: false, running: true, deleted: 0, failed: 0, channels: 0, announcementSent: false, error: 'Wipe already running' };
  wipeRunning = true;
  const cfg = await getWipeConfig();
  let deleted = 0;
  let failed = 0;
  let channels = 0;
  try {
    if (!cfg.enabled) return { ok: false, deleted, failed, channels, announcementSent: false, error: 'Wipe Manager is disabled.' };
    if (cfg.channelIds.length === 0) return { ok: false, deleted, failed, channels, announcementSent: false, error: 'No channels selected.' };
    if (trigger === 'session_start' && !cfg.wipeOnSessionStart) return { ok: true, deleted, failed, channels, announcementSent: false };
    if (trigger === 'session_end') {
      if (!cfg.wipeOnSessionEnd) return { ok: true, deleted, failed, channels, announcementSent: false };
      if (sessionId && cfg.lastSessionId === sessionId) return { ok: true, deleted, failed, channels, announcementSent: false };
    }

    const guild = getGuild(client);
    if (!guild) return { ok: false, deleted, failed, channels, announcementSent: false, error: 'Guild not ready.' };
    const protectedIds = cfg.protectPanelMessage ? await protectedMessageIds() : new Set<string>();

    for (const channelId of cfg.channelIds) {
      const channel = guild.channels.cache.get(channelId)
        ?? await guild.channels.fetch(channelId).catch(() => null);
      if (!channel) {
        failed++;
        await addWipeLog({ sessionId, trigger, channelId, status: 'missing', details: 'Channel not found' });
        continue;
      }
      channels++;
      try {
        if (channel.type === ChannelType.GuildText || channel.type === ChannelType.GuildAnnouncement) {
          const result = await wipeTextChannel(channel as TextChannel, protectedIds);
          deleted += result.deleted;
          failed += result.failed;
          await addWipeLog({ sessionId, trigger, channelId, channelType: 'text', deletedCount: result.deleted, failedCount: result.failed, status: result.failed ? 'partial' : 'success' });
        } else if (channel.type === ChannelType.GuildForum) {
          const result = await wipeForumChannel(channel as ForumChannel);
          deleted += result.deleted;
          failed += result.failed;
          await addWipeLog({ sessionId, trigger, channelId, channelType: 'forum', deletedCount: result.deleted, failedCount: result.failed, status: result.failed ? 'partial' : 'success' });
        } else {
          failed++;
          await addWipeLog({ sessionId, trigger, channelId, channelType: String(channel.type), status: 'unsupported' });
        }
      } catch (e: any) {
        failed++;
        await addWipeLog({ sessionId, trigger, channelId, status: 'failed', details: e?.message ?? 'unknown' });
      }
    }

    cfg.lastWipeAt = Date.now();
    cfg.nextWipeAt = cfg.lastWipeAt + cfg.intervalDays * 86_400_000;
    if (trigger === 'session_start' || trigger === 'session_end') cfg.lastSessionId = sessionId ?? cfg.lastSessionId;
    await saveWipeConfigRaw(cfg);

    // Only announce a successful wipe, never a failed one.
    let announcementSent = false;
    if (failed === 0 && channels > 0) {
      announcementSent = await sendWipeAnnouncement(client, cfg, sessionId ?? null);
    }
    return { ok: failed === 0, deleted, failed, channels, announcementSent };
  } catch (e: any) {
    await addWipeLog({ sessionId, trigger, status: 'failed', details: e?.message ?? 'unknown' }).catch(() => undefined);
    return { ok: false, deleted, failed, channels, announcementSent: false, error: e?.message ?? 'wipe failed' };
  } finally {
    wipeRunning = false;
  }
}

/** Called by the Robrun maintenance sweep; never repeats a stored due run. */
export async function checkScheduledWipe(client: Client): Promise<void> {
  const cfg = await getWipeConfig();
  if (!cfg.enabled || !cfg.nextWipeAt || cfg.nextWipeAt > Date.now()) return;
  await runRobrunWipe(client, 'scheduled');
}

export async function previewWipe(client: Client): Promise<Array<{
  id: string; name: string; type: string; exists: boolean; protectedPanel?: boolean; expected: string;
}>> {
  const cfg = await getWipeConfig();
  const guild = getGuild(client);
  const protectedIds = await protectedMessageIds();
  const out: Array<{ id: string; name: string; type: string; exists: boolean; protectedPanel?: boolean; expected: string }> = [];
  for (const id of cfg.channelIds) {
    const channel: any = guild?.channels.cache.get(id) ?? await guild?.channels.fetch(id).catch(() => null);
    let expected = '—';
    if (channel?.type === ChannelType.GuildText || channel?.type === ChannelType.GuildAnnouncement) {
      const sample = await channel.messages.fetch({ limit: 100 }).catch(() => null);
      expected = sample ? `~${sample.size}${sample.size >= 100 ? '+' : ''} رسالة` : 'غير متاح';
    } else if (channel?.type === ChannelType.GuildForum) {
      const active = await channel.threads.fetchActive().catch(() => null);
      const archived = await channel.threads.fetchArchived({ limit: 100, type: 'public' }).catch(() => null);
      const n = (active?.threads.size ?? 0) + (archived?.threads.size ?? 0);
      expected = `~${n}${archived?.hasMore ? '+' : ''} منشور`;
    }
    out.push({
      id,
      name: channel?.name ?? 'Unknown',
      type: channel?.type === ChannelType.GuildForum ? 'forum' : channel?.type === ChannelType.GuildText ? 'text' : String(channel?.type ?? 'missing'),
      exists: !!channel,
      protectedPanel: protectedIds.size > 0,
      expected,
    });
  }
  return out;
}

export { listWipeLogs };
