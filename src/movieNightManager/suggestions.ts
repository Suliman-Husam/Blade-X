// ============================================================
// Blade X — Movie Night Manager · Forum-based member suggestions
// Suggestions are completely independent from movie voting.
// ============================================================
import {
  Client, ButtonInteraction, ModalSubmitInteraction, TextChannel, ThreadChannel,
  ForumChannel, ChannelType, User, MessageFlags, ThreadAutoArchiveDuration,
  ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  TextDisplayBuilder, ActionRowBuilder, ContainerBuilder, SeparatorBuilder, AttachmentBuilder,
} from 'discord.js';
import { config } from '../config.js';
import { getText } from '../textRegistry.js';
import { getEmoji } from '../emojiRegistry.js';
import { getMovieSession, isMovieRecipient, getActiveMovieSession, getRecentMovieSessions } from '../database.js';
import { getMovieManagerConfig } from './config.js';
import { getSuggestionCategory } from './categories.js';
import { normalizeMovieKey, validateSuggestionInput, isValidHttpUrl, formatDurationLabel } from './logic.js';
import {
  createMovieSuggestion, getMovieSuggestion,
  setSuggestionMessage, getMovieCategory, listMovieSuggestions, getMovieCategories,
  getLatestUserSuggestionInCategory,
  getForumSection, getForumSections, upsertForumSection, setForumPanelMessage, setForumInfoMessage,
  type MovieForumSection,
} from './database.js';
import type { MovieCategory, MovieSuggestion } from './types.js';

const STYLE_MAP: Record<string, ButtonStyle> = {
  Primary: ButtonStyle.Primary,
  Secondary: ButtonStyle.Secondary,
  Success: ButtonStyle.Success,
  Danger: ButtonStyle.Danger,
};

function applyEmoji(btn: ButtonBuilder, emoji: string): void {
  if (!emoji) return;
  try { btn.setEmoji(emoji); } catch { /* invalid emoji: keep label only */ }
}

function categoryLabel(name: string | null | undefined): string {
  return name && name.trim() ? name : getText('movie_night.category.unknown', {}, 'General');
}

function hexToInt(hex: string | null | undefined, fallback: number): number {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback;
  return parseInt(hex.slice(1), 16);
}

function categoryColor(category: MovieCategory | null | undefined, fallback = 0x8e8e8e): number {
  return hexToInt(category?.color, fallback);
}

function categoryEmoji(category: MovieCategory | null | undefined): string {
  return category ? getEmoji(category.emoji_key, getEmoji('movie_suggest', '🎬')) : getEmoji('movie_suggest', '🎬');
}

// ============================================================
// DM button next to "View my review"
// ============================================================
export async function buildSuggestionThanksButton(_sessionId: number): Promise<ButtonBuilder | null> {
  const cfg = getMovieManagerConfig();
  if (!cfg.enabled || !cfg.suggestions.enabled) return null;
  const category = await getSuggestionCategory();
  const btn = new ButtonBuilder()
    .setCustomId(`mvm:suggest:${_sessionId}`)
    .setStyle(STYLE_MAP[cfg.suggestions.buttonStyle] ?? ButtonStyle.Secondary)
    .setLabel(getText('movie_night.suggest.button', { category: categoryLabel(category?.name) }, 'اقترح فيلم السهرة القادم ({category})').slice(0, 80));
  applyEmoji(btn, getEmoji('movie_suggest', '🎬'));
  return btn;
}

