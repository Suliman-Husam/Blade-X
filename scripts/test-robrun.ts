// ============================================================
// Robrun Manager — integration tests (isolated local libSQL file)
// Run with: npm run test:robrun
// ============================================================
// SAFETY: this test never touches the production Turso database.
// It points TURSO_DATABASE_URL at a temporary local `file:` database
// before importing any project module, so initDatabase() creates its
// schema there instead.
// ============================================================
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const tempDir = mkdtempSync(join(tmpdir(), 'bladex-robrun-test-'));
const dbFile = join(tempDir, 'robrun-test.db').replace(/\\/g, '/');
process.env.TURSO_DATABASE_URL = `file:${dbFile}`;
process.env.TURSO_AUTH_TOKEN = 'local-test-token';

const { initDatabase } = await import('../src/database.js');
const robrunDb = await import('../src/robrun/database.js');
const featureDb = await import('../src/robrun/featuresDatabase.js');
const panel = await import('../src/robrun/panel.js');
const manager = await import('../src/robrun/manager.js');
const autoJoin = await import('../src/robrun/autoJoin.js');
const featureInteractions = await import('../src/robrun/featuresInteractions.js');
const robrunInteractions = await import('../src/robrun/interactions.js');
const types = await import('../src/robrun/types.js');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

let passed = 0;
function test(name: string, fn: () => Promise<void> | void): Promise<void> {
  return Promise.resolve(fn()).then(() => {
    passed++;
    console.log(`  ✅ ${name}`);
  });
}

