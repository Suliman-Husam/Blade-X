// ============================================================
// Blade X — Robrun Manager · Discord panel renderer
// ============================================================
import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  ContainerBuilder,
  MediaGalleryBuilder,
  MediaGalleryItemBuilder,
  MessageFlags,
  SectionBuilder,
  SeparatorBuilder,
  TextDisplayBuilder,
  ThumbnailBuilder,
  type Client,
} from 'discord.js';
import { config } from '../config.js';
import {
  DEFAULT_ROBRUN_FEATURES,
  type RobrunFeatureConfig,
} from './features.js';
import {
  ROBRUN_DURATION_MS,
  type RobrunSession,
  type RobrunSettings,
} from './types.js';

export interface RobrunPanelView {
  container: ContainerBuilder;
  files: AttachmentBuilder[];
  isActive: boolean;
}

/** The only content shown while no Robrun session is active. */
export const ROBRUN_NO_SERVER_LINE = '🔴 **Server Status:** Currently no server';

export const ROBRUN_BUTTON_IDS = {
  join: 'robrun:join',
  info: 'robrun:info',
  help: 'robrun:help',
  clan: 'robrun:clan',
} as const;

type RobrunEffectiveStatus = 'active' | 'expired' | 'ended' | 'unavailable';

/** Settlement block rendered directly below Remaining. */
export function buildSettlementText(
  features: RobrunFeatureConfig,
  data?: { level: string; areas: Array<{ name: string; number: number }> } | null,
  emojiOverride?: string,
): string {
  const s = features.settlement;
  if (!s.enabled) return '';
  const rawEmoji = emojiOverride ?? s.emoji;
  const emoji = rawEmoji ? `${rawEmoji} ` : '';
  const lines = [`**${emoji}${s.title || 'Settlement'}**`];
  if (data?.level) lines.push(`**Level:** ${data.level}`);
  for (const area of data?.areas ?? []) lines.push(`> **#${area.number}** · ${area.name}`);
  return lines.join('\n');
}

export interface RobrunPanelAnnouncement {
  title: string;
  content: string;
  imageUrl?: string | null;
  emoji?: string | null;
}

/** Conflict announcement block rendered inside the main panel. */
export function buildConflictText(features: RobrunFeatureConfig, emojiOverride?: string): string {
  const c = features.conflict;
  if (!c.enabled) return '';
  const rawEmoji = emojiOverride ?? c.emoji;
  const lines: string[] = [`## ${rawEmoji ? `${rawEmoji} ` : ''}${c.title || 'Conflict'}`];
  const location = c.locations.find((l) => l.id === c.selectedLocationId)?.name;
  if (location) lines.push(`**${c.locationLabel}:** ${location}`);
  if (c.time > 0) {
    const unix = Math.floor(c.time / 1000);
    lines.push(`**${c.timeLabel}:** <t:${unix}:${c.timeFormat || 'F'}> · <t:${unix}:R>`);
  }
  if (c.income > 0) {
    lines.push(`**${c.incomeLabel}:** ${c.income.toLocaleString('en-US')}${c.currency ? ` ${c.currency}` : ''}`);
  }
  if (c.leaderMessage) {
    lines.push(`**${c.leaderLabel}:**`);
    lines.push(...c.leaderMessage.split('\n').map((line) => `> ${line}`));
  }
  if (c.footerText) lines.push(`-# ${c.footerText}`);
  return lines.join('\n');
}

function getGuild(client: Client) {
  return client?.guilds?.cache?.get(config.guildId);
}

/** Resolves a Unicode emoji, raw snowflake or <:name:id> to a real Discord emoji markup. */
export function resolveEmoji(client: Client, raw: string | null | undefined): string {
  const value = (raw ?? '').trim();
  if (!value) return '';
  if (/^<a?:[A-Za-z0-9_~]+:\d{17,20}>$/.test(value)) return value;
  if (/^\d{17,20}$/.test(value)) {
    const guild = getGuild(client);
    const emoji = guild?.emojis.cache.get(value);
    if (!emoji) return '';
    return `<${emoji.animated ? 'a' : ''}:${emoji.name}:${emoji.id}>`;
  }
  return value;
}

