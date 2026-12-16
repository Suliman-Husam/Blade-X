// ============================================================
// Blade X — Movie Night Manager · Member suggestions
// Suggestions are completely independent from movie voting.
// ============================================================
import {
  Client, ButtonInteraction, ModalSubmitInteraction, TextChannel, User, MessageFlags,
  ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder, TextInputBuilder, TextInputStyle,
  TextDisplayBuilder, ActionRowBuilder,
} from 'discord.js';
import { config } from '../config.js';
import { getText } from '../textRegistry.js';
import { getEmoji } from '../emojiRegistry.js';
import { getMovieSession, isMovieRecipient } from '../database.js';
import { getMovieManagerConfig } from './config.js';
import { getSuggestionCategory } from './categories.js';
import { isValidHttpUrl, normalizeMovieKey, validateSuggestionInput } from './logic.js';
import {
  createMovieSuggestion, countUserSuggestions,
  getMovieSuggestion, updateMovieSuggestionStatus, setSuggestionMessage,
  deleteMovieSuggestion, getMovieCategory, listMovieSuggestions,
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

/** Category color when enabled, otherwise the configured embed color. */
function suggestionColor(category: MovieCategory | null | undefined): number {
  const cfg = getMovieManagerConfig();
  if (cfg.suggestions.useCategoryColor && category?.color && /^#[0-9a-fA-F]{6}$/.test(category.color)) {
    return hexToInt(category.color, 0x8e8e8e);
  }
  return hexToInt(cfg.suggestions.embedColor, 0x8e8e8e);
}

// ============================================================
// Button shown next to "View my review" in the thanks DM
// ============================================================
export async function buildSuggestionThanksButton(sessionId: number): Promise<ButtonBuilder | null> {
  const cfg = getMovieManagerConfig();
  if (!cfg.enabled || !cfg.suggestions.enabled) return null;
  const category = await getSuggestionCategory();
  const btn = new ButtonBuilder()
    .setCustomId(`mvm:suggest:${sessionId}`)
    .setStyle(STYLE_MAP[cfg.suggestions.buttonStyle] ?? ButtonStyle.Secondary)
    .setLabel(getText('movie_night.suggest.button', { category: categoryLabel(category?.name) }, 'اقترح فيلم السهرة القادم ({category})').slice(0, 80));
  applyEmoji(btn, getEmoji('movie_suggest', '🎬'));
  return btn;
}

// ============================================================
// Suggestion modal (2 fields only + optional attendance notice)
// ============================================================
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

  const modal = new ModalBuilder()
    .setCustomId(`mvm:suggestmodal:${sessionId}`)
    .setTitle(getText('movie_night.suggest.modal_title', {}, '🎬 اقترح فيلم السهرة القادم').slice(0, 45));

  // Attendance notice is a TextDisplay inside the modal (supported by Discord modals).
  if (cfg.suggestions.attendanceNoticeEnabled) {
    const notice = getText('movie_night.suggest.attendance_notice', {}, 'تنبيه: اقتراحك لفيلم السهرة يعني التزامك بالحضور والمشاركة في ليلة السينما إذا تم اختيار فيلمك.').trim();
    if (notice) {
      modal.addTextDisplayComponents(new TextDisplayBuilder().setContent(notice.slice(0, 4000)));
    }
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

// ============================================================
// Modal submit → validate → save → post embed
// ============================================================
export async function handleSuggestionModal(interaction: ModalSubmitInteraction, sessionId: number): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});
  const cfg = getMovieManagerConfig();
  if (!cfg.enabled || !cfg.suggestions.enabled) {
    await interaction.editReply({ content: getText('movie_night.suggest.error_disabled', {}, '⛔ نظام الاقتراحات معطّل حاليًا.') }).catch(() => {});
    return;
  }
  const session = await getMovieSession(sessionId);
  if (!session) {
    await interaction.editReply({ content: getText('movie_night.suggest.error_session', {}, '❌ جلسة الفيلم غير موجودة.') }).catch(() => {});
    return;
  }
  if (!(await isMovieRecipient(sessionId, interaction.user.id))) {
    await interaction.editReply({ content: getText('movie_night.suggest.error_not_recipient', {}, '❌ لست مشاركًا في هذه الجلسة.') }).catch(() => {});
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

  const movieKey = normalizeMovieKey(validated.movieName);
  // Per-member duplicates are always blocked; cross-member duplicates depend on the setting.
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

  if (cfg.suggestions.maxPerMember > 0) {
    const count = await countUserSuggestions(sessionId, interaction.user.id);
    if (count >= cfg.suggestions.maxPerMember) {
      await interaction.editReply({
        content: getText('movie_night.suggest.error_limit', { max: String(cfg.suggestions.maxPerMember) }, '⚠️ وصلت للحد الأقصى ({max}) من الاقتراحات لهذه السهرة.'),
      }).catch(() => {});
      return;
    }
  }

  const category = await getSuggestionCategory();
  const suggestionId = await createMovieSuggestion({
    session_id: sessionId,
    category_id: category?.id ?? null,
    user_id: interaction.user.id,
    movie_name: validated.movieName,
    movie_key: movieKey,
    release_year: null,
    poster_url: null,
    trailer_url: null,
    reason: validated.reason,
  });
  const suggestion = await getMovieSuggestion(suggestionId);

  const channelId = cfg.suggestions.channelId;
  const guild = interaction.client.guilds.cache.get(config.guildId);
  const channel = channelId ? guild?.channels.cache.get(channelId) as TextChannel | undefined : undefined;

  if (suggestion && channel) {
    try {
      const sent = await sendSuggestionEmbed(channel, suggestion, category, interaction.user);
      await setSuggestionMessage(suggestionId, channel.id, sent.id);
    } catch (e) {
      console.error('[Blade X][movie-manager] ❌ suggestion post failed:', e);
      await interaction.editReply({ content: getText('movie_night.suggest.error_channel', {}, '⚠️ تم حفظ اقتراحك لكن تعذّر إرساله إلى قناة الاقتراحات.') }).catch(() => {});
      return;
    }
  }

  await interaction.editReply({
    content: channel
      ? getText('movie_night.suggest.success', { movie: validated.movieName, category: categoryLabel(category?.name) }, '✅ تم إرسال اقتراحك: **{movie}** ضمن فئة **{category}**.')
      : getText('movie_night.suggest.saved_no_channel', { movie: validated.movieName }, '✅ تم حفظ اقتراحك: **{movie}**، لكن قناة الاقتراحات غير مضبوطة.'),
  }).catch(() => {});
}

