// ============================================================
// Blade X — Movie Night Manager · Secret movie voting + results
// ============================================================
import {
  Client, ButtonInteraction, TextChannel, MessageFlags,
  ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, SectionBuilder,
  ThumbnailBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, AttachmentBuilder, EmbedBuilder,
} from 'discord.js';
import { config } from '../config.js';
import { getText } from '../textRegistry.js';
import { getEmoji } from '../emojiRegistry.js';
import { getColor } from '../textRegistry.js';
import { getMovieManagerConfig } from './config.js';
import { isValidHttpUrl, computePollResults, normalizeMovieKey, buildEmojiBar, type RandomIntFn } from './logic.js';
import {
  getMoviePoll, getMoviePollOptions, getMoviePollVotes, getMovieVote,
  saveMovieVote, markMoviePollClosed, setMoviePollOptionVotes, setMoviePollWinner,
  setMoviePollTieEvent, claimMoviePollEvent, createMovieTieEvent, updateMovieTieAnimationState,
  getMovieTieEvent, getOpenMoviePolls, getClosedMoviePollsPendingResults, setMoviePollMessage,
  createMoviePoll, setMoviePollResultsMessage,
} from './database.js';
import { buildRoulette, type WheelOption } from './roulette.js';
import type { MoviePoll, MoviePollOption, PollResults } from './types.js';

// ============================================================
// Small helpers
// ============================================================
export function parseTimestamp(ms: number): string { return `<t:${Math.floor(ms / 1000)}:R>`; }
export function parseFullTimestamp(ms: number): string { return `<t:${Math.floor(ms / 1000)}:f>`; }

function optionEmoji(index: number, option?: MoviePollOption | null): string {
  if (option?.emoji && option.emoji.trim()) return option.emoji.trim();
  return getEmoji(`poll_option_${index + 1}`, getEmoji('movie_poll', '🗳️'));
}

/** 6-slot custom emoji progress bar (LTR-isolated so Arabic can't flip it). */
export function emojiBarForPercent(percent: number): string {
  return buildEmojiBar(percent, {
    fullLeft: getEmoji('bar_full_left', '█'),
    fullMid: getEmoji('bar_full_mid', '█'),
    fullRight: getEmoji('bar_full_right', '█'),
    emptyLeft: getEmoji('bar_empty_left', '░'),
    emptyMid: getEmoji('bar_empty_mid', '░'),
    emptyRight: getEmoji('bar_empty_right', '░'),
  });
}

function pollAccent(poll?: MoviePoll | null): number {
  const designColor = poll?.design?.color;
  if (designColor && /^#[0-9a-fA-F]{6}$/.test(designColor)) return parseInt(designColor.slice(1), 16);
  return getColor('color.movie_poll', 0x8e8e8e);
}

function addImageSection(container: ContainerBuilder, text: string, thumbnailUrl: string | null): void {
  if (thumbnailUrl && isValidHttpUrl(thumbnailUrl)) {
    try {
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl).setDescription('thumbnail')),
      );
      return;
    } catch { /* fall through */ }
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

function addMainImage(container: ContainerBuilder, imageUrl: string | null): void {
  if (!imageUrl || !isValidHttpUrl(imageUrl)) return;
  try {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(imageUrl).setDescription('image')),
    );
  } catch { /* ignore broken image */ }
}

function addFooter(container: ContainerBuilder, key: string, fallback: string): void {
  container.addSeparatorComponents(new SeparatorBuilder().setDivider(false).setSpacing(1));
  container.addTextDisplayComponents(
    new TextDisplayBuilder().setContent(getText(key, { botName: config.botName }, fallback)),
  );
}

function optionYear(o: { release_year: number | null }): string {
  return o.release_year ? ` (${o.release_year})` : '';
}

