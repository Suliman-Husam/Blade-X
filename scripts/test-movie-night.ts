// ============================================================
// Blade X — Movie Night Manager · pure logic tests
// Run: npm run test:movie-night
// ============================================================
import {
  normalizeMovieKey, isValidHttpUrl, isImageUrl, parseReleaseYear,
  validateSuggestionInput, nextCategoryAfter, resolveRotation, simulateRotation,
  computePercentages, buildBar, buildEmojiBar, computePollResults, isPollOpen,
  pickRouletteWinner, computeWheelTargetRotation, buildSpinFrames,
  validateMovieManagerConfig,
} from '../src/movieNightManager/logic.js';
import { DEFAULT_MOVIE_MANAGER_CONFIG } from '../src/movieNightManager/config.js';
import { buildRoulette } from '../src/movieNightManager/roulette.js';
import type { MovieCategory } from '../src/movieNightManager/types.js';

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

// ===== Movie keys =====
section('Movie keys & validation');
eq('normalize basic', normalizeMovieKey('The Matrix'), 'the matrix');
eq('normalize punctuation', normalizeMovieKey('  The  MATRIX!! '), 'the matrix');
eq('normalize accents', normalizeMovieKey('Amélie'), 'amelie');
eq('normalize arabic', normalizeMovieKey('فيلم   الليل'), 'فيلم الليل');
check('url https ok', isValidHttpUrl('https://example.com/poster.jpg'));
check('url http ok', isValidHttpUrl('http://example.com'));
check('url junk rejected', !isValidHttpUrl('not-a-url'));
check('url ftp rejected', !isValidHttpUrl('ftp://x.com/a'));
check('image ext ok', isImageUrl('https://cdn.example.com/a/b.png?x=1'));
check('image ext rejected', !isImageUrl('https://cdn.example.com/a/b.txt'));
eq('year valid', parseReleaseYear('2014', new Date('2026-01-01')), 2014);
eq('year too old', parseReleaseYear('1800', new Date('2026-01-01')), null);
eq('year future', parseReleaseYear('2030', new Date('2026-01-01')), null);
eq('year junk', parseReleaseYear('20x4', new Date('2026-01-01')), null);

const baseInput = { movieName: 'Interstellar', releaseYear: '', posterUrl: '', trailerUrl: '', reason: '' };
const noRequirements = { requireYear: false, requirePoster: false, requireTrailer: false, requireReason: false };
check('suggestion minimal ok', validateSuggestionInput(baseInput, noRequirements).ok);
check('suggestion empty movie rejected', !validateSuggestionInput({ ...baseInput, movieName: ' ' }, noRequirements).ok);
check('suggestion bad year rejected', !validateSuggestionInput({ ...baseInput, releaseYear: '99' }, noRequirements).ok);
check('suggestion bad poster rejected', !validateSuggestionInput({ ...baseInput, posterUrl: 'nope' }, noRequirements).ok);
check('suggestion required poster enforced', !validateSuggestionInput(baseInput, { ...noRequirements, requirePoster: true }).ok);
check('suggestion required reason enforced', !validateSuggestionInput(baseInput, { ...noRequirements, requireReason: true }).ok);
check('suggestion full valid', validateSuggestionInput({ movieName: 'Dune', releaseYear: '2021', posterUrl: 'https://x.com/d.jpg', trailerUrl: 'https://youtu.be/x', reason: 'great' }, noRequirements).ok);

// ===== Category rotation =====
section('Category rotation');
const cats: MovieCategory[] = [
  { id: 1, name: 'Horror', emoji_key: 'category_horror', sort_order: 0, enabled: 1 },
  { id: 2, name: 'Action', emoji_key: 'category_action', sort_order: 1, enabled: 1 },
  { id: 3, name: 'Comedy', emoji_key: 'category_comedy', sort_order: 2, enabled: 1 },
  { id: 4, name: 'Science Fiction', emoji_key: 'category_scifi', sort_order: 3, enabled: 1 },
  { id: 5, name: 'Adventure', emoji_key: 'category_adventure', sort_order: 4, enabled: 1 },
];
eq('next after sci-fi is adventure', nextCategoryAfter(cats, 4)?.id, 5);
eq('next after adventure wraps to horror', nextCategoryAfter(cats, 5)?.id, 1);
eq('next after null is first', nextCategoryAfter(cats, null)?.id, 1);
const disabled = cats.map((c) => (c.id === 3 ? { ...c, enabled: 0 } : c));
eq('disabled category skipped', nextCategoryAfter(disabled, 2)?.id, 4);