// ============================================================
// Modal
// ============================================================
async function showSuggestionModal(interaction: ButtonInteraction, categoryId: number): Promise<void> {
  const cfg = getMovieManagerConfig();
  const category = await getMovieCategory(categoryId);
  const modal = new ModalBuilder()
    .setCustomId(`mvm:forum:modal:${categoryId}`)
    .setTitle(getText('movie_night.suggest.modal_title', { category: categoryLabel(category?.name) }, '🎬 اقترح فيلم السهرة القادم').slice(0, 45));

  if (cfg.suggestions.attendanceNoticeEnabled) {
    const notice = getText('movie_night.suggest.attendance_notice', {}, 'تنبيه: اقتراحك لفيلم السهرة يعني التزامك بالحضور والمشاركة في ليلة السينما إذا تم اختيار فيلمك.').trim();
    if (notice) modal.addTextDisplayComponents(new TextDisplayBuilder().setContent(notice.slice(0, 4000)));
  }

  const movieInput = new TextInputBuilder()
    .setCustomId('movie_name')
    .setLabel(getText('movie_night.suggest.modal_movie_label', {}, 'Movie Name').slice(0, 45))
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100)
    .setPlaceholder(getText('movie_night.suggest.modal_movie_placeholder', {}, 'اسم الفيلم...').slice(0, 100));

  const reasonInput = new TextInputBuilder()
    .setCustomId('reason')
    .setLabel(getText('movie_night.suggest.modal_reason_label', {}, 'Why This Movie?').slice(0, 45))
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(500)
    .setPlaceholder(getText('movie_night.suggest.modal_reason_placeholder', {}, 'لماذا اخترت هذا الفيلم؟').slice(0, 100));

  modal.addActionRowComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(movieInput));
  modal.addActionRowComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(reasonInput));
  await interaction.showModal(modal);
}

/** DM button: same checks as before, then the forum modal for the next category. */
export async function handleSuggestButton(interaction: ButtonInteraction, sessionId: number): Promise<void> {
  const cfg = getMovieManagerConfig();
  if (!cfg.enabled || !cfg.suggestions.enabled) {
    await interaction.reply({ content: getText('movie_night.suggest.error_disabled', {}, '⛔ نظام الاقتراحات معطّل حاليًا.'), flags: MessageFlags.Ephemeral });
    return;
  }
  const session = await getMovieSession(sessionId);
  if (!session) {
    await interaction.reply({ content: getText('movie_night.suggest.error_session', {}, '❌ جلسة الفيلم غير موجودة.'), flags: MessageFlags.Ephemeral });
    return;
  }
  if (!(await isMovieRecipient(sessionId, interaction.user.id))) {
    await interaction.reply({ content: getText('movie_night.suggest.error_not_recipient', {}, '❌ لست مشاركًا في هذه الجلسة.'), flags: MessageFlags.Ephemeral });
    return;
  }
  const category = await getSuggestionCategory();
  if (!category) {
    await interaction.reply({ content: getText('movie_night.forum.error_no_category', {}, '❌ لا توجد فئة سينمائية متاحة.'), flags: MessageFlags.Ephemeral });
    return;
  }
  await showSuggestionModal(interaction, category.id);
}

/** Panel button inside a forum section. */
export async function handleForumSuggestButton(interaction: ButtonInteraction, categoryId: number): Promise<void> {
  const cfg = getMovieManagerConfig();
  if (!cfg.enabled || !cfg.suggestions.enabled) {
    await interaction.reply({ content: getText('movie_night.suggest.error_disabled', {}, '⛔ نظام الاقتراحات معطّل حاليًا.'), flags: MessageFlags.Ephemeral });
    return;
  }
  const category = await getMovieCategory(categoryId);
  if (!category) {
    await interaction.reply({ content: getText('movie_night.forum.error_no_category', {}, '❌ لا توجد فئة سينمائية متاحة.'), flags: MessageFlags.Ephemeral });
    return;
  }
  await showSuggestionModal(interaction, category.id);
}

