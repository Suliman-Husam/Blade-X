// ============================================================
// Blade X — Movie Night Manager · Next-movie suggestions
// ============================================================
import {
  Client, ButtonInteraction, ModalSubmitInteraction, TextChannel, MessageFlags,
  ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle,
  ActionRowBuilder, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder,
  MediaGalleryBuilder, MediaGalleryItemBuilder,
} from 'discord.js';
import { config } from '../config.js';
import { getText, getColor } from '../textRegistry.js';
import { getEmoji } from '../emojiRegistry.js';
import { getMovieSession, isMovieRecipient } from '../database.js';
import { getMovieManagerConfig } from './config.js';
import { getSuggestionCategory } from './categories.js';
import { isValidHttpUrl, normalizeMovieKey, validateSuggestionInput } from './logic.js';
import {
  createMovieSuggestion, countUserSuggestions, findSuggestionByMovieKey,
  getMovieSuggestion, updateMovieSuggestionStatus, setSuggestionAddedToPoll,
  setSuggestionMessage, deleteMovieSuggestion, getOpenPollForSession, getMovieCategory,
} from './database.js';
import type { MovieSuggestion, SuggestionStatus } from './types.js';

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
// Open suggestion modal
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
  if (await getOpenPollForSession(sessionId)) {
    await interaction.reply({ content: getText('movie_night.suggest.error_poll_open', {}, '🗳️ التصويت على السهرة القادمة مفتوح بالفعل.'), flags: MessageFlags.Ephemeral });
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`mvm:suggestmodal:${sessionId}`)
    .setTitle(getText('movie_night.suggest.modal_title', {}, '🎬 اقترح فيلم السهرة القادم').slice(0, 45));

  const field = (id: string, labelKey: string, labelFallback: string, placeholderKey: string, placeholderFallback: string, required: boolean, style = TextInputStyle.Short, maxLength = 200): ActionRowBuilder<TextInputBuilder> => {
    const input = new TextInputBuilder()
      .setCustomId(id)
      .setLabel(getText(labelKey, {}, labelFallback).slice(0, 45))
      .setStyle(style)
      .setRequired(required)
      .setMaxLength(maxLength)
      .setPlaceholder(getText(placeholderKey, {}, placeholderFallback).slice(0, 100));
    return new ActionRowBuilder<TextInputBuilder>().addComponents(input);
  };

  modal.addComponents(
    field('movie_name', 'movie_night.suggest.field_movie', 'اسم الفيلم', 'movie_night.suggest.placeholder_movie', 'مثال: Interstellar', true),
    field('release_year', 'movie_night.suggest.field_year', 'سنة الإصدار (اختياري)', 'movie_night.suggest.placeholder_year', 'مثال: 2014', cfg.suggestions.requireYear, TextInputStyle.Short, 4),
    field('poster_url', 'movie_night.suggest.field_poster', 'رابط صورة الفيلم (اختياري)', 'movie_night.suggest.placeholder_poster', 'https://.../poster.jpg', cfg.suggestions.requirePoster),
    field('trailer_url', 'movie_night.suggest.field_trailer', 'رابط IMDb / Trailer (اختياري)', 'movie_night.suggest.placeholder_trailer', 'https://...', cfg.suggestions.requireTrailer),
    field('reason', 'movie_night.suggest.field_reason', 'لماذا هذا الفيلم؟ (اختياري)', 'movie_night.suggest.placeholder_reason', 'اكتب سبب اقتراحك...', cfg.suggestions.requireReason, TextInputStyle.Paragraph, 500),
  );

  await interaction.showModal(modal);
}