let rotState = { current_category_id: 4, next_category_id: 5, auto_rotate: 1 };
const rotSeq: string[] = [];
for (let i = 0; i < 6; i++) {
  const r = resolveRotation(cats, rotState);
  rotSeq.push(`${cats.find((c) => c.id === r.currentId)!.name}→${cats.find((c) => c.id === r.nextId)!.name}`);
  rotState = { current_category_id: r.currentId, next_category_id: r.nextId, auto_rotate: 1 };
}
eq('sci-fi → adventure → horror → action → comedy → sci-fi', rotSeq, [
  'Adventure→Horror', 'Horror→Action', 'Action→Comedy',
  'Comedy→Science Fiction', 'Science Fiction→Adventure', 'Adventure→Horror',
]);
eq('no override keeps current when auto off', resolveRotation(cats, { current_category_id: 4, next_category_id: 5, auto_rotate: 0 }).currentId, 4);
eq('override wins', resolveRotation(cats, { current_category_id: 4, next_category_id: 5, auto_rotate: 1 }, 2).currentId, 2);
eq('override next follows override', resolveRotation(cats, { current_category_id: 4, next_category_id: 5, auto_rotate: 1 }, 2).nextId, 3);
const sim = simulateRotation(cats, 4, 5);
eq('simulate 5 steps current ids', sim.map((s) => s.currentId), [5, 1, 2, 3, 4]);
eq('simulate next ids', sim.map((s) => s.nextId), [1, 2, 3, 4, 5]);

// ===== Percentages / results =====
section('Poll results');
eq('percent simple', computePercentages([4, 2, 4]), [40, 20, 40]);
const thirds = computePercentages([1, 1, 1]);
check('percent 3-way sums to 100', thirds.reduce((a, b) => a + b, 0) === 100);
eq('percent empty', computePercentages([0, 0]), [0, 0]);
eq('bar zero', buildBar(0, 10), '░'.repeat(10));
eq('bar full', buildBar(100, 10), '█'.repeat(10));
check('bar half length', buildBar(50, 10).length === 10);

// ===== Emoji progress bar =====
section('Emoji progress bar');
const barSet = { fullLeft: 'FL', fullMid: 'FM', fullRight: 'FR', emptyLeft: 'EL', emptyMid: 'EM', emptyRight: 'ER' };
const slots = (s: string) => s.replace(/\u2066|\u2069/g, '');
check('emoji bar is LTR-isolated', buildEmojiBar(50, barSet).startsWith('\u2066') && buildEmojiBar(50, barSet).endsWith('\u2069'));
eq('emoji bar 0%', slots(buildEmojiBar(0, barSet)), 'EL EM EM EM EM ER'.replace(/ /g, ''));
eq('emoji bar 100%', slots(buildEmojiBar(100, barSet)), 'FL FM FM FM FM FR'.replace(/ /g, ''));
eq('emoji bar 50% (3/6)', slots(buildEmojiBar(50, barSet)), 'FL FM FM EM EM ER'.replace(/ /g, ''));
eq('emoji bar 20% (1/6)', slots(buildEmojiBar(20, barSet)), 'FL EM EM EM EM ER'.replace(/ /g, ''));
eq('emoji bar 80% (5/6)', slots(buildEmojiBar(80, barSet)), 'FL FM FM FM FM ER'.replace(/ /g, ''));
check('emoji bar has exactly 6 slots', slots(buildEmojiBar(37, barSet)).length === 12);
check('emoji bar clamps negative', slots(buildEmojiBar(-10, barSet)) === 'ELEMEMEMEMER');
check('emoji bar clamps over 100', slots(buildEmojiBar(130, barSet)) === 'FLFMFMFMFMFR');

