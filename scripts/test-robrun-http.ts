// ============================================================
// Robrun Manager — dashboard HTTP route tests (isolated)
// Run with: npm run test:robrun:http
// ============================================================
// No Discord client, no production Turso. A temporary local libSQL
// file + fake session auth exercise every Robrun endpoint, including
// the auth guard, validation, image upload/download and CSV export.
// ============================================================
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';

const tempDir = mkdtempSync(join(tmpdir(), 'bladex-robrun-http-'));
const dbFile = join(tempDir, 'robrun-http.db').replace(/\\/g, '/');
process.env.TURSO_DATABASE_URL = `file:${dbFile}`;
process.env.TURSO_AUTH_TOKEN = 'local-test-token';

const express = (await import('express')).default;
const { initDatabase } = await import('../src/database.js');
const robrunDb = await import('../src/robrun/database.js');
const featureDb = await import('../src/robrun/featuresDatabase.js');
const { registerRobrunRoutes } = await import('../src/robrun/dashboard.js');

const AUTH_HEADER = 'x-test-user';

let passed = 0;
function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  return Promise.resolve(fn()).then(() => {
    passed++;
    console.log(`  ✅ ${name}`);
  });
}

async function main(): Promise<void> {
  console.log('🧪 Robrun Manager — dashboard HTTP tests (fake auth, local DB)');

  await initDatabase();
  await robrunDb.initRobrunDatabase();
  await featureDb.initRobrunFeatureDatabase();
  await robrunDb.saveRobrunSettings({
    title: 'HTTP Robrun',
    description: 'Route test',
    server_code: 'HTTP-1',
    max_participants: 5,
  });

  const ended = await robrunDb.createRobrunSession({
    guildId: process.env.GUILD_ID!,
    serverCode: 'HTTP-1',
    startedAt: Date.now() - 2 * 86_400_000,
  });
  await robrunDb.addRobrunParticipant({
    sessionId: ended.id,
    userId: '111111111111111111',
    username: 'tester',
    displayName: 'Tester',
    maxParticipants: 5,
  });
  await robrunDb.endRobrunSession(ended.id, 'ended', 'manual:test');

  const app = express();
  app.use(express.json({ limit: '200kb' }));
  app.use((req, _res, next) => {
    const user = req.get(AUTH_HEADER);
    if (user) (req as any).session = { user: { id: user, username: 'apitester' } };
    next();
  });
  const requireAuth = (req: any, res: any, next: any) => {
    if (req.session?.user) return next();
    res.status(401).json({ error: 'Unauthorized' });
  };
  registerRobrunRoutes(app, requireAuth);

  const server = app.listen(0);
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const base = () => `http://127.0.0.1:${port}`;
  const admin = (user = '999999999999999999') => ({ [AUTH_HEADER]: user });

  const get = async (path: string, headers: Record<string, string> = admin()) => {
    const res = await fetch(base() + path, { headers });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* csv/binary */ }
    return { status: res.status, json, text, headers: res.headers };
  };
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = admin()) => {
    const res = await fetch(base() + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: any = null;
    try { json = JSON.parse(text); } catch { /* ignore */ }
    return { status: res.status, json, text };
  };

  try {
    await test('protected routes reject anonymous requests', async () => {
      const res = await get('/api/robrun/state', {});
      assert.equal(res.status, 401);
    });

    await test('GET /api/robrun/state returns settings, sessions and variables', async () => {
      const res = await get('/api/robrun/state');
      assert.equal(res.status, 200);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.state.settings.title, 'HTTP Robrun');
      assert.equal(res.json.state.status, 'ended');
      assert.equal(res.json.state.joinedCount, 1);
      assert.ok(Array.isArray(res.json.sessions));
      assert.equal(res.json.sessions.length, 1);
      assert.ok(Array.isArray(res.json.variables) && res.json.variables.length > 10);
      assert.deepEqual(res.json.buttonStyles, ['Primary', 'Secondary', 'Success', 'Danger']);
    });

    await test('GET /api/robrun/defaults exposes texts, emojis and variables', async () => {
      const res = await get('/api/robrun/defaults');
      assert.equal(res.status, 200);
      assert.ok(res.json.texts.join_success);
      assert.ok(res.json.emojis.title);
    });

    await test('PUT /api/robrun/settings rejects an over-long emoji value', async () => {
      const res = await send('PUT', '/api/robrun/settings', { title_emoji: 'x'.repeat(40) });
      assert.equal(res.status, 400);
      assert.equal(res.json.ok, false);
    });

    await test('PUT /api/robrun/settings rejects out-of-range limits', async () => {
      const res = await send('PUT', '/api/robrun/settings', { max_participants: -5 });
      assert.equal(res.status, 400);
      const longCode = await send('PUT', '/api/robrun/settings', { server_code: 'x'.repeat(101) });
      assert.equal(longCode.status, 400);
    });

    await test('PUT /api/robrun/settings validates image_url', async () => {
      const res = await send('PUT', '/api/robrun/settings', { image_url: 'javascript:alert(1)' });
      assert.equal(res.status, 400);
    });

    await test('PUT /api/robrun/settings saves valid values and survives reload', async () => {
      const res = await send('PUT', '/api/robrun/settings', {
        title: 'HTTP Robrun v2',
        title_emoji: '🎯',
        button_label: 'Enter',
        button_style: 'Success',
        max_participants: 9,
        texts: { members: 'Joined: {joined_count}' },
        emojis: { members: '👥' },
        image_url: 'https://example.com/robrun.png',
      });
      assert.equal(res.status, 200);
      assert.equal(res.json.ok, true);
      assert.equal(res.json.state.settings.title, 'HTTP Robrun v2');
      assert.equal(res.json.state.settings.max_participants, 9);
      assert.equal(res.json.state.settings.image_url, 'https://example.com/robrun.png');
      assert.equal(res.json.state.settings.texts.members, 'Joined: {joined_count}');
      assert.equal(res.json.state.settings.button_style, 'Success');
    });

    await test('GET /api/robrun/participants returns enriched rows for the current session', async () => {
      const res = await get(`/api/robrun/participants?sessionId=${ended.id}`);
      assert.equal(res.status, 200);
      assert.equal(res.json.session.id, ended.id);
      assert.equal(res.json.participants.length, 1);
      assert.equal(res.json.participants[0].user_id, '111111111111111111');
      assert.equal(res.json.participants[0].currently_in_guild, false);
    });

    await test('POST /api/robrun/participants refuses when no session is active', async () => {
      const res = await send('POST', '/api/robrun/participants', { userId: '222222222222222222' });
      assert.equal(res.status, 400);
    });

    await test('GET history + details + CSV export work', async () => {
      const list = await get('/api/robrun/history');
      assert.equal(list.status, 200);
      assert.equal(list.json.sessions.length, 1);
      assert.match(list.json.sessions[0].duration, /^\d+[dhm]/);

      const detail = await get(`/api/robrun/history/${ended.id}`);
      assert.equal(detail.status, 200);
      assert.equal(detail.json.session.id, ended.id);
      assert.equal(detail.json.participants.length, 1);

      const csv = await get(`/api/robrun/history/${ended.id}/export`);
      assert.equal(csv.status, 200);
      assert.match(csv.headers.get('content-type') || '', /text\/csv/);
      assert.match(csv.text, /user_id/);
      assert.match(csv.text, /111111111111111111/);

      const missing = await get('/api/robrun/history/999999');
      assert.equal(missing.status, 404);
    });

    await test('panel refresh without a bot client fails safely (no crash)', async () => {
      const res = await send('POST', '/api/robrun/panel/refresh', {});
      assert.equal(res.status, 400);
      assert.equal(res.json.ok, false);
    });

    await test('server start without a bot client fails safely', async () => {
      const res = await send('POST', '/api/robrun/server/start', {});
      assert.equal(res.status, 400);
      assert.equal(typeof res.json.error, 'string');
    });

    await test('image upload: PNG bytes stored, served and cleared', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9, 9]);
      const upload = await fetch(base() + '/api/robrun/image', {
        method: 'POST',
        headers: { ...admin(), 'Content-Type': 'image/png' },
        body: png,
      });
      assert.equal(upload.status, 200);
      const uploaded = await upload.json();
      assert.equal(uploaded.ok, true);
      assert.equal(uploaded.state.settings.has_image, true);

      const img = await fetch(base() + '/api/robrun/image', { headers: admin() });
      assert.equal(img.status, 200);
      assert.equal(img.headers.get('content-type'), 'image/png');
      const bytes = Buffer.from(await img.arrayBuffer());
      assert.equal(Buffer.compare(bytes, png), 0);

      const bad = await fetch(base() + '/api/robrun/image', {
        method: 'POST',
        headers: { ...admin(), 'Content-Type': 'image/png' },
        body: Buffer.from('this is not an image'),
      });
      assert.equal(bad.status, 400);

      const del = await send('DELETE', '/api/robrun/image');
      assert.equal(del.status, 200);
      assert.equal(del.json.state.settings.has_image, false);
    });

    await test('Info gallery image upload is served and removable', async () => {
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
      const upload = await fetch(base() + '/api/robrun/info-image/page_test', {
        method: 'POST',
        headers: { ...admin(), 'Content-Type': 'image/png' },
        body: png,
      });
      assert.equal(upload.status, 200);
      const img = await fetch(base() + '/api/robrun/info-image/page_test', { headers: admin() });
      assert.equal(img.status, 200);
      assert.equal(img.headers.get('content-type'), 'image/png');
      assert.equal(Buffer.compare(Buffer.from(await img.arrayBuffer()), png), 0);
      const del = await send('DELETE', '/api/robrun/info-image/page_test');
      assert.equal(del.status, 200);
      const gone = await fetch(base() + '/api/robrun/info-image/page_test', { headers: admin() });
      assert.equal(gone.status, 404);
    });

    await test('simulate-expiry requires confirmation and an active session', async () => {
      const noConfirm = await send('POST', '/api/robrun/test/expire', {});
      assert.equal(noConfirm.status, 400);
      const confirm = await send('POST', '/api/robrun/test/expire', { confirm: true });
      assert.equal(confirm.status, 400); // nothing active
    });

    await test('channel endpoints respond safely without a bot client', async () => {
      const check = await get('/api/robrun/channel-check?channelId=123456789012345678');
      assert.equal(check.status, 503);
      const move = await send('POST', '/api/robrun/panel/channel', { channelId: '123456789012345678' });
      assert.equal(move.status, 400);
    });

    await test('feature settings persist through /api/robrun/features', async () => {
      const before = await get('/api/robrun/features');
      assert.equal(before.status, 200);
      assert.equal(before.json.ok, true);
      assert.match(before.json.features.settlement.title, /Settlement/);

      const saved = await send('PUT', '/api/robrun/features', {
        features: {
          info: { nextEmoji: '⏭️' },
          conflict: { title: 'Live Conflict', locations: [{ id: 'x1', name: 'Zone X' }] },
          help: { cooldownSeconds: 30 },
        },
      });
      assert.equal(saved.status, 200);
      assert.equal(saved.json.features.info.nextEmoji, '⏭️');
      assert.equal(saved.json.features.conflict.locations[0].name, 'Zone X');
      assert.equal(saved.json.features.help.cooldownSeconds, 30);

      const after = await get('/api/robrun/features');
      assert.equal(after.json.features.conflict.title, 'Live Conflict');

      // Settlement is per-session: without an active session it must refuse.
      const noSession = await send('PUT', '/api/robrun/settlement', { level: '7', areas: [] });
      assert.equal(noSession.status, 400);
    });

    await test('announcement draft/send guard and request logs work', async () => {
      const created = await send('POST', '/api/robrun/announcements', {
        title: 'ROB RUN news',
        content: 'Settlement updated',
        channelId: '123456789012345678',
      });
      assert.equal(created.status, 200);
      const id = created.json.announcement.id;
      assert.ok(id);

      const list = await get('/api/robrun/announcements');
      assert.ok(list.json.announcements.some((a: any) => a.id === id));

      // No bot client in this harness: activation still succeeds, panel refresh is reported.
      const sendNow = await send('POST', `/api/robrun/announcements/${id}/send`, {});
      assert.equal(sendNow.status, 200);
      assert.equal(sendNow.json.ok, true);
      assert.equal(sendNow.json.panelUpdated, false);

      const del = await send('DELETE', `/api/robrun/announcements/${id}`);
      assert.equal(del.status, 200);

      const clan = await get('/api/robrun/clan-requests');
      assert.equal(clan.status, 200);
      assert.ok(Array.isArray(clan.json.requests));
      const help = await get('/api/robrun/help-requests');
      assert.equal(help.status, 200);
      assert.ok(Array.isArray(help.json.requests));
    });

    await test('GET /api/robrun/live drives auto-refresh: joins, counts and time-based expiry', async () => {
      const anon = await get('/api/robrun/live', {});
      assert.equal(anon.status, 401);

      const liveSession = await robrunDb.createRobrunSession({
        guildId: process.env.GUILD_ID!,
        serverCode: 'LIVE-1',
        startedAt: Date.now() - 60 * 60_000,
      });
      const first = await get('/api/robrun/live');
      assert.equal(first.status, 200);
      assert.equal(first.json.ok, true);
      assert.equal(first.json.session.id, liveSession.id);
      assert.equal(first.json.status, 'active');
      assert.equal(first.json.joinedCount, 0);
      assert.match(first.json.age, /^\d+ Days, \d+ Hours$/);
      assert.match(first.json.remaining, /^\d+ Days, \d+ Hours$/);
      assert.equal(first.headers.get('cache-control'), 'no-store');

      const setSettlement = await send('PUT', '/api/robrun/settlement', {
        level: '3',
        areas: [{ id: 's1', name: 'Alpha', number: 1 }],
      });
      assert.equal(setSettlement.status, 200);
      assert.equal(setSettlement.json.settlement.level, '3');
      assert.equal(setSettlement.json.settlement.areas[0].name, 'Alpha');
      const readSettlement = await get('/api/robrun/settlement');
      assert.equal(readSettlement.json.sessionId, liveSession.id);
      assert.equal(readSettlement.json.settlement.areas[0].number, 1);

      await robrunDb.addRobrunParticipant({
        sessionId: liveSession.id,
        userId: '333333333333333333',
        username: 'livejoin',
        maxParticipants: 9,
      });
      const joined = await get('/api/robrun/live');
      assert.equal(joined.json.joinedCount, 1);
      assert.equal(joined.json.status, 'active');

      // Expiry is derived from expires_at, so the live endpoint flips to
      // Expired the moment the 7-day window ends — no scheduler needed.
      const stale = await robrunDb.createRobrunSession({
        guildId: process.env.GUILD_ID!,
        serverCode: 'LIVE-2',
        startedAt: Date.now() - 8 * 86_400_000,
      });
      const expired = await get('/api/robrun/live');
      assert.equal(expired.json.session.id, stale.id);
      assert.equal(expired.json.status, 'expired');
      assert.equal(expired.json.remaining, '0 Days, 0 Hours');
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\n✅ ${passed} Robrun HTTP tests passed.`);
  try {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    console.log(`   (temp dir left behind: ${tempDir})`);
  }
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ Robrun HTTP tests FAILED:', e);
  process.exit(1);
});