// ============================================================
// Modal submit → save → post embed in the section → re-stick panel
// ============================================================
export async function handleSuggestionModal(interaction: ModalSubmitInteraction, categoryId: number): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  const cfg = getMovieManagerConfig();
  if (!cfg.enabled || !cfg.suggestions.enabled) {
    await interaction.editReply({ content: getText('movie_night.suggest.error_disabled', {}, '⛔ نظام الاقتراحات معطّل حاليًا.') }).catch(() => {});
    return;
  }
  const category = await getMovieCategory(categoryId);
  if (!category) {
    await interaction.editReply({ content: getText('movie_night.forum.error_no_category', {}, '❌ لا توجد فئة سينمائية متاحة.') }).catch(() => {});
    return;
  }
  const section = await getForumSection(categoryId);
  if (!section?.thread_id) {
    await interaction.editReply({ content: getText('movie_night.forum.error_no_section', { category: category.name }, '❌ قسم الاقتراحات لهذه الفئة غير مُعدّ بعد. راسل الإدارة.') }).catch(() => {});
    return;
  }

  const validated = validateSuggestionInput({
    movieName: interaction.fields.getTextInputValue('movie_name') ?? '',
    releaseYear: '',
    posterUrl: '',
    trailerUrl: '',
    reason: interaction.fields.getTextInputValue('reason') ?? '',
  }, { requireYear: false, requirePoster: false, requireTrailer: false, requireReason: true });

  if (!validated.ok) {
    const field = Object.keys(validated.errors)[0] ?? '';
    await interaction.editReply({
      content: getText('movie_night.suggest.error_invalid', { field, reason: validated.errors[field as keyof typeof validated.errors] ?? '' }, '❌ بيانات غير صالحة: {field} ({reason})'),
    }).catch(() => {});
    return;
  }

  // Suggestions are limited per Movie Night cycle: the active session, or the
  // most recent one when no session is running (the forum is always available).
  const activeSession = await getActiveMovieSession();
  const cycleSession = activeSession ?? (await getRecentMovieSessions(1))[0];
  const sessionId = cycleSession?.id ?? null;
  const movieKey = normalizeMovieKey(validated.movieName);
  const cycleSuggestions = (await listMovieSuggestions({ sessionId, limit: 200 })).filter((s) => s.status !== 'rejected');
  const mine = cycleSuggestions.find((s) => s.movie_key === movieKey && s.user_id === interaction.user.id);
  const other = cycleSuggestions.find((s) => s.movie_key === movieKey && s.user_id !== interaction.user.id);
  if (mine || (other && !cfg.suggestions.allowDuplicateAcrossMembers)) {
    const dup = mine ?? other;
    await interaction.editReply({
      content: mine
        ? getText('movie_night.suggest.error_duplicate', { movie: dup?.movie_name ?? validated.movieName }, '⚠️ اقترحت **{movie}** مسبقًا في هذه السهرة.')
        : getText('movie_night.suggest.error_duplicate_other', { movie: dup?.movie_name ?? validated.movieName }, '⚠️ **{movie}** موجود بالفعل ضمن الاقتراحات.'),
    }).catch(() => {});
    return;
  }

  if (cfg.suggestions.cooldownMs > 0) {
    const latest = await getLatestUserSuggestionInCategory(interaction.user.id, categoryId);
    if (latest) {
      const readyAt = latest.created_at + cfg.suggestions.cooldownMs;
      const remaining = readyAt - Date.now();
      if (remaining > 0) {
        await interaction.editReply({
          content: getText('movie_night.suggest.error_cooldown', {
            time: `<t:${Math.floor(readyAt / 1000)}:R>`,
            full: `<t:${Math.floor(readyAt / 1000)}:f>`,
            remaining: formatDurationLabel(remaining),
          }, '⏳ لديك فترة انتظار في هذا القسم. يمكنك الاقتراح مجددًا {time} (المتبقي: {remaining}).'),
        }).catch(() => {});
        return;
      }
    }
  }

  const suggestionId = await createMovieSuggestion({
    session_id: sessionId,
    category_id: categoryId,
    user_id: interaction.user.id,
    movie_name: validated.movieName,
    movie_key: movieKey,
    release_year: null,
    poster_url: null,
    trailer_url: null,
    reason: validated.reason,
  });
  const suggestion = await getMovieSuggestion(suggestionId);
  if (!suggestion) {
    await interaction.editReply({ content: getText('movie_night.forum.error_generic', {}, '❌ تعذّر حفظ الاقتراح.') }).catch(() => {});
    return;
  }

  try {
    const thread = await fetchSectionThread(interaction.client, section);
    if (!thread) throw new Error('section thread missing');
    const embed = buildForumSuggestionEmbed(suggestion, category, interaction.user);
    const sent = await thread.send({ embeds: [embed], allowedMentions: { parse: [] } });
    await setSuggestionMessage(suggestionId, thread.id, sent.id);
    void queuePanelRefresh(interaction.client, categoryId);
  } catch (e) {
    console.error('[Blade X][movie-manager] ❌ forum suggestion post failed:', e);
    await interaction.editReply({ content: getText('movie_night.forum.error_channel', {}, '⚠️ تم حفظ اقتراحك لكن تعذّر نشره في قسم الاقتراحات.') }).catch(() => {});
    return;
  }

  await interaction.editReply({
    content: getText('movie_night.suggest.success', { movie: validated.movieName, category: category.name }, '✅ تم إرسال اقتراحك: **{movie}** ضمن فئة **{category}**.'),
  }).catch(() => {});
}