// ============================================================
// Suggestion embed (classic Embed for full author/footer/image support)
// ============================================================
export function buildSuggestionEmbed(
  suggestion: Pick<MovieSuggestion, 'id' | 'movie_name' | 'user_id' | 'reason' | 'created_at'>,
  category: MovieCategory | null | undefined,
  avatarUrl: string | null,
): EmbedBuilder {
  const cfg = getMovieManagerConfig();
  const embed = new EmbedBuilder()
    .setColor(suggestionColor(category))
    .setTitle(getText('movie_night.suggest.embed_title', { movie: suggestion.movie_name }, '🎬 MOVIE SUGGESTION').slice(0, 256))
    .setTimestamp(new Date(suggestion.created_at));

  const desc = getText('movie_night.suggest.embed_description', {
    movie: suggestion.movie_name,
    category: categoryLabel(category?.name),
    user: `<@${suggestion.user_id}>`,
    reason: suggestion.reason ?? '',
  }, '').trim();
  if (desc) embed.setDescription(desc.slice(0, 4000));

  embed.addFields(
    {
      name: getText('movie_night.suggest.embed_field_movie_name', {}, 'Movie'),
      value: getText('movie_night.suggest.embed_field_movie', { movie: suggestion.movie_name }, '🎬 Movie: {movie}').slice(0, 1024),
      inline: true,
    },
    {
      name: getText('movie_night.suggest.embed_field_category_name', {}, 'Category'),
      value: getText('movie_night.suggest.embed_field_category', { category: categoryLabel(category?.name) }, '🏷 Category: {category}').slice(0, 1024),
      inline: true,
    },
    {
      name: getText('movie_night.suggest.embed_field_submitter_name', {}, 'Suggested By'),
      value: getText('movie_night.suggest.embed_field_submitter', { user: `<@${suggestion.user_id}>` }, '👤 Suggested By: {user}').slice(0, 1024),
      inline: false,
    },
    {
      name: getText('movie_night.suggest.embed_field_reason_name', {}, 'Why This Movie?'),
      value: getText('movie_night.suggest.embed_field_reason', { reason: suggestion.reason ?? '—' }, '💭 {reason}').slice(0, 1024),
      inline: false,
    },
  );

  const thumbnail = cfg.suggestions.displayMemberAvatar && avatarUrl ? avatarUrl : cfg.suggestions.thumbnailUrl;
  if (thumbnail && isValidHttpUrl(thumbnail)) {
    try { embed.setThumbnail(thumbnail); } catch { /* ignore */ }
  }
  if (cfg.suggestions.imageUrl && isValidHttpUrl(cfg.suggestions.imageUrl)) {
    try { embed.setImage(cfg.suggestions.imageUrl); } catch { /* ignore */ }
  }

  const footerText = getText('movie_night.suggest.embed_footer', { botName: config.botName }, '{botName} · Movie Night Suggestions').slice(0, 2048);
  const footerIcon = cfg.suggestions.footerIconUrl;
  try {
    embed.setFooter(footerIcon && isValidHttpUrl(footerIcon) ? { text: footerText, iconURL: footerIcon } : { text: footerText });
  } catch {
    embed.setFooter({ text: footerText });
  }

  return embed;
}

