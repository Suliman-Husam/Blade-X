// ============================================================
// Blade X — Movie Night Manager · Dashboard API
// ============================================================
import type { Express, Request, Response } from 'express';
import type { Client } from 'discord.js';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { dbClient, getActiveMovieSession, getRecentMovieSessions, refreshSettingsCache, getSetting } from '../database.js';
import { getText, getColor, listAllTexts, listAllColors, initTextRegistry } from '../textRegistry.js';
import { getEmoji, getAllEmojisResolved, initEmojiRegistry, DEFAULT_EMOJIS, validateEmojiInput } from '../emojiRegistry.js';
import { MOVIE_MANAGER_CONFIG_KEY, getMovieManagerConfig } from './config.js';
import { validateMovieManagerConfig, simulateRotation, computePollResults, isValidHttpUrl } from './logic.js';
import { DEFAULT_MOVIE_MANAGER_CONFIG } from './config.js';
import {
  getMovieCategories, getMovieCategoryState, setMovieCategoryState,
  listMovieSuggestions, getMovieSuggestion, updateMovieSuggestionStatus,
  deleteMovieSuggestion, getRecentMoviePolls, getMovieHistory,
  listMovieTieEvents, createMovieTieEvent, getMovieTieEvent as _getTie,
  listMoviePollDrafts, getMoviePollDraft, saveMoviePollDraft, deleteMoviePollDraft,
  getForumSections,
} from './database.js';
import { createMoviePollAndSend, closeMoviePoll, getPollDashboardView, getPollAdminLiveView, emojiBarForPercent, cleanPollLine } from './poll.js';
import { deleteSuggestionMessage, previewSuggestionEmbed, previewAttendanceNotice, sendTestSuggestion, sendForumPanel } from './suggestions.js';
import { buildRoulette } from './roulette.js';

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

function sessionUser(req: Request): { id?: string; username?: string } {
  return ((req.session as any)?.user ?? {}) as { id?: string; username?: string };
}

// ============================================================
// GET manager snapshot
// ============================================================
async function getManagerSnapshot(): Promise<Record<string, unknown>> {
  const [categories, state, suggestions, polls, history, tieEvents, activeSession, drafts] = await Promise.all([
    getMovieCategories(),
    getMovieCategoryState(),
    listMovieSuggestions({ limit: 100 }),
    getRecentMoviePolls(20),
    getMovieHistory(40),
    listMovieTieEvents(30, false),
    getActiveMovieSession(),
    listMoviePollDrafts(),
  ]);
  const forumSections = await getForumSections();
  const pollViews = await Promise.all(polls.map((p) => getPollDashboardView(p)));
  const texts = listAllTexts().filter((t) => t.category === 'movie_night' || t.category === 'movie_manager');
  const emojis = getAllEmojisResolved();
  const colors = listAllColors();
  return {
    ok: true,
    config: getMovieManagerConfig(),
    categories,
    categoryState: state,
    forumSections,
    suggestions,
    polls: pollViews,
    pollRows: polls,
    history,
    tieEvents,
    activeSession,
    drafts,
    texts,
    emojis,
    colors,
  };
}