// ============================================================
// Rendering: panel / starter / suggestion embed
// ============================================================
export function buildForumPanel(category: MovieCategory | null): ContainerBuilder {
  const cfg = getMovieManagerConfig();
  const container = new ContainerBuilder();
  container.setAccentColor(categoryColor(category, getColorSafe()));
  const emoji = categoryEmoji(category);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.forum.panel_title', { category: categoryLabel(category?.name), emoji }, '## {emoji} اقتراحات أفلام {category}'),
  ));
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
  const btn = new ButtonBuilder()
    .setCustomId(`mvm:forum:suggest:${category?.id ?? 0}`)
    .setStyle(STYLE_MAP[cfg.suggestions.buttonStyle] ?? ButtonStyle.Secondary)
    .setLabel(getText('movie_night.forum.panel_button', { category: categoryLabel(category?.name) }, 'اقترح فيلم السهرة').slice(0, 80));
  applyEmoji(btn, getEmoji('movie_suggest', '🎬'));
  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(btn) as any);
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.forum.panel_footer', { botName: config.botName }, '-# {botName} · Movie Suggestions'),
  ));
  return container;
}

function getColorSafe(): number {
  // Accent for the panel when a category has no color.
  return 0x8e8e8e;
}

/** Downloads a section background so it can be sent as a standalone image message. */
async function fetchImageBuffer(url: string): Promise<{ buffer: Buffer; ext: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('image/')) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.length > 8 * 1024 * 1024) return null;
    const ext = type.includes('png') ? 'png' : type.includes('gif') ? 'gif' : type.includes('webp') ? 'webp' : 'jpg';
    return { buffer, ext };
  } catch {
    return null;
  }
}

/**
 * The section post starts with the image ALONE (before the info embed and the panel).
 * Falls back to an image-only embed, then to plain text when no image is configured.
 */
async function buildSectionStarterPayload(category: MovieCategory): Promise<{ content?: string; embeds?: EmbedBuilder[]; files?: AttachmentBuilder[] }> {
  if (category.banner_url && isValidHttpUrl(category.banner_url)) {
    const img = await fetchImageBuffer(category.banner_url);
    if (img) return { files: [new AttachmentBuilder(img.buffer, { name: `section-${category.id}.${img.ext}` })] };
    return { embeds: [new EmbedBuilder().setColor(categoryColor(category)).setImage(category.banner_url)] };
  }
  return { content: getText('movie_night.forum.section_name', { category: category.name }, '{category} Suggestions').slice(0, 2000) };
}

function buildSectionInfo(category: MovieCategory): EmbedBuilder {
  const emoji = categoryEmoji(category);
  return new EmbedBuilder()
    .setColor(categoryColor(category))
    .setTitle(getText('movie_night.forum.section_title', { category: category.name, emoji }, '{emoji} {category} Suggestions').slice(0, 256))
    .setDescription(getText('movie_night.forum.section_description', { category: category.name }, 'اقترح أفلام {category} للسهرة القادمة من الزر في الأسفل.').slice(0, 4000));
}

