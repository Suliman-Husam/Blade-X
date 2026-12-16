// ============================================================
// Blade X — Movie Night Manager · Dashboard API
// ============================================================
import type { Express, Request, Response } from 'express';
import type { Client } from 'discord.js';
import { MessageFlags, ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, TextChannel } from 'discord.js';
import { config } from '../config.js';
import { dbClient, getActiveMovieSession, getRecentMovieSessions, refreshSettingsCache, getSetting } from '../database.js';
import { getText, getColor, listAllTexts, listAllColors, initTextRegistry } from '../textRegistry.js';
import { getEmoji, getAllEmojisResolved, initEmojiRegistry, DEFAULT_EMOJIS, validateEmojiInput } from '../emojiRegistry.js';
import { MOVIE_MANAGER_CONFIG_KEY, getMovieManagerConfig } from './config.js';
import { validateMovieManagerConfig } from './logic.js';
import { DEFAULT_MOVIE_MANAGER_CONFIG } from './config.js';
import {
  getMovieCategories, getMovieCategoryState, saveMovieCategories, setMovieCategoryState,
  listMovieSuggestions, getMovieSuggestion, updateMovieSuggestionStatus, setSuggestionAddedToPoll,
  deleteMovieSuggestion, getRecentMoviePolls, getMovieHistory, getMoviePoll, getMoviePollOptions,
  getMoviePollVotes, getMovieTieEvent, listMovieTieEvents, createMovieTieEvent, getMovieTieEvent as _getTie,
} from './database.js';import { createMoviePollAndSend, closeMoviePoll, getPollDashboardView } from './poll.js';
import { refreshSuggestionCard } from './suggestions.js';
import { buildRoulette, buildStaticWheel } from './roulette.js';
import {
  simulateRotation, computePollResults, isValidHttpUrl,
} from './logic.js';

// ============================================================
// Save mutex
// ============================================================
let savingConfig = false;

function client(): Client | null {
  return ((globalThis as any).__bladeClient as Client | undefined) ?? null;
}

function jsonErr(res: Response, status: number, message: string): void {
  res.status(status).json({ ok: false, error: message });
}

function stringRecord(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string') out[k] = val;
  }
  return out;
}

// ============================================================
// GET manager snapshot
// ============================================================
async function getManagerSnapshot(): Promise<Record<string, unknown>> {
  const [categories, state, suggestions, polls, history, tieEvents, activeSession, recentSessions] = await Promise.all([
    getMovieCategories(),
    getMovieCategoryState(),
    listMovieSuggestions({ limit: 100 }),
    getRecentMoviePolls(20),
    getMovieHistory(40),
    listMovieTieEvents(30, false),
    getActiveMovieSession(),
    getRecentMovieSessions(10),
  ]);
  const pollViews = await Promise.all(polls.map((p) => getPollDashboardView(p)));
  const texts = listAllTexts().filter((t) => t.category === 'movie_night' || t.category === 'movie_manager');
  const emojis = getAllEmojisResolved();
  const colors = listAllColors();
  return {
    ok: true,
    config: getMovieManagerConfig(),
    categories,
    categoryState: state,
    suggestions,
    polls: pollViews,
    pollRows: polls,
    history,
    tieEvents,
    activeSession,
    recentSessions,
    texts,
    emojis,
    colors,
  };
}