// ============================================================
// Modal submit → validate, save, post to channel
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
  if (await getOpenPollForSession(sessionId)) {
    await interaction.editReply({ content: getText('movie_night.suggest.error_poll_open', {}, '🗳️ التصويت على السهرة القادمة مفتوح بالفعل.') }).catch(() => {});
    return;
  }

  const input = {
    movieName: interaction.fields.getTextInputValue('movie_name') ?? '',
    releaseYear: interaction.fields.getTextInputValue('release_year') ?? '',
    posterUrl: interaction.fields.getTextInputValue('poster_url') ?? '',
    trailerUrl: interaction.fields.getTextInputValue('trailer_url') ?? '',
    reason: interaction.fields.getTextInputValue('reason') ?? '',
  };
  const validated = validateSuggestionInput(input, {
    requireYear: cfg.suggestions.requireYear,
    requirePoster: cfg.suggestions.requirePoster,
    requireTrailer: cfg.suggestions.requireTrailer,
    requireReason: cfg.suggestions.requireReason,
  });
  if (!validated.ok) {
    const first = Object.values(validated.errors)[0];
    const fieldName = Object.keys(validated.errors)[0] ?? '';
    await interaction.editReply({
      content: getText('movie_night.suggest.error_invalid', { field: fieldName, reason: first ?? '' }, '❌ بيانات غير صالحة: {field} ({reason})'),
    }).catch(() => {});
    return;
  }

  const movieKey = normalizeMovieKey(validated.movieName);
  const duplicate = await findSuggestionByMovieKey(sessionId, movieKey);
  if (duplicate && (!cfg.suggestions.allowDuplicateAcrossMembers || duplicate.user_id === interaction.user.id)) {
    const mine = duplicate.user_id === interaction.user.id;
    await interaction.editReply({
      content: mine
        ? getText('movie_night.suggest.error_duplicate', { movie: duplicate.movie_name }, '⚠️ اقترحت **{movie}** مسبقًا — إنه موجود بالفعل ضمن الاقتراحات.')
        : getText('movie_night.suggest.error_duplicate_other', { movie: duplicate.movie_name }, '⚠️ **{movie}** موجود بالفعل ضمن الاقتراحات.'),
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
    release_year: validated.releaseYear,
    poster_url: validated.posterUrl,
    trailer_url: validated.trailerUrl,
    reason: validated.reason,
  });
  const suggestion = await getMovieSuggestion(suggestionId);

  const channelId = cfg.suggestions.channelId;
  const guild = interaction.client.guilds.cache.get(config.guildId);
  const channel = channelId ? guild?.channels.cache.get(channelId) as TextChannel | undefined : undefined;

  if (suggestion && channel) {
    try {
      const { container } = buildSuggestionCard(suggestion, category?.name ?? null);
      const sent = await channel.send({
        components: [container],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] },
      } as any);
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
// Suggestion card + admin actions
// ============================================================
export function buildSuggestionCard(suggestion: MovieSuggestion, categoryName: string | null): { container: ContainerBuilder } {
  const container = new ContainerBuilder();
  container.setAccentColor(getColor('color.movie_suggestion', 0xc3c3c3));

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.suggest.card_title', { movie: suggestion.movie_name }, '## 🎬 Movie Suggestion'),
  ));

  if (suggestion.poster_url && isValidHttpUrl(suggestion.poster_url)) {
    try {
      container.addMediaGalleryComponents(
        new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(suggestion.poster_url).setDescription('poster')),
      );
    } catch { /* invalid image: skip */ }
  }
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  const lines: string[] = [];
  lines.push(getText('movie_night.suggest.card_category', { category: categoryLabel(categoryName) }, '**Category:** {category}'));
  lines.push(getText('movie_night.suggest.card_movie', { movie: suggestion.movie_name }, '**Movie:** {movie}'));
  if (suggestion.release_year) lines.push(getText('movie_night.suggest.card_year', { year: String(suggestion.release_year) }, '**Year:** {year}'));
  lines.push(getText('movie_night.suggest.card_submitter', { user: `<@${suggestion.user_id}>` }, '**Suggested by:** {user}'));
  if (suggestion.trailer_url) lines.push(getText('movie_night.suggest.card_trailer', { url: suggestion.trailer_url }, '**Link:** {url}'));
  if (suggestion.reason) lines.push(getText('movie_night.suggest.card_reason', { reason: suggestion.reason }, '**Why:** {reason}'));
  lines.push(getText('movie_night.suggest.card_time', { time: `<t:${Math.floor(suggestion.created_at / 1000)}:f>` }, '**Suggested at:** {time}'));

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(lines.join('\n')));
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  const statusKey = `movie_night.suggest.status_${suggestion.status}`;
  const statusFallback = suggestion.status === 'approved' ? '✅ Approved' : suggestion.status === 'rejected' ? '❌ Rejected' : '⏳ Pending';
  const statusEmoji = getEmoji(suggestion.status === 'approved' ? 'movie_approve' : suggestion.status === 'rejected' ? 'movie_reject' : 'movie_pending', '');
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.suggest.card_status', { status: `${statusEmoji} ${getText(statusKey, {}, statusFallback)}`.trim(), id: String(suggestion.id) }, '**Status:** {status} · `#{id}`'),
  ));

  const mk = (action: string, emojiKey: string, labelKey: string, fallback: string, style: ButtonStyle, disabled = false): ButtonBuilder => {
    const b = new ButtonBuilder()
      .setCustomId(`mvm:sug:${action}:${suggestion.id}`)
      .setStyle(style)
      .setLabel(getText(labelKey, {}, fallback).slice(0, 80))
      .setDisabled(disabled);
    applyEmoji(b, getEmoji(emojiKey, ''));
    return b;
  };

  container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(
    mk('approve', 'movie_approve', 'movie_night.suggest.btn_approve', 'قبول', ButtonStyle.Success, suggestion.status === 'approved'),
    mk('reject', 'movie_reject', 'movie_night.suggest.btn_reject', 'رفض', ButtonStyle.Danger, suggestion.status === 'rejected'),
    mk('pending', 'movie_pending', 'movie_night.suggest.btn_pending', 'Pending', ButtonStyle.Secondary, suggestion.status === 'pending'),
    mk('poll', 'movie_add_poll', 'movie_night.suggest.btn_add_to_poll', 'إضافة للتصويت', ButtonStyle.Primary, suggestion.added_to_poll === 1),
    mk('delete', 'movie_delete', 'movie_night.suggest.btn_delete', 'حذف', ButtonStyle.Danger),
  ) as any);

  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.suggest.card_footer', { botName: config.botName }, '-# {botName} · Movie Suggestions'),
  ));

  return { container };
}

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

  if (action === 'poll') {
    await updateMovieSuggestionStatus(suggestionId, 'approved', interaction.user.id);
    await setSuggestionAddedToPoll(suggestionId, true);
  } else if (action === 'approve' || action === 'reject' || action === 'pending') {
    const map: Record<string, SuggestionStatus> = { approve: 'approved', reject: 'rejected', pending: 'pending' };
    await updateMovieSuggestionStatus(suggestionId, map[action], interaction.user.id);
    if (action !== 'approve') await setSuggestionAddedToPoll(suggestionId, false);
  }

  const fresh = await getMovieSuggestion(suggestionId);
  await interaction.reply({ content: getText('movie_night.suggest.admin_updated', {}, '✅ تم تحديث حالة الاقتراح.'), flags: MessageFlags.Ephemeral });

  if (fresh && interaction.message) {
    const category = await getMovieCategory(fresh.category_id).catch(() => undefined);
    try {
      const { container } = buildSuggestionCard(fresh, category?.name ?? null);
      await interaction.message.edit({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } } as any);
    } catch (e) { console.error('[Blade X][movie-manager] ❌ suggestion card edit:', e); }
  }
}

/** Best-effort Discord card refresh when the dashboard changes a suggestion. */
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
    const { container } = buildSuggestionCard(s, category?.name ?? null);
    await msg.edit({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } } as any);
  } catch (e) { console.error('[Blade X][movie-manager] ❌ refreshSuggestionCard:', e); }
}