/** Legacy text overrides may still contain `{number}` inside backticks; the number is no longer shown. */
export function cleanPollLine(text: string): string {
  return text.replace(/`/g, '');
}

// ============================================================
// Rendering the poll message
// ============================================================
export interface PollRenderPhase {
  phase: 'open' | 'closed';
  results?: PollResults;
  tieMovies?: string[] | null;
  winnerMovie?: string | null;
  winnerOptionId?: number | null;
  winnerFromRoulette?: boolean;
  allowManualRoulette?: boolean;
  announcementMention?: string | null;
  disableOptionThumbnails?: boolean;
}

function addOptionLine(container: ContainerBuilder, text: string, thumbnailUrl: string | null): void {
  if (thumbnailUrl && isValidHttpUrl(thumbnailUrl)) {
    try {
      container.addSectionComponents(
        new SectionBuilder()
          .addTextDisplayComponents(new TextDisplayBuilder().setContent(text))
          .setThumbnailAccessory(new ThumbnailBuilder().setURL(thumbnailUrl).setDescription('poster')),
      );
      return;
    } catch { /* fall through */ }
  }
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(text));
}

export function buildPollContainer(poll: MoviePoll, options: MoviePollOption[], render: PollRenderPhase): ContainerBuilder {
  const cfg = getMovieManagerConfig();
  const design = poll.design ?? {};
  const container = new ContainerBuilder();
  container.setAccentColor(pollAccent(poll));

  if (render.announcementMention) {
    container.addTextDisplayComponents(new TextDisplayBuilder().setContent(render.announcementMention));
  }

  const authorName = design.authorName ?? cfg.poll.authorName;
  if (authorName) {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(getText('movie_night.poll.author', { author: authorName }, '**{author}**')),
    );
  }

  const title = design.title || getText('movie_night.poll.title', {}, '## 🎬 Movie Night Vote');
  addImageSection(container, title, design.thumbnailUrl ?? cfg.poll.thumbnailUrl);

  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  if (render.phase === 'open') {
    options.forEach((o, i) => {
      addOptionLine(container, cleanPollLine(getText('movie_night.poll.option_line', {
        number: '', emoji: optionEmoji(i, o), movie: o.movie_name, year: optionYear(o),
      }, '{emoji} **{movie}**{year}')), render.disableOptionThumbnails ? null : o.poster_url);
    });
  } else if (render.results) {
    for (const entry of render.results.entries) {
      const idx = options.findIndex((o) => o.id === entry.optionId);
      const option = idx >= 0 ? options[idx] : null;
      const marker = entry.isWinner && (render.winnerOptionId == null || entry.optionId === render.winnerOptionId) ? getEmoji('movie_winner', '🏆') : '';
      addOptionLine(container, cleanPollLine(getText('movie_night.poll.result_line', {
        number: '',
        emoji: optionEmoji(Math.max(0, idx), option),
        movie: entry.movieName,
        year: option ? optionYear(option) : '',
        votes: String(entry.votes),
        percent: String(entry.percent),
        bar: emojiBarForPercent(entry.percent),
        winner: marker,
      }, '{emoji} **{movie}**{year}\n{bar} {votes} votes · {percent}% {winner}')), render.disableOptionThumbnails ? null : option?.poster_url ?? null);
    }
  }

  container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));

  if (render.phase === 'open') {
    container.addTextDisplayComponents(
      new TextDisplayBuilder().setContent(getText('movie_night.poll.closes_at', { relative: parseTimestamp(poll.closes_at), full: parseFullTimestamp(poll.closes_at) }, '⏳ يغلق التصويت {relative} · {full}')),
    );
  } else {
    if (render.results?.noVotes) {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(getText('movie_night.poll.no_votes_received', {}, '**No Votes Received** — لم يصوّت أحد.')),
      );
    } else if (render.tieMovies && render.tieMovies.length > 1 && !render.winnerMovie) {
      container.addTextDisplayComponents(
        new TextDisplayBuilder().setContent(getText('movie_night.poll.tie_no_winner', { movies: render.tieMovies.join(' · ') }, '🤝 **Tie Detected!** {movies}\nلم يتم اختيار فائز بعد.')),
      );
    }
  }

  if (render.phase === 'open') {
    const rows: ButtonBuilder[][] = [];
    let current: ButtonBuilder[] = [];
    options.forEach((o, i) => {
      const btn = new ButtonBuilder()
        .setCustomId(`mvm:vote:${poll.id}:${o.id}`)
        .setStyle(ButtonStyle.Secondary);
      const emoji = optionEmoji(i, o);
      try {
        if (emoji) btn.setEmoji(emoji);
        else btn.setLabel(String(i + 1));
      } catch { btn.setLabel(String(i + 1)); }
      current.push(btn);
      if (current.length === 5) { rows.push(current); current = []; }
    });
    if (current.length > 0) rows.push(current);
    for (const row of rows) {
      container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...row) as any);
    }
  } else {
    const rows: ButtonBuilder[][] = [];
    let current: ButtonBuilder[] = [];
    options.forEach((o, i) => {
      const btn = new ButtonBuilder()
        .setCustomId(`mvm:vote:${poll.id}:${o.id}`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true);
      const emoji = optionEmoji(i, o);
      try {
        if (emoji) btn.setEmoji(emoji);
        else btn.setLabel(String(i + 1));
      } catch { btn.setLabel(String(i + 1)); }
      current.push(btn);
      if (current.length === 5) { rows.push(current); current = []; }
    });
    if (current.length > 0) rows.push(current);
    if (render.allowManualRoulette && rows.length < 5) {
      rows.push([new ButtonBuilder()
        .setCustomId(`mvm:roulette:run:${poll.id}`)
        .setStyle(ButtonStyle.Primary)
        .setLabel(getText('movie_night.roulette.button_run', {}, '🎡 تشغيل عجلة الحظ'))]);
    }
    for (const row of rows) {
      container.addActionRowComponents(new ActionRowBuilder<ButtonBuilder>().addComponents(...row) as any);
    }
  }

  return container;
}

// ============================================================
// Create poll (manual, admin-defined options only)
// ============================================================
export interface ManualPollOptionInput {
  movieName: string;
  releaseYear?: number | null;
  emoji?: string | null;
  posterUrl?: string | null;
}

export async function createMoviePollAndSend(client: Client, opts: {
  sessionId: number | null;
  options: ManualPollOptionInput[];
  channelId?: string | null;
  durationMs?: number;
  createdBy: string | null;
  design?: import('./types.js').PollDesign | null;
  announcementRoleId?: string | null;
  resultsRoleId?: string | null;
}): Promise<{ ok: true; pollId: number; messageId: string } | { ok: false; error: string }> {
  const cfg = getMovieManagerConfig();
  const channelId = opts.channelId ?? cfg.poll.channelId;
  if (!channelId) return { ok: false, error: getText('movie_night.poll.error_no_channel', {}, '❌ لم تُضبط قناة التصويت.') };
  if (opts.options.length < cfg.poll.minMovies) return { ok: false, error: getText('movie_night.poll.error_min_movies', { min: String(cfg.poll.minMovies) }, '❌ يجب اختيار {min} أفلام على الأقل.') };
  if (opts.options.length > cfg.poll.maxMovies) return { ok: false, error: getText('movie_night.poll.error_max_movies', { max: String(cfg.poll.maxMovies) }, '❌ الحد الأقصى {max} فيلم.') };

  const clean = opts.options.map((o) => ({ ...o, movieName: String(o.movieName ?? '').trim().slice(0, 100) }));
  if (clean.some((o) => !o.movieName)) return { ok: false, error: getText('movie_night.poll.error_empty_option', {}, '❌ لا يمكن ترك اسم فيلم فارغًا.') };
  const keys = new Set<string>();
  for (const o of clean) {
    const key = normalizeMovieKey(o.movieName);
    if (keys.has(key)) return { ok: false, error: getText('movie_night.poll.error_duplicate_option', { movie: o.movieName }, '❌ الفيلم مكرر: {movie}') };
    keys.add(key);
  }

  const guild = client.guilds.cache.get(config.guildId);
  const channel = guild?.channels.cache.get(channelId) as TextChannel | undefined;
  if (!channel || !channel.isTextBased()) return { ok: false, error: getText('movie_night.poll.error_channel_missing', {}, '❌ قناة التصويت غير موجودة.') };

  const duration = opts.durationMs ?? cfg.poll.durationMs;
  const closesAt = Date.now() + duration;
  const pollId = await createMoviePoll({
    session_id: opts.sessionId,
    channel_id: channelId,
    closes_at: closesAt,
    created_by: opts.createdBy,
    announcement_role_id: opts.announcementRoleId !== undefined ? opts.announcementRoleId : cfg.poll.announcementRoleId,
    results_role_id: opts.resultsRoleId !== undefined ? opts.resultsRoleId : cfg.poll.resultsRoleId,
    design_json: opts.design ? JSON.stringify(opts.design) : null,
  }, clean.map((o) => ({
    suggestion_id: null,
    movie_name: o.movieName,
    movie_key: normalizeMovieKey(o.movieName),
    release_year: o.releaseYear ?? null,
    poster_url: o.posterUrl ?? null,
    trailer_url: null,
    emoji: o.emoji ?? null,
  })));

  const poll = await getMoviePoll(pollId);
  const options = await getMoviePollOptions(pollId);
  if (!poll) return { ok: false, error: 'poll insert failed' };

  // The announcement role is mentioned in a separate plain message so it is
  // really outside the poll embed and actually pings (Components V2 has no content).
  if (poll.announcement_role_id) {
    try {
      await channel.send({
        content: `<@&${poll.announcement_role_id}>`,
        allowedMentions: { parse: [], roles: [poll.announcement_role_id] },
      });
    } catch (e) {
      console.warn('[Blade X][movie-manager] ⚠️ announcement mention failed:', e);
    }
  }

  let container = buildPollContainer(poll, options, { phase: 'open' });
  const allowedMentions: Record<string, unknown> = { parse: [] };

  try {
    let sent;
    try {
      sent = await channel.send({
        components: [container],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: allowedMentions as any,
      });
    } catch (firstError) {
      if (!options.some((o) => o.poster_url)) throw firstError;
      console.warn('[Blade X][movie-manager] ⚠️ poll send failed, retrying without option thumbnails:', firstError);
      container = buildPollContainer(poll, options, {
        phase: 'open',
        disableOptionThumbnails: true,
      });
      sent = await channel.send({
        components: [container],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: allowedMentions as any,
      });
    }
    await setMoviePollMessage(pollId, channel.id, sent.id);
    schedulePollClose(client, pollId, closesAt);
    return { ok: true, pollId, messageId: sent.id };
  } catch (e: any) {
    console.error('[Blade X][movie-manager] ❌ poll send failed:', e);
    return { ok: false, error: e?.message ?? 'send failed' };
  }
}

// ============================================================
// Voting
// ============================================================
export async function handlePollVote(interaction: ButtonInteraction, pollId: number, optionId: number): Promise<void> {
  const cfg = getMovieManagerConfig();
  await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});

  const poll = await getMoviePoll(pollId);
  if (!poll) {
    await interaction.editReply({ content: getText('movie_night.poll.error_not_found', {}, '❌ التصويت غير موجود.') }).catch(() => {});
    return;
  }
  if (poll.status !== 'open' || Date.now() >= poll.closes_at) {
    await interaction.editReply({ content: getText('movie_night.poll.error_closed', {}, '🔒 انتهى التصويت.') }).catch(() => {});
    if (poll.status === 'open' && cfg.poll.autoClose) void closeMoviePoll(interaction.client, pollId).catch(() => {});
    return;
  }
  const options = await getMoviePollOptions(pollId);
  const option = options.find((o) => o.id === optionId);
  if (!option) {
    await interaction.editReply({ content: getText('movie_night.poll.error_invalid_option', {}, '❌ خيار غير صالح.') }).catch(() => {});
    return;
  }
  const existing = await getMovieVote(pollId, interaction.user.id);
  if (existing && existing.option_id === optionId) {
    await interaction.editReply({
      content: getText('movie_night.poll.vote_same', { movie: option.movie_name }, 'ℹ️ صوتك مسجل بالفعل على هذا الفيلم.'),
    }).catch(() => {});
    return;
  }
  if (existing && !cfg.poll.allowVoteChanges) {
    await interaction.editReply({
      content: getText('movie_night.poll.error_changes_disabled', {}, '⛔ لا يمكن تغيير الصوت في هذا التصويت.'),
    }).catch(() => {});
    return;
  }

  await saveMovieVote(pollId, interaction.user.id, optionId, existing?.option_id ?? null);
  const savedVote = await getMovieVote(pollId, interaction.user.id);
  if (!savedVote || savedVote.option_id !== optionId) {
    await interaction.editReply({ content: getText('movie_night.poll.error_closed', {}, '🔒 انتهى التصويت.') }).catch(() => {});
    return;
  }
  const position = options.findIndex((o) => o.id === optionId) + 1;
  await interaction.editReply({
    content: existing
      ? getText('movie_night.poll.vote_changed', { number: String(position), movie: option.movie_name }, '✅ تم تحديث صوتك إلى **{number} · {movie}**.')
      : getText('movie_night.poll.vote_success', { number: String(position), movie: option.movie_name }, '✅ تم تسجيل صوتك على **{number} · {movie}**. يمكنك تغيير اختيارك قبل انتهاء التصويت.'),
  }).catch(() => {});
}

// ============================================================
// Closing & results
// ============================================================
const pollTimers = new Map<number, NodeJS.Timeout>();

export function schedulePollClose(client: Client, pollId: number, closesAt: number): void {
  const existing = pollTimers.get(pollId);
  if (existing) clearTimeout(existing);
  if (!getMovieManagerConfig().poll.autoClose) return;
  const delay = Math.max(0, closesAt - Date.now()) + 500;
  const timer = setTimeout(() => {
    pollTimers.delete(pollId);
    void closeMoviePoll(client, pollId).catch((e) => console.error('[Blade X][movie-manager] close timer:', e));
  }, Math.min(delay, 2_147_000_000));
  timer.unref?.();
  pollTimers.set(pollId, timer);
}

export interface PollCloseResult {
  ok: boolean;
  alreadyClosed?: boolean;
  results?: PollResults;
  winnerMovie?: string | null;
  tie?: boolean;
  error?: string;
}

export async function closeMoviePoll(
  client: Client,
  pollId: number,
  opts: { forceRoulette?: boolean; rng?: RandomIntFn } = {},
): Promise<PollCloseResult> {
  const before = await getMoviePoll(pollId);
  if (!before) return { ok: false, error: 'not found' };

  const won = await markMoviePollClosed(pollId);
  const poll = await getMoviePoll(pollId);
  if (!poll) return { ok: false, error: 'not found' };
  if (!won && poll.status === 'open') return { ok: false, error: 'could not close' };

  return finalizeClosedPoll(client, poll, opts);
}

async function finalizeClosedPoll(
  client: Client,
  poll: MoviePoll,
  opts: { forceRoulette?: boolean; rng?: RandomIntFn } = {},
): Promise<PollCloseResult> {
  const cfg = getMovieManagerConfig();
  const options = await getMoviePollOptions(poll.id);
  if (options.length === 0) return { ok: false, error: 'no options' };
  const votes = await getMoviePollVotes(poll.id);
  const results = computePollResults(
    options.map((o) => ({ id: o.id, movie_name: o.movie_name, release_year: o.release_year, position: o.position })),
    votes.map((v) => ({ user_id: v.user_id, option_id: v.option_id })),
  );

  // Persist final tallies (idempotent).
  const counts = new Map<number, number>();
  for (const e of results.entries) counts.set(e.optionId, e.votes);
  await setMoviePollOptionVotes(poll.id, counts);

  let winnerOptionId: number | null = poll.winner_option_id;
  let winnerMovie: string | null = null;
  let tieEventId = poll.tie_event_id;
  let tieMovies: string[] | null = null;
  let winnerFromRoulette = false;

  if (results.tie) {
    const tied = options.filter((o) => results.winnerIds.includes(o.id));
    tieMovies = tied.map((o) => o.movie_name);

    let tieEvent = tieEventId ? await getMovieTieEvent(tieEventId) : undefined;
    const shouldSpin = cfg.roulette.enabled && (opts.forceRoulette || (cfg.poll.tieAutoRoulette && cfg.roulette.autoOnTie));
    if (!tieEvent && shouldSpin) {
      tieEventId = await runDiscordRoulette(client, poll, tied, opts.rng);
      tieEvent = tieEventId ? await getMovieTieEvent(tieEventId) : undefined;
    }
    if (tieEvent?.winner_option_id != null) {
      winnerOptionId = tieEvent.winner_option_id;
      winnerMovie = tieEvent.winner_movie;
      winnerFromRoulette = true;
    } else if (winnerOptionId == null) {
      winnerOptionId = null;
    }
  } else if (!results.noVotes) {
    winnerOptionId = results.winnerIds[0] ?? null;
  } else {
    winnerOptionId = null;
  }

  if (winnerOptionId !== null) {
    const winner = options.find((o) => o.id === winnerOptionId);
    winnerMovie = winner?.movie_name ?? winnerMovie;
  }
  await setMoviePollWinner(poll.id, winnerOptionId);

  // Edit the original poll message with results (keeps title/description/thumbnail/image).
  if (poll.message_id) {
    try {
      const guild = client.guilds.cache.get(config.guildId);
      const channel = guild?.channels.cache.get(poll.channel_id) as TextChannel | undefined;
      const msg = channel ? await channel.messages.fetch(poll.message_id).catch(() => null) : null;
      if (msg) {
        const container = buildPollContainer(poll, options, {
          phase: 'closed',
          results,
          tieMovies,
          winnerMovie,
          winnerOptionId,
          winnerFromRoulette,
          allowManualRoulette: !!tieMovies && tieMovies.length > 1 && !winnerMovie && cfg.roulette.enabled,
        });
        await msg.edit({
          components: [container],
          flags: MessageFlags.IsComponentsV2,
          allowedMentions: { parse: [] },
        } as any);
      }
    } catch (e) {
      console.error('[Blade X][movie-manager] ❌ results edit failed:', e);
    }
  }

  // Publish results announcement exactly once.
  if (cfg.poll.publishResults) {
    const claimed = await claimMoviePollEvent(poll.id, 'results', JSON.stringify({ winnerOptionId }));
    if (claimed) {
      try {
        const guild = client.guilds.cache.get(config.guildId);
        const channel = guild?.channels.cache.get(poll.channel_id) as TextChannel | undefined;
        if (channel) {
          const summary = results.noVotes
            ? getText('movie_night.poll.no_votes_received', {}, '**No Votes Received**')
            : winnerMovie
              ? getText('movie_night.poll.results_announcement', { movie: winnerMovie, votes: String(results.totalVotes) }, '🏆 انتهى التصويت! الفائز: **{movie}**')
              : getText('movie_night.poll.tie_no_winner', { movies: (tieMovies ?? []).join(' · ') }, '🤝 تعادل: {movies}');
          const embed = new EmbedBuilder()
            .setColor(0xffffff)
            .setDescription(summary.slice(0, 4000));
          const ann = await channel.send({
            content: poll.results_role_id ? `<@&${poll.results_role_id}>` : undefined,
            embeds: [embed],
            allowedMentions: poll.results_role_id ? { parse: [], roles: [poll.results_role_id] } : { parse: [] },
          });
          await setMoviePollResultsMessage(poll.id, ann.id).catch(() => {});
        }
      } catch (e) {
        console.error('[Blade X][movie-manager] ❌ results announcement failed:', e);
      }
    }
  }

  await sendClosingImage(client, poll);

  return { ok: true, results, winnerMovie, tie: results.tie };
}

// ============================================================
// Closing image (sent once after the final poll message)
// ============================================================
async function sendClosingImage(client: Client, poll: MoviePoll): Promise<void> {
  const cfg = getMovieManagerConfig();
  const url = cfg.poll.closingImageUrl;
  if (!url || !isValidHttpUrl(url)) return;
  const claimed = await claimMoviePollEvent(poll.id, 'closing_image');
  if (!claimed) return;
  const guild = client.guilds.cache.get(config.guildId);
  const channel = guild?.channels.cache.get(poll.channel_id) as TextChannel | undefined;
  if (!channel) return;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('image/')) throw new Error(`not an image (${type})`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 8 * 1024 * 1024) throw new Error('image larger than 8MB');
    const ext = type.includes('png') ? 'png' : type.includes('gif') ? 'gif' : type.includes('webp') ? 'webp' : 'jpg';
    await channel.send({ files: [new AttachmentBuilder(buf, { name: `movie-night-closing.${ext}` })] });
  } catch (e) {
    console.warn('[Blade X][movie-manager] ⚠️ closing image upload failed, using embed fallback:', e);
    try { await channel.send({ embeds: [new EmbedBuilder().setColor(pollAccent(poll)).setImage(url)] }); }
    catch (e2) { console.error('[Blade X][movie-manager] ❌ closing image fallback failed:', e2); }
  }
}

// ============================================================
// Discord roulette animation
// ============================================================
async function runDiscordRoulette(client: Client, poll: MoviePoll, tied: MoviePollOption[], rng?: RandomIntFn): Promise<number | null> {
  const cfg = getMovieManagerConfig();
  if (!cfg.roulette.enabled) return null;
  const wheelOptions: WheelOption[] = tied.map((o) => ({ id: o.id, label: o.movie_name }));

  let built;
  try {
    built = buildRoulette(wheelOptions, cfg.roulette, rng);
  } catch (e) {
    console.error('[Blade X][movie-manager] ❌ roulette build failed:', e);
    return null;
  }

  const tieEventId = await createMovieTieEvent({
    poll_id: poll.id,
    tiedOptionIds: tied.map((o) => o.id),
    tiedMovies: tied.map((o) => o.movie_name),
    winnerOptionId: built.winner.id,
    winnerMovie: built.winner.label,
    method: 'roulette',
    randomValue: built.randomValue,
  });
  await setMoviePollTieEvent(poll.id, tieEventId);

  const guild = client.guilds.cache.get(config.guildId);
  const channel = guild?.channels.cache.get(poll.channel_id) as TextChannel | undefined;
  if (!channel) return tieEventId;

  const gif = new AttachmentBuilder(built.gif, { name: 'roulette.gif' });
  const container = new ContainerBuilder();
  container.setAccentColor(getColor('color.movie_roulette', 0x8e8e8e));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.roulette.title', {}, '## 🎡 Movie Roulette'),
  ));
  container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
    getText('movie_night.roulette.tie_list', { movies: tied.map((o) => `**${o.movie_name}**`).join(' · ') }, 'تعادل: {movies}'),
  ));
  try {
    container.addMediaGalleryComponents(
      new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://roulette.gif').setDescription('roulette')),
    );
  } catch { /* ignore */ }

  await updateMovieTieAnimationState(tieEventId, JSON.stringify({ startedAt: Date.now(), winner: built.winner.label, frames: built.frames.length, durationMs: cfg.roulette.spinDurationMs }));

  let msg: any = null;
  try {
    msg = await channel.send({
      components: [container],
      flags: MessageFlags.IsComponentsV2,
      files: [gif],
      allowedMentions: { parse: [] },
    } as any);
  } catch (e) {
    console.error('[Blade X][movie-manager] ❌ roulette send failed:', e);
  }

  // The animated GIF already ends on the winner; no separate result embed is sent.
  if (msg) {
    await new Promise((r) => setTimeout(r, Math.min(30_000, cfg.roulette.spinDurationMs)));
  }

  await updateMovieTieAnimationState(tieEventId, JSON.stringify({ startedAt: Date.now(), completedAt: Date.now(), winner: built.winner.label, frames: built.frames.length, verified: built.verified }));
  return tieEventId;
}

// ============================================================
// Startup recovery
// ============================================================
export async function resumeMoviePolls(client: Client): Promise<void> {
  try {
    const cfg = getMovieManagerConfig();
    const open = await getOpenMoviePolls();
    for (const poll of open) {
      if (poll.is_test) continue;
      if (poll.closes_at <= Date.now()) {
        if (cfg.poll.autoClose) await closeMoviePoll(client, poll.id).catch((e) => console.error('[Blade X][movie-manager] resume close:', e));
      } else if (cfg.poll.autoClose) {
        schedulePollClose(client, poll.id, poll.closes_at);
      }
    }
    const pending = await getClosedMoviePollsPendingResults();
    for (const poll of pending) {
      if (poll.is_test) continue;
      await finalizeClosedPoll(client, poll).catch((e) => console.error('[Blade X][movie-manager] resume finalize:', e));
    }
    if (open.length > 0 || pending.length > 0) {
      console.log(`[Blade X][movie-manager] ♻️ resumed ${open.length} open poll(s), ${pending.length} pending result(s)`);
    }
  } catch (e) {
    console.error('[Blade X][movie-manager] ❌ resume failed:', e);
  }
}

/** Public view used by the dashboard: counts are hidden while a poll is open. */
export async function getPollDashboardView(poll: MoviePoll): Promise<Record<string, unknown>> {
  const options = await getMoviePollOptions(poll.id);
  const votes = await getMoviePollVotes(poll.id);
  const closed = poll.status === 'closed';
  if (!closed) {
    return {
      id: poll.id, status: poll.status, created_at: poll.created_at, closes_at: poll.closes_at,
      channel_id: poll.channel_id, message_id: poll.message_id,
      options: options.map((o) => ({ id: o.id, position: o.position, movie_name: o.movie_name, release_year: o.release_year })),
      resultsHidden: true,
      participantsHidden: true,
    };
  }
  const results = computePollResults(
    options.map((o) => ({ id: o.id, movie_name: o.movie_name, release_year: o.release_year, position: o.position })),
    votes.map((v) => ({ user_id: v.user_id, option_id: v.option_id })),
  );
  return {
    id: poll.id, status: poll.status, created_at: poll.created_at, closes_at: poll.closes_at, closed_at: poll.closed_at,
    channel_id: poll.channel_id, message_id: poll.message_id, winner_option_id: poll.winner_option_id,
    tie_event_id: poll.tie_event_id, design: poll.design,
    options: options.map((o) => ({ id: o.id, position: o.position, movie_name: o.movie_name, release_year: o.release_year })),
    resultsHidden: false,
    results,
  };
}

// ============================================================
// Admin-only live view (real-time bars + voter profiles)
// Note: Discord messages & getPollDashboardView remain secret
// for members while a poll is open.
// ============================================================
export interface VoterProfile {
  id: string;
  displayName: string;
  avatar: string | null;
}

const voterProfileCache = new Map<string, { profile: VoterProfile; expiresAt: number }>();
const VOTER_CACHE_TTL_MS = 5 * 60_000;
const VOTER_MISS_TTL_MS = 30_000;

async function resolveVoterProfiles(client: Client | null, userIds: string[]): Promise<Map<string, VoterProfile>> {
  const uniqueIds = [...new Set(userIds.filter(Boolean))];
  const out = new Map<string, VoterProfile>();
  if (uniqueIds.length === 0) return out;

  const now = Date.now();
  const missing: string[] = [];
  for (const id of uniqueIds) {
    const cached = voterProfileCache.get(id);
    if (cached && cached.expiresAt > now) {
      out.set(id, cached.profile);
    } else {
      missing.push(id);
    }
  }

  if (missing.length === 0) return out;

  const readyClient = client && client.isReady() ? client : null;
  const guild = readyClient?.guilds.cache.get(config.guildId) ?? null;

  await Promise.all(missing.map(async (id) => {
    let profile: VoterProfile = { id, displayName: id, avatar: null };
    let hit = false;

    if (guild) {
      let member = guild.members.cache.get(id) ?? null;
      if (!member) {
        try {
          member = await guild.members.fetch({ user: id, force: false });
        } catch {
          member = null;
        }
      }
      if (member) {
        profile = {
          id,
          displayName: member.displayName || member.user.globalName || member.user.username || id,
          avatar: member.displayAvatarURL({ size: 64, extension: 'png' }) || null,
        };
        hit = true;
      }
    }

    if (!hit && readyClient) {
      let user = readyClient.users.cache.get(id) ?? null;
      if (!user) {
        try {
          user = await readyClient.users.fetch(id, { force: false });
        } catch {
          user = null;
        }
      }
      if (user) {
        profile = {
          id,
          displayName: user.globalName || user.username || id,
          avatar: user.displayAvatarURL({ size: 64, extension: 'png' }) || null,
        };
        hit = true;
      }
    }

    voterProfileCache.set(id, {
      profile,
      expiresAt: Date.now() + (hit ? VOTER_CACHE_TTL_MS : VOTER_MISS_TTL_MS),
    });
    out.set(id, profile);
  }));

  return out;
}

export async function getPollAdminLiveView(poll: MoviePoll, client: Client | null): Promise<Record<string, unknown>> {
  const [options, votes] = await Promise.all([
    getMoviePollOptions(poll.id),
    getMoviePollVotes(poll.id),
  ]);
  const results = computePollResults(
    options.map((o) => ({ id: o.id, movie_name: o.movie_name, release_year: o.release_year, position: o.position })),
    votes.map((v) => ({ user_id: v.user_id, option_id: v.option_id })),
  );
  const profiles = await resolveVoterProfiles(client, votes.map((v) => v.user_id));

  const votersByOption: Record<number, Array<{ id: string; displayName: string; avatar: string | null; votedAt: number }>> = {};
  for (const o of options) votersByOption[o.id] = [];

  const sortedVotes = [...votes].sort((a, b) => (b.updated_at || b.created_at) - (a.updated_at || a.created_at));
  for (const v of sortedVotes) {
    if (!votersByOption[v.option_id]) votersByOption[v.option_id] = [];
    const profile = profiles.get(v.user_id) ?? { id: v.user_id, displayName: v.user_id, avatar: null };
    votersByOption[v.option_id].push({
      id: profile.id,
      displayName: profile.displayName,
      avatar: profile.avatar,
      votedAt: v.updated_at || v.created_at,
    });
  }

  return {
    id: poll.id,
    status: poll.status,
    created_at: poll.created_at,
    closes_at: poll.closes_at,
    closed_at: poll.closed_at,
    channel_id: poll.channel_id,
    message_id: poll.message_id,
    winner_option_id: poll.winner_option_id,
    tie_event_id: poll.tie_event_id,
    design: poll.design,
    options: options.map((o) => ({
      id: o.id,
      position: o.position,
      movie_name: o.movie_name,
      release_year: o.release_year,
      emoji: o.emoji ?? null,
      poster_url: o.poster_url ?? null,
    })),
    resultsHidden: false,
    membersHiddenInDiscord: poll.status !== 'closed',
    results,
    votersByOption,
    updatedAt: Date.now(),
  };
}
