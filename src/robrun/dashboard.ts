// ============================================================
// Blade X — Robrun Manager · Dashboard API routes
// ============================================================
// All routes are mounted on the existing Express app and protected
// by the existing session auth + an explicit Administrator check.
// ============================================================
import express, { type Express, type Request, type RequestHandler, type Response } from 'express';
import { config } from '../config.js';
import { validateEmojiInput } from '../emojiRegistry.js';
import {
  forceExpireRobrunSession,
  getActiveRobrunSession,
  getLatestRobrunSession,
  getRobrunImage,
  getRobrunSessionDetails,
  listRobrunParticipants,
  listRobrunSessions,
  saveRobrunSettings,
  setRobrunImage,
} from './database.js';
import {
  addParticipantFromDashboard,
  endRobrunServer,
  getFullRobrunState,
  getRobrunLiveState,
  getRobrunState,
  joinRobrunSession,
  moveRobrunPanel,
  refreshRobrunPanel,
  removeParticipantFromDashboard,
  restartRobrunServer,
  setRobrunServerCode,
  startRobrunServer,
  validateRobrunChannel,
} from './manager.js';
import { formatSessionDuration } from './panel.js';
import { DEFAULT_ROBRUN_FEATURES } from './features.js';
import {
  createAnnouncement,
  deleteAnnouncement,
  ensureSessionSettlement,
  getAnnouncement,
  getInfoImage,
  getLatestSessionChannels,
  getRobrunFeatures,
  getSessionSettlement,
  listAnnouncements,
  listInfoImagePages,
  listClanRequests,
  listHelpRequests,
  listVoiceInvites,
  markAnnouncementSent,
  saveRobrunFeatures,
  saveSessionSettlement,
  setInfoImage,
  updateAnnouncement,
} from './featuresDatabase.js';
import {
  getWipeConfig,
  listWipeLogs,
  previewWipe,
  runRobrunWipe,
  saveWipeConfig,
} from './wipe.js';
import {
  BUTTON_STYLES,
  DEFAULT_EMOJIS,
  DEFAULT_TEXTS,
  ROBRUN_DURATION_MS,
  ROBRUN_VARIABLES,
  type RobrunSettingsPatch,
} from './types.js';

function getClient(): any {
  return (globalThis as any).__bladeClient;
}

function sessionUser(req: Request): { id: string; username: string } | null {
  const user = (req.session as any)?.user;
  if (!user || typeof user.id !== 'string') return null;
  return { id: user.id, username: user.username ?? 'dashboard' };
}

function isHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function detectImage(buffer: Buffer): { mime: string; ext: string } | null {
  if (buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (buffer.length >= 6) {
    const head = buffer.subarray(0, 6).toString('ascii');
    if (head === 'GIF87a' || head === 'GIF89a') return { mime: 'image/gif', ext: 'gif' };
  }
  if (buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

function csvEscape(value: string): string {
  const s = value ?? '';
  return `"${s.replace(/"/g, '""')}"`;
}

function parseServerDuration(body: Record<string, unknown>): { ms?: number; error?: string } {
  const hasDays = body.durationDays !== undefined;
  const hasHours = body.durationHours !== undefined;
  const hasMs = body.durationMs !== undefined;
  if (!hasDays && !hasHours && !hasMs) return {};
  const days = Number(body.durationDays ?? 0);
  const hours = Number(body.durationHours ?? 0);
  const ms = hasMs ? Number(body.durationMs) : (days * 24 + hours) * 3_600_000;
  if (!Number.isFinite(ms) || ms < 3_600_000 || ms > 365 * 86_400_000) {
    return { error: 'المدة يجب أن تكون بين ساعة و365 يومًا.' };
  }
  return { ms: Math.trunc(ms) };
}

function parseServerAge(body: Record<string, unknown>, durationMs: number): { ms?: number; error?: string } {
  const hasDays = body.ageDays !== undefined;
  const hasHours = body.ageHours !== undefined;
  const hasMs = body.ageMs !== undefined;
  if (!hasDays && !hasHours && !hasMs) return {};
  const days = Number(body.ageDays ?? 0);
  const hours = Number(body.ageHours ?? 0);
  const ms = hasMs ? Number(body.ageMs) : (days * 24 + hours) * 3_600_000;
  if (!Number.isFinite(ms) || ms < 0) return { error: 'العمر المخصص غير صالح.' };
  if (ms >= durationMs) return { error: 'العمر المخصص يجب أن يكون أقل من مدة الجلسة.' };
  return { ms: Math.trunc(ms) };
}

function parseSettlementAreas(value: unknown): Array<{ id: string; name: string; number: number }> | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const out: Array<{ id: string; name: string; number: number }> = [];
  for (const item of value.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `area_${out.length + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      name: (typeof raw.name === 'string' ? raw.name.trim() : '').slice(0, 120) || `Area ${out.length + 1}`,
      number: Number.isFinite(Number(raw.number)) ? Math.trunc(Number(raw.number)) : out.length + 1,
    });
  }
  return out;
}

export function registerRobrunRoutes(app: Express, requireAuth: RequestHandler): void {
  const requireRobrunAdmin: RequestHandler = (req, res, next) => {
    const user = sessionUser(req);
    if (!user) { res.status(401).json({ error: 'Unauthorized' }); return; }

    const client = getClient();
    if (!client || !client.isReady?.()) { next(); return; }

    const guild = client.guilds?.cache?.get(config.guildId);
    if (!guild) { next(); return; }

    const cached = guild.members?.cache?.get(user.id);
    if (cached) {
      if (!cached.permissions?.has?.('Administrator')) {
        res.status(403).json({ error: 'Administrator permission required' });
        return;
      }
      next();
      return;
    }

    guild.members.fetch(user.id)
      .then((member: any) => {
        if (!member.permissions?.has?.('Administrator')) {
          res.status(403).json({ error: 'Administrator permission required' });
          return;
        }
        next();
      })
      .catch(() => next());
  };

  const guards = [requireAuth, requireRobrunAdmin];

  // ----------------------------------------------------------
  // State
  // ----------------------------------------------------------
  app.get('/api/robrun/state', ...guards, async (_req: Request, res: Response) => {
    try {
      const payload = await getFullRobrunState();
      const client = getClient();
      const guild = client?.guilds?.cache?.get(config.guildId);
      const guildEmojis = guild
        ? Array.from(guild.emojis.cache.values()).map((emoji: any) => ({
            id: emoji.id,
            name: emoji.name,
            animated: !!emoji.animated,
            url: `https://cdn.discordapp.com/emojis/${emoji.id}.${emoji.animated ? 'gif' : 'png'}`,
          }))
        : [];
      const channelValidation = payload.state.settings.channel_id
        ? validateRobrunChannel(client, payload.state.settings.channel_id)
        : { ok: false, error: 'لم يتم اختيار قناة بعد.' };
      res.json({
        ok: true,
        ...payload,
        variables: ROBRUN_VARIABLES,
        buttonStyles: BUTTON_STYLES,
        channelValidation,
        guildEmojis,
        now: Date.now(),
      });
    } catch (e: any) {
      console.error('[Robrun] ❌ state:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/live', ...guards, async (_req: Request, res: Response) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, ...(await getRobrunLiveState()) });
    } catch (e: any) {
      console.error('[Robrun] ❌ live:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Feature configuration (channels, auto-join, info/help, settlement, clan)
  // ----------------------------------------------------------
  app.get('/api/robrun/features', ...guards, async (_req: Request, res: Response) => {
    try {
      res.json({
        ok: true,
        features: await getRobrunFeatures(),
        defaults: DEFAULT_ROBRUN_FEATURES,
        sessionChannels: (await getLatestSessionChannels()) ?? null,
        infoImagePages: await listInfoImagePages(),
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.put('/api/robrun/features', ...guards, async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch = body.features && typeof body.features === 'object' ? body.features : body;
      const features = await saveRobrunFeatures(patch);
      const result = await refreshRobrunPanel(getClient());
      res.json({ ok: true, features, panelUpdated: result.ok, panelError: result.error });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Per-session Settlement
  // ----------------------------------------------------------
  app.get('/api/robrun/settlement', ...guards, async (req: Request, res: Response) => {
    try {
      const requested = Number(req.query.sessionId);
      const session = Number.isFinite(requested) && requested > 0
        ? await getRobrunSessionDetails(requested).then((d) => d?.session)
        : await getActiveRobrunSession();
      const settlement = session ? await getSessionSettlement(session.id) : undefined;
      res.json({ ok: true, sessionId: session?.id ?? null, settlement: settlement ?? null });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.put('/api/robrun/settlement', ...guards, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const areas = parseSettlementAreas(body.areas);
    if (areas === null) { res.status(400).json({ ok: false, error: 'areas must be an array' }); return; }
    try {
      const requested = Number(body.sessionId);
      const session = Number.isFinite(requested) && requested > 0
        ? await getRobrunSessionDetails(requested).then((d) => d?.session)
        : await getActiveRobrunSession();
      if (!session) { res.status(400).json({ ok: false, error: 'لا توجد جلسة نشطة لتعديل Settlement.' }); return; }
      if (session.status !== 'active') { res.status(400).json({ ok: false, error: 'لا يمكن تعديل Settlement لجلسة منتهية.' }); return; }
      await ensureSessionSettlement(session.id);
      const settlement = await saveSessionSettlement(
        session.id,
        typeof body.level === 'string' ? body.level.trim().slice(0, 50) : '',
        areas,
      );
      const panelResult = await refreshRobrunPanel(getClient());
      res.json({ ok: true, settlement, panelUpdated: panelResult.ok, panelError: panelResult.error });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/voice-invites', ...guards, async (_req: Request, res: Response) => {
    try { res.json({ ok: true, invites: await listVoiceInvites(100) }); }
    catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
  });

  // ----------------------------------------------------------
  // Wipe Manager
  // ----------------------------------------------------------
  app.get('/api/robrun/wipe', ...guards, async (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, config: await getWipeConfig(), logs: await listWipeLogs(100) });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.put('/api/robrun/wipe', ...guards, async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const config = await saveWipeConfig(body.config ?? body);
      res.json({ ok: true, config });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/wipe/preview', ...guards, async (_req: Request, res: Response) => {
    try {
      const client = getClient();
      if (!client) { res.status(400).json({ ok: false, error: 'البوت غير جاهز.' }); return; }
      res.json({ ok: true, channels: await previewWipe(client) });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/wipe/run', ...guards, async (req: Request, res: Response) => {
    if ((req.body ?? {}).confirm !== true) {
      res.status(400).json({ ok: false, error: 'أرسل { "confirm": true } لتأكيد تنفيذ Wipe.' });
      return;
    }
    const client = getClient();
    if (!client) { res.status(400).json({ ok: false, error: 'البوت غير جاهز.' }); return; }
    try {
      const result = await runRobrunWipe(client, 'manual');
      res.json({ ok: result.ok, result, logs: await listWipeLogs(50) });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/wipe/logs', ...guards, async (_req: Request, res: Response) => {
    try { res.json({ ok: true, logs: await listWipeLogs(200) }); }
    catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
  });

  // ----------------------------------------------------------
  // Announcements (rendered inside the main panel)
  // ----------------------------------------------------------
  app.get('/api/robrun/announcements', ...guards, async (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, announcements: await listAnnouncements(200) });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/announcements', ...guards, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!title && !content) { res.status(400).json({ ok: false, error: 'العنوان أو المحتوى مطلوب.' }); return; }
    if (title.length > 256 || content.length > 3900) { res.status(400).json({ ok: false, error: 'النص أطول من الحد المسموح.' }); return; }
    const channelId = typeof body.channelId === 'string' ? body.channelId.trim() : '';
    if (channelId && !/^\d{17,20}$/.test(channelId)) { res.status(400).json({ ok: false, error: 'Channel ID غير صالح.' }); return; }
    const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    if (imageUrl && !isHttpUrl(imageUrl)) { res.status(400).json({ ok: false, error: 'imageUrl يجب أن يكون رابط http(s) صالحًا.' }); return; }
    const mention = typeof body.mention === 'string' ? body.mention.trim().slice(0, 500) : '';
    try {
      const announcement = await createAnnouncement({
        title, content,
        imageUrl: imageUrl || null,
        emoji: typeof body.emoji === 'string' ? body.emoji.trim().slice(0, 100) : null,
        channelId: channelId || null,
        mention: mention || null,
        createdBy: sessionUser(req)?.username ?? null,
      });
      let panelUpdated = false;
      let panelError: string | undefined;
      if (body.activate === true) {
        await saveRobrunFeatures({ announcements: { activeId: announcement.id } });
        await markAnnouncementSent(announcement.id, 'panel');
        const panel = await refreshRobrunPanel(getClient());
        panelUpdated = panel.ok;
        panelError = panel.error;
      }
      res.json({ ok: true, announcement: await getAnnouncement(announcement.id), panelUpdated, panelError });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.put('/api/robrun/announcements/:id', ...guards, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    if (!title && !content) { res.status(400).json({ ok: false, error: 'العنوان أو المحتوى مطلوب.' }); return; }
    if (title.length > 256 || content.length > 3900) { res.status(400).json({ ok: false, error: 'النص أطول من الحد المسموح.' }); return; }
    const imageUrl = typeof body.imageUrl === 'string' ? body.imageUrl.trim() : '';
    if (imageUrl && !isHttpUrl(imageUrl)) { res.status(400).json({ ok: false, error: 'imageUrl يجب أن يكون رابط http(s) صالحًا.' }); return; }
    try {
      const id = Number(req.params.id);
      const announcement = await updateAnnouncement(id, {
        title,
        content,
        imageUrl: imageUrl || null,
        emoji: typeof body.emoji === 'string' ? body.emoji.trim().slice(0, 100) : null,
      });
      if (!announcement) { res.status(404).json({ ok: false, error: 'not found' }); return; }
      const features = await getRobrunFeatures();
      let panelUpdated = false;
      let panelError: string | undefined;
      if (features.announcements.activeId === id) {
        const panel = await refreshRobrunPanel(getClient());
        panelUpdated = panel.ok;
        panelError = panel.error;
      }
      res.json({ ok: true, announcement, panelUpdated, panelError });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // Kept as the "show in panel" action for compatibility with the existing UI.
  app.post('/api/robrun/announcements/:id/send', ...guards, async (req: Request, res: Response) => {
    try {
      const announcement = await getAnnouncement(Number(req.params.id));
      if (!announcement) { res.status(404).json({ ok: false, error: 'not found' }); return; }
      await saveRobrunFeatures({ announcements: { activeId: announcement.id } });
      await markAnnouncementSent(announcement.id, 'panel');
      const panelResult = await refreshRobrunPanel(getClient());
      res.json({
        ok: true,
        panelUpdated: panelResult.ok,
        panelError: panelResult.error,
        announcement: await getAnnouncement(announcement.id),
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.delete('/api/robrun/announcements/:id', ...guards, async (req: Request, res: Response) => {
    try {
      const id = Number(req.params.id);
      const features = await getRobrunFeatures();
      await deleteAnnouncement(id);
      if (features.announcements.activeId === id) {
        await saveRobrunFeatures({ announcements: { activeId: null } });
        await refreshRobrunPanel(getClient()).catch(() => undefined);
      }
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Clan / help request logs
  // ----------------------------------------------------------
  app.get('/api/robrun/clan-requests', ...guards, async (_req: Request, res: Response) => {
    try { res.json({ ok: true, requests: await listClanRequests(200) }); }
    catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
  });

  app.get('/api/robrun/help-requests', ...guards, async (_req: Request, res: Response) => {
    try { res.json({ ok: true, requests: await listHelpRequests(200) }); }
    catch (e: any) { res.status(500).json({ ok: false, error: e?.message ?? 'failed' }); }
  });

  app.get('/api/robrun/channel-check', ...guards, (req: Request, res: Response) => {
    const channelId = String(req.query.channelId ?? '').trim();
    const client = getClient();
    if (!client || !client.isReady?.()) { res.status(503).json({ ok: false, error: 'البوت غير جاهز.' }); return; }
    res.json(validateRobrunChannel(client, channelId));
  });

  // ----------------------------------------------------------
  // Settings
  // ----------------------------------------------------------
  app.put('/api/robrun/settings', ...guards, async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: RobrunSettingsPatch = {};
    const errors: string[] = [];

    const readString = (key: string, max: number): string | undefined => {
      if (!(key in body)) return undefined;
      if (typeof body[key] !== 'string') { errors.push(`${key} must be a string`); return undefined; }
      const value = String(body[key]);
      if (value.length > max) { errors.push(`${key} exceeds ${max} characters`); return undefined; }
      return value;
    };

    const title = readString('title', 200);
    if (title !== undefined) patch.title = title.trim() || 'Robrun';

    const titleEmoji = readString('title_emoji', 100);
    if (titleEmoji !== undefined) {
      const check = validateEmojiInput(titleEmoji.trim());
      if (!check.valid) errors.push(`title_emoji: ${check.reason}`);
      else patch.title_emoji = titleEmoji.trim();
    }

    const description = readString('description', 1900);
    if (description !== undefined) patch.description = description;

    const buttonLabel = readString('button_label', 80);
    if (buttonLabel !== undefined) patch.button_label = buttonLabel.trim() || 'Join Server';

    const buttonEmoji = readString('button_emoji', 100);
    if (buttonEmoji !== undefined) {
      const check = validateEmojiInput(buttonEmoji.trim());
      if (!check.valid) errors.push(`button_emoji: ${check.reason}`);
      else patch.button_emoji = buttonEmoji.trim();
    }

    const inactiveLabel = readString('button_inactive_label', 80);
    if (inactiveLabel !== undefined) patch.button_inactive_label = inactiveLabel.trim() || 'Join Server';

    const inactiveEmoji = readString('button_inactive_emoji', 100);
    if (inactiveEmoji !== undefined) {
      const check = validateEmojiInput(inactiveEmoji.trim());
      if (!check.valid) errors.push(`button_inactive_emoji: ${check.reason}`);
      else patch.button_inactive_emoji = inactiveEmoji.trim();
    }

    const buttonStyle = readString('button_style', 20);
    if (buttonStyle !== undefined) {
      const normalized = BUTTON_STYLES.find((s) => s.toLowerCase() === buttonStyle.toLowerCase());
      if (!normalized) errors.push('button_style must be Primary, Secondary, Success or Danger');
      else patch.button_style = normalized;
    }

    const footer = readString('footer_text', 1000);
    if (footer !== undefined) patch.footer_text = footer;

    const serverCode = readString('server_code', 100);

    if ('max_participants' in body) {
      const n = Number(body.max_participants);
      if (!Number.isFinite(n) || n < 0 || n > 100_000) errors.push('max_participants must be 0..100000');
      else patch.max_participants = Math.trunc(n);
    }

    if ('image_url' in body) {
      if (body.image_url === null || body.image_url === '') {
        patch.image_url = null;
      } else if (typeof body.image_url !== 'string' || body.image_url.length > 2000 || !isHttpUrl(body.image_url.trim())) {
        errors.push('image_url must be a valid http(s) URL');
      } else {
        patch.image_url = body.image_url.trim();
      }
    }

    if (body.texts !== undefined) {
      if (!body.texts || typeof body.texts !== 'object' || Array.isArray(body.texts)) {
        errors.push('texts must be an object');
      } else {
        const texts: Record<string, string> = {};
        for (const [key, value] of Object.entries(body.texts as Record<string, unknown>)) {
          if (!(key in DEFAULT_TEXTS)) continue;
          if (typeof value !== 'string') { errors.push(`text.${key} must be a string`); continue; }
          if (value.length > 1900) { errors.push(`text.${key} exceeds 1900 characters`); continue; }
          texts[key] = value;
        }
        patch.texts = texts;
      }
    }

    if (body.emojis !== undefined) {
      if (!body.emojis || typeof body.emojis !== 'object' || Array.isArray(body.emojis)) {
        errors.push('emojis must be an object');
      } else {
        const emojis: Record<string, string> = {};
        for (const [key, value] of Object.entries(body.emojis as Record<string, unknown>)) {
          if (!(key in DEFAULT_EMOJIS)) continue;
          if (typeof value !== 'string') { errors.push(`emoji.${key} must be a string`); continue; }
          if (value.length > 100) { errors.push(`emoji.${key} is too long`); continue; }
          const check = validateEmojiInput(value.trim());
          if (!check.valid) { errors.push(`emoji.${key}: ${check.reason}`); continue; }
          emojis[key] = value.trim();
        }
        patch.emojis = emojis;
      }
    }

    if (errors.length > 0) {
      res.status(400).json({ ok: false, error: errors[0], errors });
      return;
    }

    try {
      let panelUpdated = false;
      let panelError: string | undefined;

      if (patch.image_url) {
        // An explicit URL replaces any uploaded asset.
        await setRobrunImage(null, null);
      }

      await saveRobrunSettings(patch);

      // Server code is saved separately so active sessions stay in sync.
      if (serverCode !== undefined) {
        const codeResult = await setRobrunServerCode(getClient(), serverCode);
        panelUpdated = !!codeResult.data?.panelUpdated;
        panelError = codeResult.data?.panelError;
      } else {
        // Refresh the same panel even when no session exists (no-server state).
        const result = await refreshRobrunPanel(getClient());
        panelUpdated = result.ok;
        panelError = result.error;
      }

      const state = await getRobrunState();
      res.json({ ok: true, state, panelUpdated, panelError });
    } catch (e: any) {
      console.error('[Robrun] ❌ save settings:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Server controls
  // ----------------------------------------------------------
  app.post('/api/robrun/server/start', ...guards, async (req: Request, res: Response) => {
    const user = sessionUser(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const duration = parseServerDuration(body);
    if (duration.error) { res.status(400).json({ ok: false, error: duration.error }); return; }
    const age = parseServerAge(body, duration.ms ?? ROBRUN_DURATION_MS);
    if (age.error) { res.status(400).json({ ok: false, error: age.error }); return; }
    try {
      const result = await startRobrunServer(getClient(), user?.username ?? null, duration.ms, age.ms);
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, state: await getRobrunState(), session: result.data?.session });
    } catch (e: any) {
      console.error('[Robrun] ❌ start:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/server/end', ...guards, async (req: Request, res: Response) => {
    const user = sessionUser(req);
    try {
      const result = await endRobrunServer(getClient(), 'manual', user?.username ?? null);
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, state: await getRobrunState(), session: result.data?.session });
    } catch (e: any) {
      console.error('[Robrun] ❌ end:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/server/restart', ...guards, async (req: Request, res: Response) => {
    const user = sessionUser(req);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const duration = parseServerDuration(body);
    if (duration.error) { res.status(400).json({ ok: false, error: duration.error }); return; }
    const age = parseServerAge(body, duration.ms ?? ROBRUN_DURATION_MS);
    if (age.error) { res.status(400).json({ ok: false, error: age.error }); return; }
    try {
      const result = await restartRobrunServer(getClient(), user?.username ?? null, duration.ms, age.ms);
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, state: await getRobrunState(), session: result.data?.session });
    } catch (e: any) {
      console.error('[Robrun] ❌ restart:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/panel/refresh', ...guards, async (_req: Request, res: Response) => {
    try {
      const result = await refreshRobrunPanel(getClient());
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, panel: result.data, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/panel/channel', ...guards, async (req: Request, res: Response) => {
    const channelId = String((req.body ?? {}).channelId ?? '').trim();
    try {
      const result = await moveRobrunPanel(getClient(), channelId);
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, panel: result.data, channelValidation: validateRobrunChannel(getClient(), channelId), state: await getRobrunState() });
    } catch (e: any) {
      console.error('[Robrun] ❌ move channel:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/code', ...guards, async (req: Request, res: Response) => {
    const code = typeof (req.body ?? {}).code === 'string' ? String((req.body ?? {}).code) : '';
    if (code.length > 100) { res.status(400).json({ ok: false, error: 'الكود طويل جدًا (الحد 100 حرف).' }); return; }
    try {
      const result = await setRobrunServerCode(getClient(), code);
      res.json({ ok: true, panelUpdated: result.data?.panelUpdated, panelError: result.data?.panelError, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Participants
  // ----------------------------------------------------------
  app.get('/api/robrun/participants', ...guards, async (req: Request, res: Response) => {
    try {
      const requested = Number(req.query.sessionId);
      const session = Number.isFinite(requested) && requested > 0
        ? (await getRobrunSessionDetails(requested))?.session
        : ((await getActiveRobrunSession()) ?? (await getLatestRobrunSession()));
      if (!session) { res.json({ ok: true, session: null, participants: [] }); return; }

      const participants = await listRobrunParticipants(session.id);
      const client = getClient();
      const guild = client?.guilds?.cache?.get(config.guildId);
      const enriched = participants.map((p) => {
        const member = guild?.members?.cache?.get(p.user_id);
        return {
          ...p,
          username: member?.user?.username ?? p.username,
          display_name: member?.displayName ?? p.display_name,
          avatar_url: member?.user?.displayAvatarURL?.({ size: 128, extension: 'png' }) ?? p.avatar_url,
          currently_in_guild: !!member,
        };
      });
      res.json({ ok: true, session, participants: enriched });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/participants', ...guards, async (req: Request, res: Response) => {
    const userId = String((req.body ?? {}).userId ?? '').trim();
    const actor = sessionUser(req)?.username ?? 'dashboard';
    try {
      const result = await addParticipantFromDashboard(getClient(), userId, actor);
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, joinedCount: result.data?.joinedCount, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.delete('/api/robrun/participants/:userId', ...guards, async (req: Request, res: Response) => {
    try {
      const result = await removeParticipantFromDashboard(getClient(), String(req.params.userId));
      if (!result.ok) { res.status(400).json({ ok: false, error: result.error }); return; }
      res.json({ ok: true, joinedCount: result.data?.joinedCount, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Session history
  // ----------------------------------------------------------
  app.get('/api/robrun/history', ...guards, async (_req: Request, res: Response) => {
    try {
      const sessions = await listRobrunSessions(config.guildId, 200);
      res.json({
        ok: true,
        sessions: sessions.map((s) => ({ ...s, duration: formatSessionDuration(s) })),
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/history/:id', ...guards, async (req: Request, res: Response) => {
    try {
      const details = await getRobrunSessionDetails(Number(req.params.id));
      if (!details) { res.status(404).json({ ok: false, error: 'not found' }); return; }
      res.json({
        ok: true,
        session: { ...details.session, duration: formatSessionDuration(details.session) },
        participants: details.participants,
      });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/history/:id/export', ...guards, async (req: Request, res: Response) => {
    try {
      const details = await getRobrunSessionDetails(Number(req.params.id));
      if (!details) { res.status(404).json({ ok: false, error: 'not found' }); return; }
      const rows = [
        ['user_id', 'username', 'display_name', 'joined_at', 'source', 'added_by'].map(csvEscape).join(','),
        ...details.participants.map((p) => [
          p.user_id,
          p.username ?? '',
          p.display_name ?? '',
          p.joined_at ? new Date(p.joined_at).toISOString() : '',
          p.registration_source,
          p.added_by ?? '',
        ].map(csvEscape).join(',')),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="robrun-session-${details.session.id}.csv"`);
      res.send('\uFEFF' + rows.join('\r\n'));
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Image upload / preview (raw body, no new dependency)
  // ----------------------------------------------------------
  const rawImage = express.raw({
    type: ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'application/octet-stream'],
    limit: '4mb',
  });

  app.post('/api/robrun/image', ...guards, rawImage, async (req: Request, res: Response) => {
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0) {
      res.status(400).json({ ok: false, error: 'أرسل ملف صورة صالحًا (PNG/JPG/WEBP/GIF).' });
      return;
    }
    if (body.length > 4 * 1024 * 1024) {
      res.status(400).json({ ok: false, error: 'حجم الصورة يجب أن يكون أقل من 4MB.' });
      return;
    }
    const detected = detectImage(body);
    if (!detected) {
      res.status(400).json({ ok: false, error: 'نوع الملف غير مدعوم. استخدم PNG أو JPG أو WEBP أو GIF.' });
      return;
    }
    try {
      await setRobrunImage(body, detected.mime);
      await refreshRobrunPanel(getClient()).catch(() => undefined);
      res.json({ ok: true, mime: detected.mime, size: body.length, state: await getRobrunState() });
    } catch (e: any) {
      console.error('[Robrun] ❌ image upload:', e);
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/image', ...guards, async (_req: Request, res: Response) => {
    try {
      const image = await getRobrunImage();
      if (!image.data || image.data.length === 0) { res.status(404).json({ error: 'no image' }); return; }
      res.setHeader('Content-Type', image.mime || 'image/png');
      res.setHeader('Content-Length', String(image.data.length));
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.send(image.data);
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.delete('/api/robrun/image', ...guards, async (_req: Request, res: Response) => {
    try {
      await setRobrunImage(null, null);
      await refreshRobrunPanel(getClient()).catch(() => undefined);
      res.json({ ok: true, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // Info gallery page images (uploaded BLOB, same limits as the panel image).
  const validPageId = (value: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(value);

  app.post('/api/robrun/info-image/:pageId', ...guards, rawImage, async (req: Request, res: Response) => {
    const pageId = String(req.params.pageId);
    if (!validPageId(pageId)) { res.status(400).json({ ok: false, error: 'pageId غير صالح.' }); return; }
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length === 0 || body.length > 4 * 1024 * 1024) {
      res.status(400).json({ ok: false, error: 'أرسل صورة صالحة أقل من 4MB.' });
      return;
    }
    const detected = detectImage(body);
    if (!detected) { res.status(400).json({ ok: false, error: 'نوع الصورة غير مدعوم.' }); return; }
    try {
      await setInfoImage(pageId, body, detected.mime);
      res.json({ ok: true, pageId, mime: detected.mime, size: body.length });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.get('/api/robrun/info-image/:pageId', ...guards, async (req: Request, res: Response) => {
    const pageId = String(req.params.pageId);
    if (!validPageId(pageId)) { res.status(400).json({ ok: false, error: 'pageId غير صالح.' }); return; }
    try {
      const image = await getInfoImage(pageId);
      if (!image.data || image.data.length === 0) { res.status(404).json({ error: 'no image' }); return; }
      res.setHeader('Content-Type', image.mime || 'image/png');
      res.setHeader('Cache-Control', 'private, max-age=60');
      res.send(image.data);
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.delete('/api/robrun/info-image/:pageId', ...guards, async (req: Request, res: Response) => {
    const pageId = String(req.params.pageId);
    if (!validPageId(pageId)) { res.status(400).json({ ok: false, error: 'pageId غير صالح.' }); return; }
    try {
      await setInfoImage(pageId, null, null);
      res.json({ ok: true });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // ----------------------------------------------------------
  // Admin test helpers (real state changes, admin only)
  // ----------------------------------------------------------
  app.post('/api/robrun/test/expire', ...guards, async (req: Request, res: Response) => {
    if ((req.body ?? {}).confirm !== true) {
      res.status(400).json({ ok: false, error: 'أرسل { "confirm": true } لتأكيد محاكاة انتهاء المدة.' });
      return;
    }
    try {
      const active = await getActiveRobrunSession();
      if (!active) { res.status(400).json({ ok: false, error: 'لا توجد جلسة نشطة.' }); return; }
      await forceExpireRobrunSession(active.id, Date.now() - 1_000);
      const refresh = await refreshRobrunPanel(getClient());
      res.json({ ok: true, panelUpdated: refresh.ok, panelError: refresh.error, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // Join simulation from dashboard (same code path as Discord button).
  app.post('/api/robrun/test/join', ...guards, async (req: Request, res: Response) => {
    const userId = String((req.body ?? {}).userId ?? '').trim();
    const user = sessionUser(req);
    try {
      const result = await joinRobrunSession(getClient(), {
        userId: userId || user?.id || '',
        username: user?.username ?? null,
        displayName: user?.username ?? null,
        avatarUrl: null,
        messageId: null,
      });
      res.json({ ok: result.outcome === 'added', outcome: result.outcome, joinedCount: result.joinedCount, message: result.message, state: await getRobrunState() });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  // Keep imports used for settings introspection routes.
  app.get('/api/robrun/defaults', ...guards, (_req: Request, res: Response) => {
    res.json({ ok: true, texts: DEFAULT_TEXTS, emojis: DEFAULT_EMOJIS, variables: ROBRUN_VARIABLES, buttonStyles: BUTTON_STYLES });
  });
}