export function buildSuggestionAdminRow(suggestion: MovieSuggestion): ActionRowBuilder<ButtonBuilder> {
  const mk = (action: string, emojiKey: string, labelKey: string, fallback: string, style: ButtonStyle, disabled = false): ButtonBuilder => {
    const b = new ButtonBuilder()
      .setCustomId(`mvm:sug:${action}:${suggestion.id}`)
      .setStyle(style)
      .setLabel(getText(labelKey, {}, fallback).slice(0, 80))
      .setDisabled(disabled);
    applyEmoji(b, getEmoji(emojiKey, ''));
    return b;
  };
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    mk('approve', 'movie_approve', 'movie_night.suggest.btn_approve', 'قبول', ButtonStyle.Success, suggestion.status === 'approved'),
    mk('reject', 'movie_reject', 'movie_night.suggest.btn_reject', 'رفض', ButtonStyle.Danger, suggestion.status === 'rejected'),
    mk('pending', 'movie_pending', 'movie_night.suggest.btn_pending', 'Pending', ButtonStyle.Secondary, suggestion.status === 'pending'),
    mk('delete', 'movie_delete', 'movie_night.suggest.btn_delete', 'حذف', ButtonStyle.Danger),
  );
}

export async function sendSuggestionEmbed(
  channel: TextChannel,
  suggestion: MovieSuggestion,
  category: MovieCategory | null | undefined,
  user: User | { id: string; displayAvatarURL: (opts?: any) => string },
): Promise<{ id: string }> {
  const cfg = getMovieManagerConfig();
  const avatar = user.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true });
  const embed = buildSuggestionEmbed(suggestion, category, avatar);
  const row = buildSuggestionAdminRow(suggestion);
  const payload: any = {
    embeds: [embed],
    components: [row],
    allowedMentions: { parse: [], users: [suggestion.user_id] },
  };
  if (cfg.suggestions.mentionOutside) payload.content = `<@${suggestion.user_id}>`;
  return channel.send(payload);
}

// ============================================================
// Admin actions on the suggestion message
// ============================================================
export async function handleSuggestionAdminButton(interaction: ButtonInteraction, action: string, suggestionId: number): Promise<void> {
  const perms = interaction.memberPermissions;
  const allowed = !!perms && (perms.has('Administrator') || perms.has('ManageGuild'));
  if (!allowed) {
    await interaction.reply({ content: getText('movie_night.suggest.admin_no_permission', {}, '❌ للإدارة فقط.'), flags: MessageFlags.Ephemeral });
    return;
  }

  const suggestion = await getMovieSuggestion(suggestionId);
  if (!suggestion) {
    await interaction.reply({ content: getText('movie_night.suggest.error_session', {}, '❌ غير موجود.'), flags: MessageFlags.Ephemeral });
    return;
  }

  if (action === 'delete') {
    await deleteMovieSuggestion(suggestionId);
    await interaction.reply({ content: getText('movie_night.suggest.admin_deleted', {}, '🗑️ تم حذف الاقتراح.'), flags: MessageFlags.Ephemeral });
    try { await interaction.message.delete(); } catch { /* ignore */ }
    return;
  }

  if (action === 'approve' || action === 'reject' || action === 'pending') {
    const map = { approve: 'approved', reject: 'rejected', pending: 'pending' } as const;
    await updateMovieSuggestionStatus(suggestionId, map[action as keyof typeof map], interaction.user.id);
  }

  const fresh = await getMovieSuggestion(suggestionId);
  await interaction.reply({ content: getText('movie_night.suggest.admin_updated', {}, '✅ تم تحديث حالة الاقتراح.'), flags: MessageFlags.Ephemeral });

  if (fresh && interaction.message) {
    const category = await getMovieCategory(fresh.category_id).catch(() => undefined);
    try {
      const avatar = interaction.user.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true });
      const embed = buildSuggestionEmbed(fresh, category, avatar);
      const row = buildSuggestionAdminRow(fresh);
      await interaction.message.edit({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
    } catch (e) { console.error('[Blade X][movie-manager] ❌ suggestion embed edit:', e); }
  }
}