export function buildForumSuggestionEmbed(suggestion: MovieSuggestion, category: MovieCategory | null, user: User | { id: string; displayAvatarURL: (o?: any) => string }): EmbedBuilder {
  const cfg = getMovieManagerConfig();
  const emoji = categoryEmoji(category);
  const avatar = user.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true });
  const embed = new EmbedBuilder()
    .setColor(hexToInt(cfg.suggestions.embedColor, 0x8e8e8e))
    .setTitle(getText('movie_night.forum.embed_title', { emoji, movie: suggestion.movie_name, category: categoryLabel(category?.name) }, '{emoji} {movie}').slice(0, 256))
    .setDescription([
      getText('movie_night.forum.embed_member', { user: `<@${suggestion.user_id}>` }, '### {user}'),
      '',
      getText('movie_night.forum.embed_category', { category: categoryLabel(category?.name), emoji }, '🏷 {emoji} {category}'),
      getText('movie_night.forum.embed_movie', { movie: suggestion.movie_name }, '🎬 **{movie}**'),
      getText('movie_night.forum.embed_reason', { reason: suggestion.reason ?? '—' }, '💭 {reason}'),
    ].join('\n').slice(0, 4000))
    .setFooter({ text: getText('movie_night.forum.embed_footer', { botName: config.botName }, '{botName} · Movie Night Suggestions').slice(0, 2048) });

  if (isValidHttpUrl(avatar)) {
    try { embed.setThumbnail(avatar); } catch { /* ignore */ }
  }
  if (cfg.suggestions.imageUrl && isValidHttpUrl(cfg.suggestions.imageUrl)) {
    try { embed.setImage(cfg.suggestions.imageUrl); } catch { /* ignore */ }
  }
  return embed;
}

// ============================================================
// Forum sections
// ============================================================
async function fetchSectionThread(client: Client, section: MovieForumSection): Promise<ThreadChannel | null> {
  if (!section.thread_id) return null;
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return null;
  const thread = await guild.channels.fetch(section.thread_id).catch(() => null);
  if (!thread || !thread.isThread()) return null;
  if (thread.archived) await thread.setArchived(false, 'Movie suggestion').catch(() => {});
  if (thread.locked) await thread.setLocked(false, 'Movie suggestion').catch(() => {});
  return thread;
}

const panelQueues = new Map<number, Promise<unknown>>();

export function queuePanelRefresh(client: Client, categoryId: number): Promise<string | null> {
  const prev = panelQueues.get(categoryId) ?? Promise.resolve();
  const next = prev
    .then(() => refreshForumPanel(client, categoryId))
    .catch((e) => { console.error('[Blade X][movie-manager] ❌ panel refresh:', e); return null; });
  panelQueues.set(categoryId, next);
  return next;
}

async function refreshForumPanel(client: Client, categoryId: number): Promise<string | null> {
  const section = await getForumSection(categoryId);
  if (!section?.thread_id) return null;
  const thread = await fetchSectionThread(client, section);
  if (!thread) return null;

  if (section.panel_message_id) {
    const old = await thread.messages.fetch(section.panel_message_id).catch(() => null);
    if (old) await old.delete().catch(() => {});
  }

  const category = await getMovieCategory(categoryId);
  const panel = buildForumPanel(category ?? null);
  const sent = await thread.send({
    components: [panel],
    flags: MessageFlags.IsComponentsV2,
    allowedMentions: { parse: [] },
  } as any);
  await setForumPanelMessage(categoryId, sent.id);
  return sent.id;
}

export interface ForumPanelResult { ok: boolean; error?: string; lines: string[]; sections?: unknown[]; }