const options = [
  { id: 11, movie_name: 'Interstellar', release_year: 2014, position: 0 },
  { id: 12, movie_name: 'The Prestige', release_year: 2006, position: 1 },
  { id: 13, movie_name: 'Inception', release_year: 2010, position: 2 },
];
const votes = [
  { user_id: 'a', option_id: 11 }, { user_id: 'b', option_id: 11 },
  { user_id: 'c', option_id: 12 }, { user_id: 'd', option_id: 13 }, { user_id: 'e', option_id: 13 },
];
const res = computePollResults(options, votes);
eq('total votes', res.totalVotes, 5);
eq('counts', res.entries.map((e) => e.votes), [2, 2, 1]);
eq('winner ids tie', res.winnerIds, [11, 13]);
check('tie detected', res.tie);
const changedVotes = [...votes.filter((v) => v.user_id !== 'c'), { user_id: 'c', option_id: 12 }];
eq('change keeps one vote', computePollResults(options, changedVotes).entries.find((e) => e.optionId === 12)!.votes, 1);
const dupVotes = [...votes, { user_id: 'a', option_id: 13 }];
eq('duplicate vote counted once', computePollResults(options, dupVotes).totalVotes, 5);
const noVotes = computePollResults(options, []);
check('no votes flagged', noVotes.noVotes && noVotes.winnerIds.length === 0);
check('open in future', isPollOpen('open', Date.now() + 1000));
check('closed after expiry', !isPollOpen('open', Date.now() - 1000));
check('closed status', !isPollOpen('closed', Date.now() + 1000));

// ===== Roulette math =====
section('Roulette math');
eq('deterministic pick', pickRouletteWinner(['a', 'b', 'c'], (min, max) => min + 1).item, 'b');
for (const count of [2, 3, 5, 7]) {
  const seg = 360 / count;
  for (let winner = 0; winner < count; winner++) {
    const rot = computeWheelTargetRotation(winner, count, 2, 0);
    const local = ((360 - (rot % 360)) % 360 + 360) % 360;
    const landed = Math.floor(local / seg) % count;
    check(`wheel ${count} segments winner ${winner} lands correctly`, landed === winner);
  }
}
const frames = buildSpinFrames(1440, 10, 'easeOutCubic');
check('frames monotonic', frames.every((f, i) => i === 0 || f >= frames[i - 1]));
eq('frames final exact', frames[frames.length - 1], 1440);
eq('frames count', frames.length, 10);
check('ease-out: first half covers most', frames[5] > 1440 * 0.5);

// ===== Config validation =====
section('Config validation');
const good = validateMovieManagerConfig({
  suggestions: { cooldownMs: 999_999_999_999, buttonStyle: 'Nope', channelId: '123' },
  poll: { durationMs: 1000, minMovies: 9, maxMovies: 3, thumbnailUrl: 'bad-url' },
  roulette: { segmentColors: ['#zzzzzz'], frames: 100 },
}, DEFAULT_MOVIE_MANAGER_CONFIG);
eq('cooldown clamped', good.config.suggestions.cooldownMs, 90 * 86_400_000);
eq('button style fallback', good.config.suggestions.buttonStyle, 'Secondary');
eq('invalid channel id fallback', good.config.suggestions.channelId, null);
eq('duration clamped', good.config.poll.durationMs, 60_000);
eq('min <= max repaired', good.config.poll.minMovies, 3);
eq('bad thumbnail dropped', good.config.poll.thumbnailUrl, null);
eq('bad colors fallback', good.config.roulette.segmentColors, DEFAULT_MOVIE_MANAGER_CONFIG.roulette.segmentColors);
eq('frames clamped', good.config.roulette.frames, 24);
check('errors reported', good.errors.length >= 2);

// ===== Roulette render (canvas + GIF) =====
section('Roulette render (canvas + gifenc)');
let rngCalls = 0;
const rng = (min: number, max: number) => { rngCalls++; return min; }; // always first
const built = buildRoulette(
  [{ id: 1, label: 'Interstellar' }, { id: 2, label: 'The Prestige' }, { id: 3, label: 'Inception' }],
  { ...DEFAULT_MOVIE_MANAGER_CONFIG.roulette, frames: 5, spinDurationMs: 1000 },
  rng,
  240,
);
eq('roulette deterministic winner', built.winner.id, 1);
check('roulette calls rng', rngCalls >= 2);
check('roulette gif magic', built.gif.subarray(0, 6).toString('ascii') === 'GIF89a');
check('roulette gif size > 1KB', built.gif.length > 1024);
check('roulette png magic', built.finalPng.subarray(1, 4).toString('ascii') === 'PNG');
check('roulette visual verified', built.verified);
eq('roulette frame count', built.frames.length, 5);

// ===== Summary =====
console.log(`\n${failed === 0 ? '✅' : '❌'} ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