/** Best-effort Discord embed refresh when the dashboard changes a suggestion. */
export async function refreshSuggestionCard(client: Client, suggestionId: number): Promise<void> {
  const s = await getMovieSuggestion(suggestionId);
  if (!s?.channel_id || !s.message_id) return;
  const guild = client.guilds.cache.get(config.guildId);
  const channel = guild?.channels.cache.get(s.channel_id) as TextChannel | undefined;
  if (!channel) return;
  try {
    const msg = await channel.messages.fetch(s.message_id).catch(() => null);
    if (!msg) return;
    const category = await getMovieCategory(s.category_id).catch(() => undefined);
    const member = await guild?.members.fetch(s.user_id).catch(() => null);
    const avatar = member?.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }) ?? null;
    const embed = buildSuggestionEmbed(s, category, avatar);
    const row = buildSuggestionAdminRow(s);
    await msg.edit({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
  } catch (e) { console.error('[Blade X][movie-manager] ❌ refreshSuggestionCard:', e); }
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
  const embed = buildSuggestionEmbed(SAMPLE_SUGGESTION, category, 'https://cdn.discordapp.com/embed/avatars/0.png').toJSON();
  return {
    ok: true,
    embed,
    title: embed.title,
    description: embed.description ?? null,
    fields: embed.fields ?? [],
    thumbnail: embed.thumbnail?.url ?? null,
    image: embed.image?.url ?? null,
    footer: embed.footer?.text ?? null,
    footerIcon: embed.footer?.icon_url ?? null,
    color: embed.color ?? null,
    note: 'Preview only — nothing was sent to Discord.',
  };
}

export function previewAttendanceNotice(): Record<string, unknown> {
  const cfg = getMovieManagerConfig();
  const text = getText('movie_night.suggest.attendance_notice', {}, 'تنبيه: اقتراحك لفيلم السهرة يعني التزامك بالحضور والمشاركة في ليلة السينما إذا تم اختيار فيلمك.');
  return { ok: true, enabled: cfg.suggestions.attendanceNoticeEnabled, text, lines: [cfg.suggestions.attendanceNoticeEnabled ? text : '⚠️ التنبيه معطّل حاليًا — لن يظهر في الـ Modal.'] };
}

/** Sends a clearly-marked TEST suggestion embed to the given channel (no DB writes). */
export async function sendTestSuggestion(client: Client, channelId: string, userId: string): Promise<Record<string, unknown>> {
  const guild = client.guilds.cache.get(config.guildId);
  const channel = guild?.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel) return { ok: false, error: 'القناة غير موجودة.' };
  const category = await getSuggestionCategory();
  const member = await guild?.members.fetch(userId).catch(() => null);
  const suggestion = { ...SAMPLE_SUGGESTION, user_id: userId } as MovieSuggestion;
  const embed = buildSuggestionEmbed(suggestion, category, member?.displayAvatarURL({ size: 256, extension: 'png', forceStatic: true }) ?? null);
  embed.setFooter({ text: `${getText('movie_night.suggest.test_badge', {}, '🧪 TEST · لا يُحتسب هذا الاقتراح ضمن الاقتراحات الحقيقية')}` });
  const cfg = getMovieManagerConfig();
  const payload: any = { embeds: [embed], allowedMentions: { parse: [], users: [userId] } };
  if (cfg.suggestions.mentionOutside) payload.content = `<@${userId}>`;
  const sent = await channel.send(payload);
  return {
    ok: true,
    messageId: sent.id,
    channelId: channel.id,
    lines: [`تم إرسال اقتراح اختباري إلى #${channel.name}`, `https://discord.com/channels/${config.guildId}/${channel.id}/${sent.id}`],
  };
}
