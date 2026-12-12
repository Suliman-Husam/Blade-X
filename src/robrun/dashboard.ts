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
  getAnnouncement,
  getLatestSessionChannels,
  getRobrunFeatures,
  listAnnouncements,
  listClanRequests,
  listHelpRequests,
  markAnnouncementSent,
  saveRobrunFeatures,
} from './featuresDatabase.js';
import { sendRobrunAnnouncement } from './announcements.js';
import {
  BUTTON_STYLES,
  DEFAULT_EMOJIS,
  DEFAULT_TEXTS,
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
  // Announcements (independent from the main panel)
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
      res.json({ ok: true, announcement });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.post('/api/robrun/announcements/:id/send', ...guards, async (req: Request, res: Response) => {
    try {
      const announcement = await getAnnouncement(Number(req.params.id));
      if (!announcement) { res.status(404).json({ ok: false, error: 'not found' }); return; }
      if (announcement.sent_at) { res.status(400).json({ ok: false, error: 'تم إرسال هذا الإعلان مسبقًا.' }); return; }
      const client = getClient();
      if (!client) { res.status(400).json({ ok: false, error: 'البوت غير جاهز.' }); return; }
      const sent = await sendRobrunAnnouncement(client, announcement);
      if (!sent.ok || !sent.messageId) { res.status(400).json({ ok: false, error: sent.error ?? 'failed' }); return; }
      await markAnnouncementSent(announcement.id, sent.messageId);
      res.json({ ok: true, messageId: sent.messageId, announcement: await getAnnouncement(announcement.id) });
    } catch (e: any) {
      res.status(500).json({ ok: false, error: e?.message ?? 'failed' });
    }
  });

  app.delete('/api/robrun/announcements/:id', ...guards, async (req: Request, res: Response) => {
    try {
      await deleteAnnouncement(Number(req.params.id));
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
    try {
      const result = await startRobrunServer(getClient(), user?.username ?? null);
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
    try {
      const result = await restartRobrunServer(getClient(), user?.username ?? null);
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
