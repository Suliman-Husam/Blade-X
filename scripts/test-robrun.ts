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
  });

  await test('feature config persists, merges and sanitizes values', async () => {
    const saved = await featureDb.saveRobrunFeatures({
      settlement: {
        level: '4',
        areas: [
          { id: 'a1', name: 'North Base', number: 1 },
          { id: 'a2', name: 'South Base', number: 2 },
          { id: 'a1', name: 'duplicate id', number: 9 },
        ],
      },
      autoJoin: {
        enabled: true,
        voiceChannelIds: ['123456789012345678', 'not-an-id'],
      },
      help: { cooldownSeconds: 999999 },
    });
    assert.equal(saved.settlement.level, '4');
    assert.deepEqual(saved.settlement.areas.map((a) => a.name), ['North Base', 'South Base']);
    assert.deepEqual(saved.autoJoin.voiceChannelIds, ['123456789012345678']);
    assert.equal(saved.help.cooldownSeconds, 86_400);
    const reloaded = await featureDb.getRobrunFeatures();
    assert.equal(reloaded.settlement.areas.length, 2);
    assert.equal(reloaded.autoJoin.enabled, true);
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

  await test('only Robrun tables are added by the module', async () => {
    const { dbClient } = await import('../src/database.js');
    const tables = await dbClient.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'robrun_%' ORDER BY name");
    assert.deepEqual(tables.rows.map((r) => String(r.name)), [
      'robrun_announcements',
      'robrun_autojoin_grants',
      'robrun_clan_requests',
      'robrun_feature_settings',
      'robrun_help_requests',
      'robrun_participants',
      'robrun_session_channels',
      'robrun_sessions',
      'robrun_settings',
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