/** Resolves a pasted thread ID with detailed diagnostics instead of a silent null. */
async function resolveForumThread(client: Client, rawId: string): Promise<{ thread: ThreadChannel | null; error?: string }> {
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return { thread: null, error: getText('movie_night.error.no_guild', {}, '❌ السيرفر غير موجود.') };

  let channel: any = null;
  let lastError: any = null;
  for (const manager of [client.channels, guild.channels]) {
    try {
      channel = await (manager as any).fetch(rawId, { force: true });
      if (channel) break;
    } catch (e) { lastError = e; }
  }

  if (!channel) {
    const reason = String(lastError?.message ?? 'Unknown Channel');
    console.error(`[Blade X][movie-manager] ❌ could not resolve thread "${rawId}" in guild ${config.guildId}:`, lastError);
    return {
      thread: null,
      error: getText('movie_night.forum.error_thread_missing_detail',
        { id: rawId, reason },
        '❌ لم يتم العثور على Thread بهذا المعرف ({id}).\nالسبب من Discord: {reason}\nتأكد أن البوت موجود في السيرفر ويملك صلاحية View Channel على الـ Forum.'),
    };
  }
  if (!channel.isThread()) {
    return {
      thread: null,
      error: getText('movie_night.forum.error_not_thread',
        { id: rawId, type: String(channel.type) },
        '❌ المعرف ({id}) ليس Thread. افتح المنشور نفسه واختر «Copy Thread ID» وليس ID القناة.'),
    };
  }

  const thread = channel as ThreadChannel;
  if (thread.archived) await thread.setArchived(false, 'Movie suggestions panel').catch(() => {});
  if (thread.locked) await thread.setLocked(false, 'Movie suggestions panel').catch(() => {});

  // Bots must be a member of a thread before posting in it.
  if (client.user) await thread.members.add(client.user.id).catch(() => {});

  const me = guild.members.me;
  const perms = me ? thread.permissionsFor(me) : null;
  const missing: string[] = [];
  if (!perms?.has('ViewChannel')) missing.push('ViewChannel');
  if (!perms?.has('SendMessagesInThreads') && !perms?.has('SendMessages')) missing.push('SendMessagesInThreads');
  if (thread.archived && !perms?.has('ManageThreads')) missing.push('ManageThreads (لإعادة فتح Thread مؤرشف)');
  if (missing.length > 0) {
    return {
      thread: null,
      error: getText('movie_night.forum.error_thread_permissions',
        { id: rawId, missing: missing.join(', ') },
        '❌ لا توجد صلاحيات كافية على Thread ({id}).\nالناقص: {missing}'),
    };
  }

  return { thread };
}

/** Sends the section image (if any) and then the suggestion panel into a manually provided thread. */
export async function sendForumPanel(
  client: Client,
  categoryId: number,
  threadId: string,
  bannerUrl?: string | null,
): Promise<ForumPanelResult> {
  const rawId = String(threadId ?? '').trim();
  if (!/^\d{17,20}$/.test(rawId)) {
    return { ok: false, error: getText('movie_night.forum.error_invalid_thread', {}, '❌ Thread ID غير صالح.'), lines: [] };
  }
  const resolved = await resolveForumThread(client, rawId);
  if (!resolved.thread) return { ok: false, error: resolved.error, lines: [] };
  const thread = resolved.thread;

  const category = await getMovieCategory(categoryId);
  const section = await getForumSection(categoryId);
  await upsertForumSection({
    categoryId,
    threadId: thread.id,
    starterMessageId: section?.starter_message_id ?? null,
    panelMessageId: section?.panel_message_id ?? null,
  });

  const lines: string[] = [];
  if (bannerUrl && isValidHttpUrl(bannerUrl)) {
    const img = await fetchImageBuffer(bannerUrl);
    try {
      if (img) {
        await thread.send({ files: [new AttachmentBuilder(img.buffer, { name: `section-${categoryId}.${img.ext}` })] });
      } else {
        await thread.send({ embeds: [new EmbedBuilder().setColor(categoryColor(category)).setImage(bannerUrl)] });
      }
      lines.push(getText('movie_night.forum.image_sent', {}, '✅ تم إرسال صورة القسم أولًا.'));
    } catch (e) {
      console.warn('[Blade X][movie-manager] ⚠️ section image failed:', e);
      lines.push(getText('movie_night.forum.image_failed', {}, '⚠️ تعذّر إرسال صورة القسم.'));
    }
  }

  const panelId = await queuePanelRefresh(client, categoryId);
  lines.push(panelId
    ? getText('movie_night.forum.panel_sent', { category: category?.name ?? '' }, '✅ لوحة التحكم أُرسلت أسفل قسم {category}.')
    : getText('movie_night.forum.panel_failed', { category: category?.name ?? '' }, '⚠️ تعذّر إرسال لوحة قسم {category}.'));
  return { ok: !!panelId, lines, sections: await getForumSections() };
}