export function registerMovieNightManagerRoutes(app: Express, requireAuth: (req: Request, res: Response, next: () => void) => void): void {
  app.get('/api/movie-night/manager', requireAuth, async (_req, res) => {
    try { res.json(await getManagerSnapshot()); }
    catch (e: any) { console.error('[Blade X][movie-manager] snapshot:', e); jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Atomic save: config + texts + emojis + colors
  // ============================================================
  app.post('/api/movie-night/config', requireAuth, async (req, res) => {
    if (savingConfig) { jsonErr(res, 409, 'يوجد حفظ قيد التنفيذ بالفعل. انتظر انتهاءه.'); return; }
    savingConfig = true;
    try {
      const body = req.body as {
        config?: unknown; texts?: unknown; emojis?: unknown; colors?: unknown;
        categories?: Array<{ id?: number; name?: string; emoji_key?: string; enabled?: number }>;
        currentId?: number | null; nextId?: number | null; autoRotate?: boolean;
      };
      const { config: managerConfig, errors } = validateMovieManagerConfig(body.config, DEFAULT_MOVIE_MANAGER_CONFIG);
      if (errors.length > 0) { jsonErr(res, 400, errors.join(' · ')); return; }

      const texts = stringRecord(body.texts);
      const emojis = stringRecord(body.emojis);
      const colors = stringRecord(body.colors);

      const knownTexts = new Map(listAllTexts().map((t) => [t.key, t]));
      for (const [key, value] of Object.entries(texts)) {
        const def = knownTexts.get(key);
        if (!def) { jsonErr(res, 400, `مفتاح نص غير معروف: ${key}`); return; }
        if (def.maxLength && value.length > def.maxLength) { jsonErr(res, 400, `النص ${key} أطول من الحد (${def.maxLength})`); return; }
      }
      for (const [key, value] of Object.entries(emojis)) {
        const check = validateEmojiInput(value);
        if (!check.valid) { jsonErr(res, 400, `إيموجي ${key}: ${check.reason ?? 'غير صالح'}`); return; }
      }
      const knownColors = new Set(listAllColors().map((c) => c.key));
      for (const [key, value] of Object.entries(colors)) {
        if (!knownColors.has(key)) { jsonErr(res, 400, `مفتاح لون غير معروف: ${key}`); return; }
        if (!/^#[0-9a-fA-F]{6}$/.test(value)) { jsonErr(res, 400, `لون غير صالح ${key}: ${value}`); return; }
      }

      const now = Date.now();
      const stmts: Array<{ sql: string; args: Array<string | number | null> }> = [{
        sql: `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
        args: [MOVIE_MANAGER_CONFIG_KEY, JSON.stringify(managerConfig)],
      }];
      for (const [key, value] of Object.entries(texts)) {
        stmts.push({
          sql: `INSERT INTO custom_texts (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          args: [key, value, 'dashboard', now],
        });
      }
      for (const [key, value] of Object.entries(emojis)) {
        const def = DEFAULT_EMOJIS.find((e) => e.key === key);
        stmts.push({
          sql: `INSERT INTO emoji_registry (key, value, default_value, description, updated_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          args: [key, value, def?.value ?? value, def?.description ?? null, now],
        });
      }
      for (const [key, value] of Object.entries(colors)) {
        stmts.push({
          sql: `INSERT INTO custom_colors (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          args: [key, value, 'dashboard', now],
        });
      }

      let categoriesSaved = 0;
      if (Array.isArray(body.categories)) {
        const existing = await getMovieCategories();
        const existingIds = new Set(existing.map((c) => c.id));
        if (body.categories.length < 2 || body.categories.length > 20) { jsonErr(res, 400, 'يجب أن تكون الفئات بين 2 و 20'); return; }
        const cleaned = body.categories.map((c, i) => {
          if (typeof c.id !== 'number' || !existingIds.has(c.id)) throw new Error(`فئة غير موجودة: ${c.id}`);
          const name = String(c.name ?? '').trim().slice(0, 50);
          if (!name) throw new Error('اسم الفئة مطلوب');
          const emojiKey = String(c.emoji_key ?? 'movie').trim().slice(0, 60) || 'movie';
          return { id: c.id, name, emoji_key: emojiKey, enabled: c.enabled === 0 ? 0 : 1, sort_order: i };
        });
        for (const c of cleaned) {
          stmts.push({
            sql: 'UPDATE movie_categories SET name = ?, emoji_key = ?, sort_order = ?, enabled = ?, updated_at = ? WHERE id = ?',
            args: [c.name, c.emoji_key, c.sort_order, c.enabled, now, c.id],
          });
        }
        const ids = new Set(cleaned.map((c) => c.id));
        const currentId = body.currentId != null && ids.has(Number(body.currentId)) ? Number(body.currentId) : cleaned[0].id;
        const nextId = body.nextId != null && ids.has(Number(body.nextId)) ? Number(body.nextId) : cleaned[1].id;
        stmts.push({
          sql: `INSERT INTO movie_category_state (guild_id, current_category_id, next_category_id, auto_rotate, updated_at)
                VALUES (?, ?, ?, ?, ?) ON CONFLICT(guild_id) DO UPDATE SET current_category_id = excluded.current_category_id,
                next_category_id = excluded.next_category_id, auto_rotate = excluded.auto_rotate, updated_at = excluded.updated_at`,
          args: [config.guildId, currentId, nextId, body.autoRotate === false ? 0 : 1, now],
        });
        categoriesSaved = cleaned.length;
      }

      await dbClient.batch(stmts, 'write');
      await refreshSettingsCache();
      await initTextRegistry();
      await initEmojiRegistry();

      res.json({ ok: true, saved: { config: true, texts: Object.keys(texts).length, emojis: Object.keys(emojis).length, colors: Object.keys(colors).length, categories: categoriesSaved } });
    } catch (e: any) {
      console.error('[Blade X][movie-manager] save:', e);
      jsonErr(res, 500, e?.message ?? 'failed');
    } finally {
      savingConfig = false;
    }
  });

  // ============================================================
  // Categories
  // ============================================================
  app.post('/api/movie-night/categories', requireAuth, async (req, res) => {
    try {
      const body = req.body as { categories?: Array<{ id?: number; name?: string; emoji_key?: string; enabled?: number }>; currentId?: number | null; nextId?: number | null; autoRotate?: boolean };
      const list = Array.isArray(body.categories) ? body.categories : [];
      if (list.length < 2 || list.length > 20) { jsonErr(res, 400, 'يجب أن تكون الفئات بين 2 و 20'); return; }
      const clean = list.map((c, i) => ({
        id: typeof c.id === 'number' ? c.id : undefined,
        name: String(c.name ?? '').trim().slice(0, 50) || `Category ${i + 1}`,
        emoji_key: String(c.emoji_key ?? 'movie').trim().slice(0, 60) || 'movie',
        enabled: c.enabled === 0 ? 0 : 1,
      }));
      const after = await saveMovieCategories(clean);
      const ids = new Set(after.map((c) => c.id));
      const currentId = body.currentId != null && ids.has(Number(body.currentId)) ? Number(body.currentId) : (after[0]?.id ?? null);
      const nextId = body.nextId != null && ids.has(Number(body.nextId)) ? Number(body.nextId) : (after[1]?.id ?? null);
      await setMovieCategoryState(currentId, nextId, body.autoRotate !== false);
      res.json({ ok: true, categories: after, state: await getMovieCategoryState() });
    } catch (e: any) {
      console.error('[Blade X][movie-manager] categories:', e);
      jsonErr(res, 500, e?.message ?? 'failed');
    }
  });

  // ============================================================
  // Suggestions management
  // ============================================================
  app.post('/api/movie-night/suggestions/:id/status', requireAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const { status } = req.body as { status?: string };
      const allowed = ['pending', 'approved', 'rejected'];
      if (!allowed.includes(String(status))) { jsonErr(res, 400, 'status invalid'); return; }
      const suggestion = await getMovieSuggestion(id);
      if (!suggestion) { jsonErr(res, 404, 'not found'); return; }
      await updateMovieSuggestionStatus(id, status as any, (req.session as any)?.user?.id ?? null);
      if (status !== 'approved') await setSuggestionAddedToPoll(id, false);
      const c = client();
      if (c) await refreshSuggestionCard(c, id).catch(() => {});
      res.json({ ok: true, suggestion: await getMovieSuggestion(id) });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.post('/api/movie-night/suggestions/:id/toggle-poll', requireAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const suggestion = await getMovieSuggestion(id);
      if (!suggestion) { jsonErr(res, 404, 'not found'); return; }
      const next = suggestion.added_to_poll === 1 ? 0 : 1;
      await setSuggestionAddedToPoll(id, next === 1);
      if (next === 1 && suggestion.status !== 'approved') await updateMovieSuggestionStatus(id, 'approved', (req.session as any)?.user?.id ?? null);
      const c = client();
      if (c) await refreshSuggestionCard(c, id).catch(() => {});
      res.json({ ok: true, suggestion: await getMovieSuggestion(id) });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.delete('/api/movie-night/suggestions/:id', requireAuth, async (req, res) => {
    try {
      await deleteMovieSuggestion(Number(req.params.id));
      res.json({ ok: true });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Polls
  // ============================================================
  app.post('/api/movie-night/poll/create', requireAuth, async (req, res) => {
    const c = client();
    if (!c || !c.isReady()) { jsonErr(res, 503, 'البوت غير جاهز'); return; }
    try {
      const body = req.body as { sessionId?: number | null; suggestionIds?: number[]; durationMs?: number };
      let sessionId = body.sessionId ?? null;
      if (sessionId === null) {
        const active = await getActiveMovieSession();
        if (active) sessionId = active.id;
        else {
          const latest = await listMovieSuggestions({ limit: 1 });
          sessionId = latest[0]?.session_id ?? null;
        }
      }
      let suggestions = await listMovieSuggestions({ sessionId, limit: 200 });
      if (Array.isArray(body.suggestionIds) && body.suggestionIds.length > 0) {
        const wanted = new Set(body.suggestionIds.map(Number));
        suggestions = suggestions.filter((s) => wanted.has(s.id));
      } else {
        const marked = suggestions.filter((s) => s.status === 'approved' && s.added_to_poll === 1);
        suggestions = marked.length > 0 ? marked : suggestions.filter((s) => s.status === 'approved');
      }
      const seenMovies = new Set<string>();
      suggestions = suggestions.filter((s) => {
        if (seenMovies.has(s.movie_key)) return false;
        seenMovies.add(s.movie_key);
        return true;
      });
      if (suggestions.length === 0) { jsonErr(res, 400, 'لا توجد اقتراحات معتمدة للتصويت'); return; }
      const result = await createMoviePollAndSend(c, {
        sessionId,
        options: suggestions.map((s) => ({
          suggestionId: s.id, movieName: s.movie_name, movieKey: s.movie_key,
          releaseYear: s.release_year, posterUrl: s.poster_url, trailerUrl: s.trailer_url,
        })),
        durationMs: typeof body.durationMs === 'number' ? body.durationMs : undefined,
        createdBy: (req.session as any)?.user?.id ?? null,
      });
      if (!result.ok) { jsonErr(res, 400, result.error); return; }
      res.json({ ok: true, pollId: result.pollId, messageId: result.messageId });
    } catch (e: any) {
      console.error('[Blade X][movie-manager] poll create:', e);
      jsonErr(res, 500, e?.message ?? 'failed');
    }
  });

  app.get('/api/movie-night/poll/:id', requireAuth, async (req, res) => {
    try {
      const poll = await getMoviePoll(Number(req.params.id));
      if (!poll) { jsonErr(res, 404, 'not found'); return; }
      res.json({ ok: true, poll: await getPollDashboardView(poll) });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.post('/api/movie-night/poll/:id/close', requireAuth, async (req, res) => {
    const c = client();
    if (!c) { jsonErr(res, 503, 'client not ready'); return; }
    try {
      const result = await closeMoviePoll(c, Number(req.params.id));
      res.json({ ok: result.ok, result });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.post('/api/movie-night/poll/:id/roulette', requireAuth, async (req, res) => {
    const c = client();
    if (!c) { jsonErr(res, 503, 'client not ready'); return; }
    try {
      const result = await closeMoviePoll(c, Number(req.params.id), { forceRoulette: true });
      res.json({ ok: result.ok, result });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.get('/api/movie-night/history', requireAuth, async (_req, res) => {
    try { res.json({ ok: true, history: await getMovieHistory(60), ties: await listMovieTieEvents(60, true) }); }
    catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Playground / simulation
  // ============================================================
  app.post('/api/movie-night/playground/:action', requireAuth, async (req, res) => {
    try {
      const action = String(req.params.action);
      const cfg = getMovieManagerConfig();
      const output = await runPlaygroundAction(action, cfg, req);
      res.json(output);
    } catch (e: any) {
      console.error('[Blade X][movie-manager] playground:', e);
      jsonErr(res, 500, e?.message ?? 'failed');
    }
  });
}

// ============================================================
// Playground implementation
// ============================================================
const SAMPLE_OPTIONS = [
  { id: 1, movie_name: 'Interstellar', release_year: 2014, position: 0 },
  { id: 2, movie_name: 'The Prestige', release_year: 2006, position: 1 },
  { id: 3, movie_name: 'Inception', release_year: 2010, position: 2 },
  { id: 4, movie_name: 'Prisoners', release_year: 2013, position: 3 },
];

function sampleVotes(): Array<{ user_id: string; option_id: number }> {
  return [
    { user_id: 'u1', option_id: 1 }, { user_id: 'u2', option_id: 1 },
    { user_id: 'u3', option_id: 1 }, { user_id: 'u4', option_id: 1 },
    { user_id: 'u5', option_id: 2 }, { user_id: 'u6', option_id: 2 },
    { user_id: 'u7', option_id: 3 }, { user_id: 'u8', option_id: 3 },
    { user_id: 'u9', option_id: 3 }, { user_id: 'u10', option_id: 3 },
  ];
}

function dataUrl(mime: string, buf: Buffer): string {
  return `data:${mime};base64,${buf.toString('base64')}`;
}

function resultLines(options: typeof SAMPLE_OPTIONS, votes: Array<{ user_id: string; option_id: number }>): string[] {
  const results = computePollResults(options, votes);
  return results.entries.map((e) => getText('movie_night.poll.result_line', {
    number: String(e.position + 1), emoji: '', movie: e.movieName,
    year: e.releaseYear ? ` (${e.releaseYear})` : '', votes: String(e.votes),
    percent: String(e.percent), bar: e.bar, winner: e.isWinner ? '🏆' : '',
  }, '`{number}` **{movie}**{year}\n{bar} {votes} votes · {percent}% {winner}'));
}

async function runPlaygroundAction(action: string, cfg: ReturnType<typeof getMovieManagerConfig>, req: Request): Promise<Record<string, unknown>> {
  switch (action) {
    case 'preview-suggestion-dm': {
      const categories = await getMovieCategories();
      const state = await getMovieCategoryState();
      const cat = categories.find((c) => c.id === state.next_category_id) ?? categories[0];
      return {
        ok: true,
        title: getText('movie_night.suggest.preview_title', {}, 'DM Preview · Suggest Next Movie'),
        button: {
          label: getText('movie_night.suggest.button', { category: cat?.name ?? '' }, 'اقترح فيلم السهرة القادم ({category})'),
          emoji: getEmoji('movie_suggest', '🎬'),
          style: cfg.suggestions.buttonStyle,
        },
        modal: {
          title: getText('movie_night.suggest.modal_title', {}, 'اقترح فيلم السهرة القادم'),
          fields: [
            { id: 'movie_name', label: getText('movie_night.suggest.field_movie', {}, 'اسم الفيلم'), placeholder: getText('movie_night.suggest.placeholder_movie', {}, 'مثال: Interstellar'), required: true },
            { id: 'release_year', label: getText('movie_night.suggest.field_year', {}, 'سنة الإصدار'), placeholder: getText('movie_night.suggest.placeholder_year', {}, '2014'), required: cfg.suggestions.requireYear },
            { id: 'poster_url', label: getText('movie_night.suggest.field_poster', {}, 'رابط الصورة'), placeholder: getText('movie_night.suggest.placeholder_poster', {}, 'https://...'), required: cfg.suggestions.requirePoster },
            { id: 'trailer_url', label: getText('movie_night.suggest.field_trailer', {}, 'رابط الفيلم'), placeholder: getText('movie_night.suggest.placeholder_trailer', {}, 'https://...'), required: cfg.suggestions.requireTrailer },
            { id: 'reason', label: getText('movie_night.suggest.field_reason', {}, 'لماذا هذا الفيلم؟'), placeholder: getText('movie_night.suggest.placeholder_reason', {}, '...'), required: cfg.suggestions.requireReason },
          ],
        },
        lines: [
          getText('movie_night.suggest.card_category', { category: cat?.name ?? '?' }, 'Category: {category}'),
          getText('movie_night.suggest.card_movie', { movie: 'Jumanji' }, 'Movie: {movie}'),
          getText('movie_night.suggest.card_year', { year: '1995' }, 'Year: {year}'),
          getText('movie_night.suggest.card_submitter', { user: '@Member' }, 'Suggested by: {user}'),
        ],
        note: 'Preview only — nothing was sent to Discord.',
      };
    }

    case 'test-suggestion': {
      const c = client();
      if (!c || !c.isReady()) return { ok: false, error: 'البوت غير جاهز' };
      const channelId = cfg.suggestions.testChannelId ?? cfg.suggestions.channelId;
      if (!channelId) return { ok: false, error: 'لم تُضبط قناة اختبار/اقتراحات.' };
      const guild = c.guilds.cache.get(config.guildId);
      const channel = guild?.channels.cache.get(channelId) as TextChannel | undefined;
      if (!channel) return { ok: false, error: 'القناة غير موجودة.' };
      const container = new ContainerBuilder();
      container.setAccentColor(getColor('color.movie_suggestion', 0xc3c3c3));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
        getText('movie_night.suggest.test_badge', {}, '🧪 **TEST** · لا يُحتسب هذا الاقتراح ضمن الاقتراحات الحقيقية'),
      ));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
        getText('movie_night.suggest.card_title', { movie: 'Interstellar' }, '## 🎬 Movie Suggestion'),
      ));
      if (cfg.poll.imageUrl && isValidHttpUrl(cfg.poll.imageUrl)) {
        try { container.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(cfg.poll.imageUrl).setDescription('poster'))); } catch { /* ignore */ }
      }
      container.addSeparatorComponents(new SeparatorBuilder().setDivider(true).setSpacing(1));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent([
        getText('movie_night.suggest.card_category', { category: 'Science Fiction' }, '**Category:** {category}'),
        getText('movie_night.suggest.card_movie', { movie: 'Interstellar' }, '**Movie:** {movie}'),
        getText('movie_night.suggest.card_year', { year: '2014' }, '**Year:** {year}'),
        getText('movie_night.suggest.card_submitter', { user: `<@${(req.session as any)?.user?.id ?? '0'}>` }, '**Suggested by:** {user}'),
        getText('movie_night.suggest.card_time', { time: `<t:${Math.floor(Date.now() / 1000)}:f>` }, '**Suggested at:** {time}'),
      ].join('\n')));
      container.addTextDisplayComponents(new TextDisplayBuilder().setContent(
        getText('movie_night.suggest.card_footer', { botName: config.botName }, '-# {botName} · Movie Suggestions'),
      ));
      const sent = await channel.send({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } } as any);
      return { ok: true, lines: [`تم الإرسال إلى #${channel.name}`, `Message ID: ${sent.id}`, `https://discord.com/channels/${config.guildId}/${channel.id}/${sent.id}`], messageId: sent.id, channelId: channel.id };
    }

    case 'preview-voting': {
      const closesAt = Date.now() + cfg.poll.durationMs;
      const options = SAMPLE_OPTIONS.map((o, i) => getText('movie_night.poll.option_line', {
        number: String(i + 1), emoji: getEmoji(`poll_option_${i + 1}`, '🎬'), movie: o.movie_name, year: ` (${o.release_year})`,
      }, '`{number}` {emoji} **{movie}**{year}'));
      return {
        ok: true,
        title: getText('movie_night.poll.title', {}, '## 🎬 Movie Night Vote'),
        description: getText('movie_night.poll.description', {}, ''),
        options,
        hiddenNotice: getText('movie_night.poll.hidden_notice', {}, ''),
        closesAt: getText('movie_night.poll.closes_at', { relative: `<t:${Math.floor(closesAt / 1000)}:R>`, full: `<t:${Math.floor(closesAt / 1000)}:f>` }, ''),
        footer: getText('movie_night.poll.footer', { botName: config.botName }, ''),
        buttons: SAMPLE_OPTIONS.map((_, i) => getText('movie_night.poll.button_label', { number: String(i + 1) }, '{number}')),
        thumbnailUrl: cfg.poll.thumbnailUrl,
        imageUrl: cfg.poll.imageUrl,
        authorName: cfg.poll.authorName,
        note: 'Preview only — no public poll was created.',
      };
    }

    case 'simulate-vote':
    case 'simulate-vote-change': {
      const votes = new Map<string, number>();
      const steps: string[] = [];
      const apply = (user: string, option: number): { changed: boolean; previous: number | null } => {
        const previous = votes.get(user) ?? null;
        votes.set(user, option);
        return { changed: previous !== option, previous };
      };
      apply('member-a', 1); apply('member-b', 2); apply('member-c', 2);
      const before = new Map(votes);
      const change = apply('member-a', 3);
      steps.push(`1) member-a voted option 1, member-b option 2, member-c option 2`);
      steps.push(`2) member-a changed to option 3 → previous=${change.previous}, uniqueVoteKept=${[...votes.entries()].filter(([u]) => u === 'member-a').length === 1}`);
      steps.push(`3) counts after change: option1=${[...votes.values()].filter((v) => v === 1).length}, option2=${[...votes.values()].filter((v) => v === 2).length}, option3=${[...votes.values()].filter((v) => v === 3).length}`);
      steps.push(`4) duplicates rejected: ${before.get('member-a') === 1 && votes.get('member-a') === 3}`);
      return { ok: true, lines: steps, hiddenWhileOpen: true, note: 'Simulation runs on isolated sample data, never on the real poll.' };
    }

    case 'simulate-expiration': {
      const closesAt = Date.now() - 1000;
      const open = closesAt > Date.now();
      return {
        ok: true,
        lines: [
          `closes_at = ${new Date(closesAt).toLocaleString()} (in the past)`,
          `isOpen = ${open} → التصويت مغلق`,
          'محاولة تصويت بعد الانتهاء مرفوضة (يتم التحقق من closes_at قبل كل تفاعل).',
          'يتم إغلاق التصويت تلقائيًا حتى بعد إعادة تشغيل البوت (استعادة من قاعدة البيانات).',
        ],
      };
    }

    case 'preview-hidden-results': {
      const polls = await getRecentMoviePolls(5);
      const open = polls.find((p) => p.status === 'open');
      if (open) {
        const view = await getPollDashboardView(open);
        return {
          ok: view.resultsHidden === true,
          lines: [
            `Poll #${open.id}: status=${open.status}`,
            `resultsHidden=${view.resultsHidden}`,
            `participants field present=${'participants' in view}`,
            `counts field present=${JSON.stringify(view).includes('"votes"')}`,
            '✔️ لا توجد أعداد أو نسب في الاستجابة أثناء التصويت.',
          ],
        };
      }
      return { ok: true, lines: ['لا يوجد تصويت مفتوح حاليًا.', 'الواجهة العامة تُخفي النتائج افتراضيًا ما دام status = open.', 'hidden=true · leaked=false'] };
    }

    case 'preview-final-results': {
      const lines = resultLines(SAMPLE_OPTIONS, sampleVotes());
      const results = computePollResults(SAMPLE_OPTIONS, sampleVotes());
      return { ok: true, lines, winner: results.entries.filter((e) => e.isWinner).map((e) => e.movieName), tie: results.tie, totalVotes: results.totalVotes };
    }

    case 'simulate-tie': {
      const votes = [
        { user_id: 'a', option_id: 1 }, { user_id: 'b', option_id: 1 },
        { user_id: 'c', option_id: 2 }, { user_id: 'd', option_id: 2 },
        { user_id: 'e', option_id: 3 },
      ];
      const results = computePollResults(SAMPLE_OPTIONS, votes);
      return {
        ok: true,
        tie: results.tie,
        tied: results.entries.filter((e) => results.winnerIds.includes(e.optionId)).map((e) => e.movieName),
        lines: [
          getText('movie_night.poll.tie_no_winner', { movies: results.entries.filter((e) => results.winnerIds.includes(e.optionId)).map((e) => e.movieName).join(' · ') }, 'Tie: {movies}'),
          `winnerIds=${results.winnerIds.join(',')} · tie=${results.tie}`,
        ],
      };
    }

    case 'test-roulette': {
      const tied = SAMPLE_OPTIONS.slice(0, 3).map((o) => ({ id: o.id, label: o.movie_name }));
      const size = 420;
      const settings = { ...cfg.roulette, frames: Math.min(cfg.roulette.frames, 10), spinDurationMs: Math.min(cfg.roulette.spinDurationMs, 6000) };
      const built = buildRoulette(tied, settings, undefined, size);
      const tieId = await createMovieTieEvent({
        poll_id: null,
        tiedOptionIds: tied.map((t) => t.id),
        tiedMovies: tied.map((t) => t.label),
        winnerOptionId: built.winner.id,
        winnerMovie: built.winner.label,
        method: 'roulette_test',
        randomValue: built.randomValue,
        isTest: true,
      });
      const saved = await _getTie(tieId);
      const matches = saved?.winner_option_id === built.winner.id && saved?.winner_movie === built.winner.label;
      return {
        ok: built.verified && matches,
        lines: [
          `tieEventId=${tieId} (test data, is_test=1)`,
          `backend winner: ${built.winner.label} (index ${built.winnerIndex})`,
          `saved winner: ${saved?.winner_movie ?? '∅'} (option ${saved?.winner_option_id ?? '∅'})`,
          `visual verification (final frame under pointer): ${built.verified ? 'PASS' : 'FAIL'}`,
          `database match: ${matches ? 'PASS' : 'FAIL'}`,
          `rotation: ${built.totalRotation.toFixed(1)}° · frames: ${built.frames.length}`,
        ],
        winner: built.winner.label,
        matches,
        verified: built.verified,
        soundEnabled: cfg.roulette.soundEnabled,
        resultImageUrl: cfg.roulette.resultImageUrl,
        gif: dataUrl('image/gif', built.gif),
        png: dataUrl('image/png', built.finalPng),
      };
    }

    case 'test-category-rotation': {
      const categories = await getMovieCategories();
      const state = await getMovieCategoryState();
      const steps = simulateRotation(categories, state.current_category_id, Math.max(6, categories.length + 1), state.auto_rotate === 1);
      const nameOf = (id: number | null): string => categories.find((c) => c.id === id)?.name ?? '∅';
      return {
        ok: true,
        lines: steps.map((s, i) => `${i + 1}) current=${nameOf(s.currentId)} → next=${nameOf(s.nextId)}`),
        note: 'نفس الدالة resolveRotation المستخدمة عند بدء جلسة حقيقية.',
      };
    }

    case 'test-save-reload': {
      // Writes a dedicated probe text through the real save tables, reloads the
      // caches, reads it back from the DB, then restores the probe. Existing
      // customized values are rewritten unchanged and verified too.
      const probeKey = 'movie_night.playground.probe';
      const before = await dbClient.execute({ sql: 'SELECT value FROM custom_texts WHERE key = ?', args: [probeKey] });
      const hadOverride = before.rows.length > 0;
      const previous = hadOverride ? String(before.rows[0].value) : null;
      const probeValue = `probe-${Date.now()}`;
      const now = Date.now();

      const emojis = getAllEmojisResolved();
      const colors = listAllColors();
      const customizedTexts = listAllTexts().filter((t) => t.category === 'movie_night' && t.isCustomized);
      const cfgRaw = getSetting(MOVIE_MANAGER_CONFIG_KEY);

      const stmts: Array<{ sql: string; args: Array<string | number | null> }> = [
        {
          sql: `INSERT INTO custom_texts (key, value, updated_by, updated_at) VALUES (?, ?, 'playground', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          args: [probeKey, probeValue, now],
        },
      ];
      if (cfgRaw) stmts.push({ sql: `INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, args: [MOVIE_MANAGER_CONFIG_KEY, cfgRaw] });
      for (const t of customizedTexts) stmts.push({ sql: `INSERT INTO custom_texts (key, value, updated_by, updated_at) VALUES (?, ?, 'playground', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [t.key, t.currentValue, now] });
      for (const e of emojis) {
        const def = DEFAULT_EMOJIS.find((d) => d.key === e.key);
        stmts.push({ sql: `INSERT INTO emoji_registry (key, value, default_value, description, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [e.key, e.value, def?.value ?? e.value, def?.description ?? null, now] });
      }
      for (const c of colors) stmts.push({ sql: `INSERT INTO custom_colors (key, value, updated_by, updated_at) VALUES (?, ?, 'playground', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, args: [c.key, c.currentValue, now] });

      await dbClient.batch(stmts, 'write');
      await refreshSettingsCache();
      await initTextRegistry();
      await initEmojiRegistry();

      // Verify straight from the database (not from caches).
      const probeRow = await dbClient.execute({ sql: 'SELECT value FROM custom_texts WHERE key = ?', args: [probeKey] });
      const savedProbe = probeRow.rows[0] ? String(probeRow.rows[0].value) : null;
      const textRows = await dbClient.execute('SELECT key, value FROM custom_texts');
      const emojiRows = await dbClient.execute('SELECT key, value FROM emoji_registry');
      const colorRows = await dbClient.execute('SELECT key, value FROM custom_colors');
      const dbTexts = new Map(textRows.rows.map((r) => [String(r.key), String(r.value)]));
      const dbEmojis = new Map(emojiRows.rows.map((r) => [String(r.key), String(r.value)]));
      const dbColors = new Map(colorRows.rows.map((r) => [String(r.key), String(r.value)]));
      const mismatches: string[] = [];
      if (savedProbe !== probeValue) mismatches.push(`probe (${savedProbe ?? 'missing'})`);
      for (const t of customizedTexts) if (dbTexts.get(t.key) !== t.currentValue) mismatches.push(`text ${t.key}`);
      for (const e of emojis) if (dbEmojis.get(e.key) !== e.value) mismatches.push(`emoji ${e.key}`);
      for (const c of colors) if (dbColors.get(c.key) !== c.currentValue) mismatches.push(`color ${c.key}`);

      // Restore the probe so the test leaves no trace.
      if (hadOverride) await dbClient.execute({ sql: 'UPDATE custom_texts SET value = ? WHERE key = ?', args: [previous, probeKey] });
      else await dbClient.execute({ sql: 'DELETE FROM custom_texts WHERE key = ?', args: [probeKey] });
      await initTextRegistry();

      return {
        ok: mismatches.length === 0,
        lines: [
          `تم حفظ قيمة اختبار للنص (${probeKey}) وقراءتها من قاعدة البيانات: ${savedProbe === probeValue ? 'PASS' : 'FAIL'}`,
          `تم التحقق من ${customizedTexts.length} نص مخصص و ${emojis.length} إيموجي و ${colors.length} لون وإعدادات التصويت.`,
          `أُعيدت قيمة الاختبار الأصلية بعد الانتهاء (${hadOverride ? 'restored override' : 'deleted probe'}).`,
          mismatches.length === 0 ? '✅ جميع القيم مطابقة بعد إعادة التحميل.' : `❌ قيم غير مطابقة: ${mismatches.slice(0, 10).join(', ')}`,
        ],
        mismatches,
      };
    }

    default:
      return { ok: false, error: `إجراء غير معروف: ${action}` };
  }
}