function cleanup(): void {
  // libSQL may keep the file handle open on Windows; deletion is best-effort.
  try {
    rmSync(tempDir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    console.log(`   (temp dir left behind: ${tempDir})`);
  }
}

/** Minimal Discord double: one text channel with fetch/send/edit messages. */
function makeFakeDiscord(channelId: string) {
  const messages = new Map<string, any>();
  let nextId = 900000000000000001n;
  const channel: any = {
    id: channelId,
    name: 'robrun-panel',
    isTextBased: () => true,
    isDMBased: () => false,
    permissionsFor: () => ({ has: () => true }),
    messages: {
      fetch: async (id: string) => {
        const msg = messages.get(id);
        if (!msg) throw new Error('Unknown Message');
        return msg;
      },
    },
    send: async (payload: any) => {
      const id = String(nextId++);
      const msg: any = { id, payload, edit: async (next: any) => { msg.payload = next; } };
      messages.set(id, msg);
      return msg;
    },
  };
  const guild: any = {
    name: 'Test Guild',
    emojis: { cache: new Map() },
    channels: { cache: new Map([[channelId, channel]]) },
    members: { me: { id: '999999999999999999' }, cache: new Map() },
  };
  const client: any = {
    guilds: { cache: new Map([[process.env.GUILD_ID!, guild]]) },
    isReady: () => true,
  };
  return { client, channel, messages };
}

function panelJson(message: any): string {
  const components = message?.payload?.components ?? [];
  return JSON.stringify(components.map((c: any) => (typeof c.toJSON === 'function' ? c.toJSON() : c)));
}

async function main(): Promise<void> {
  console.log('🧪 Robrun Manager — isolated database + panel tests');
  console.log(`   DB: ${dbFile}`);

  await initDatabase();
  await robrunDb.initRobrunDatabase();
  await featureDb.initRobrunFeatureDatabase();

  await test('idempotent init: running the migration twice is safe', async () => {
    await robrunDb.initRobrunDatabase();
    await featureDb.initRobrunFeatureDatabase();
  });

  await test('default settings are seeded and merge with defaults', async () => {
    const s = await robrunDb.getRobrunSettings();
    assert.equal(s.title, 'Robrun');
    assert.equal(s.max_participants, 0);
    assert.equal(s.has_image, false);
    assert.equal(s.texts.code, types.DEFAULT_TEXTS.code);
    assert.equal(s.emojis.title, types.DEFAULT_EMOJIS.title);
  });

  await test('settings patch persists text, emoji, button and limit changes', async () => {
    const s = await robrunDb.saveRobrunSettings({
      title: 'Blade Robrun',
      title_emoji: '<:rb:123456789012345678>',
      description: 'Test description {server_code}',
      footer_text: '-# Test Footer',
      button_label: 'Join Now',
      button_emoji: '🎮',
      button_style: 'Success',
      button_inactive_label: 'Closed',
      button_inactive_emoji: '🔒',
      server_code: 'TEST-777',
      max_participants: 2,
      texts: { members: 'Members: {joined_count}', status_active: 'مفتوح' },
      emojis: { members: '👥', time: '⏳' },
    });
    assert.equal(s.title, 'Blade Robrun');
    assert.equal(s.button_style, 'Success');
    assert.equal(s.server_code, 'TEST-777');
    assert.equal(s.max_participants, 2);
    assert.equal(s.texts.members, 'Members: {joined_count}');
    assert.equal(s.texts.status_active, 'مفتوح');
    assert.equal(s.emojis.members, '👥');
    // untouched defaults survive the merge
    assert.equal(s.texts.age, types.DEFAULT_TEXTS.age);
  });

  await test('image bytes round-trip through Turso BLOB and clear cleanly', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    await robrunDb.setRobrunImage(png, 'image/png');
    const loaded = await robrunDb.getRobrunImage();
    assert.equal(loaded.mime, 'image/png');
    assert.ok(loaded.data && Buffer.compare(loaded.data, png) === 0);
    const withImage = await robrunDb.getRobrunSettings();
    assert.equal(withImage.has_image, true);
    assert.equal(withImage.image_url, null);
    await robrunDb.setRobrunImage(null, null);
    assert.equal((await robrunDb.getRobrunSettings()).has_image, false);
  });

  const startedAt = Date.UTC(2026, 0, 1, 0, 0, 0);
  let sessionId = 0;

  await test('session start stores started_at and expires_at exactly 168h later', async () => {
    const s = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'TEST-777',
      startedAt,
      createdBy: 'tester',
      panelChannelId: '123456789012345678',
    });
    sessionId = s.id;
    assert.equal(s.started_at, startedAt);
    assert.equal(s.expires_at, startedAt + 7 * DAY);
    assert.equal(s.expires_at - s.started_at, 168 * HOUR);
    assert.equal(s.status, 'active');
    const active = await robrunDb.getActiveRobrunSession();
    assert.equal(active?.id, s.id);
  });

  await test('participants: unique per session, capacity enforced, count from DB', async () => {
    const base = { sessionId, maxParticipants: 2 };
    assert.equal(await robrunDb.addRobrunParticipant({ ...base, userId: '111111111111111111', username: 'a' }), 'added');
    assert.equal(await robrunDb.addRobrunParticipant({ ...base, userId: '111111111111111111', username: 'a' }), 'duplicate');
    assert.equal(await robrunDb.addRobrunParticipant({ ...base, userId: '222222222222222222', username: 'b' }), 'added');
    assert.equal(await robrunDb.addRobrunParticipant({ ...base, userId: '333333333333333333', username: 'c' }), 'full');
    assert.equal(await robrunDb.countRobrunParticipants(sessionId), 2);
    const list = await robrunDb.listRobrunParticipants(sessionId);
    assert.deepEqual(list.map((p) => p.username), ['a', 'b']);
  });

  await test('participant removal only affects the given session', async () => {
    assert.equal(await robrunDb.removeRobrunParticipant(sessionId, '222222222222222222'), true);
    assert.equal(await robrunDb.removeRobrunParticipant(sessionId, '222222222222222222'), false);
    assert.equal(await robrunDb.countRobrunParticipants(sessionId), 1);
  });

  await test('expiry reconciliation flips active sessions to expired from DB state', async () => {
    await robrunDb.forceExpireRobrunSession(sessionId, Date.now() - 1000);
    const flipped = await robrunDb.expireDueRobrunSessions();
    assert.equal(flipped, 1);
    const s = await robrunDb.getRobrunSession(sessionId);
    assert.equal(s?.status, 'expired');
    assert.equal(s?.ended_at, s?.expires_at);
    assert.equal(await robrunDb.expireDueRobrunSessions(), 0);
    assert.equal(await robrunDb.getActiveRobrunSession(), undefined);
  });

  await test('end + history keep full session snapshots', async () => {
    const second = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'SECOND',
      startedAt: startedAt + 8 * DAY,
    });
    await robrunDb.endRobrunSession(second.id, 'ended', 'manual:tester');
    const details = await robrunDb.getRobrunSessionDetails(second.id);
    assert.equal(details?.session.status, 'ended');
    assert.equal(details?.session.end_reason, 'manual:tester');
    assert.ok(details?.session.ended_at);

    const history = await robrunDb.listRobrunSessions(process.env.GUILD_ID!, 100);
    assert.equal(history.length, 2);
    assert.equal(history[0].id, second.id); // newest first
    const duration = panel.formatSessionDuration(details!.session);
    assert.match(duration, /^\d+[dhm]/);
  });

  await test('database reuses one panel message id per session', async () => {
    const latest = await robrunDb.getLatestRobrunSession();
    assert.ok(latest);
    await robrunDb.updateRobrunSessionPanel(latest!.id, '123456789012345678', '111111111111111111');
    await robrunDb.setRobrunPanelMessageId('111111111111111111');
    await robrunDb.updateRobrunSessionPanel(latest!.id, '123456789012345678', '999999999999999999');
    const after = await robrunDb.getRobrunSession(latest!.id);
    assert.equal(after?.panel_message_id, '999999999999999999');
    assert.equal((await robrunDb.getRobrunSettings()).panel_message_id, '111111111111111111');
  });

  await test('join messages render variables instead of literal {joined_count}', async () => {
    const active = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'JOIN-1',
      startedAt: Date.now(),
    });
    const fakeClient = {
      guilds: {
        cache: new Map([[process.env.GUILD_ID!, {
          name: 'Test Guild',
          emojis: { cache: new Map() },
        }]]),
      },
    } as any;

    const first = await manager.joinRobrunSession(fakeClient, {
      userId: '444444444444444444',
      username: 'joiner',
      displayName: 'Joiner',
    });
    assert.equal(first.outcome, 'added');
    assert.equal(first.joinedCount, 1);
    assert.doesNotMatch(first.message, /\{joined_count\}/);
    assert.match(first.message, /Members Joined:\*\* 1/);

    const again = await manager.joinRobrunSession(fakeClient, {
      userId: '444444444444444444',
      username: 'joiner',
    });
    assert.equal(again.outcome, 'duplicate');
    assert.doesNotMatch(again.message, /\{\w+\}/);

    await robrunDb.endRobrunSession(active.id, 'ended', 'test_cleanup');
  });

  await test('Join confirmation does not treat the ephemeral message as the panel', async () => {
    const active = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'JOIN-CONFIRM',
      startedAt: Date.now(),
    });
    await robrunDb.updateRobrunSessionPanel(active.id, '123456789012345678', '111111111111111111');

    const handlers = new Map<string, Function>();
    const client: any = {
      on: (event: string, handler: Function) => { handlers.set(event, handler); return client; },
      once: () => client,
      isReady: () => false,
      guilds: {
        cache: new Map([
          [process.env.GUILD_ID!, {
            name: 'Test Guild',
            emojis: { cache: new Map() },
            members: { cache: new Map() },
            channels: { cache: new Map() },
          }],
        ]),
      },
      user: { id: '999999999999999999' },
    };
    robrunInteractions.registerRobrun(client);
    const handler = handlers.get('interactionCreate');
    assert.ok(handler);

    const replies: any[] = [];
    const interaction: any = {
      customId: `robrun:join:confirm:${active.id}`,
      user: { id: '121212121212121212', username: 'confirming', bot: false, displayAvatarURL: () => '' },
      member: { displayName: 'Confirming' },
      guildId: process.env.GUILD_ID!,
      // This is the ephemeral confirmation message id, not the panel id.
      message: { id: '222222222222222222' },
      isButton: () => true,
      isRepliable: () => true,
      replied: false,
      deferred: false,
      deferReply: async () => { interaction.deferred = true; },
      editReply: async (p: any) => { replies.push(p); },
      reply: async (p: any) => { replies.push(p); },
    };
    await handler(interaction);
    assert.equal(await robrunDb.countRobrunParticipants(active.id), 1);
    assert.match(JSON.stringify(replies), /تم تسجيلك|Members Joined/);
    assert.doesNotMatch(JSON.stringify(replies), /لا يوجد سيرفر/);
    await robrunDb.endRobrunSession(active.id, 'ended', 'test_cleanup');
  });

  await test('renderTemplate removes unknown/null variables, keeps known ones', () => {
    const out = panel.renderTemplate('Hi {name} {missing} {empty}', { name: 'Blade', empty: null });
    assert.equal(out, 'Hi Blade');
    assert.equal(panel.renderTemplate('{a}-{b}', { a: 1, b: 2 }), '1-2');
  });

  await test('time maths: 7-day window renders age/remaining as days + hours', () => {
    const t = panel.formatAgeAndRemaining(3.5 * DAY, 3.5 * DAY);
    assert.equal(t.age, '3 Days, 12 Hours');
    assert.equal(t.remaining, '3 Days, 12 Hours');
    assert.equal(t.ageDays, 3);
    assert.equal(t.remainingHours, 12);
  });

  await test('effective status: time-based expiry does not need a scheduler', () => {
    const active = { id: 1, guild_id: 'g', server_code: 'x', status: 'active' as const, started_at: 0, expires_at: 100, ended_at: null, end_reason: null, panel_channel_id: null, panel_message_id: null, created_by: null, created_at: 0 };
    assert.equal(panel.getEffectiveStatus(active, 99), 'active');
    assert.equal(panel.getEffectiveStatus(active, 100), 'expired');
    assert.equal(panel.getEffectiveStatus({ ...active, status: 'ended' }, 50), 'ended');
    assert.equal(panel.getEffectiveStatus(null, 50), 'unavailable');
  });

  await test('inactive panel contains only the no-server line', async () => {
    const settings = await robrunDb.getRobrunSettings();
    const fake = makeFakeDiscord('123456789012345678');
    const now = Date.now();
    const base = {
      id: 99, guild_id: process.env.GUILD_ID!, server_code: 'INACTIVE',
      status: 'active' as const, started_at: now - DAY, expires_at: now + DAY,
      ended_at: null, end_reason: null, panel_channel_id: null,
      panel_message_id: null, created_by: null, created_at: now,
    };
    const variants = [
      null,
      { ...base, status: 'expired' as const, expires_at: now - 1, ended_at: now - 1 },
      { ...base, status: 'ended' as const, ended_at: now },
    ];
    for (const session of variants) {
      const view = panel.buildRobrunPanelPayload({
        client: fake.client, settings, session, joinedCount: 5,
        image: { data: null, mime: null },
      });
      const json = JSON.stringify(view.container.toJSON());
      assert.match(json, /Currently no server/);
      assert.doesNotMatch(json, /Members Joined|Members:|Server Age|Remaining|Server Code|Settlement|Join Now|robrun:(join|info|help|clan)/);
      assert.equal(view.files.length, 0);
      assert.equal(view.isActive, false);
    }
  });

  await test('active panel keeps title, image slot, counters, status and Join button', async () => {
    const settings = await robrunDb.getRobrunSettings();
    const fake = makeFakeDiscord('123456789012345678');
    const now = Date.now();
    const session = {
      id: 100, guild_id: process.env.GUILD_ID!, server_code: 'ACTIVE-1',
      status: 'active' as const, started_at: now, expires_at: now + 7 * DAY,
      ended_at: null, end_reason: null, panel_channel_id: null,
      panel_message_id: null, created_by: null, created_at: now,
    };
    const view = panel.buildRobrunPanelPayload({
      client: fake.client, settings, session, joinedCount: 3,
      image: { data: null, mime: null },
    });
    const json = JSON.stringify(view.container.toJSON());
    assert.match(json, /Blade Robrun/);
    assert.match(json, /Members: 3/);
    assert.match(json, /Server Age/);
    assert.match(json, /Remaining/);
    assert.match(json, /مفتوح/);
    assert.match(json, /Settlement/);
    assert.match(json, /robrun:join/);
    assert.match(json, /robrun:info/);
    assert.match(json, /robrun:help/);
    assert.match(json, /robrun:clan/);
    assert.equal(view.isActive, true);
  });

  await test('panel renders settlement, active announcement and conflict together', async () => {
    const settings = await robrunDb.getRobrunSettings();
    await featureDb.saveRobrunFeatures({
      conflict: {
        enabled: true,
        title: 'War Zone',
        emoji: '⚔️',
        time: 1_800_000_000_000,
        income: 1234,
        currency: 'coins',
        leaderMessage: 'Hold the line',
        locations: [{ id: 'loc1', name: 'North Gate' }],
        selectedLocationId: 'loc1',
      },
    });
    const features = await featureDb.getRobrunFeatures();
    const now = Date.now();
    const fake = makeFakeDiscord('123456789012345678');
    const view = panel.buildRobrunPanelPayload({
      client: fake.client,
      settings,
      features,
      joinedCount: 2,
      image: { data: null, mime: null },
      settlement: { level: '2', areas: [{ name: 'Alpha', number: 1 }] },
      announcement: { title: 'ROB RUN News', content: 'Settlement updated', emoji: '📣' },
      session: {
        id: 101, guild_id: process.env.GUILD_ID!, server_code: 'X',
        status: 'active' as const, started_at: now, expires_at: now + 7 * DAY,
        duration_ms: 7 * DAY, ended_at: null, end_reason: null,
        panel_channel_id: null, panel_message_id: null, created_by: null, created_at: now,
      },
    });
    const json = JSON.stringify(view.container.toJSON());
    assert.match(json, /Settlement/);
    assert.match(json, /Alpha/);
    assert.match(json, /ROB RUN News/);
    assert.match(json, /Settlement updated/);
    assert.match(json, /War Zone/);
    assert.match(json, /North Gate/);
    assert.match(json, /Hold the line/);
    assert.match(json, /1,234 coins/);
  });

  await test('one panel message survives start/end/restart/expiry and is recreated once if deleted', async () => {
    const channelId = '123456789012345678';
    const fake = makeFakeDiscord(channelId);
    await robrunDb.saveRobrunSettings({ channel_id: channelId, panel_message_id: null });

    const first = await manager.refreshRobrunPanel(fake.client);
    assert.equal(first.ok, true, first.error);
    assert.equal(fake.messages.size, 1);
    const firstId = [...fake.messages.keys()][0];
    assert.match(panelJson(fake.messages.get(firstId)), /Currently no server/);

    const started = await manager.startRobrunServer(fake.client, 'tester');
    assert.equal(started.ok, true, started.error);
    assert.equal(fake.messages.size, 1);
    assert.deepEqual([...fake.messages.keys()], [firstId]);
    assert.match(panelJson(fake.messages.get(firstId)), /Members:/);
    assert.match(panelJson(fake.messages.get(firstId)), /robrun:join/);

    const ended = await manager.endRobrunServer(fake.client, 'manual', 'tester');
    assert.equal(ended.ok, true, ended.error);
    assert.equal(fake.messages.size, 1);
    assert.deepEqual([...fake.messages.keys()], [firstId]);
    assert.match(panelJson(fake.messages.get(firstId)), /Currently no server/);
    assert.doesNotMatch(panelJson(fake.messages.get(firstId)), /Members:|Server Age|Remaining|robrun:join/);

    const restarted = await manager.restartRobrunServer(fake.client, 'tester');
    assert.equal(restarted.ok, true, restarted.error);
    assert.equal(fake.messages.size, 1);
    assert.deepEqual([...fake.messages.keys()], [firstId]);
    assert.match(panelJson(fake.messages.get(firstId)), /robrun:join/);

    // Bot restart: the maintenance sweep restores and updates the same message.
    await manager.runRobrunMaintenance(fake.client, true);
    assert.equal(fake.messages.size, 1);
    assert.deepEqual([...fake.messages.keys()], [firstId]);

    const active = await robrunDb.getActiveRobrunSession();
    assert.ok(active);
    await robrunDb.forceExpireRobrunSession(active!.id, Date.now() - 1_000);
    const expired = await manager.refreshRobrunPanel(fake.client);
    assert.equal(expired.ok, true, expired.error);
    assert.equal(fake.messages.size, 1);
    assert.match(panelJson(fake.messages.get(firstId)), /Currently no server/);

    // Concurrent refreshes must never create a second panel.
    await Promise.all([manager.refreshRobrunPanel(fake.client), manager.refreshRobrunPanel(fake.client)]);
    assert.equal(fake.messages.size, 1);

    // Manual deletion: exactly one replacement, with the new id persisted.
    fake.messages.delete(firstId);
    const recreated = await manager.refreshRobrunPanel(fake.client);
    assert.equal(recreated.ok, true, recreated.error);
    assert.equal(fake.messages.size, 1);
    const secondId = [...fake.messages.keys()][0];
    assert.notEqual(secondId, firstId);
    assert.equal((await robrunDb.getRobrunSettings()).panel_message_id, secondId);

    // Custom age: started_at shifts back, expires_at stays started_at + duration.
    const aged = await manager.startRobrunServer(fake.client, 'tester', 7 * DAY, 3 * DAY);
    assert.equal(aged.ok, true, aged.error);
    const agedSession = aged.data!.session;
    assert.equal(agedSession.duration_ms, 7 * DAY);
    assert.ok(Math.abs((Date.now() - agedSession.started_at) - 3 * DAY) < 10_000);
    assert.ok(Math.abs((agedSession.expires_at - Date.now()) - 4 * DAY) < 10_000);
    assert.equal(fake.messages.size, 1);
    await manager.endRobrunServer(fake.client, 'manual', 'tester');
  });

  await test('feature config persists, merges and sanitizes values', async () => {
    const saved = await featureDb.saveRobrunFeatures({
      info: {
        pages: [
          { id: 'p1', title: 'Page One', description: 'First', imageUrl: 'https://example.com/1.png' },
          { id: 'p2', title: 'Page Two', description: 'Second' },
          { id: 'p1', title: 'duplicate', description: 'ignored' },
        ],
        nextEmoji: '⏭️',
      },
      conflict: {
        locations: [{ id: 'l1', name: 'North Gate' }, { id: 'l1', name: 'duplicate' }],
        time: 1_800_000_000_000,
      },
      autoJoin: {
        enabled: true,
        voiceChannelIds: ['123456789012345678', 'not-an-id'],
      },
      help: { cooldownSeconds: 999999 },
    });
    assert.deepEqual(saved.info.pages.map((p) => p.title), ['Page One', 'Page Two']);
    assert.equal(saved.info.nextEmoji, '⏭️');
    assert.deepEqual(saved.conflict.locations.map((l) => l.name), ['North Gate']);
    assert.equal(saved.conflict.time, 1_800_000_000_000);
    assert.deepEqual(saved.autoJoin.voiceChannelIds, ['123456789012345678']);
    assert.equal(saved.help.cooldownSeconds, 86_400);
    const reloaded = await featureDb.getRobrunFeatures();
    assert.equal(reloaded.info.pages.length, 2);
    assert.equal(reloaded.autoJoin.enabled, true);
  });

  await test('Info gallery images are stored per page and removable', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 5, 6, 7]);
    await featureDb.setInfoImage('p1', png, 'image/png');
    const loaded = await featureDb.getInfoImage('p1');
    assert.equal(loaded.mime, 'image/png');
    assert.ok(loaded.data && Buffer.compare(loaded.data, png) === 0);
    assert.ok((await featureDb.listInfoImagePages()).includes('p1'));
    await featureDb.setInfoImage('p1', null, null);
    assert.equal((await featureDb.getInfoImage('p1')).data, null);
  });

  await test('Info gallery navigates 10 pages in place and enforces bounds', async () => {
    const pages = Array.from({ length: 10 }, (_, i) => ({
      id: `p${i + 1}`,
      imageUrl: i === 0 ? 'https://example.com/info-1.png' : '',
      title: `Info ${i + 1}`,
      description: `Desc ${i + 1}`,
      emoji: '',
    }));
    await featureDb.saveRobrunFeatures({ info: { enabled: true, pages, prevEmoji: '◀️', nextEmoji: '▶️' } });
    const client: any = {
      guilds: { cache: new Map([[process.env.GUILD_ID!, { emojis: { cache: new Map() } }]]) },
    };
    let payload: any = null;
    const interaction: any = {
      isButton: () => true,
      isStringSelectMenu: () => false,
      isModalSubmit: () => false,
      user: { id: '111111111111111111', username: 'viewer' },
      customId: 'robrun:info',
      replied: false,
      deferred: false,
      isRepliable: () => true,
      reply: async (p: any) => { payload = p; },
      update: async (p: any) => { payload = p; },
    };
    const render = () => JSON.stringify((payload?.components || []).map((c: any) => (typeof c.toJSON === 'function' ? c.toJSON() : c)));

    assert.equal(await featureInteractions.handleRobrunFeatureInteraction(interaction, client), true);
    assert.match(render(), /Info 1/);
    assert.match(render(), /Desc 1/);
    // Title/text must come before the image.
    assert.ok(render().indexOf('Info 1') < render().indexOf('https://example.com/info-1.png'));

    interaction.customId = 'robrun:info:111111111111111111:0:next';
    await featureInteractions.handleRobrunFeatureInteraction(interaction, client);
    assert.match(render(), /Info 2/);
    assert.match(render(), /Desc 2/);

    interaction.customId = 'robrun:info:111111111111111111:9:next';
    await featureInteractions.handleRobrunFeatureInteraction(interaction, client);
    assert.match(render(), /Info 10/);
    assert.match(render(), /"disabled":true/);

    payload = null;
    interaction.customId = 'robrun:info:222222222222222222:0:next';
    await featureInteractions.handleRobrunFeatureInteraction(interaction, client);
    assert.match(JSON.stringify(payload), /ليس لك/, 'another member cannot drive the gallery');
  });

  await test('Emergency Help is restricted to registered players', async () => {
    const session = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'HELP-GUARD',
      startedAt: Date.now(),
    });
    await robrunDb.addRobrunParticipant({
      sessionId: session.id,
      userId: '111111111111111111',
      username: 'player',
      maxParticipants: 0,
    });
    const client: any = { guilds: { cache: new Map([[process.env.GUILD_ID!, { emojis: { cache: new Map() } }]]) } };
    const makeInteraction = (userId: string) => {
      const replies: any[] = [];
      return {
        replies,
        interaction: {
          customId: 'robrun:help',
          user: { id: userId, username: `user-${userId}` },
          isButton: () => true,
          isStringSelectMenu: () => false,
          isModalSubmit: () => false,
          isRepliable: () => true,
          replied: false,
          deferred: false,
          reply: async (p: any) => { replies.push(p); },
        } as any,
      };
    };

    const outsider = makeInteraction('222222222222222222');
    await featureInteractions.handleRobrunFeatureInteraction(outsider.interaction, client);
    assert.match(JSON.stringify(outsider.replies), /فقط استخدام Emergency Help/);

    const player = makeInteraction('111111111111111111');
    await featureInteractions.handleRobrunFeatureInteraction(player.interaction, client);
    assert.match(JSON.stringify(player.replies), /robrun:help:select/);
    await robrunDb.endRobrunSession(session.id, 'ended', 'test_cleanup');
  });

  await test('voice verification invites are unique per session and member', async () => {
    const first = await featureDb.createVoiceInvite(900010, '111111111111111111');
    assert.equal(first.created, true);
    const duplicate = await featureDb.createVoiceInvite(900010, '111111111111111111');
    assert.equal(duplicate.created, false);
    assert.equal(duplicate.invite.id, first.invite.id);
    assert.equal(await featureDb.setVoiceInviteStatus(first.invite.id, 'accepted', '999999999999999999'), true);
    assert.equal(await featureDb.setVoiceInviteStatus(first.invite.id, 'declined'), false);
    assert.equal((await featureDb.getVoiceInvite(first.invite.id))?.status, 'accepted');
  });

  await test('voice entry sends a consent DM and registers only after Yes', async () => {
    const voiceId = '555555555555555555';
    const roleId = '666666666666666666';
    const userId = '777777777777777777';
    await featureDb.saveRobrunFeatures({ autoJoin: { enabled: true, voiceChannelIds: [voiceId], roleId } });
    const session = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'CONSENT-1',
      startedAt: Date.now(),
    });

    const sent: any[] = [];
    const roleCache = new Map<string, any>();
    const member: any = {
      id: userId,
      user: { id: userId, username: 'voiceuser', bot: false, displayAvatarURL: () => '' },
      displayName: 'Voice User',
      roles: {
        cache: roleCache,
        add: async (id: string) => { roleCache.set(id, { id }); },
        remove: async (id: string) => { roleCache.delete(id); },
      },
    };
    const guild: any = {
      members: { cache: new Map([[userId, member]]), fetch: async () => member },
      channels: { cache: new Map([[voiceId, { id: voiceId, type: 2 }]]) },
      emojis: { cache: new Map() },
    };
    const client: any = {
      user: { id: '888888888888888888' },
      guilds: { cache: new Map([[process.env.GUILD_ID!, guild]]) },
      users: { fetch: async () => ({ send: async (payload: any) => { sent.push(payload); return { id: '999999999999999999' }; } }) },
    };

    await autoJoin.handleRobrunVoiceState(
      client,
      { id: userId, channelId: null } as any,
      { id: userId, channelId: voiceId } as any,
    );
    assert.equal(await robrunDb.countRobrunParticipants(session.id), 0, 'must not auto-register');
    assert.equal(sent.length, 1, 'must send one verification DM');
    const invite = (await featureDb.listVoiceInvites(10)).find((v) => v.session_id === session.id && v.user_id === userId);
    assert.ok(invite);
    assert.equal(invite!.status, 'pending');

    const otherUpdates: any[] = [];
    await autoJoin.handleVoiceInviteButton(
      { user: { id: '999999999999999999', username: 'other' }, member: null, update: async (p: any) => otherUpdates.push(p), reply: async (p: any) => otherUpdates.push(p) } as any,
      client,
      'yes',
      invite!.id,
    );
    assert.equal(await robrunDb.countRobrunParticipants(session.id), 0, 'another user cannot confirm');
    assert.equal((await featureDb.getVoiceInvite(invite!.id))?.status, 'pending');

    const updates: any[] = [];
    await autoJoin.handleVoiceInviteButton(
      {
        user: { id: userId, username: 'voiceuser', displayAvatarURL: () => '' },
        member,
        deferUpdate: async () => undefined,
        editReply: async (p: any) => updates.push(p),
        update: async (p: any) => updates.push(p),
        reply: async (p: any) => updates.push(p),
      } as any,
      client,
      'yes',
      invite!.id,
    );
    assert.equal(await robrunDb.countRobrunParticipants(session.id), 1);
    assert.equal((await featureDb.getVoiceInvite(invite!.id))?.status, 'accepted');
    assert.equal(roleCache.has(roleId), true);
    assert.ok(updates.length > 0);
    await robrunDb.endRobrunSession(session.id, 'ended', 'test_cleanup');
  });

  await test('dashboard participant add grants the configured auto role safely', async () => {
    const roleId = '888888888888888888';
    const userA = '111111111111111111';
    const userB = '222222222222222222';
    await featureDb.saveRobrunFeatures({ autoJoin: { enabled: true, roleId } });
    const session = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'DASH-ROLE',
      startedAt: Date.now(),
    });

    const roleCacheA = new Map<string, any>();
    const roleCacheB = new Map<string, any>([[roleId, { id: roleId }]]); // pre-existing
    const member = (id: string, roleCache: Map<string, any>) => ({
      id,
      user: { username: `user${id.slice(-1)}`, bot: false, displayAvatarURL: () => '' },
      displayName: `User ${id.slice(-1)}`,
      roles: {
        cache: roleCache,
        add: async (rid: string) => { roleCache.set(rid, { id: rid }); },
        remove: async (rid: string) => { roleCache.delete(rid); },
      },
    } as any);
    const memberA = member(userA, roleCacheA);
    const memberB = member(userB, roleCacheB);
    const guild: any = {
      members: {
        cache: new Map([[userA, memberA], [userB, memberB]]),
        fetch: async (id: string) => (id === userA ? memberA : memberB),
      },
      channels: { cache: new Map() },
      emojis: { cache: new Map() },
    };
    const client: any = { guilds: { cache: new Map([[process.env.GUILD_ID!, guild]]) } };

    const addA = await manager.addParticipantFromDashboard(client, userA, 'tester');
    assert.equal(addA.ok, true, addA.error);
    assert.equal(roleCacheA.has(roleId), true, 'new participant receives the role');
    const grants = await featureDb.listAutoJoinGrants(session.id);
    assert.deepEqual(grants.map((g) => g.user_id), [userA]);

    const addB = await manager.addParticipantFromDashboard(client, userB, 'tester');
    assert.equal(addB.ok, true, addB.error);
    assert.equal(roleCacheB.has(roleId), true);
    assert.equal((await featureDb.listAutoJoinGrants(session.id)).some((g) => g.user_id === userB), false, 'pre-existing role is not tracked');

    // Removing a participant revokes only the system-granted role.
    const removeA = await manager.removeParticipantFromDashboard(client, userA);
    assert.equal(removeA.ok, true, removeA.error);
    assert.equal(roleCacheA.has(roleId), false, 'granted role is removed with the participant');
    assert.equal((await featureDb.listAutoJoinGrants(session.id)).some((g) => g.user_id === userA), false);

    const removeB = await manager.removeParticipantFromDashboard(client, userB);
    assert.equal(removeB.ok, true, removeB.error);
    assert.equal(roleCacheB.has(roleId), true, 'pre-existing role survives participant removal');
    await robrunDb.endRobrunSession(session.id, 'ended', 'test_cleanup');
  });

  await test('per-session settlement is stored, cleared and archived', async () => {
    await featureDb.ensureSessionSettlement(900020);
    const saved = await featureDb.saveSessionSettlement(900020, '5', [
      { id: 'z1', name: 'Zone 1', number: 1 },
      { id: 'z2', name: 'Zone 2', number: 2 },
    ]);
    assert.equal(saved.level, '5');
    assert.equal(saved.areas.length, 2);
    await featureDb.clearSessionSettlement(900020);
    const cleared = await featureDb.getSessionSettlement(900020);
    assert.ok(cleared?.cleared_at);
    // Archived, not destroyed.
    assert.equal(cleared?.areas.length, 2);
    assert.equal(cleared?.level, '5');
  });

  await test('auto-join grants only track roles granted by the system', async () => {
    const sessionId = 900001;
    assert.equal(await featureDb.addAutoJoinGrant({ sessionId, userId: '111111111111111111', roleId: '222222222222222222' }), true);
    assert.equal(await featureDb.addAutoJoinGrant({ sessionId, userId: '111111111111111111', roleId: '222222222222222222' }), false);
    const grants = await featureDb.listAutoJoinGrants(sessionId);
    assert.equal(grants.length, 1);
    await featureDb.deleteAutoJoinGrant(sessionId, '111111111111111111', '222222222222222222');
    assert.equal((await featureDb.listAutoJoinGrants(sessionId)).length, 0);
  });

  await test('session end removes only roles granted by auto-join', async () => {
    const sessionId = 900005;
    const grantedRole = '333333333333333333';
    const preExistingRole = '444444444444444444';
    const removed: string[] = [];
    const roleCache = new Map<string, any>([
      [grantedRole, { id: grantedRole }],
      [preExistingRole, { id: preExistingRole }],
    ]);
    const member: any = {
      roles: {
        cache: roleCache,
        remove: async (id: string) => { removed.push(id); roleCache.delete(id); },
      },
    };
    const guild: any = { members: { cache: new Map([['111111111111111111', member]]), fetch: async () => member } };
    const client: any = { guilds: { cache: new Map([[process.env.GUILD_ID!, guild]]) } };

    await featureDb.addAutoJoinGrant({ sessionId, userId: '111111111111111111', roleId: grantedRole });
    await autoJoin.releaseAutoJoinRoles(client, sessionId);
    assert.deepEqual(removed, [grantedRole]);
    assert.equal(roleCache.has(preExistingRole), true);
    assert.equal((await featureDb.listAutoJoinGrants(sessionId)).length, 0);
  });

  await test('session text/forum channels are stored once and locked once', async () => {
    const sessionId = 900002;
    await featureDb.upsertSessionChannels({ sessionId, textChannelId: '111111111111111111', forumChannelId: '222222222222222222', forumThreadId: '333333333333333333' });
    await featureDb.upsertSessionChannels({ sessionId, textChannelId: '111111111111111111' });
    const row = await featureDb.getSessionChannels(sessionId);
    assert.equal(row?.text_channel_id, '111111111111111111');
    assert.equal(row?.forum_thread_id, '333333333333333333');
    assert.equal(row?.locked_at, null);
    await featureDb.markSessionChannelsLocked(sessionId);
    assert.ok((await featureDb.getSessionChannels(sessionId))?.locked_at);
  });

  await test('clan request confirmation is atomic and recorded once', async () => {
    const created = await featureDb.createClanRequest({
      sessionId: 900003,
      discordId: '111111111111111111',
      username: 'clanner',
      gamePlayerId: 'PLAYER-FEATURE-1',
    });
    assert.equal(created.duplicate, false);
    assert.ok(created.request);
    const duplicate = await featureDb.createClanRequest({
      sessionId: 900003,
      discordId: '111111111111111111',
      gamePlayerId: 'PLAYER-FEATURE-1',
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(await featureDb.markClanRequestInvited(created.request!.id, 'admin (1)'), true);
    assert.equal(await featureDb.markClanRequestInvited(created.request!.id, 'admin2 (2)'), false);
    const after = await featureDb.getClanRequest(created.request!.id);
    assert.equal(after?.status, 'invited');
    assert.equal(after?.reviewed_by, 'admin (1)');
  });

  await test('help requests keep history and the latest timestamp per user', async () => {
    const first = await featureDb.createHelpRequest({ sessionId: 900004, userId: '111111111111111111', type: 'self_raid', details: 'base under attack' });
    assert.ok(first.created_at > 0);
    const last = await featureDb.getLastHelpRequest(process.env.GUILD_ID!, '111111111111111111');
    assert.equal(last?.id, first.id);
    const list = await featureDb.listHelpRequests(10);
    assert.ok(list.some((r) => r.id === first.id));
  });

  await test('announcements are stored, sent once and deletable', async () => {
    const a = await featureDb.createAnnouncement({ title: 'Maintenance', content: 'ROB RUN update', channelId: '123456789012345678' });
    const list = await featureDb.listAnnouncements(10);
    assert.ok(list.some((row) => row.id === a.id));
    await featureDb.markAnnouncementSent(a.id, '999999999999999999');
    const sent = await featureDb.getAnnouncement(a.id);
    assert.equal(sent?.message_id, '999999999999999999');
    assert.ok(sent?.sent_at);
    await featureDb.deleteAnnouncement(a.id);
    assert.equal(await featureDb.getAnnouncement(a.id), undefined);
  });

  await test('custom server duration is stored and drives expires_at', async () => {
    const duration = 3 * DAY + 5 * HOUR;
    const startedAt = Date.now();
    const s = await robrunDb.createRobrunSession({
      guildId: process.env.GUILD_ID!,
      serverCode: 'DURATION',
      startedAt,
      durationMs: duration,
    });
    assert.equal(s.duration_ms, duration);
    assert.equal(s.expires_at - s.started_at, duration);
    await robrunDb.endRobrunSession(s.id, 'ended', 'test_cleanup');
  });

  await test('wipe deletes only selected channel content and protects the panel', async () => {
    const wipe = await import('../src/robrun/wipe.js');
    const settings = await robrunDb.getRobrunSettings();
    const latest = await robrunDb.getLatestRobrunSession();
    const protectedIds = [...new Set([settings.panel_message_id, latest?.panel_message_id].filter(Boolean) as string[])];

    const textMessages = new Map<string, any>();
    const makeMessage = (id: string) => ({
      id,
      createdTimestamp: Date.now() - 60_000,
      delete: async () => { textMessages.delete(id); },
    });
    for (const id of protectedIds) textMessages.set(id, makeMessage(id));
    for (const id of ['100000000000000001', '100000000000000002', '100000000000000003']) textMessages.set(id, makeMessage(id));

    const textChannel: any = {
      id: '123456789012345678',
      name: 'wipe-text',
      type: 0,
      isTextBased: () => true,
      messages: {
        fetch: async ({ limit, before }: any) => {
          const all = [...textMessages.values()].sort((a, b) => b.id.localeCompare(a.id));
          const filtered = before ? all.filter((m) => m.id < before) : all;
          return new Map(filtered.slice(0, limit).map((m) => [m.id, m]));
        },
        bulkDelete: async (chunk: any) => {
          const values = Array.isArray(chunk) ? chunk : [...chunk.values()];
          for (const m of values) textMessages.delete(m.id);
        },
      },
    };

    const forumThreads: any[] = [];
    const thread = (id: string) => ({ id, delete: async () => { forumThreads.push(id); } });
    const activeThreads = [thread('300000000000000001'), thread('300000000000000002')];
    const forumChannel: any = {
      id: '223456789012345678',
      name: 'wipe-forum',
      type: 15,
      threads: {
        fetchActive: async () => ({ threads: new Map(activeThreads.map((t) => [t.id, t])) }),
        fetchArchived: async () => ({ threads: new Map(), hasMore: false }),
      },
    };

    const untouchedMessages = new Map<string, any>([['200000000000000001', makeMessage('200000000000000001')]]);
    const otherChannel: any = {
      id: '323456789012345678',
      name: 'other-text',
      type: 0,
      isTextBased: () => true,
      messages: {
        fetch: async () => new Map(untouchedMessages),
        bulkDelete: async (chunk: any) => {
          const values = Array.isArray(chunk) ? chunk : [...chunk.values()];
          for (const m of values) untouchedMessages.delete(m.id);
        },
      },
    };

    const guild: any = {
      channels: {
        cache: new Map([
          [textChannel.id, textChannel],
          [forumChannel.id, forumChannel],
          [otherChannel.id, otherChannel],
        ]),
      },
    };
    const client: any = { guilds: { cache: new Map([[process.env.GUILD_ID!, guild]]) } };

    await wipe.saveWipeConfig({
      enabled: true,
      channelIds: [textChannel.id, forumChannel.id],
      intervalDays: 7,
      announcement: { enabled: false },
    });
    const result = await wipe.runRobrunWipe(client, 'manual');
    assert.equal(result.ok, true, result.error);
    assert.equal(forumThreads.length, 2);
    for (const id of protectedIds) assert.equal(textMessages.has(id), true, `protected ${id} was deleted`);
    assert.equal(textMessages.size, protectedIds.length);
    assert.equal(untouchedMessages.size, 1, 'unselected channel must not be wiped');
    assert.ok((await wipe.getWipeConfig()).lastWipeAt > 0);
    assert.ok((await featureDb.listWipeLogs(10)).length >= 2);

    // Due time is persisted: a restart does not repeat a future wipe, but a due one runs.
    const saved = await wipe.getWipeConfig();
    const logCount = (await featureDb.listWipeLogs(50)).length;
    await wipe.saveWipeConfig({ ...saved, nextWipeAt: saved.nextWipeAt });
    await wipe.checkScheduledWipe(client);
    assert.equal((await featureDb.listWipeLogs(50)).length, logCount, 'future wipe must not repeat');
    await wipe.saveWipeConfig({ ...saved, nextWipeAt: 1 });
    await wipe.checkScheduledWipe(client);
    assert.ok((await featureDb.listWipeLogs(50)).length > logCount, 'due wipe runs after restart');
  });

  await test('only Robrun tables are added by the module', async () => {
    const { dbClient } = await import('../src/database.js');
    const tables = await dbClient.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'robrun_%' ORDER BY name");
    assert.deepEqual(tables.rows.map((r) => String(r.name)), [
      'robrun_announcements',
      'robrun_autojoin_grants',
      'robrun_clan_requests',
      'robrun_feature_settings',
      'robrun_help_requests',
      'robrun_info_images',
      'robrun_participants',
      'robrun_session_channels',
      'robrun_session_settlement',
      'robrun_sessions',
      'robrun_settings',
      'robrun_voice_invites',
      'robrun_wipe_logs',
      'robrun_wipe_settings',
    ]);
  });

  console.log(`\n✅ ${passed} Robrun tests passed.`);
  cleanup();
  process.exit(0);
}

main().catch((e) => {
  console.error('\n❌ Robrun tests FAILED:', e);
  cleanup();
  process.exit(1);
});