/** Replaces {variables}; unknown variables and null/undefined become empty strings. */
export function renderTemplate(template: string, vars: Record<string, string | number | null | undefined>): string {
  if (!template) return '';
  const replaced = template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(vars, key)) return '';
    const value = vars[key];
    if (value === undefined || value === null) return '';
    return String(value);
  });
  // Collapse accidental blank lines caused by empty variables.
  return replaced.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function formatAgeAndRemaining(ageMs: number, remainingMs: number): {
  age: string;
  remaining: string;
  ageDays: number;
  ageHours: number;
  remainingDays: number;
  remainingHours: number;
} {
  const safeAge = Math.max(0, ageMs);
  const safeRemaining = Math.max(0, remainingMs);
  const ageDays = Math.floor(safeAge / 86_400_000);
  const ageHours = Math.floor((safeAge % 86_400_000) / 3_600_000);
  const remainingDays = Math.floor(safeRemaining / 86_400_000);
  const remainingHours = Math.floor((safeRemaining % 86_400_000) / 3_600_000);
  return {
    age: `${ageDays} Days, ${ageHours} Hours`,
    remaining: `${remainingDays} Days, ${remainingHours} Hours`,
    ageDays,
    ageHours,
    remainingDays,
    remainingHours,
  };
}

function formatUtc(ms: number): string {
  if (!ms) return '—';
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

export function getEffectiveStatus(
  session: RobrunSession | null | undefined,
  now = Date.now(),
): RobrunEffectiveStatus {
  if (!session) return 'unavailable';
  if (session.status === 'active' && session.expires_at <= now) return 'expired';
  if (session.status === 'expired') return 'expired';
  if (session.status === 'ended') return 'ended';
  return 'active';
}

export function buildSessionVariables(input: {
  client: Client;
  settings: RobrunSettings;
  session: RobrunSession | null;
  joinedCount: number;
  status: RobrunEffectiveStatus;
  now?: number;
}): Record<string, string | number> {
  const now = input.now ?? Date.now();
  const { session, settings, joinedCount, status } = input;
  const startedAt = session?.started_at ?? 0;
  const expiresAt = session?.expires_at ?? 0;
  const endAt = session?.ended_at ?? (status === 'expired' ? expiresAt : now);
  const ageMs = session ? Math.max(0, endAt - startedAt) : 0;
  const remainingMs = session ? Math.max(0, expiresAt - now) : 0;
  const times = formatAgeAndRemaining(ageMs, remainingMs);

  const statusEmoji = resolveEmoji(
    input.client,
    settings.emojis[`status_${status}`] ?? settings.emojis.status_unavailable,
  );
  const membersEmoji = resolveEmoji(input.client, settings.emojis.members);
  const timeEmoji = resolveEmoji(input.client, settings.emojis.time);
  const codeEmoji = resolveEmoji(input.client, settings.emojis.code);
  const guild = getGuild(input.client);

  return {
    server_code: session?.server_code || settings.server_code || '',
    joined_count: joinedCount,
    server_age: times.age,
    remaining_time: times.remaining,
    started_at: formatUtc(startedAt),
    expires_at: formatUtc(expiresAt),
    server_status: renderTemplate(settings.texts[`status_${status}`] ?? '', {}),
    status_emoji: statusEmoji,
    members_emoji: membersEmoji,
    time_emoji: timeEmoji,
    code_emoji: codeEmoji,
    title: settings.title || 'Robrun',
    guild_name: guild?.name ?? '',
    bot_name: config.botName,
    max_participants: settings.max_participants,
    session_id: session?.id ?? 0,
    age_days: times.ageDays,
    age_hours: times.ageHours,
    remaining_days: times.remainingDays,
    remaining_hours: times.remainingHours,
  };
}

function toButtonStyle(raw: string): ButtonStyle {
  switch ((raw || '').toLowerCase()) {
    case 'secondary': return ButtonStyle.Secondary;
    case 'success': return ButtonStyle.Success;
    case 'danger': return ButtonStyle.Danger;
    default: return ButtonStyle.Primary;
  }
}

function imageExtension(mime: string | null): string {
  switch ((mime ?? '').toLowerCase()) {
    case 'image/jpeg': return 'jpg';
    case 'image/webp': return 'webp';
    case 'image/gif': return 'gif';
    default: return 'png';
  }
}

export function buildRobrunPanelPayload(input: {
  client: Client;
  settings: RobrunSettings;
  session: RobrunSession | null;
  joinedCount: number;
  image: { data: Buffer | null; mime: string | null };
  features?: RobrunFeatureConfig;
  settlement?: { level: string; areas: Array<{ name: string; number: number }> } | null;
  announcement?: RobrunPanelAnnouncement | null;
  now?: number;
}): RobrunPanelView {
  const { client, settings, session, joinedCount, image } = input;
  const features = input.features ?? DEFAULT_ROBRUN_FEATURES;
  const now = input.now ?? Date.now();
  const status = getEffectiveStatus(session, now);

  // Inactive/expired/ended panels contain exactly one line and nothing else:
  // no title, image, members, age, remaining, code, footer or Join button.
  if (status !== 'active') {
    const empty = new ContainerBuilder();
    empty.setAccentColor(0xed4245);
    empty.addTextDisplayComponents(new TextDisplayBuilder().setContent(ROBRUN_NO_SERVER_LINE));
    return { container: empty, files: [], isActive: false };
  }

  const vars = buildSessionVariables({ client, settings, session, joinedCount, status, now });
  const isActive = true;
  const files: AttachmentBuilder[] = [];

  const container = new ContainerBuilder();
  container.setAccentColor(0x57f287);

  // 1) Header
  const titleEmoji = resolveEmoji(client, settings.title_emoji || settings.emojis.title);
  const title = (settings.title || 'Robrun').slice(0, 256);
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(titleEmoji ? `## ${titleEmoji} ${title}` : `## ${title}`),
  );

  // 2) Description
  const description = renderTemplate(settings.description, vars);
  if (description) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(description.slice(0, 3900)));
  }

  // 3) Image directly below the header/description
  let mediaUrl: string | null = null;
  if (image.data && image.data.length > 0) {
    const ext = imageExtension(image.mime);
    const fileName = `robrun-image.${ext}`;
    files.push(new AttachmentBuilder(image.data, { name: fileName }));
    mediaUrl = `attachment://${fileName}`;
  } else if (settings.image_url && /^https?:\/\//i.test(settings.image_url)) {
    mediaUrl = settings.image_url;
  }

  if (mediaUrl) {
    try {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(
          new MediaGalleryItemBuilder().setURL(mediaUrl).setDescription('Robrun'),
        ),
      );
    } catch (e) {
      console.warn('[Robrun] ⚠️ تعذّر إضافة الصورة للوحة:', e);
    }
  }

  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  // 4) Details
  const lines: string[] = [];

  const code = (session?.server_code || settings.server_code || '').replace(/```/g, '').trim();
  if (code) {
    const codeText = renderTemplate(settings.texts.code, { ...vars, server_code: code });
    if (codeText) lines.push(codeText);
  }

  const membersLine = renderTemplate(settings.texts.members, vars);
  const ageLine = renderTemplate(settings.texts.age, vars);
  const remainingLine = renderTemplate(settings.texts.remaining, vars);
  const settlementText = buildSettlementText(
    features,
    input.settlement ?? null,
    resolveEmoji(client, features.settlement.emoji) || features.settlement.emoji,
  );
  const statusLine = renderTemplate(settings.texts.status, vars);
  for (const line of [membersLine, ageLine, remainingLine, settlementText, statusLine]) {
    if (line) lines.push(line);
  }

  const details = lines.filter(Boolean).join('\n\n').slice(0, 3900);
  if (details) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(details));
  }

  // Announcements and Conflict live inside this same panel message.
  const announcement = input.announcement;
  if (announcement && (announcement.title || announcement.content)) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
    const annEmoji = announcement.emoji
      ? (resolveEmoji(client, announcement.emoji) || announcement.emoji)
      : '';
    const heading = [annEmoji, announcement.title].filter(Boolean).join(' ');
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
      [heading ? `## ${heading}` : '', announcement.content].filter(Boolean).join('\n').slice(0, 3900),
    ));
    if (announcement.imageUrl && /^https?:\/\//i.test(announcement.imageUrl)) {
      try {
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder().setURL(announcement.imageUrl).setDescription('announcement'),
          ),
        );
      } catch { /* invalid image */ }
    }
  }

  const conflictText = buildConflictText(
    features,
    resolveEmoji(client, features.conflict.emoji) || features.conflict.emoji,
  );
  if (conflictText) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
    const logo = features.conflict.logoUrl;
    if (logo && /^https?:\/\//i.test(logo)) {
      try {
        container.addSectionComponents(
          new SectionBuilder()
            .addTextDisplayComponents(new TextDisplayBuilder().setContent(conflictText.slice(0, 3900)))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(logo).setDescription('conflict logo')),
        );
      } catch {
        container.addTextDisplayComponents(new TextDisplayBuilder().setContent(conflictText.slice(0, 3900)));
      }
    } else {
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(conflictText.slice(0, 3900)));
    }
    if (features.conflict.imageUrl && /^https?:\/\//i.test(features.conflict.imageUrl)) {
      try {
        container.addMediaGalleryComponents(
          new MediaGalleryBuilder().addItems(
            new MediaGalleryItemBuilder().setURL(features.conflict.imageUrl).setDescription('conflict'),
          ),
        );
      } catch { /* invalid image */ }
    }
  }

  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  // 5) Main action buttons (fixed customIds — never user-configurable)
  const buttons: ButtonBuilder[] = [];
  const joinLabel = (settings.button_label || 'Join Server').slice(0, 80);
  const joinEmoji = resolveEmoji(client, settings.button_emoji || settings.emojis.join);
  const joinButton = new ButtonBuilder()
    .setCustomId(ROBRUN_BUTTON_IDS.join)
    .setLabel(joinLabel || 'Join Server')
    .setStyle(toButtonStyle(settings.button_style))
    .setDisabled(false);
  if (joinEmoji) {
    try { joinButton.setEmoji(joinEmoji); } catch { /* ignore invalid emoji */ }
  }
  buttons.push(joinButton);

  const addExtraButton = (
    customId: string,
    label: string,
    emojiRaw: string,
    style: ButtonStyle,
  ): void => {
    const btn = new ButtonBuilder()
      .setCustomId(customId)
      .setLabel((label || 'Button').slice(0, 80))
      .setStyle(style);
    const emoji = resolveEmoji(client, emojiRaw);
    if (emoji) {
      try { btn.setEmoji(emoji); } catch { /* ignore invalid emoji */ }
    }
    buttons.push(btn);
  };

  if (features.info.enabled) {
    addExtraButton(ROBRUN_BUTTON_IDS.info, features.info.buttonLabel, features.info.emoji, ButtonStyle.Secondary);
  }
  if (features.help.enabled) {
    addExtraButton(ROBRUN_BUTTON_IDS.help, features.help.buttonLabel, features.help.buttonEmoji, ButtonStyle.Danger);
  }
  if (features.clan.enabled) {
    addExtraButton(ROBRUN_BUTTON_IDS.clan, features.clan.buttonLabel, features.clan.buttonEmoji, ButtonStyle.Success);
  }

  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...buttons.slice(0, 5)));

  // 6) Footer
  const footer = renderTemplate(settings.footer_text || settings.texts.panel_footer || '', vars);
  if (footer) {
    container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(1));
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(footer.startsWith('-#') ? footer.slice(0, 4000) : `-# ${footer}`.slice(0, 4000)),
    );
  }

  return { container, files, isActive };
}

export function buildRobrunPayload(view: RobrunPanelView): Record<string, unknown> {
  return {
    components: [view.container],
    flags: MessageFlags.IsComponentsV2,
    files: view.files,
    allowedMentions: { parse: [] as string[] },
  };
}

/** Formats a session duration for history screens. */
export function formatSessionDuration(session: RobrunSession): string {
  const end = session.ended_at ?? (session.status === 'active' ? Date.now() : session.expires_at);
  const ms = Math.max(0, end - session.started_at);
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export { ROBRUN_DURATION_MS };
