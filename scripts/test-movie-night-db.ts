// ============================================================
// Blade X — Movie Night Manager · DB integration test
// Runs the real migrations + queries against a local libsql file.
// Run: npm run test:movie-night-db
// ============================================================
import fs from 'node:fs';
import path from 'node:path';

const DB_FILE = path.resolve('data/test-movie-manager.db');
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
function eq<T>(name: string, actual: T, expected: T): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) console.error(`     actual=${JSON.stringify(actual)} expected=${JSON.stringify(expected)}`);
  check(name, ok);
}
function section(name: string): void { console.log(`\n— ${name}`); }

async function main(): Promise<void> {
  const { initDatabase, closeDatabase, createMovieSession } = await import('../src/database.js');
  const db = await import('../src/movieNightManager/database.js');
  const { onMovieSessionStarted, getSuggestionCategory } = await import('../src/movieNightManager/categories.js');
  const { computePollResults } = await import('../src/movieNightManager/logic.js');
  const { getPollDashboardView } = await import('../src/movieNightManager/poll.js');

  await initDatabase();
  await db.initMovieManagerDatabase();

  section('Migrations');
  const cats = await db.getMovieCategories();
  eq('seeded 5 categories', cats.map((c) => c.name), ['Horror', 'Action', 'Comedy', 'Science Fiction', 'Adventure']);
  eq('seeded category colors', cats.map((c) => c.color), ['#8e8e8e', '#c3c3c3', '#ffffff', '#2a2a2a', '#8e8e8e']);
  eq('seeded category banners empty', cats.map((c) => c.banner_url), [null, null, null, null, null]);
  await db.initMovieManagerDatabase(); // idempotent re-run
  eq('re-run does not duplicate categories', (await db.getMovieCategories()).length, 5);

  section('Category rotation persistence');
  let state = await db.getMovieCategoryState();
  eq('initial current = last category', state.current_category_id, cats[4].id);
  eq('initial next = first category', state.next_category_id, cats[0].id);

  const order: string[] = [];
  for (let i = 0; i < 6; i++) {
    const pair = await onMovieSessionStarted(100 + i);
    order.push(`${pair.current?.name}→${pair.next?.name}`);
  }
  eq('6 sessions rotate through all 5 then wrap', order, [
    'Horror→Action', 'Action→Comedy', 'Comedy→Science Fiction',
    'Science Fiction→Adventure', 'Adventure→Horror', 'Horror→Action',
  ]);
  const before = await db.getMovieCategoryState();
  await onMovieSessionStarted(100); // replay of an old session
  const afterReplay = await db.getMovieCategoryState();
  eq('replayed session does not advance again', afterReplay.next_category_id, before.next_category_id);
  eq('session 100 category recorded', (await db.getSessionCategory(100))?.name, 'Horror');
  eq('suggestion category = next', (await getSuggestionCategory())?.id, afterReplay.next_category_id);

  section('Suggestions');
  const mk = (userId: string, name: string, key: string) => db.createMovieSuggestion({
    session_id: 105, category_id: cats[0].id, user_id: userId, movie_name: name, movie_key: key,
    release_year: 2014, poster_url: 'https://example.com/p.jpg', trailer_url: null, reason: 'great',
  });
  const s1 = await mk('u1', 'Interstellar', 'interstellar');
  const s2 = await mk('u1', 'Dune', 'dune');
  const s3 = await mk('u2', 'Interstellar', 'interstellar');
  check('suggestion ids increment', s2 === s1 + 1 && s3 === s2 + 1);
  eq('count user suggestions in cycle', await db.countUserSuggestions(105, 'u1'), 2);
  check('find by normalized key', (await db.findSuggestionByMovieKey(105, 'interstellar'))?.movie_name === 'Interstellar');
  await db.updateMovieSuggestionStatus(s1, 'approved', 'admin');
  await db.setSuggestionAddedToPoll(s1, true);
  const s1fresh = await db.getMovieSuggestion(s1);
  eq('status persisted', s1fresh?.status, 'approved');
  eq('added_to_poll persisted', s1fresh?.added_to_poll, 1);
  eq('other cycle sees nothing', (await db.findSuggestionByMovieKey(999, 'interstellar'))?.id, undefined);

  section('Poll + atomic votes');
  // A dummy poll first so poll ids and option ids diverge (regression guard).
  const dummyPollId = await db.createMoviePoll(
    { session_id: 104, channel_id: '123456789012345678', closes_at: Date.now() + 3600_000, created_by: 'admin', announcement_role_id: null, results_role_id: null },
    [
      { suggestion_id: null, movie_name: 'Dummy A', movie_key: 'dummy a', release_year: null, poster_url: null, trailer_url: null },
      { suggestion_id: null, movie_name: 'Dummy B', movie_key: 'dummy b', release_year: null, poster_url: null, trailer_url: null },
    ],
  );
  check('dummy poll created', dummyPollId > 0);
  eq('dummy options belong to dummy poll', (await db.getMoviePollOptions(dummyPollId)).map((o) => o.poll_id), [dummyPollId, dummyPollId]);

  const closesAt = Date.now() + 3600_000;
  const pollId = await db.createMoviePoll(
    { session_id: 105, channel_id: '123456789012345678', closes_at: closesAt, created_by: 'admin', announcement_role_id: null, results_role_id: null },
    [
      { suggestion_id: s1, movie_name: 'Interstellar', movie_key: 'interstellar', release_year: 2014, poster_url: null, trailer_url: null },
      { suggestion_id: s2, movie_name: 'Dune', movie_key: 'dune', release_year: 2021, poster_url: null, trailer_url: null },
    ],
  );
  check('poll id returned from batch', pollId > 0);
  const opts = await db.getMoviePollOptions(pollId);
  eq('options linked to poll id', opts.map((o) => o.poll_id), [pollId, pollId]);
  eq('options ordered', opts.map((o) => o.movie_name), ['Interstellar', 'Dune']);

  await db.saveMovieVote(pollId, 'voter1', opts[0].id, null);
  await db.saveMovieVote(pollId, 'voter1', opts[1].id, opts[0].id);
  const votes = await db.getMoviePollVotes(pollId);
  eq('one vote per member after change', votes.length, 1);
  eq('vote points to new option', votes[0].option_id, opts[1].id);
  const changes = await db.getMovieVoteChanges(pollId);
  eq('vote change recorded', changes.length, 1);
  eq('change old→new', `${changes[0].old_option_id}→${changes[0].new_option_id}`, `${opts[0].id}→${opts[1].id}`);

  const results = computePollResults(
    opts.map((o) => ({ id: o.id, movie_name: o.movie_name, release_year: o.release_year, position: o.position })),
    votes.map((v) => ({ user_id: v.user_id, option_id: v.option_id })),
  );
  eq('results count the single vote', results.totalVotes, 1);
  eq('results winner', results.winnerIds, [opts[1].id]);
  check('no tie with one voter', !results.tie);

  check('mark closed first time', await db.markMoviePollClosed(pollId));
  check('mark closed second time is a no-op', !(await db.markMoviePollClosed(pollId)));
  check('claim results event once', await db.claimMoviePollEvent(pollId, 'results'));
  check('claim results event twice is rejected', !(await db.claimMoviePollEvent(pollId, 'results')));

  section('Secret results');
  const openPollId = await db.createMoviePoll(
    { session_id: 105, channel_id: '123456789012345678', closes_at: Date.now() + 3600_000, created_by: 'admin', announcement_role_id: null, results_role_id: null },
    [{ suggestion_id: s1, movie_name: 'Interstellar', movie_key: 'interstellar', release_year: 2014, poster_url: null, trailer_url: null }],
  );
  const openPoll = await db.getMoviePoll(openPollId);
  const view = await getPollDashboardView(openPoll!);
  eq('dashboard hides results while open', view.resultsHidden, true);
  check('dashboard response has no vote counts', !JSON.stringify(view).includes('"votes"'));

  section('Tie events / roulette storage');
  const tieId = await db.createMovieTieEvent({
    poll_id: pollId, tiedOptionIds: [opts[0].id, opts[1].id], tiedMovies: ['Interstellar', 'Dune'],
    winnerOptionId: opts[1].id, winnerMovie: 'Dune', method: 'roulette', randomValue: '1',
  });
  await db.updateMovieTieAnimationState(tieId, JSON.stringify({ startedAt: 1, completedAt: 2, winner: 'Dune' }));
  const tie = await db.getMovieTieEvent(tieId);
  eq('tie winner persisted', tie?.winner_movie, 'Dune');
  eq('tie movies persisted', JSON.parse(tie?.tied_movies ?? '[]'), ['Interstellar', 'Dune']);
  check('animation state persisted', (tie?.animation_state ?? '').includes('completedAt'));
  eq('test ties excluded from list', (await db.listMovieTieEvents(10, false)).length, 1);

  section('Poll design + option emoji');
  const designedPollId = await db.createMoviePoll(
    { session_id: null, channel_id: '123456789012345678', closes_at: Date.now() + 60_000, created_by: 'admin', announcement_role_id: null, results_role_id: null, design_json: JSON.stringify({ title: '## Custom Poll', color: '#c3c3c3' }) },
    [{ suggestion_id: null, movie_name: 'Arrival', movie_key: 'arrival', release_year: 2016, poster_url: null, trailer_url: null, emoji: '🔥' }],
  );
  const designedPoll = await db.getMoviePoll(designedPollId);
  eq('poll design persisted', designedPoll?.design?.title, '## Custom Poll');
  eq('poll design color persisted', designedPoll?.design?.color, '#c3c3c3');
  eq('option emoji persisted', (await db.getMoviePollOptions(designedPollId))[0]?.emoji, '🔥');

  section('Poll drafts');
  const draftId = await db.saveMoviePollDraft({ name: 'Draft A', payload: JSON.stringify({ options: [{ movieName: 'X' }] }), createdBy: 'admin' });
  check('draft created', draftId > 0);
  eq('draft listed', (await db.listMoviePollDrafts()).length, 1);
  await db.saveMoviePollDraft({ id: draftId, name: 'Draft A2', payload: JSON.stringify({ options: [] }), createdBy: 'admin' });
  eq('draft updated', (await db.getMoviePollDraft(draftId))?.name, 'Draft A2');
  await db.deleteMoviePollDraft(draftId);
  eq('draft deleted', (await db.listMoviePollDrafts()).length, 0);

  section('Forum sections');
  await db.upsertForumSection({ categoryId: cats[0].id, threadId: 'thread-1', starterMessageId: 'thread-1', panelMessageId: 'panel-1' });
  eq('forum section saved', (await db.getForumSection(cats[0].id))?.thread_id, 'thread-1');
  await db.setForumPanelMessage(cats[0].id, 'panel-2');
  eq('panel message id updated', (await db.getForumSection(cats[0].id))?.panel_message_id, 'panel-2');
  eq('forum sections listed', (await db.getForumSections()).length, 1);
  await db.deleteForumSection(cats[0].id);
  eq('forum section deleted', (await db.getForumSections()).length, 0);

  section('History');
  await createMovieSession('Interstellar', null, null, 'admin');
  const history = await db.getMovieHistory(10);
  check('history has the session', history.some((h) => h.movie_name === 'Interstellar'));
  const historyOpen = history.find((h) => h.poll_id === openPollId);
  eq('participants hidden while poll open', historyOpen?.participants ?? null, null);

  // A dedicated session so the latest-poll join points at a closed poll with votes.
  const historySessionId = await createMovieSession('History Closed Poll', null, null, 'admin');
  const historyPollId = await db.createMoviePoll(
    { session_id: historySessionId, channel_id: '123456789012345678', closes_at: Date.now() + 60_000, created_by: 'admin', announcement_role_id: null, results_role_id: null },
    [{ suggestion_id: null, movie_name: 'Arrival', movie_key: 'arrival', release_year: 2016, poster_url: null, trailer_url: null }],
  );
  const historyOption = (await db.getMoviePollOptions(historyPollId))[0];
  await db.saveMovieVote(historyPollId, 'history-voter', historyOption.id, null);
  await db.markMoviePollClosed(historyPollId);
  const history2 = await db.getMovieHistory(10);
  const historyClosed = history2.find((h) => h.poll_id === historyPollId);
  eq('participants visible for closed poll', historyClosed?.participants, 1);

  await closeDatabase();
  for (const f of [DB_FILE, `${DB_FILE}-wal`, `${DB_FILE}-shm`]) {
    try { fs.rmSync(f, { force: true }); } catch { /* ignore */ }
  }

  console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
