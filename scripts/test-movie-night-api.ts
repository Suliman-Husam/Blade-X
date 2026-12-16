// ============================================================
// Blade X — Movie Night Manager · Dashboard API integration test
// Boots the real Express routes against a local libsql file.
// Run: npm run test:movie-night-api
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';

const DB_FILE = path.resolve('data/test-movie-manager-api.db');
for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
  try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
}

process.env.TURSO_DATABASE_URL = `file:${DB_FILE.replace(/\\/g, '/')}`;
process.env.TURSO_AUTH_TOKEN = 'local-test';
process.env.DISCORD_TOKEN = 'test-token';
process.env.CLIENT_ID = '123456789012345678';
process.env.CLIENT_SECRET = 'test-secret';
process.env.GUILD_ID = '123456789012345678';

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean): void {
  if (cond) { passed++; console.log(`  ✅ ${name}`); }
  else { failed++; console.error(`  ❌ ${name}`); }
}
function section(name: string): void { console.log(`\n— ${name}`); }

async function main(): Promise<void> {
  const { initDatabase, closeDatabase } = await import('../src/database.js');
  const { initMovieManagerDatabase, createMovieSuggestion, getMovieSuggestion } = await import('../src/movieNightManager/database.js');
  const { seedDefaultTexts } = await import('../src/texts.js');
  const { seedEmojiDefaults, initEmojiRegistry } = await import('../src/emojiRegistry.js');
  const { initTextRegistry } = await import('../src/textRegistry.js');
  const express = (await import('express')).default;
  const { registerMovieNightManagerRoutes } = await import('../src/movieNightManager/dashboard.js');

  await initDatabase();
  await initMovieManagerDatabase();
  seedDefaultTexts();
  await seedEmojiDefaults();
  await initTextRegistry();
  await initEmojiRegistry();

  const app = express();
  app.use(express.json({ limit: '5mb' }));
  registerMovieNightManagerRoutes(app, (_req, _res, next) => next());
  const server = app.listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  const get = async (p: string) => {
    const res = await fetch(base + p);
    return { status: res.status, body: await res.json() };
  };
  const post = async (p: string, body: unknown = {}) => {
    const res = await fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const del = async (p: string) => {
    const res = await fetch(base + p, { method: 'DELETE' });
    return { status: res.status, body: await res.json() };
  };

  section('Snapshot');
  const snap = await get('/api/movie-night/manager');
  check('GET manager 200', snap.status === 200 && snap.body.ok === true);
  check('5 categories exposed', snap.body.categories?.length === 5);
  check('movie_night texts exposed', snap.body.texts?.some((t: any) => t.key === 'movie_night.poll.title'));
  check('emojis exposed', snap.body.emojis?.some((e: any) => e.key === 'movie_poll'));
  check('colors exposed', snap.body.colors?.some((c: any) => c.key === 'color.movie_poll'));

  section('Atomic save + reload');
  const cats = snap.body.categories as Array<{ id: number; name: string }>;
  const saved = await post('/api/movie-night/config', {
    config: { poll: { durationMs: 3 * 3600_000, maxMovies: 8 }, roulette: { theme: 'silver', textColor: '#c3c3c3' } },
    texts: { 'movie_night.poll.title': '## 🍿 Secret Vote' },
    emojis: { movie_poll: '🎟️' },
    colors: { 'color.movie_poll': '#c3c3c3' },
    categories: [
      { id: cats[4].id, name: 'Adventure+', emoji_key: 'category_adventure', enabled: 1 },
      { id: cats[0].id, name: 'Horror+', emoji_key: 'category_horror', enabled: 1 },
      { id: cats[1].id, name: 'Action+', emoji_key: 'category_action', enabled: 1 },
      { id: cats[2].id, name: 'Comedy+', emoji_key: 'category_comedy', enabled: 1 },
      { id: cats[3].id, name: 'Sci-Fi+', emoji_key: 'category_scifi', enabled: 1 },
    ],
    currentId: cats[4].id,
    nextId: cats[0].id,
    autoRotate: true,
  });
  check('POST config 200', saved.status === 200 && saved.body.ok === true);
  const snap2 = await get('/api/movie-night/manager');
  check('config persisted', snap2.body.config?.poll?.durationMs === 3 * 3600_000 && snap2.body.config?.roulette?.theme === 'silver');
  check('text persisted', snap2.body.texts?.find((t: any) => t.key === 'movie_night.poll.title')?.currentValue === '## 🍿 Secret Vote');
  check('emoji persisted', snap2.body.emojis?.find((e: any) => e.key === 'movie_poll')?.value === '🎟️');
  check('color persisted', snap2.body.colors?.find((c: any) => c.key === 'color.movie_poll')?.currentValue === '#c3c3c3');
  check('category rename persisted', snap2.body.categories?.[0]?.name === 'Adventure+');
  check('category order persisted', snap2.body.categories?.map((c: any) => c.name).join(',') === 'Adventure+,Horror+,Action+,Comedy+,Sci-Fi+');
  check('category state persisted', snap2.body.categoryState?.current_category_id === cats[4].id && snap2.body.categoryState?.next_category_id === cats[0].id);

  section('Save validation');
  const badColor = await post('/api/movie-night/config', { config: {}, colors: { 'color.movie_poll': 'red' } });
  check('invalid color rejected', badColor.status === 400);
  const badText = await post('/api/movie-night/config', { config: {}, texts: { 'not.a.real.key': 'x' } });
  check('unknown text key rejected', badText.status === 400);
  const badEmoji = await post('/api/movie-night/config', { config: {}, emojis: { movie_poll: '<:broken' } });
  check('invalid emoji rejected', badEmoji.status === 400);
  const badCategory = await post('/api/movie-night/config', { config: {}, categories: [{ id: 999999, name: 'x', emoji_key: 'movie', enabled: 1 }] });
  check('unknown category rejected', badCategory.status === 500 || badCategory.status === 400);

  section('Playground');
  const run = async (action: string) => (await post(`/api/movie-night/playground/${action}`)).body;
  const previewDm = await run('preview-suggestion-dm');
  check('preview suggestion DM ok', previewDm.ok === true);
  check('preview button shows next category', String(previewDm.button?.label ?? '').includes('Horror+'));
  check('preview modal has 5 fields', previewDm.modal?.fields?.length === 5);
  const previewVote = await run('preview-voting');
  check('preview voting ok', previewVote.ok === true && previewVote.options?.length === 4);
  check('preview voting hides results', String(previewVote.hiddenNotice ?? '').length > 0 && !('votes' in previewVote));
  const simVote = await run('simulate-vote');
  check('simulate vote ok', simVote.ok === true && simVote.lines?.length >= 3);
  const simChange = await run('simulate-vote-change');
  check('simulate vote change ok', simChange.ok === true);
  const simExpire = await run('simulate-expiration');
  check('simulate expiration ok', simExpire.ok === true);
  const hidden = await run('preview-hidden-results');
  check('preview hidden results ok', hidden.ok === true);
  const finalRes = await run('preview-final-results');
  check('preview final results ok', finalRes.ok === true && finalRes.lines?.length === 4);
  const tie = await run('simulate-tie');
  check('simulate tie detects tie', tie.ok === true && tie.tie === true && tie.tied?.length === 2);
  const roulette = await run('test-roulette');
  check('roulette backend ok', roulette.ok === true && roulette.matches === true && roulette.verified === true);
  check('roulette gif returned', String(roulette.gif ?? '').startsWith('data:image/gif;base64,'));
  const rotation = await run('test-category-rotation');
  check('category rotation ok', rotation.ok === true && rotation.lines?.length >= 6);
  const roundtrip = await run('test-save-reload');
  check('save & reload roundtrip ok', roundtrip.ok === true && (roundtrip.mismatches ?? []).length === 0);

  section('Suggestion management endpoints');
  const sid = await createMovieSuggestion({ session_id: null, category_id: cats[0].id, user_id: 'u1', movie_name: 'Arrival', movie_key: 'arrival', release_year: 2016, poster_url: null, trailer_url: null, reason: null });
  const approved = await post(`/api/movie-night/suggestions/${sid}/status`, { status: 'approved' });
  check('approve suggestion', approved.body.ok === true && approved.body.suggestion?.status === 'approved');
  const toggled = await post(`/api/movie-night/suggestions/${sid}/toggle-poll`, {});
  check('add suggestion to poll list', toggled.body.ok === true && toggled.body.suggestion?.added_to_poll === 1);
  const removed = await del(`/api/movie-night/suggestions/${sid}`);
  check('delete suggestion', removed.body.ok === true && (await getMovieSuggestion(sid)) === undefined);

  section('Poll creation needs a ready Discord client');
  const pollCreate = await post('/api/movie-night/poll/create', {});
  check('poll create returns 503 without client', pollCreate.status === 503);

  section('History');
  const history = await get('/api/movie-night/history');
  check('history endpoint ok', history.status === 200 && history.body.ok === true && Array.isArray(history.body.history));

  await new Promise<void>((r) => server.close(() => r()));
  await closeDatabase();
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
    try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
  }

  console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