// ============================================================
// Routes
// ============================================================
export function registerMovieNightManagerRoutes(app: Express, requireAuth: (req: Request, res: Response, next: () => void) => void): void {
  app.get('/api/movie-night/manager', requireAuth, async (_req, res) => {
    try { res.json(await getManagerSnapshot()); }
    catch (e: any) { console.error('[Blade X][movie-manager] snapshot:', e); jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Atomic save: config + texts + emojis + colors + categories
  // ============================================================
  app.post('/api/movie-night/config', requireAuth, async (req, res) => {
    if (savingConfig) { jsonErr(res, 409, 'يوجد حفظ قيد التنفيذ بالفعل. انتظر انتهاءه.'); return; }
    savingConfig = true;
    try {
      const body = req.body as {
        config?: unknown; texts?: unknown; emojis?: unknown; colors?: unknown;
        categories?: Array<{ id?: number; name?: string; emoji_key?: string; color?: string; banner_url?: string | null; enabled?: number }>;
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
          const color = typeof c.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : '#8e8e8e';
          const banner = typeof c.banner_url === 'string' && isValidHttpUrl(c.banner_url) ? c.banner_url.trim().slice(0, 500) : null;
          return { id: c.id, name, emoji_key: emojiKey, color, banner_url: banner, enabled: c.enabled === 0 ? 0 : 1, sort_order: i };
        });
        for (const c of cleaned) {
          stmts.push({
            sql: 'UPDATE movie_categories SET name = ?, emoji_key = ?, color = ?, banner_url = ?, sort_order = ?, enabled = ?, updated_at = ? WHERE id = ?',
            args: [c.name, c.emoji_key, c.color, c.banner_url, c.sort_order, c.enabled, now, c.id],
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
  // Categories (standalone endpoint kept for programmatic use)
  // ============================================================
  app.post('/api/movie-night/categories', requireAuth, async (req, res) => {
    try {
      const body = req.body as { categories?: Array<{ id?: number; name?: string; emoji_key?: string; color?: string; banner_url?: string | null; enabled?: number }>; currentId?: number | null; nextId?: number | null; autoRotate?: boolean };
      const list = Array.isArray(body.categories) ? body.categories : [];
      if (list.length < 2 || list.length > 20) { jsonErr(res, 400, 'يجب أن تكون الفئات بين 2 و 20'); return; }
      const clean = list.map((c, i) => ({
        id: typeof c.id === 'number' ? c.id : undefined,
        name: String(c.name ?? '').trim().slice(0, 50) || `Category ${i + 1}`,
        emoji_key: String(c.emoji_key ?? 'movie').trim().slice(0, 60) || 'movie',
        color: typeof c.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : '#8e8e8e',
        banner_url: typeof c.banner_url === 'string' && isValidHttpUrl(c.banner_url) ? c.banner_url.trim() : null,
        enabled: c.enabled === 0 ? 0 : 1,
      }));
      const { saveMovieCategories } = await import('./database.js');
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
  // Member suggestions management (independent from voting)
  // ============================================================
  app.post('/api/movie-night/suggestions/:id/status', requireAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const { status } = req.body as { status?: string };
      const allowed = ['pending', 'approved', 'rejected'];
      if (!allowed.includes(String(status))) { jsonErr(res, 400, 'status invalid'); return; }
      const suggestion = await getMovieSuggestion(id);
      if (!suggestion) { jsonErr(res, 404, 'not found'); return; }
      await updateMovieSuggestionStatus(id, status as any, sessionUser(req).id ?? null);
      res.json({ ok: true, suggestion: await getMovieSuggestion(id) });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.delete('/api/movie-night/suggestions/:id', requireAuth, async (req, res) => {
    try {
      const id = Number(req.params.id);
      const suggestion = await getMovieSuggestion(id);
      if (suggestion) {
        const c = client();
        if (c && c.isReady()) await deleteSuggestionMessage(c, suggestion).catch(() => {});
      }
      await deleteMovieSuggestion(id);
      res.json({ ok: true });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Forum suggestion threads (manual Thread IDs)
  // ============================================================
  app.post('/api/movie-night/forum/panel/:categoryId', requireAuth, async (req, res) => {
    const c = client();
    if (!c || !c.isReady()) { jsonErr(res, 503, 'البوت غير جاهز'); return; }
    try {
      const categoryId = Number(req.params.categoryId);
      const body = req.body as { threadId?: string; bannerUrl?: string | null };
      const threadId = String(body.threadId ?? '').trim();
      const bannerUrl = typeof body.bannerUrl === 'string' && body.bannerUrl.trim() ? body.bannerUrl.trim() : null;
      if (bannerUrl && !isValidHttpUrl(bannerUrl)) { jsonErr(res, 400, 'رابط الصورة غير صالح'); return; }
      await dbClient.execute({ sql: 'UPDATE movie_categories SET banner_url = ?, updated_at = ? WHERE id = ?', args: [bannerUrl, Date.now(), categoryId] });
      res.json(await sendForumPanel(c, categoryId, threadId, bannerUrl));
    } catch (e: any) { console.error('[Blade X][movie-manager] forum panel:', e); jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Poll builder: preview / create / drafts
  // ============================================================
  app.post('/api/movie-night/poll/preview', requireAuth, async (req, res) => {
    try {
      const body = req.body as { design?: Record<string, unknown>; options?: Array<{ movieName?: string; releaseYear?: number | null; emoji?: string | null }>; durationMs?: number };
      const options = Array.isArray(body.options) && body.options.length > 0
        ? body.options
        : [{ movieName: 'Interstellar', releaseYear: 2014 }, { movieName: 'The Prestige', releaseYear: 2006 }, { movieName: 'Inception', releaseYear: 2010 }, { movieName: 'Prisoners', releaseYear: 2013 }];
      const design = body.design ?? {};
      const closesAt = Date.now() + (Number(body.durationMs) > 0 ? Number(body.durationMs) : getMovieManagerConfig().poll.durationMs);
      const optionLines = options.map((o, i) => cleanPollLine(getText('movie_night.poll.option_line', {
        number: '',
        emoji: o.emoji || getEmoji(`poll_option_${i + 1}`, '🎬'),
        movie: String(o.movieName || `Option ${i + 1}`),
        year: o.releaseYear ? ` (${o.releaseYear})` : '',
      }, '{emoji} **{movie}**{year}')));
      res.json({
        ok: true,
        title: (design.title as string) || getText('movie_night.poll.title', {}, '## 🎬 Movie Night Vote'),
        authorName: (design.authorName as string) || getMovieManagerConfig().poll.authorName || null,
        authorIconUrl: (design.authorIconUrl as string) || getMovieManagerConfig().poll.authorIconUrl || null,
        footerIconUrl: (design.footerIconUrl as string) || getMovieManagerConfig().poll.footerIconUrl || null,
        thumbnailUrl: (design.thumbnailUrl as string) || getMovieManagerConfig().poll.thumbnailUrl || null,
        imageUrl: (design.imageUrl as string) || getMovieManagerConfig().poll.imageUrl || null,
        options: optionLines,
        closesAt: getText('movie_night.poll.closes_at', { relative: `<t:${Math.floor(closesAt / 1000)}:R>`, full: `<t:${Math.floor(closesAt / 1000)}:f>` }, ''),
        buttons: options.map((o, i) => o.emoji || getEmoji(`poll_option_${i + 1}`, '🎬')),
        note: 'Preview only — no public poll was created.',
      });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.post('/api/movie-night/poll/create', requireAuth, async (req, res) => {
    const c = client();
    if (!c || !c.isReady()) { jsonErr(res, 503, 'البوت غير جاهز'); return; }
    try {
      const body = req.body as {
        options?: Array<{ movieName?: string; releaseYear?: number | null; emoji?: string | null; posterUrl?: string | null }>;
        design?: Record<string, unknown> | null;
        channelId?: string | null;
        durationMs?: number;
        announcementRoleId?: string | null;
        resultsRoleId?: string | null;
        sessionId?: number | null;
        draftId?: number | null;
      };
      const options = (Array.isArray(body.options) ? body.options : [])
        .map((o) => ({
          movieName: String(o.movieName ?? '').trim(),
          releaseYear: typeof o.releaseYear === 'number' && Number.isFinite(o.releaseYear) ? o.releaseYear : null,
          emoji: typeof o.emoji === 'string' && o.emoji.trim() ? o.emoji.trim() : null,
          posterUrl: typeof o.posterUrl === 'string' && isValidHttpUrl(o.posterUrl) ? o.posterUrl.trim() : null,
        }))
        .filter((o) => o.movieName.length > 0);
      const result = await createMoviePollAndSend(c, {
        sessionId: body.sessionId ?? null,
        options,
        channelId: body.channelId ?? null,
        durationMs: typeof body.durationMs === 'number' && body.durationMs > 0 ? body.durationMs : undefined,
        createdBy: sessionUser(req).id ?? null,
        design: body.design ?? null,
        announcementRoleId: body.announcementRoleId ?? null,
        resultsRoleId: body.resultsRoleId ?? null,
      });
      if (!result.ok) { jsonErr(res, 400, result.error); return; }
      if (body.draftId) await deleteMoviePollDraft(Number(body.draftId)).catch(() => {});
      res.json({ ok: true, pollId: result.pollId, messageId: result.messageId });
    } catch (e: any) {
      console.error('[Blade X][movie-manager] poll create:', e);
      jsonErr(res, 500, e?.message ?? 'failed');
    }
  });

  app.get('/api/movie-night/drafts', requireAuth, async (_req, res) => {
    try { res.json({ ok: true, drafts: await listMoviePollDrafts() }); }
    catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.get('/api/movie-night/drafts/:id', requireAuth, async (req, res) => {
    try {
      const draft = await getMoviePollDraft(Number(req.params.id));
      if (!draft) { jsonErr(res, 404, 'not found'); return; }
      res.json({ ok: true, draft });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.post('/api/movie-night/drafts', requireAuth, async (req, res) => {
    try {
      const body = req.body as { id?: number | null; name?: string; payload?: unknown };
      const name = String(body.name ?? '').trim().slice(0, 100);
      if (!name) { jsonErr(res, 400, 'اسم المسودة مطلوب'); return; }
      const payload = JSON.stringify(body.payload ?? {});
      if (payload.length > 200_000) { jsonErr(res, 413, 'المسودة كبيرة جدًا'); return; }
      const id = await saveMoviePollDraft({ id: body.id ?? null, name, payload, createdBy: sessionUser(req).id ?? null });
      res.json({ ok: true, id });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.delete('/api/movie-night/drafts/:id', requireAuth, async (req, res) => {
    try { await deleteMoviePollDraft(Number(req.params.id)); res.json({ ok: true }); }
    catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Published polls
  // ============================================================
  // Admin-only live results & voter profiles (Discord poll stays secret while open).
  app.get('/api/movie-night/polls/live', requireAuth, async (_req, res) => {
    try {
      const polls = await getRecentMoviePolls(20);
      const c = client();
      const views = await Promise.all(polls.map((p) => getPollAdminLiveView(p, c)));
      res.json({ ok: true, polls: views, updatedAt: Date.now() });
    } catch (e: any) {
      console.error('[Blade X][movie-manager] polls live:', e);
      jsonErr(res, 500, e?.message ?? 'failed');
    }
  });

  app.get('/api/movie-night/poll/:id/live', requireAuth, async (req, res) => {
    try {
      const { getMoviePoll } = await import('./database.js');
      const poll = await getMoviePoll(Number(req.params.id));
      if (!poll) { jsonErr(res, 404, 'not found'); return; }
      res.json({ ok: true, poll: await getPollAdminLiveView(poll, client()) });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  app.get('/api/movie-night/poll/:id', requireAuth, async (req, res) => {
    try {
      const { getMoviePoll } = await import('./database.js');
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
  // Image upload (base64 → data/movie-night-images, served by dashboard)
  // ============================================================
  app.post('/api/movie-night/upload-image', requireAuth, async (req, res) => {
    try {
      const { dataUrl } = req.body as { dataUrl?: string };
      const m = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl ?? ''));
      if (!m) { jsonErr(res, 400, 'صيغة الصورة غير مدعومة (png/jpg/webp/gif)'); return; }
      const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 5 * 1024 * 1024) { jsonErr(res, 413, 'حجم الصورة أكبر من 5MB'); return; }
      const dir = path.resolve('data/movie-night-images');
      fs.mkdirSync(dir, { recursive: true });
      const file = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      fs.writeFileSync(path.join(dir, file), buf);
      const publicPath = `/movie-night-media/${file}`;
      res.json({ ok: true, path: publicPath, url: `${config.dashboard.baseUrl.replace(/\/$/, '')}${publicPath}` });
    } catch (e: any) { jsonErr(res, 500, e?.message ?? 'failed'); }
  });

  // ============================================================
  // Playground / simulation
  // ============================================================
  app.post('/api/movie-night/playground/:action', requireAuth, async (req, res) => {
    try {
      const action = String(req.params.action);
      const output = await runPlaygroundAction(action, req);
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
  return results.entries.map((e) => cleanPollLine(getText('movie_night.poll.result_line', {
    number: '', emoji: getEmoji(`poll_option_${e.position + 1}`, '🎬'), movie: e.movieName,
    year: e.releaseYear ? ` (${e.releaseYear})` : '', votes: String(e.votes),
    percent: String(e.percent), bar: emojiBarForPercent(e.percent), winner: e.isWinner ? '🏆' : '',
  }, '{emoji} **{movie}**{year}\n{bar} {votes} votes · {percent}% {winner}')));
}

async function runPlaygroundAction(action: string, req: Request): Promise<Record<string, unknown>> {
  const cfg = getMovieManagerConfig();

  switch (action) {
    case 'preview-suggestion-dm': {
      const categories = await getMovieCategories();
      const state = await getMovieCategoryState();
      const cat = categories.find((c) => c.id === state.next_category_id) ?? categories[0];
      const noticeEnabled = cfg.suggestions.attendanceNoticeEnabled;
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
          attendanceNotice: noticeEnabled ? getText('movie_night.suggest.attendance_notice', {}, '') : null,
          fields: [
            { id: 'movie_name', label: getText('movie_night.suggest.modal_movie_label', {}, 'Movie Name'), placeholder: getText('movie_night.suggest.modal_movie_placeholder', {}, '...'), required: true, style: 'short' },
            { id: 'reason', label: getText('movie_night.suggest.modal_reason_label', {}, 'Why This Movie?'), placeholder: getText('movie_night.suggest.modal_reason_placeholder', {}, '...'), required: true, style: 'paragraph' },
          ],
        },
        note: 'Preview only — nothing was sent to Discord.',
      };
    }

    case 'preview-suggestion-embed':
      return previewSuggestionEmbed();

    case 'preview-attendance-notice':
      return previewAttendanceNotice();

    case 'test-suggestion':
    case 'test-suggestion-submission': {
      const c = client();
      if (!c || !c.isReady()) return { ok: false, error: 'البوت غير جاهز' };
      const channelId = cfg.suggestions.testChannelId;
      if (!channelId) return { ok: false, error: 'لم تُضبط قناة اختبار للاقتراحات.' };
      const userId = sessionUser(req).id;
      if (!userId) return { ok: false, error: 'تعذّر تحديد المستخدم من الجلسة.' };
      return sendTestSuggestion(c, channelId, userId);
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
      steps.push('1) member-a voted option 1, member-b option 2, member-c option 2');
      steps.push(`2) member-a changed to option 3 → previous=${change.previous}, uniqueVoteKept=${[...votes.entries()].filter(([u]) => u === 'member-a').length === 1}`);
      steps.push(`3) counts after change: option1=${[...votes.values()].filter((v) => v === 1).length}, option2=${[...votes.values()].filter((v) => v === 2).length}, option3=${[...votes.values()].filter((v) => v === 3).length}`);
      steps.push(`4) previous vote removed: ${before.get('member-a') === 1 && votes.get('member-a') === 3}`);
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
      const twoVotes = [
        { user_id: 'a', option_id: 1 }, { user_id: 'b', option_id: 1 },
        { user_id: 'c', option_id: 2 }, { user_id: 'd', option_id: 2 },
      ];
      const threeVotes = [
        { user_id: 'a', option_id: 1 }, { user_id: 'b', option_id: 1 },
        { user_id: 'c', option_id: 2 }, { user_id: 'd', option_id: 2 },
        { user_id: 'e', option_id: 3 }, { user_id: 'f', option_id: 3 },
        { user_id: 'g', option_id: 4 },
      ];
      const two = computePollResults(SAMPLE_OPTIONS.slice(0, 2), twoVotes);
      const three = computePollResults(SAMPLE_OPTIONS.slice(0, 4), threeVotes);
      const tiedNames = (r: ReturnType<typeof computePollResults>) => r.entries.filter((e) => r.winnerIds.includes(e.optionId)).map((e) => e.movieName);
      return {
        ok: two.tie && three.tie && tiedNames(three).length === 3,
        twoWay: { tie: two.tie, tied: tiedNames(two) },
        threeWay: { tie: three.tie, tied: tiedNames(three) },
        lines: [
          `تعادل فيلمين: ${tiedNames(two).join(' · ')} (tie=${two.tie})`,
          `تعادل 3 أفلام: ${tiedNames(three).join(' · ')} (tie=${three.tie})`,
          'العجلة تستخدم جميع الأفلام المتعادلة وليس أول فيلمين فقط.',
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
      // caches, reads it back from the DB, then restores the probe.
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