// ============================================================
// Dashboard previews / test send
// ============================================================
const SAMPLE_SUGGESTION = {
  id: 0,
  movie_name: 'Jumanji',
  user_id: '123456789012345678',
  reason: 'I think it would be a fun experience for everyone.',
  created_at: Date.now(),
};

export function previewSuggestionEmbed(): Record<string, unknown> {
  const category = { id: 0, name: 'Adventure', emoji_key: 'category_adventure', color: '#8e8e8e', sort_order: 0, enabled: 1 } as MovieCategory;
  const embed = buildForumSuggestionEmbed(SAMPLE_SUGGESTION as MovieSuggestion, category, {
    id: SAMPLE_SUGGESTION.user_id,
    displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png',
  }).toJSON();
  return {
    ok: true,
    embed,
    title: embed.title,
    description: embed.description ?? null,
    fields: embed.fields ?? [],
    thumbnail: embed.thumbnail?.url ?? null,
    image: embed.image?.url ?? null,
    footer: embed.footer?.text ?? null,
    color: embed.color ?? null,
    note: 'Preview only — nothing was sent to Discord.',
  };
}

export function previewAttendanceNotice(): Record<string, unknown> {
  const cfg = getMovieManagerConfig();
  const text = getText('movie_night.suggest.attendance_notice', {}, 'تنبيه: اقتراحك لفيلم السهرة يعني التزامك بالحضور والمشاركة في ليلة السينما إذا تم اختيار فيلمك.');
  return { ok: true, enabled: cfg.suggestions.attendanceNoticeEnabled, text, lines: [cfg.suggestions.attendanceNoticeEnabled ? text : '⚠️ التنبيه معطّل حاليًا — لن يظهر في الـ Modal.'] };
}

/** Sends a clearly-marked TEST suggestion embed to a text channel (no DB writes). */
export async function sendTestSuggestion(client: Client, channelId: string, userId: string): Promise<Record<string, unknown>> {
  const guild = client.guilds.cache.get(config.guildId);
  const channel = guild?.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel) return { ok: false, error: 'القناة غير موجودة.' };
  const category = await getSuggestionCategory();
  const member = await guild?.members.fetch(userId).catch(() => null);
  const suggestion = { ...SAMPLE_SUGGESTION, user_id: userId } as MovieSuggestion;
  const embed = buildForumSuggestionEmbed(suggestion, category ?? null, member ?? { id: userId, displayAvatarURL: () => '' });
  embed.setFooter({ text: getText('movie_night.suggest.test_badge', {}, '🧪 TEST · لا يُحتسب هذا الاقتراح ضمن الاقتراحات الحقيقية') });
  const sent = await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  return {
    ok: true,
    messageId: sent.id,
    channelId: channel.id,
    lines: [`تم إرسال اقتراح اختباري إلى #${channel.name}`, `https://discord.com/channels/${config.guildId}/${channel.id}/${sent.id}`],
  };
}

/** Deletes the Discord suggestion message (used when an admin deletes it from the Dashboard). */
export async function deleteSuggestionMessage(client: Client, suggestion: MovieSuggestion): Promise<void> {
  if (!suggestion.channel_id || !suggestion.message_id) return;
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) return;
  try {
    const channel = await guild.channels.fetch(suggestion.channel_id).catch(() => null);
    if (!channel || !channel.isThread()) return;
    const msg = await channel.messages.fetch(suggestion.message_id).catch(() => null);
    if (msg) await msg.delete();
  } catch (e) { console.warn('[Blade X][movie-manager] ⚠️ could not delete suggestion message:', e); }
}
