import express, { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import session from 'express-session';
import path from 'node:path';
import { config } from './config.js';
import {
  getSetting, setSetting, getRecentActivity, getWelcomePhrases,
  getWelcomePhrasesDetailed, addWelcomePhrase, deleteWelcomePhrase,
  getSelfRoles, addSelfRole, removeSelfRole, updateSelfRole,
  getWelcomeButtons, upsertWelcomeButton, getModerationLog,
  getAllSettings, getActiveMovieSession, getRecentMovieSessions,
  getMovieStats, getMovieRecipients, getAllMovieRatings, getMovieSession,
  mbSaveDraft, mbUpdateDraft, mbDeleteDraft, mbGetDrafts, mbGetDraft,
  mbLogSend, mbGetHistory,
  getSpamTrapConfig, setSpamTrapConfig, getSpamTrapLog,
  getMediaChannels, getMediaChannel, addMediaChannel, updateMediaChannel,
  removeMediaChannel, getUserMediaPosts, getMediaPostById,
  listTickets, listSuggestions, getSuggestionVotes,
  getModerationEvents, getNukeEvents,
  listSpamSessions, getSpamSession, getSpamSessionMessages,
  getTotalMediaFilesSize, countMediaFiles, countMediaPosts,
  countArchivedMedia, countDiskMedia,
  getIntelligenceSetting, setIntelligenceSetting, getAllIntelligenceSettings,
  getHourlyActivity, getDailyMemberSnapshots, getRoleUsageSnapshots,
  createWeeklyReport, getWeeklyReports, getWeeklyReport, deleteWeeklyReport,
  getDbUsageSettings, setDbUsageSettings, recordDbUsageSnapshot, getDbUsageSnapshots,
  getDbUsageAlertLevel, setDbUsageAlertLevel,
  default as db,
} from './database.js';
import { getTextsByPrefix } from './texts.js';
import {
  getAllEmojis, getEmojiRow, setEmoji, resetEmoji, resetAllEmojis,
  isValidEmojiFormat, DEFAULT_EMOJIS, seedEmojiDefaults,
  getAllEmojisResolved, resolveStoredEmojiValue, validateEmojiInput,
  listReplacements, upsertReplacement, deleteReplacement, toggleReplacement,
} from './emojiRegistry.js';
import { runEmojiScan, invalidateScanCache } from './emojiScanner.js';
import {
  listAllTexts, listCategories, setText, resetText,
  listAllColors, setColor, resetColor, getRegistryDiagnostics,
} from './textRegistry.js';
import { sendViaBot, validatePayload, type BuilderPayload } from './messageBuilder.js';
import { saveConfig as saveNukeConfig, runAntiNukeSimulation } from './antiNuke.js';
import { updateSelfRoleFull, publishRolePanel } from './selfRoles.js';
import { getStorageUsage } from './mediaStorage.js';
import { getTursoUsage, tursoIsConfigured, formatBytes, formatNumber, type TursoUsage, type Thresholds } from './tursoUsage.js';
import { invalidateMediaEmojiCache } from './mediaShow.js';
import { registerRobrunRoutes } from './robrun/dashboard.js';
import { registerMovieNightManagerRoutes } from './movieNightManager/dashboard.js';

const app = express();
app.set('trust proxy', 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '5mb' }));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(limiter);

// ============================================================
// Turso Session Store — Lazy Init
// ============================================================
// ⚠️ التهيئة تؤجَّل حتى أول عملية فعلية (get/set/destroy/touch)
// لأن dashboard.ts يُحمَّل قبل أن يكتمل initDatabase() في index.ts.
// ============================================================
class TursoSessionStore extends session.Store {
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  private ensureReady(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (this.initPromise) return this.initPromise;
    this.initPromise = (async () => {
      try {
        await db.executeMultiple(`
          CREATE TABLE IF NOT EXISTS sessions (
            sid TEXT PRIMARY KEY,
            sess TEXT NOT NULL,
            expired INTEGER NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions(expired);
        `);
        this.initialized = true;
      } catch (e) {
        console.error('[Blade X] ❌ Session store init failed (will retry):', e);
        this.initPromise = null;
        throw e;
      }
    })();
    return this.initPromise;
  }

  constructor() {
    super();
    // Lazy cleanup — يتجاهل بصمت إن لم تُهيَّأ القاعدة بعد
    setInterval(() => {
      void (async () => {
        if (!this.initialized) return;
        try {
          await db.execute({ sql: 'DELETE FROM sessions WHERE expired < ?', args: [Date.now()] });
        } catch (e) {
          console.error('[Blade X] ❌ Session cleanup failed:', e);
        }
      })();
    }, 60 * 60 * 1000);
  }

  get(sid: string, cb: (err: any, session?: any) => void): void {
    void (async () => {
      try {
        await this.ensureReady();
        const r = await db.execute({ sql: 'SELECT sess FROM sessions WHERE sid = ? AND expired > ?', args: [sid, Date.now()] });
        const row = r.rows[0];
        if (!row) { cb(null, null); return; }
        cb(null, JSON.parse(String(row.sess)));
      } catch (e) { cb(e); }
    })();
  }

  set(sid: string, sessionData: any, cb?: (err?: any) => void): void {
    void (async () => {
      try {
        await this.ensureReady();
        const expired = sessionData.cookie?.expires
          ? new Date(sessionData.cookie.expires).getTime()
          : Date.now() + 30 * 86_400_000;
        await db.execute({ sql: 'INSERT OR REPLACE INTO sessions (sid, sess, expired) VALUES (?, ?, ?)', args: [sid, JSON.stringify(sessionData), expired] });
        cb?.();
      } catch (e) { cb?.(e); }
    })();
  }

  destroy(sid: string, cb?: (err?: any) => void): void {
    void (async () => {
      try {
        await this.ensureReady();
        await db.execute({ sql: 'DELETE FROM sessions WHERE sid = ?', args: [sid] });
        cb?.();
      } catch (e) { cb?.(e); }
    })();
  }

  touch(sid: string, sessionData: any, cb?: () => void): void {
    void (async () => {
      try {
        await this.ensureReady();
        const expired = sessionData.cookie?.expires
          ? new Date(sessionData.cookie.expires).getTime()
          : Date.now() + 30 * 86_400_000;
        await db.execute({ sql: 'UPDATE sessions SET expired = ? WHERE sid = ?', args: [expired, sid] });
        cb?.();
      } catch { cb?.(); }
    })();
  }
}

const isHttps = config.dashboard.baseUrl.startsWith('https');

app.use(
  session({
    secret: config.dashboard.sessionSecret,
    resave: false,
    saveUninitialized: false,
    store: new TursoSessionStore(),
    rolling: true,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: isHttps,
      maxAge: 30 * 86_400_000,
    },
  })
);

app.use(express.static(path.resolve('public')));
app.use('/assets', express.static(path.resolve('assets')));
app.use('/movie-night-media', express.static(path.resolve('data/movie-night-images')));

// ============================================================
// Text registry cache
// ============================================================
interface RegistryCacheEntry { payload: any; expiresAt: number; }
let registryCache: RegistryCacheEntry | null = null;
const REGISTRY_CACHE_MS = 5_000;

function getRegistryPayloadCached(): any {
  const now = Date.now();
  if (registryCache && now < registryCache.expiresAt) return registryCache.payload;
  const texts = listAllTexts();
  const categories = listCategories();
  const colors = listAllColors();
  const diagnostics = getRegistryDiagnostics();
  const payload = { ok: true, texts, categories, colors, diagnostics };
  registryCache = { payload, expiresAt: now + REGISTRY_CACHE_MS };
  return payload;
}

function invalidateRegistryCache(): void { registryCache = null; }

// ============================================================
// Diagnostics
// ============================================================
app.get('/api/diag/texts', (req: Request, res: Response) => {
  try {
    const payload = getRegistryPayloadCached();
    console.log(`[Blade X] 🔍 DIAG /api/diag/texts → ${payload.texts.length} texts, ${payload.colors.length} colors`);
    res.json({
      ok: true,
      counts: { texts: payload.texts.length, categories: payload.categories.length, colors: payload.colors.length },
      diagnostics: payload.diagnostics,
      firstFiveTexts: payload.texts.slice(0, 5).map((t: any) => ({ key: t.key, defaultValue: t.defaultValue })),
      firstThreeColors: payload.colors.slice(0, 3).map((c: any) => ({ key: c.key, currentValue: c.currentValue })),
      session: { hasUser: !!(req.session as any)?.user, username: (req.session as any)?.user?.username ?? null },
    });
  } catch (e: any) {
    console.error('[Blade X] ❌ DIAG /api/diag/texts:', e);
    res.status(500).json({ ok: false, error: e?.message ?? 'unknown' });
  }
});

app.get('/api/discord/members', requireAuth, async (req: Request, res: Response) => {
  const query = String(req.query.q || '').trim();
  if (!query) { res.json([]); return; }
  
  const client = (globalThis as any).__bladeClient;
  if (!client || !client.isReady()) { res.json([]); return; }
  
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) { res.json([]); return; }
  
  try {
    const members = await guild.members.fetch({ query, limit: 25 });
    const results = members.map((m: any) => ({
      id: m.id,
      username: m.user.username,
      displayName: m.displayName || m.user.username,
      avatar: m.user.displayAvatarURL({ size: 64, extension: 'png' })
    }));
    res.json(results);
  } catch (e) {
    console.error('[Blade X] ❌ member search:', e);
    res.json([]);
  }
});

app.get('/api/diag/routes', (_req: Request, res: Response) => {
  const routes: { method: string; path: string }[] = [];
  const stack = (app as any)._router?.stack ?? [];
  for (const layer of stack) {
    if (layer.route) {
      for (const method of Object.keys(layer.route.methods ?? {})) {
        routes.push({ method: method.toUpperCase(), path: layer.route.path });
      }
    }
  }
  res.json({ ok: true, count: routes.length, routes });
});

// ============================================================
// OAuth2
// ============================================================
app.get('/auth/login', (req: Request, res: Response) => {
  const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
  (req.session as any).oauthState = state;
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.dashboard.redirectUri,
    response_type: 'code',
    scope: 'identify guilds',
    state,
  });
  res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
});

app.get('/auth/callback', async (req: Request, res: Response) => {
  const code = req.query.code as string | undefined;
  const returnedState = req.query.state as string | undefined;
  const expectedState = (req.session as any).oauthState;

  if (!code) { res.status(400).send('Missing code'); return; }
  if (!returnedState || returnedState !== expectedState) { res.status(403).send('Invalid OAuth state'); return; }
  delete (req.session as any).oauthState;

  try {
    const tokenRes = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: 'authorization_code',
        code,
        redirect_uri: config.dashboard.redirectUri,
      }),
    });
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) { res.status(401).send('OAuth failed'); return; }

    const userRes = await fetch('https://discord.com/api/users/@me', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const user = (await userRes.json()) as { id: string; username: string; avatar?: string };

    const guildsRes = await fetch('https://discord.com/api/users/@me/guilds', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const guilds = (await guildsRes.json()) as { id: string; permissions: string }[];

    const targetGuild = guilds.find((g) => g.id === config.guildId);
    if (!targetGuild) { res.status(403).send('You are not a member of the target guild.'); return; }

    const perms = BigInt(targetGuild.permissions);
    if (!(perms & 8n)) { res.status(403).send('You need Administrator permission.'); return; }

    (req.session as any).user = { id: user.id, username: user.username, avatar: user.avatar };
    (req.session as any).loggedInAt = Date.now();
    res.redirect('/');
  } catch (err) {
    console.error('[Blade X] ❌ OAuth error:', err);
    res.status(500).send('Internal error');
  }
});

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!(req.session as any).user) { res.status(401).json({ error: 'Unauthorized' }); return; }
  next();
}

app.get('/api/me', requireAuth, (req: Request, res: Response) => {
  const u = (req.session as any).user;
  const loggedInAt = (req.session as any).loggedInAt;
  const cookie = (req.session as any).cookie;
  res.json({ ...u, loggedInAt, expiresAt: cookie?.expires ? new Date(cookie.expires).getTime() : null });
});

app.post('/auth/logout', (req: Request, res: Response) => {
  req.session.destroy(() => res.json({ ok: true }));
});

// ===== Settings =====
app.get('/api/settings', requireAuth, (_req: Request, res: Response) => { res.json(getAllSettings()); });
app.get('/api/settings/:key', requireAuth, (req: Request, res: Response) => {
  res.json({ key: String(req.params.key), value: getSetting(String(req.params.key)) });
});
app.post('/api/settings/:key', requireAuth, async (req: Request, res: Response) => {
  const key = String(req.params.key);
  const { value } = req.body as { value?: unknown };
  if (typeof value !== 'string') { res.status(400).json({ error: 'value must be string' }); return; }
  try { await setSetting(key, value); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/settings', requireAuth, async (req: Request, res: Response) => {
  const { values } = req.body as { values?: Record<string, string> };
  if (!values || typeof values !== 'object') { res.status(400).json({ error: 'values object required' }); return; }
  let count = 0;
  try {
    for (const [k, v] of Object.entries(values)) { if (typeof v === 'string') { await setSetting(k, v); count++; } }
    res.json({ ok: true, count });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed', count }); }
});

// ===== Stats =====
app.get('/api/stats', requireAuth, async (_req: Request, res: Response) => {
  try {
    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    const [phrases, selfRoles, buttons, mediaChannels, recentActivity, activeSession] = await Promise.all([
      getWelcomePhrases(),
      getSelfRoles(),
      getWelcomeButtons(),
      getMediaChannels(),
      getRecentActivity(15),
      getActiveMovieSession(),
    ]);
    let activeMovie: any = null;
    if (activeSession) {
      const st = await getMovieStats(activeSession.id);
      activeMovie = { id: activeSession.id, movie: activeSession.movie_name, status: activeSession.status, startedAt: activeSession.started_at, ratings: st.count, average: st.average };
    }
    res.json({
      botOnline: !!client?.isReady?.(),
      guildName: guild?.name ?? null,
      guildId: config.guildId,
      memberCount: guild?.memberCount ?? null,
      channelCount: guild?.channels?.cache?.size ?? null,
      roleCount: guild?.roles?.cache?.size ?? null,
      welcomeEnabled: getSetting('welcome_enabled') !== 'false',
      welcomeChannel: getSetting('welcome_channel_id'),
      phrasesCount: phrases.length,
      selfRolesCount: selfRoles.length,
      buttonsCount: buttons.length,
      mediaChannelsCount: mediaChannels.length,
      recentActivity,
      activeMovie,
    });
  } catch (e: any) {
    console.error('[Blade X] ❌ /api/stats:', e);
    res.status(500).json({ error: e?.message ?? 'stats failed' });
  }
});

app.get('/api/server-stats', requireAuth, async (_req: Request, res: Response) => {
  const client = (globalThis as any).__bladeClient;
  if (!client || !client.isReady()) { res.json({ available: false, reason: 'Bot is not ready' }); return; }
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) { res.json({ available: false, reason: 'Guild not found' }); return; }
  try {
    const members = guild.members.cache;
    const humans = members.filter((m: any) => !m.user.bot).size;
    const bots = members.filter((m: any) => m.user.bot).size;
    const channels = guild.channels.cache;
    const textChannels = channels.filter((c: any) => c.type === 0).size;
    const voiceChannels = channels.filter((c: any) => c.type === 2).size;
    const categories = channels.filter((c: any) => c.type === 4).size;
    const threads = channels.filter((c: any) => c.isThread?.()).size;
    let inVoice = 0;
    for (const ch of guild.channels.cache.values()) {
      if (ch.type === 2 || ch.type === 13) inVoice += ch.members?.size ?? 0;
    }
    const uptimeMs = client.uptime ?? 0;
    const uptimeH = Math.floor(uptimeMs / 3_600_000);
    const uptimeM = Math.floor((uptimeMs % 3_600_000) / 60_000);
    res.json({
      available: true,
      guild: { name: guild.name, id: guild.id, icon: guild.iconURL({ size: 128 }), ownerId: guild.ownerId, created: guild.createdTimestamp, botJoined: guild.members.me?.joinedTimestamp ?? null, boosts: guild.premiumSubscriptionCount ?? 0, boostTier: guild.premiumTier, preferredLocale: guild.preferredLocale },
      counts: { members: guild.memberCount, humans, bots, inVoice, channels: channels.size, textChannels, voiceChannels, categories, threads, roles: guild.roles.cache.size, emojis: guild.emojis.cache.size, stickers: guild.stickers.cache.size },
      bot: { online: client.isReady(), uptimeMs, uptimeText: `${uptimeH}h ${uptimeM}m`, ping: client.ws.ping },
    });
  } catch (e) { console.error('[Blade X] ❌ server-stats:', e); res.status(500).json({ available: false, reason: 'Failed' }); }
});

// ===== Activity / Moderation =====
app.get('/api/activity', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getRecentActivity(150)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/moderation', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getModerationLog(150)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ===== Welcome =====
app.get('/api/welcome/phrases', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getWelcomePhrasesDetailed()); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/welcome/phrases', requireAuth, async (req: Request, res: Response) => {
  const { text } = req.body as { text?: string };
  if (!text || typeof text !== 'string') { res.status(400).json({ error: 'text required' }); return; }
  try { await addWelcomePhrase(text.slice(0, 500)); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.delete('/api/welcome/phrases/:id', requireAuth, async (req: Request, res: Response) => {
  try { await deleteWelcomePhrase(Number(req.params.id)); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/welcome/buttons', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getWelcomeButtons()); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/welcome/buttons/:id', requireAuth, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const body = req.body as Partial<{ label: string; emoji_id: string | null; url: string | null; style: string; enabled: number }>;
  try {
    const buttons = await getWelcomeButtons();
    const current = buttons.find((b) => b.button_id === id);
    if (!current) { res.status(404).json({ error: 'button not found' }); return; }
    await upsertWelcomeButton({
      button_id: id,
      label: body.label ?? current.label,
      emoji_id: body.emoji_id !== undefined ? body.emoji_id : current.emoji_id,
      url: body.url !== undefined ? body.url : current.url,
      style: body.style ?? current.style,
      enabled: body.enabled ?? current.enabled,
    });
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/welcome/preview', requireAuth, async (_req: Request, res: Response) => {
  const client = (globalThis as any).__bladeClient;
  if (!client) { res.status(500).json({ error: 'client not ready' }); return; }
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) { res.status(500).json({ error: 'guild not found' }); return; }
  try {
    const me = await guild.members.fetch(client.user.id);
    const { generateWelcomeImage } = await import('./welcome.js');
    const att = await generateWelcomeImage(me);
    if (!att) { res.status(500).json({ error: 'image generation failed' }); return; }
    const buf = (att as any).attachment as Buffer;
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'no-cache, no-store');
    res.send(buf);
  } catch (err) { console.error('[Blade X] ❌ preview error:', err); res.status(500).json({ error: 'preview failed' }); }
});

// ===== Self Roles =====
app.get('/api/selfroles', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getSelfRoles()); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/selfroles', requireAuth, async (req: Request, res: Response) => {
  const { role_id, label, emoji_id, description } = req.body as { role_id?: string; label?: string; emoji_id?: string | null; description?: string | null };
  if (!role_id || !label) { res.status(400).json({ error: 'role_id and label required' }); return; }
  try { await addSelfRole(role_id, label, emoji_id ?? null, description ?? null); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.put('/api/selfroles/:id', requireAuth, async (req: Request, res: Response) => {
  const id = Number(req.params.id);
  const patch = req.body as Partial<{ role_id: string; label: string; emoji_id: string | null; description: string | null; sort_order: number; enabled: number }>;
  try {
    const result = await updateSelfRoleFull(id, patch as any);
    if (!result.ok) { res.status(400).json({ error: result.error }); return; }
    res.json({ ok: true, row: result.row });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.delete('/api/selfroles/:id', requireAuth, async (req: Request, res: Response) => {
  try { await removeSelfRole(Number(req.params.id)); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/selfroles/reorder', requireAuth, async (req: Request, res: Response) => {
  const { order } = req.body as { order?: { id: number; sort_order: number }[] };
  if (!Array.isArray(order)) { res.status(400).json({ error: 'order array required' }); return; }
  let count = 0;
  try {
    for (const item of order) {
      if (typeof item.id !== 'number' || typeof item.sort_order !== 'number') continue;
      if (!Number.isFinite(item.id) || !Number.isFinite(item.sort_order)) continue;
      await updateSelfRole(item.id, { sort_order: item.sort_order });
      count++;
    }
    res.json({ ok: true, count });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed', count }); }
});
app.post('/api/selfroles/publish', requireAuth, async (_req: Request, res: Response) => {
  const client = (globalThis as any).__bladeClient;
  if (!client) { res.status(500).json({ error: 'client not ready' }); return; }
  try { const ok = await publishRolePanel(client); res.json({ ok }); }
  catch (e: any) { console.error('[Blade X] ❌ publishRolePanel:', e); res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
});

// ============================================================
// Text Customizer API
// ============================================================
app.get('/api/texts/registry', requireAuth, (_req: Request, res: Response) => {
  try {
    const cacheHit = !!(registryCache && Date.now() < registryCache.expiresAt);
    const payload = getRegistryPayloadCached();
    if (!cacheHit) {
      console.log(`[Blade X] ✅ /api/texts/registry → ${payload.texts.length} texts, ${payload.categories.length} categories, ${payload.colors.length} colors`);
    }
    res.json(payload);
  } catch (e: any) { console.error('[Blade X] ❌ /api/texts/registry:', e); res.status(500).json({ error: e?.message ?? 'failed', ok: false }); }
});
app.post('/api/texts/registry/save', requireAuth, async (req: Request, res: Response) => {
  const { key, value } = req.body as { key?: string; value?: string };
  if (!key || typeof value !== 'string') { res.status(400).json({ error: 'key and value required' }); return; }
  const user = (req.session as any)?.user?.username ?? 'dashboard';
  try {
    const result = await setText(key, value, user);
    if (!result.ok) { res.status(400).json({ error: result.error }); return; }
    invalidateRegistryCache();
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/texts/registry/reset', requireAuth, async (req: Request, res: Response) => {
  const { key } = req.body as { key?: string };
  if (!key) { res.status(400).json({ error: 'key required' }); return; }
  try { await resetText(key); invalidateRegistryCache(); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/texts/registry/color', requireAuth, async (req: Request, res: Response) => {
  const { key, value } = req.body as { key?: string; value?: string };
  if (!key || typeof value !== 'string') { res.status(400).json({ error: 'key and value required' }); return; }
  const user = (req.session as any)?.user?.username ?? 'dashboard';
  try {
    const result = await setColor(key, value, user);
    if (!result.ok) { res.status(400).json({ error: result.error }); return; }
    invalidateRegistryCache();
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/texts/registry/color/reset', requireAuth, async (req: Request, res: Response) => {
  const { key } = req.body as { key?: string };
  if (!key) { res.status(400).json({ error: 'key required' }); return; }
  try { await resetColor(key); invalidateRegistryCache(); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/texts', requireAuth, (_req: Request, res: Response) => { res.json(getAllSettings()); });
app.post('/api/texts', requireAuth, async (req: Request, res: Response) => {
  const { values } = req.body as { values?: Record<string, string> };
  if (!values || typeof values !== 'object') { res.status(400).json({ error: 'values object required' }); return; }
  let count = 0;
  try {
    for (const [k, v] of Object.entries(values)) { if (typeof v === 'string') { await setSetting(k, v); count++; } }
    res.json({ ok: true, count });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed', count }); }
});
app.get('/api/texts/:prefix', requireAuth, (req: Request, res: Response) => {
  const prefix = String(req.params.prefix);
  const RESERVED = new Set(['registry', 'save', 'reset', 'color']);
  if (RESERVED.has(prefix)) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(getTextsByPrefix(prefix));
});
app.post('/api/settings/reset', requireAuth, async (req: Request, res: Response) => {
  const { keys } = req.body as { keys?: string[] };
  if (!Array.isArray(keys)) { res.status(400).json({ error: 'keys array required' }); return; }
  let count = 0;
  try {
    for (const k of keys) {
      const def = (config.defaultTexts as Record<string, string>)[k];
      if (def !== undefined) { await setSetting(k, def); count++; }
    }
    res.json({ ok: true, count });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed', count }); }
});

// ===== Movie Night =====
app.get('/api/movie/status', requireAuth, async (_req: Request, res: Response) => {
  try {
    const active = await getActiveMovieSession();
    const recent = await getRecentMovieSessions(15);
    if (!active) { res.json({ active: null, recent }); return; }
    const [stats, recipients, ratings] = await Promise.all([
      getMovieStats(active.id),
      getMovieRecipients(active.id),
      getAllMovieRatings(active.id),
    ]);
    res.json({ active: { ...active, stats, recipientsCount: recipients.length, recipients, ratings }, recent });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/movie/session/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const s = await getMovieSession(Number(req.params.id));
    if (!s) { res.status(404).json({ error: 'not found' }); return; }
    const [stats, recipients, ratings] = await Promise.all([
      getMovieStats(s.id),
      getMovieRecipients(s.id),
      getAllMovieRatings(s.id),
    ]);
    res.json({ ...s, stats, recipients, ratings });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/movie/start', requireAuth, async (req: Request, res: Response) => {
  const { movie } = req.body as { movie?: string };
  if (!movie || typeof movie !== 'string') { res.status(400).json({ error: 'movie required' }); return; }
  const client = (globalThis as any).__bladeClient;
  if (!client) { res.status(500).json({ error: 'client not available' }); return; }
  try {
    const { startMovieSession } = await import('./movieNight.js');
    const result = await startMovieSession(client, movie.trim(), 'dashboard');
    res.json(result);
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/movie/close', requireAuth, async (_req: Request, res: Response) => {
  try {
    const active = await getActiveMovieSession();
    if (!active) { res.status(404).json({ error: 'no active session' }); return; }
    const { closeMovieSession } = await import('./movieNight.js');
    await closeMovieSession(active.id);
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ===== Discord data =====
app.get('/api/discord/channels', requireAuth, (_req: Request, res: Response) => {
  const client = (globalThis as any).__bladeClient;
  const guild = client?.guilds?.cache?.get(config.guildId);
  if (!guild) { res.json([]); return; }
  res.json(guild.channels.cache
    .map((c: any) => ({ id: c.id, name: c.name, type: c.type, parentId: c.parentId ?? null }))
    .sort((a: any, b: any) => a.type - b.type || a.name.localeCompare(b.name)));
});
app.get('/api/discord/roles', requireAuth, (_req: Request, res: Response) => {
  const client = (globalThis as any).__bladeClient;
  const guild = client?.guilds?.cache?.get(config.guildId);
  if (!guild) { res.json([]); return; }
  res.json(guild.roles.cache
    .filter((r: any) => r.id !== guild.id && !r.managed)
    .map((r: any) => ({ id: r.id, name: r.name, color: r.color, position: r.position }))
    .sort((a: any, b: any) => b.position - a.position));
});

// ===== Emoji Manager =====
app.get('/api/emojis', requireAuth, (_req: Request, res: Response) => { res.json(getAllEmojisResolved()); });
app.get('/api/emojis/defaults', requireAuth, (_req: Request, res: Response) => { res.json(DEFAULT_EMOJIS); });
app.get('/api/emojis/scan', requireAuth, async (req: Request, res: Response) => {
  try { const force = req.query.force === '1'; const report = await runEmojiScan(force); res.json(report); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'scan failed' }); }
});
app.post('/api/emojis/scan/refresh', requireAuth, async (_req: Request, res: Response) => {
  try { invalidateScanCache(); const report = await runEmojiScan(true); res.json(report); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'scan failed' }); }
});
app.get('/api/emojis/replacements', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await listReplacements()); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/emojis/replacements', requireAuth, async (req: Request, res: Response) => {
  const { original, replacement, scope, createdBy } = req.body as { original?: string; replacement?: string; scope?: string; createdBy?: string };
  if (!original || !replacement) { res.status(400).json({ error: 'original and replacement required' }); return; }
  const check = validateEmojiInput(replacement);
  if (!check.valid) { res.status(400).json({ error: check.reason ?? 'Invalid replacement emoji' }); return; }
  try {
    const id = await upsertReplacement({ original: original.trim(), replacement: replacement.trim(), scope: (scope ?? 'global').trim(), enabled: 1, createdBy: createdBy ?? (req.session as any)?.user?.username });
    res.json({ ok: true, id, resolved: resolveStoredEmojiValue(replacement) || replacement });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.delete('/api/emojis/replacements/:id', requireAuth, async (req: Request, res: Response) => {
  try { await deleteReplacement(Number(req.params.id)); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/emojis/replacements/:id/toggle', requireAuth, async (req: Request, res: Response) => {
  const { enabled } = req.body as { enabled?: boolean };
  try { await toggleReplacement(Number(req.params.id), !!enabled); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/emojis/:key', requireAuth, async (req: Request, res: Response) => {
  const key = String(req.params.key);
  const { value } = req.body as { value?: string };
  if (typeof value !== 'string' || !value.trim()) { res.status(400).json({ error: 'value required' }); return; }
  const trimmed = value.trim();
  const check = validateEmojiInput(trimmed);
  if (!check.valid) { res.status(400).json({ error: check.reason ?? 'Invalid emoji format' }); return; }
  try { await setEmoji(key, trimmed); res.json({ ok: true, resolved: resolveStoredEmojiValue(trimmed) }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/emojis/:key/reset', requireAuth, async (req: Request, res: Response) => {
  const key = String(req.params.key);
  try { await resetEmoji(key); res.json({ ok: true, row: getEmojiRow(key) }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/emojis/reset-all', requireAuth, async (_req: Request, res: Response) => {
  try { await resetAllEmojis(); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/emojis/seed', requireAuth, async (_req: Request, res: Response) => {
  try { await seedEmojiDefaults(); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ===== Message Builder =====
app.get('/api/builder/drafts', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await mbGetDrafts()); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/builder/drafts/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const row = await mbGetDraft(Number(req.params.id));
    if (!row) { res.status(404).json({ error: 'not found' }); return; }
    res.json({ ...row, payload: JSON.parse(row.payload) });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/builder/drafts', requireAuth, async (req: Request, res: Response) => {
  const { name, payload } = req.body as { name?: string; payload?: BuilderPayload };
  if (!name || !payload) { res.status(400).json({ error: 'name and payload required' }); return; }
  const err = validatePayload(payload);
  if (err) { res.status(400).json({ error: err }); return; }
  try { const id = await mbSaveDraft(name, payload, (req.session as any).user.id); res.json({ ok: true, id }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.put('/api/builder/drafts/:id', requireAuth, async (req: Request, res: Response) => {
  const { name, payload } = req.body as { name?: string; payload?: BuilderPayload };
  if (!name || !payload) { res.status(400).json({ error: 'name and payload required' }); return; }
  const err = validatePayload(payload);
  if (err) { res.status(400).json({ error: err }); return; }
  try { await mbUpdateDraft(Number(req.params.id), name, payload); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.delete('/api/builder/drafts/:id', requireAuth, async (req: Request, res: Response) => {
  try { await mbDeleteDraft(Number(req.params.id)); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/builder/validate', requireAuth, (req: Request, res: Response) => {
  const { payload } = req.body as { payload?: BuilderPayload };
  if (!payload) { res.status(400).json({ error: 'payload required' }); return; }
  const err = validatePayload(payload);
  res.json({ ok: !err, error: err });
});
app.post('/api/builder/send', requireAuth, async (req: Request, res: Response) => {
  const { channelId, payload } = req.body as { channelId?: string; payload?: BuilderPayload };
  if (!channelId || !payload) { res.status(400).json({ error: 'channelId and payload required' }); return; }
  const client = (globalThis as any).__bladeClient;
  if (!client) { res.status(500).json({ error: 'client not available' }); return; }
  try {
    const result = await sendViaBot(client, channelId, payload);
    if (result.ok) await mbLogSend(result.channelId, result.messageId, payload, (req.session as any).user.id);
    res.json(result);
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/builder/history', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await mbGetHistory(50)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ===== Spam Trap =====
app.get('/api/spamtrap', requireAuth, (_req: Request, res: Response) => { res.json(getSpamTrapConfig()); });
app.post('/api/spamtrap', requireAuth, async (req: Request, res: Response) => {
  try { await setSpamTrapConfig(req.body as Partial<ReturnType<typeof getSpamTrapConfig>>); res.json({ ok: true, config: getSpamTrapConfig() }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/spamtrap/log', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getSpamTrapLog(100)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ===== Media Show =====
app.get('/api/media/defaults', requireAuth, (_req: Request, res: Response) => {
  res.json({
    title_format: '{user}', author_emoji: '', color: '#f59e0b', footer_from_label: 'Pumpkins from', footer_others_label: 'and {n} others',
    reaction_emoji: '🎃', comment_emoji: '💬', delete_emoji: '🗑️', viewall_emoji: '👥', share_emoji: '📤',
    share_title: 'مشاركة المنشور', share_hint: 'اختر المستلمين ثم اضغط تأكيد.', share_note: 'سيتم إرسال المنشور إلى المستلمين المحددين عبر رسالة خاصة.',
    share_select_placeholder: 'اختر مستلمًا أو أكثر...', share_confirm_label: 'تأكيد الإرسال', share_cancel_label: 'إلغاء',
    share_title_emoji: '📤', share_confirm_emoji: '✅', share_cancel_emoji: '❌', share_color: '#f59e0b',
    share_dm_title: '📤 تمت مشاركة منشور معك', share_success_msg: '✅ تم الإرسال', share_partial_msg: '⚠️ تعذّر إرسال رسالة خاصة إلى بعض المستلمين',
    share_none_msg: '⚠️ لم تختر مستلمين', button_open_post_emoji: '🎃', viewall_prev_label: '', viewall_prev_emoji: '◀️',
    viewall_next_label: '', viewall_next_emoji: '▶️', button_view_all_label: 'View All', button_open_post_label: 'افتح المنشور',
    thread_auto_create: 0, thread_name_format: 'Comments · {user}', allow_admin_edit: 1, allow_admin_delete: 1, ignore_bots: 1,
  });
});
app.get('/api/media/channels', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getMediaChannels()); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/media/channels', requireAuth, async (req: Request, res: Response) => {
  const { channelId } = req.body as { channelId?: string };
  if (!channelId || !/^\d{17,20}$/.test(channelId)) { res.status(400).json({ error: 'channelId required' }); return; }
  try { await addMediaChannel(channelId); res.json({ ok: true, channel: await getMediaChannel(channelId) }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.put('/api/media/channels/:id', requireAuth, async (req: Request, res: Response) => {
  const id = String(req.params.id);
  try { await updateMediaChannel(id, req.body); invalidateMediaEmojiCache(); res.json({ ok: true, channel: await getMediaChannel(id) }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.delete('/api/media/channels/:id', requireAuth, async (req: Request, res: Response) => {
  try { await removeMediaChannel(String(req.params.id)); res.json({ ok: true }); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/media/posts/:authorId', requireAuth, async (req: Request, res: Response) => {
  try { res.json(await getUserMediaPosts(String(req.params.authorId), 100)); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/media/post/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const post = await getMediaPostById(Number(req.params.id));
    if (!post) { res.status(404).json({ error: 'not found' }); return; }
    res.json(post);
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// Archive channel status
app.get('/api/media/archive', requireAuth, async (_req: Request, res: Response) => {
  try {
    const channelId = getSetting('media_archive_channel_id');
    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    if (!guild) { res.json({ channelId, valid: false, reason: 'Guild not ready' }); return; }
    if (!channelId) { res.json({ channelId: null, valid: false, reason: 'Not configured' }); return; }
    const ch: any = guild.channels.cache.get(channelId);
    if (!ch) { res.json({ channelId, valid: false, reason: 'Channel not found' }); return; }
    if (!ch.isTextBased?.() || ch.isDMBased?.()) { res.json({ channelId, valid: false, reason: 'Not a text channel' }); return; }
    const me = guild.members.me;
    const perms = me ? ch.permissionsFor(me) : null;
    const permissions = { viewChannel: perms?.has('ViewChannel') ?? false, sendMessages: perms?.has('SendMessages') ?? false, attachFiles: perms?.has('AttachFiles') ?? false, readMessageHistory: perms?.has('ReadMessageHistory') ?? false };
    const valid = Object.values(permissions).every(Boolean);
    res.json({ channelId, valid, permissions, channelName: ch.name });
  } catch (e: any) { res.status(500).json({ valid: false, reason: e?.message ?? 'unknown' }); }
});

app.post('/api/media/archive', requireAuth, async (req: Request, res: Response) => {
  try {
    const { channelId } = req.body as { channelId?: string | null };
    if (channelId === null || channelId === undefined || channelId === '') { await setSetting('media_archive_channel_id', ''); res.json({ ok: true, channelId: null }); return; }
    if (!/^\d{17,20}$/.test(channelId)) { res.status(400).json({ error: 'Invalid channel id' }); return; }
    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    if (!guild) { res.status(500).json({ error: 'Guild not ready' }); return; }
    const ch: any = guild.channels.cache.get(channelId);
    if (!ch) { res.status(400).json({ error: 'Channel not found' }); return; }
    if (!ch.isTextBased?.() || ch.isDMBased?.()) { res.status(400).json({ error: 'Not a text channel' }); return; }
    const me = guild.members.me;
    const perms = me ? ch.permissionsFor(me) : null;
    const missing: string[] = [];
    if (!perms?.has('ViewChannel')) missing.push('ViewChannel');
    if (!perms?.has('SendMessages')) missing.push('SendMessages');
    if (!perms?.has('AttachFiles')) missing.push('AttachFiles');
    if (!perms?.has('ReadMessageHistory')) missing.push('ReadMessageHistory');
    if (missing.length > 0) { res.status(400).json({ error: `Bot lacks permissions: ${missing.join(', ')}` }); return; }
    await setSetting('media_archive_channel_id', channelId);
    res.json({ ok: true, channelId });
  } catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'unknown' }); }
});

app.get('/api/media/storage', requireAuth, async (_req: Request, res: Response) => {
  try {
    const disk = getStorageUsage();
    const [totalSize, diskFiles, archivedFiles, totalFiles, totalPosts] = await Promise.all([
      getTotalMediaFilesSize(),
      countDiskMedia(),
      countArchivedMedia(),
      countMediaFiles(),
      countMediaPosts(),
    ]);
    res.json({
      ok: true,
      disk: {
        bytes: totalSize,
        files: diskFiles,
        posts: disk.postCount,
        actualBytes: disk.totalBytes,
        actualFiles: disk.fileCount,
      },
      archive: { files: archivedFiles },
      total: { dbFiles: totalFiles, posts: totalPosts },
    });
  } catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
});

// ===== Support =====
app.get('/api/support/settings', requireAuth, (_req: Request, res: Response) => {
  const keys = [
    'support_enabled', 'support_panel_channel', 'support_ticket_category', 'support_suggestions_channel', 'support_transcript_channel', 'support_admin_role',
    'support_max_open_per_user', 'support_title', 'support_description', 'support_color', 'support_select_placeholder', 'support_select_placeholder_emoji',
    'support_option_support_label', 'support_option_support_desc', 'support_option_support_emoji',
    'support_option_suggestion_label', 'support_option_suggestion_desc', 'support_option_suggestion_emoji',
    'support_ticket_title', 'support_ticket_close_label', 'support_ticket_close_emoji', 'support_ticket_dm_title', 'support_ticket_dm_desc',
    'support_suggestion_title', 'support_suggestion_approved', 'support_suggestion_rejected', 'support_transcript_title',
  ];
  const out: Record<string, string | null> = {};
  for (const k of keys) out[k] = getSetting(k);
  res.json(out);
});
app.get('/api/support/tickets', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await listTickets(config.guildId, 200)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/support/suggestions', requireAuth, async (_req: Request, res: Response) => {
  try {
    const list = await listSuggestions(config.guildId, 200);
    const withVotes = await Promise.all(list.map(async (s) => ({ ...s, votes: await getSuggestionVotes(s.id) })));
    res.json(withVotes);
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.post('/api/support/publish', requireAuth, async (_req: Request, res: Response) => {
  const client = (globalThis as any).__bladeClient;
  if (!client) { res.status(500).json({ error: 'client not ready' }); return; }
  try { const { publishSupportPanel } = await import('./support.js'); const result = await publishSupportPanel(client); res.json(result); }
  catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ===== Moderation Events / Anti-Nuke =====
app.get('/api/moderation/events', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getModerationEvents(config.guildId, 200)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/antinuke/config', requireAuth, (_req: Request, res: Response) => {
  const raw = getSetting('antinuke_config');
  try { res.json(raw ? JSON.parse(raw) : {}); } catch { res.json({}); }
});
app.post('/api/antinuke/config', requireAuth, async (req: Request, res: Response) => {
  try { await saveNukeConfig(req.body); res.json({ ok: true }); }
  catch (e: any) { res.status(400).json({ error: e?.message ?? 'invalid' }); }
});
app.get('/api/antinuke/events', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getNukeEvents(config.guildId, 200)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

let antiNukeTestRunning = false;
app.post('/api/antinuke/test', requireAuth, async (req: Request, res: Response) => {
  if (antiNukeTestRunning) { res.status(429).json({ ok: false, error: 'اختبار Anti-Nuke قيد التشغيل بالفعل. انتظر انتهاءه.' }); return; }
  const client = (globalThis as any).__bladeClient;
  if (!client || !client.isReady?.()) { res.status(500).json({ ok: false, error: 'البوت غير جاهز' }); return; }
  const guild = client.guilds.cache.get(config.guildId);
  if (!guild) { res.status(500).json({ ok: false, error: 'السيرفر غير موجود' }); return; }
  antiNukeTestRunning = true;
  try {
    const user = (req.session as any)?.user?.username ?? 'dashboard';
    const report = await runAntiNukeSimulation(config.guildId, user);
    res.json({ ok: true, report });
  } catch (e: any) { console.error('[Blade X] ❌ Anti-Nuke test:', e); res.status(500).json({ ok: false, error: e?.message ?? 'unknown' }); }
  finally { antiNukeTestRunning = false; }
});

// ===== Spam Sessions =====
app.get('/api/spam/sessions', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await listSpamSessions(config.guildId, 100)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});
app.get('/api/spam/session/:id', requireAuth, async (req: Request, res: Response) => {
  try {
    const s = await getSpamSession(Number(req.params.id));
    if (!s) { res.status(404).json({ error: 'not found' }); return; }
    res.json({ ...s, messages: await getSpamSessionMessages(s.id) });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ============================================================
// Server Intelligence API
// ============================================================

function parseDateRange(req: Request): { from: string; to: string } {
  const from = String(req.query.from || '');
  const to = String(req.query.to || '');
  const now = new Date();
  const defaultTo = now.toISOString().slice(0, 10);
  const defaultFrom = new Date(now);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 30);
  return { from: from || defaultFrom.toISOString().slice(0, 10), to: to || defaultTo };
}

app.get('/api/intelligence/overview', requireAuth, async (_req: Request, res: Response) => {
  try {
    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    if (!guild) { res.json({ available: false, reason: 'Guild not ready' }); return; }

    const members = guild.members.cache;
    const humans = members.filter((m: any) => !m.user.bot).size;
    const bots = members.filter((m: any) => m.user.bot).size;
    const channels = guild.channels.cache;
    const textChannels = channels.filter((c: any) => c.type === 0).size;
    const voiceChannels = channels.filter((c: any) => c.type === 2).size;

    // Today's joins/leaves from member_history
    const now = Date.now();
    const todayStart = new Date(now); todayStart.setUTCHours(0, 0, 0, 0);
    const todayEnd = new Date(todayStart); todayEnd.setUTCDate(todayEnd.getUTCDate() + 1);

    const joinedRes = await db.execute({
      sql: 'SELECT COUNT(*) as c FROM member_history WHERE event_type = ? AND created_at >= ? AND created_at < ?',
      args: ['join', todayStart.getTime(), todayEnd.getTime()],
    });
    const leftRes = await db.execute({
      sql: 'SELECT COUNT(*) as c FROM member_history WHERE event_type = ? AND created_at >= ? AND created_at < ?',
      args: ['leave', todayStart.getTime(), todayEnd.getTime()],
    });

    res.json({
      available: true,
      guild: { name: guild.name, id: guild.id, icon: guild.iconURL({ size: 128 }), ownerId: guild.ownerId, created: guild.createdTimestamp, boosts: guild.premiumSubscriptionCount ?? 0 },
      counts: { members: guild.memberCount, humans, bots, textChannels, voiceChannels, roles: guild.roles.cache.size },
      today: { joined: Number(joinedRes.rows[0]?.c ?? 0), left: Number(leftRes.rows[0]?.c ?? 0) },
      dataCollectionStarted: true,
    });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/member-growth', requireAuth, async (req: Request, res: Response) => {
  try {
    const { from, to } = parseDateRange(req);
    const snapshots = await getDailyMemberSnapshots(from, to);
    const history = await db.execute({
      sql: 'SELECT event_type, created_at FROM member_history WHERE created_at >= ? AND created_at <= ? ORDER BY created_at',
      args: [new Date(from).getTime(), new Date(to).getTime() + 86400000],
    });

    const daily: Record<string, { joined: number; left: number }> = {};
    for (const row of history.rows) {
      const d = new Date(Number(row.created_at)).toISOString().slice(0, 10);
      if (!daily[d]) daily[d] = { joined: 0, left: 0 };
      if (row.event_type === 'join') daily[d].joined++;
      else if (row.event_type === 'leave') daily[d].left++;
    }

    res.json({
      from, to,
      snapshots: snapshots.map((s: any) => ({
        date: s.date,
        member_count: Number(s.member_count),
        humans: Number(s.human_count),
        bots: Number(s.bot_count),
        joined: Number(s.joined ?? 0),
        left: Number(s.left ?? 0),
        net: Number(s.joined ?? 0) - Number(s.left ?? 0),
      })),
      daily: Object.entries(daily).map(([d, v]) => ({ date: d, ...v })),
    });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/channel-activity', requireAuth, async (req: Request, res: Response) => {
  try {
    const { from, to } = parseDateRange(req);
    const activity = await getHourlyActivity(from, to);

    const channelTotals: Record<string, { count: number; name: string }> = {};
    for (const row of activity) {
      const cid = String(row.channel_id);
      const cnt = Number(row.message_count ?? 0);
      if (!channelTotals[cid]) channelTotals[cid] = { count: 0, name: cid };
      channelTotals[cid].count += cnt;
    }

    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    if (guild) {
      for (const cid of Object.keys(channelTotals)) {
        const ch = guild.channels.cache.get(cid);
        if (ch) channelTotals[cid].name = ch.name;
      }
    }

    const sorted = Object.entries(channelTotals)
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 10)
      .map(([cid, info], index) => ({ rank: index + 1, channelId: cid, channelName: info.name, messageCount: info.count, percentage: 0 }));

    const total = sorted.reduce((sum, c) => sum + c.messageCount, 0);
    for (const c of sorted) c.percentage = total > 0 ? Math.round((c.messageCount / total) * 100) : 0;

    res.json({ from, to, total, channels: sorted });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/activity-heatmap', requireAuth, async (req: Request, res: Response) => {
  try {
    const { from, to } = parseDateRange(req);
    const activity = await getHourlyActivity(from, to);

    const heatmap: Record<string, Record<number, number>> = {};
    for (const row of activity) {
      const d = new Date(`${row.date}T00:00:00Z`);
      const dayName = d.toLocaleDateString('en-US', { weekday: 'long' });
      const hour = Number(row.hour);
      const cnt = Number(row.message_count ?? 0);
      if (!heatmap[dayName]) heatmap[dayName] = {};
      heatmap[dayName][hour] = (heatmap[dayName][hour] ?? 0) + cnt;
    }

    const dayOrder = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
    const result = dayOrder.map(day => ({
      day,
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: h, count: heatmap[day]?.[h] ?? 0 })),
    }));

    let maxCount = 0;
    for (const day of result) {
      for (const h of day.hours) if (h.count > maxCount) maxCount = h.count;
    }

    const totalsByDay = result.map(d => ({ day: d.day, total: d.hours.reduce((s, h) => s + h.count, 0) }));
    const mostActiveDay = totalsByDay.sort((a, b) => b.total - a.total)[0];
    const allHourTotals: Record<number, number> = {};
    for (const day of result) {
      for (const h of day.hours) allHourTotals[h.hour] = (allHourTotals[h.hour] ?? 0) + h.count;
    }
    const mostActiveHour = Object.entries(allHourTotals).sort((a, b) => b[1] - a[1])[0];

    res.json({ from, to, maxCount, days: result, mostActiveDay: mostActiveDay ? mostActiveDay.day : null, mostActiveHour: mostActiveHour ? Number(mostActiveHour[0]) : null, quietestHour: Object.entries(allHourTotals).sort((a, b) => a[1] - b[1])[0] ? Number(Object.entries(allHourTotals).sort((a, b) => a[1] - b[1])[0][0]) : null });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/role-analytics', requireAuth, async (req: Request, res: Response) => {
  try {
    const { from, to } = parseDateRange(req);
    const snapshots = await getRoleUsageSnapshots(from, to);

    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    const members = guild?.members?.cache;
    const totalMembers = members?.size ?? 1;

    const roleMap: Record<string, { name: string; color: number; count: number; dates: string[] }> = {};
    for (const row of snapshots) {
      const rid = String(row.role_id);
      if (!roleMap[rid]) roleMap[rid] = { name: String(row.role_name), color: Number(row.color ?? 0), count: Number(row.member_count ?? 0), dates: [] };
      roleMap[rid].count = Math.max(roleMap[rid].count, Number(row.member_count ?? 0));
      roleMap[rid].dates.push(String(row.date));
    }

    const roles = Object.entries(roleMap).map(([rid, info]) => ({
      roleId: rid,
      roleName: info.name,
      color: info.color,
      memberCount: info.count,
      percentage: totalMembers > 0 ? Math.round((info.count / totalMembers) * 100) : 0,
    })).sort((a, b) => b.memberCount - a.memberCount);

    res.json({ from, to, totalMembers, roles });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/weekly-comparison', requireAuth, async (req: Request, res: Response) => {
  try {
    const now = new Date();
    const thisWeekStart = new Date(now);
    thisWeekStart.setUTCDate(thisWeekStart.getUTCDate() - thisWeekStart.getUTCDay());
    thisWeekStart.setUTCHours(0, 0, 0, 0);
    const thisWeekEnd = new Date(thisWeekStart); thisWeekEnd.setUTCDate(thisWeekEnd.getUTCDate() + 7);

    const lastWeekStart = new Date(thisWeekStart); lastWeekStart.setUTCDate(lastWeekStart.getUTCDate() - 7);
    const lastWeekEnd = new Date(thisWeekStart);

    const thisFrom = thisWeekStart.toISOString().slice(0, 10);
    const thisTo = thisWeekEnd.toISOString().slice(0, 10);
    const lastFrom = lastWeekStart.toISOString().slice(0, 10);
    const lastTo = lastWeekEnd.toISOString().slice(0, 10);

    const [thisSnapshots, lastSnapshots] = await Promise.all([
      getDailyMemberSnapshots(thisFrom, thisTo),
      getDailyMemberSnapshots(lastFrom, lastTo),
    ]);

    const thisHistory = await db.execute({
      sql: 'SELECT event_type, created_at FROM member_history WHERE created_at >= ? AND created_at < ?',
      args: [thisWeekStart.getTime(), thisWeekEnd.getTime()],
    });
    const lastHistory = await db.execute({
      sql: 'SELECT event_type, created_at FROM member_history WHERE created_at >= ? AND created_at < ?',
      args: [lastWeekStart.getTime(), lastWeekEnd.getTime()],
    });

    const countByType = (rows: any[], type: string) => rows.filter((r: any) => r.event_type === type).length;

    const thisJoined = countByType(thisHistory.rows, 'join');
    const thisLeft = countByType(thisHistory.rows, 'leave');
    const lastJoined = countByType(lastHistory.rows, 'join');
    const lastLeft = countByType(lastHistory.rows, 'leave');

    const thisActivity = await getHourlyActivity(thisFrom, thisTo);
    const lastActivity = await getHourlyActivity(lastFrom, lastTo);
    const thisMessages = thisActivity.reduce((s, r) => s + Number(r.message_count ?? 0), 0);
    const lastMessages = lastActivity.reduce((s, r) => s + Number(r.message_count ?? 0), 0);

    const activeChannelsThis = new Set(thisActivity.map((r: any) => r.channel_id)).size;
    const activeChannelsLast = new Set(lastActivity.map((r: any) => r.channel_id)).size;

    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    const activeMembersThis = guild?.members?.cache.size ?? 0;

    const metrics = [
      { key: 'joined', label: 'الأعضاء الجدد', this: thisJoined, last: lastJoined },
      { key: 'left', label: 'المغادرون', this: thisLeft, last: lastLeft },
      { key: 'net', label: 'الصافي', this: thisJoined - thisLeft, last: lastJoined - lastLeft },
      { key: 'messages', label: 'الرسائل', this: thisMessages, last: lastMessages },
      { key: 'channels', label: 'القنوات النشطة', this: activeChannelsThis, last: activeChannelsLast },
      { key: 'members', label: 'إجمالي الأعضاء', this: activeMembersThis, last: guild?.memberCount ?? 0 },
    ];

    const comparison = metrics.map(m => {
      const change = m.this - m.last;
      const pct = m.last === 0 ? null : Math.round((change / Math.abs(m.last)) * 100);
      return {
        ...m,
        change,
        pct,
        direction: change > 0 ? 'up' : change < 0 ? 'down' : 'neutral',
        status: m.last === 0 ? 'new' : change > 0 ? 'up' : change < 0 ? 'down' : 'neutral',
      };
    });

    res.json({ thisWeek: { from: thisFrom, to: thisTo }, lastWeek: { from: lastFrom, to: lastTo }, metrics: comparison });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/reports', requireAuth, async (_req: Request, res: Response) => {
  try { res.json(await getWeeklyReports(50)); } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/reports/:weekStart', requireAuth, async (req, res: Response) => {
  try {
    const report = await getWeeklyReport(String(req.params.weekStart));
    if (!report) { res.status(404).json({ error: 'not found' }); return; }
    res.json(report);
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.delete('/api/intelligence/reports/:weekStart', requireAuth, async (req, res: Response) => {
  try {
    const ok = await deleteWeeklyReport(String(req.params.weekStart));
    if (!ok) { res.status(404).json({ error: 'not found' }); return; }
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.post('/api/intelligence/reports/generate', requireAuth, async (req, res: Response) => {
  try {
    const client = (globalThis as any).__bladeClient;
    const guild = client?.guilds?.cache?.get(config.guildId);
    if (!guild) { res.status(400).json({ error: 'Guild not ready' }); return; }

    const now = new Date();
    const weekStart = new Date(now);
    weekStart.setUTCDate(weekStart.getUTCDate() - weekStart.getUTCDay());
    weekStart.setUTCHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart); weekEnd.setUTCDate(weekEnd.getUTCDate() + 7);

    const ws = weekStart.toISOString().slice(0, 10);
    const we = weekEnd.toISOString().slice(0, 10);

    const existing = await getWeeklyReport(ws);
    if (existing) { res.json({ ok: true, weekStart: ws, alreadyExists: true, report: existing }); return; }

    const [overview, growth, channels, heatmap, roles, comparison] = await Promise.all([
      (async () => {
        const members = guild.members.cache;
        const humans = members.filter((m: any) => !m.user.bot).size;
        const bots = members.filter((m: any) => m.user.bot).size;
        return { totalMembers: members.size, humans, bots, channels: guild.channels.cache.size, roles: guild.roles.cache.size };
      })(),
      (async () => {
        const snaps = await getDailyMemberSnapshots(ws, we);
        return { snapshots: snaps, totalJoined: snaps.reduce((s, r) => s + Number(r.joined ?? 0), 0), totalLeft: snaps.reduce((s, r) => s + Number(r.left ?? 0), 0) };
      })(),
      (async () => {
        const act = await getHourlyActivity(ws, we);
        return { totalMessages: act.reduce((s, r) => s + Number(r.message_count ?? 0), 0), activeChannels: new Set(act.map((r: any) => r.channel_id)).size };
      })(),
      (async () => {
        const act = await getHourlyActivity(ws, we);
        const dayTotals: Record<string, number> = {};
        for (const r of act) {
          const d = new Date(`${r.date}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'long' });
          dayTotals[d] = (dayTotals[d] ?? 0) + Number(r.message_count ?? 0);
        }
        return dayTotals;
      })(),
      (async () => {
        const snaps = await getRoleUsageSnapshots(ws, we);
        return snaps;
      })(),
      (async () => {
        // Simple comparison placeholder
        return { note: 'Compare with previous week data' };
      })(),
    ]);

    const reportData = {
      generatedAt: Date.now(),
      guild: { name: guild.name, id: guild.id },
      period: { weekStart: ws, weekEnd: we },
      overview,
      growth,
      channels,
      heatmap,
      roles,
      comparison,
    };

    const generatedBy = (req.session as any)?.user?.username ?? 'dashboard';
    const id = await createWeeklyReport(ws, we, reportData, generatedBy);

    res.json({ ok: true, id, weekStart: ws, weekEnd: we, report: reportData });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.get('/api/intelligence/settings', requireAuth, async (_req: Request, res: Response) => {
  try {
    const settings = await getAllIntelligenceSettings();
    res.json({
      enabled: settings.intelligence_weekly_reports_enabled === 'true',
      day: Number(settings.intelligence_weekly_report_day ?? 1),
      time: settings.intelligence_weekly_report_time ?? '09:00',
      timezone: settings.intelligence_weekly_report_timezone ?? 'UTC',
      keepReports: settings.intelligence_keep_reports !== 'false',
    });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

app.post('/api/intelligence/settings', requireAuth, async (req, res: Response) => {
  try {
    const { enabled, day, time, timezone, keepReports } = req.body as {
      enabled?: boolean; day?: number; time?: string; timezone?: string; keepReports?: boolean;
    };
    await setIntelligenceSetting('intelligence_weekly_reports_enabled', String(enabled ?? false));
    await setIntelligenceSetting('intelligence_weekly_report_day', String(day ?? 1));
    await setIntelligenceSetting('intelligence_weekly_report_time', time ?? '09:00');
    await setIntelligenceSetting('intelligence_weekly_report_timezone', timezone ?? 'UTC');
    await setIntelligenceSetting('intelligence_keep_reports', String(keepReports ?? true));
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ error: e?.message ?? 'failed' }); }
});

// ============================================================
// Database Usage Monitor — Turso 실 사용량 (스마트 DB 관리 정책)
// 모든 메트릭은 Turso Platform API에서 조회. 프론트엔드에 토큰 노출 금지.
// ============================================================

function metricStatusLabel(status: TursoUsage['storage']['status']): string {
  switch (status) {
    case 'critical': return 'تحذير حرج';
    case 'warn': return 'استهلاك متوسط';
    case 'info': return 'تنبيه معلوماتي';
    case 'ok': return 'طبيعي';
    default: return 'غير متاح';
  }
}

function defaultThresholds(): Thresholds {
  return JSON.parse(JSON.stringify({
    storage: { info: 50, warn: 70, critical: 85, danger: 95 },
    rowsRead: { info: 50, warn: 70, critical: 85, danger: 95 },
    rowsWritten: { info: 50, warn: 70, critical: 85, danger: 95 },
    syncUsage: { info: 50, warn: 70, critical: 85, danger: 95 },
  }));
}

async function loadDbUsageThresholds(): Promise<Thresholds> {
  try {
    const settings = await getDbUsageSettings();
    const raw = settings.db_usage_thresholds;
    if (!raw) return defaultThresholds();
    const parsed = JSON.parse(raw) as Partial<Thresholds>;
    const def = defaultThresholds();
    return {
      storage: { ...def.storage, ...parsed.storage },
      rowsRead: { ...def.rowsRead, ...parsed.rowsRead },
      rowsWritten: { ...def.rowsWritten, ...parsed.rowsWritten },
      syncUsage: { ...def.syncUsage, ...parsed.syncUsage },
    };
  } catch { return defaultThresholds(); }
}

function alertLevel(status: TursoUsage['storage']['status']): number {
  switch (status) {
    case 'critical': return 3;
    case 'warn': return 2;
    case 'info': return 1;
    default: return 0;
  }
}

async function evaluateAndRecordAlerts(usage: TursoUsage, settings: Record<string, string>): Promise<{ alerts: { metric: string; level: number; label: string }[] }> {
  const enabled = settings.db_usage_alerts_enabled !== 'false';
  const metrics: { key: string; label: string; status: TursoUsage['storage']['status'] }[] = [
    { key: 'storage', label: 'التخزين', status: usage.storage.status },
    { key: 'rows_read', label: 'Rows Read', status: usage.rowsRead.status },
    { key: 'rows_written', label: 'Rows Written', status: usage.rowsWritten.status },
    { key: 'bytes_synced', label: 'Sync Usage', status: usage.syncUsage.status },
  ];

  const alerts: { metric: string; level: number; label: string }[] = [];
  const now = Date.now();

  for (const m of metrics) {
    const level = alertLevel(m.status);
    const current = await getDbUsageAlertLevel(m.key);
    if (enabled && level > 0 && level > current.lastLevel) {
      alerts.push({ metric: m.key, level, label: m.label });
      await setDbUsageAlertLevel(m.key, level, now);
    } else if (level === 0 && current.lastLevel > 0) {
      // 사용량이 정상으로 돌아오면 알림 레벨 리셋 (재알림 가능)
      await setDbUsageAlertLevel(m.key, 0, now);
    }
  }

  // 사용량이 감소하여 이전 알림보다 낮은 수준이면, 재알림 여지를 위해 기준치만 낮춤 (lastLevel 유지하지 않음)
  return { alerts };
}

app.get('/api/db/usage', requireAuth, async (_req: Request, res: Response) => {
  try {
    const configured = tursoIsConfigured();
    const settings = await getDbUsageSettings();
    const force = (_req.query.refresh as string) === '1';
    const usage = await getTursoUsage({ forceRefresh: force, thresholds: await loadDbUsageThresholds() });

    if (usage.available) {
      // 스냅샷 기록 (트렌드용, 가벼운 쓰기 한 번)
      try {
        await recordDbUsageSnapshot({
          captured_at: Date.now(),
          storage_bytes: usage.storage.usedBytes,
          rows_read: usage.rowsRead.used,
          rows_written: usage.rowsWritten.used,
          bytes_synced: usage.syncUsage.used,
        });
      } catch { /* 스냅샷 실패는 주 기능에 영향 없음 */ }

      // 알림 평가
      const { alerts } = await evaluateAndRecordAlerts(usage, settings);
      if (alerts.length > 0) {
        console.log(`[Blade X] 📊 DB 사용량 알림: ${alerts.map(a => `${a.label} 레벨 ${a.level}`).join(', ')}`);
      }
    }

    res.json({
      ok: true,
      configured,
      available: usage.available,
      source: usage.source,
      error: usage.error,
      fetchedAt: usage.fetchedAt,
      storage: {
        used: usage.storage.usedBytes,
        limit: usage.storage.limitBytes,
        usedPercent: usage.storage.usedPercent,
        remaining: usage.storage.remainingBytes,
        status: usage.storage.status,
        statusLabel: metricStatusLabel(usage.storage.status),
        usedText: formatBytes(usage.storage.usedBytes),
        limitText: formatBytes(usage.storage.limitBytes),
        remainingText: formatBytes(usage.storage.remainingBytes),
      },
      rowsRead: {
        used: usage.rowsRead.used,
        limit: usage.rowsRead.limit,
        usedPercent: usage.rowsRead.usedPercent,
        remaining: usage.rowsRead.remaining,
        status: usage.rowsRead.status,
        statusLabel: metricStatusLabel(usage.rowsRead.status),
        usedText: formatNumber(usage.rowsRead.used),
        limitText: formatNumber(usage.rowsRead.limit),
        remainingText: formatNumber(usage.rowsRead.remaining),
      },
      rowsWritten: {
        used: usage.rowsWritten.used,
        limit: usage.rowsWritten.limit,
        usedPercent: usage.rowsWritten.usedPercent,
        remaining: usage.rowsWritten.remaining,
        status: usage.rowsWritten.status,
        statusLabel: metricStatusLabel(usage.rowsWritten.status),
        usedText: formatNumber(usage.rowsWritten.used),
        limitText: formatNumber(usage.rowsWritten.limit),
        remainingText: formatNumber(usage.rowsWritten.remaining),
      },
      syncUsage: {
        used: usage.syncUsage.used,
        limit: usage.syncUsage.limit,
        usedPercent: usage.syncUsage.usedPercent,
        remaining: usage.syncUsage.remaining,
        status: usage.syncUsage.status,
        statusLabel: metricStatusLabel(usage.syncUsage.status),
        usedText: formatBytes(usage.syncUsage.used),
        limitText: formatBytes(usage.syncUsage.limit),
        remainingText: formatBytes(usage.syncUsage.remaining),
      },
      plan: { name: usage.plan.name, type: usage.plan.type },
      billing: {
        cycleStart: usage.billing.cycleStart,
        cycleEnd: usage.billing.cycleEnd,
        daysRemaining: usage.billing.daysRemaining,
        lastUpdated: usage.billing.lastUpdated,
        timeline: usage.billing.timeline,
        planId: usage.billing.planId,
      },
      health: {
        connected: usage.health.connected,
        lastSuccessfulRequest: usage.health.lastSuccessfulRequest,
        responseTimeMs: usage.health.responseTimeMs,
      },
    });
  } catch (e: any) {
    console.error('[Blade X] ❌ /api/db/usage:', e);
    res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
  }
});

app.get('/api/db/usage/settings', requireAuth, async (_req: Request, res: Response) => {
  try {
    const settings = await getDbUsageSettings();
    const thresholds = await loadDbUsageThresholds();
    res.json({
      ok: true,
      thresholds,
      refreshIntervalMs: Number(settings.db_usage_refresh_interval_ms ?? 300000),
      alertsEnabled: settings.db_usage_alerts_enabled !== 'false',
      alertDmEnabled: settings.db_usage_alert_dm_enabled === 'true',
      alertChannelId: settings.db_usage_alert_channel_id ?? null,
    });
  } catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
});

app.post('/api/db/usage/settings', requireAuth, async (req: Request, res: Response) => {
  try {
    const { thresholds, refreshIntervalMs, alertsEnabled, alertDmEnabled, alertChannelId } = req.body as {
      thresholds?: Partial<Thresholds>; refreshIntervalMs?: number; alertsEnabled?: boolean; alertDmEnabled?: boolean; alertChannelId?: string | null;
    };
    const values: Record<string, string> = {};
    if (thresholds) values.db_usage_thresholds = JSON.stringify(thresholds);
    if (typeof refreshIntervalMs === 'number') values.db_usage_refresh_interval_ms = String(Math.max(60000, refreshIntervalMs));
    if (typeof alertsEnabled === 'boolean') values.db_usage_alerts_enabled = alertsEnabled ? 'true' : 'false';
    if (typeof alertDmEnabled === 'boolean') values.db_usage_alert_dm_enabled = alertDmEnabled ? 'true' : 'false';
    if (alertChannelId !== undefined) values.db_usage_alert_channel_id = String(alertChannelId ?? '');
    await setDbUsageSettings(values);
    res.json({ ok: true });
  } catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
});

app.get('/api/db/usage/trends', requireAuth, async (req: Request, res: Response) => {
  try {
    const now = Date.now();
    const period = String(req.query.period ?? '7d');
    let fromMs: number;
    switch (period) {
      case '24h': fromMs = now - 24 * 60 * 60 * 1000; break;
      case '30d': fromMs = now - 30 * 24 * 60 * 60 * 1000; break;
      default: fromMs = now - 7 * 24 * 60 * 60 * 1000; break;
    }
    const snaps = await getDbUsageSnapshots(fromMs, now);
    res.json({ ok: true, period, from: fromMs, to: now, snapshots: snaps });
  } catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
});

app.post('/api/db/usage/refresh', requireAuth, async (_req: Request, res: Response) => {
  try {
    const usage = await getTursoUsage({ forceRefresh: true, thresholds: await loadDbUsageThresholds() });
    if (usage.available) {
      try { await recordDbUsageSnapshot({ captured_at: Date.now(), storage_bytes: usage.storage.usedBytes, rows_read: usage.rowsRead.used, rows_written: usage.rowsWritten.used, bytes_synced: usage.syncUsage.used }); } catch { /* ignore */ }
    }
    res.json({ ok: true, available: usage.available, source: usage.source, error: usage.error, fetchedAt: usage.fetchedAt });
  } catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
});

// ============================================================
// Robrun Manager (independent module — mounted before SPA fallback)
// ============================================================
registerRobrunRoutes(app, requireAuth);
registerMovieNightManagerRoutes(app, requireAuth);

// ============================================================
// SPA fallback
// ============================================================
app.get(/^(?!\/api|\/auth).*/, (_req: Request, res: Response) => {
  res.sendFile(path.resolve('public/index.html'));
});

export function startDashboard(): void {
  app.listen(config.dashboard.port, () => {
    console.log(`[Blade X] ✅ Dashboard running at ${config.dashboard.baseUrl}`);
  });
}

export default app;