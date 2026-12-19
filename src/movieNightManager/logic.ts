// ============================================================
// Blade X — Movie Night Manager · Pure logic
// No Discord / DB imports here: this module is unit-tested.
// ============================================================
import { randomInt } from 'node:crypto';
import type {
  MovieCategory, MovieCategoryState, MovieManagerConfig, PollResults, PollResultsEntry,
} from './types.js';

// ===== Movie keys & validation =====

/** Normalize a movie name so "The  Matrix!" and "the matrix" collide. */
export function normalizeMovieKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isImageUrl(raw: string): boolean {
  if (!isValidHttpUrl(raw)) return false;
  try {
    const u = new URL(raw.trim());
    return /\.(png|jpe?g|gif|webp)(\?.*)?$/i.test(u.pathname + (u.search || ''));
  } catch {
    return false;
  }
}

export function parseReleaseYear(raw: string, now = new Date()): number | null {
  const t = raw.trim();
  if (!t) return null;
  if (!/^\d{4}$/.test(t)) return null;
  const y = Number(t);
  if (y < 1888 || y > now.getFullYear() + 2) return null;
  return y;
}

export interface SuggestionInput {
  movieName: string;
  releaseYear: string;
  posterUrl: string;
  trailerUrl: string;
  reason: string;
}

export interface SuggestionValidationOptions {
  requireYear: boolean;
  requirePoster: boolean;
  requireTrailer: boolean;
  requireReason: boolean;
}

export type SuggestionFieldErrors = Partial<Record<'movieName' | 'releaseYear' | 'posterUrl' | 'trailerUrl' | 'reason', string>>;

export function validateSuggestionInput(
  input: SuggestionInput,
  opts: SuggestionValidationOptions,
): { ok: boolean; errors: SuggestionFieldErrors; movieName: string; releaseYear: number | null; posterUrl: string | null; trailerUrl: string | null; reason: string | null } {
  const errors: SuggestionFieldErrors = {};
  const movieName = (input.movieName ?? '').trim().slice(0, 100);
  const reason = (input.reason ?? '').trim().slice(0, 500);
  const posterRaw = (input.posterUrl ?? '').trim();
  const trailerRaw = (input.trailerUrl ?? '').trim();

  if (!movieName) errors.movieName = 'required';
  else if (movieName.length < 2) errors.movieName = 'too_short';

  let releaseYear: number | null = null;
  const yearRaw = (input.releaseYear ?? '').trim();
  if (yearRaw) {
    releaseYear = parseReleaseYear(yearRaw);
    if (releaseYear === null) errors.releaseYear = 'invalid_year';
  } else if (opts.requireYear) {
    errors.releaseYear = 'required';
  }

  if (posterRaw) {
    if (!isValidHttpUrl(posterRaw)) errors.posterUrl = 'invalid_url';
  } else if (opts.requirePoster) {
    errors.posterUrl = 'required';
  }

  if (trailerRaw) {
    if (!isValidHttpUrl(trailerRaw)) errors.trailerUrl = 'invalid_url';
  } else if (opts.requireTrailer) {
    errors.trailerUrl = 'required';
  }

  if (!reason && opts.requireReason) errors.reason = 'required';

  return {
    ok: Object.keys(errors).length === 0,
    errors,
    movieName,
    releaseYear,
    posterUrl: posterRaw || null,
    trailerUrl: trailerRaw || null,
    reason: reason || null,
  };
}

// ===== Category rotation =====

export function enabledCategories(categories: MovieCategory[]): MovieCategory[] {
  return [...categories].filter((c) => c.enabled === 1).sort((a, b) => a.sort_order - b.sort_order || a.id - b.id);
}

export function nextCategoryAfter(categories: MovieCategory[], currentId: number | null): MovieCategory | null {
  const list = enabledCategories(categories);
  if (list.length === 0) return null;
  if (currentId === null) return list[0];
  const idx = list.findIndex((c) => c.id === currentId);
  if (idx === -1) return list[0];
  return list[(idx + 1) % list.length];
}

export interface RotationResult {
  currentId: number | null;
  nextId: number | null;
  advanced: boolean;
}

/**
 * Compute the new current/next pair when a Movie Night session starts.
 * - With an explicit override the override becomes the current category.
 * - With auto-rotate enabled the previously announced "next" becomes current.
 * - Otherwise the current category is kept.
 * The next category is always the following enabled category (cyclic).
 */
export function resolveRotation(
  categories: MovieCategory[],
  state: Pick<MovieCategoryState, 'current_category_id' | 'next_category_id' | 'auto_rotate'>,
  overrideCategoryId?: number | null,
): RotationResult {
  const list = enabledCategories(categories);
  if (list.length === 0) return { currentId: null, nextId: null, advanced: false };

  let currentId: number | null;
  if (overrideCategoryId != null && list.some((c) => c.id === overrideCategoryId)) {
    currentId = overrideCategoryId;
  } else if (state.auto_rotate === 1 && state.next_category_id != null && list.some((c) => c.id === state.next_category_id)) {
    currentId = state.next_category_id;
  } else if (state.current_category_id != null && list.some((c) => c.id === state.current_category_id)) {
    currentId = state.current_category_id;
  } else {
    currentId = list[0].id;
  }

  const next = nextCategoryAfter(list, currentId);
  return {
    currentId,
    nextId: next?.id ?? null,
    advanced: currentId !== state.current_category_id,
  };
}

/** Advance a full cycle for the rotation tester, returns the 5-step preview. */
export function simulateRotation(categories: MovieCategory[], startCurrentId: number | null, steps: number, autoRotate = true): Array<{ currentId: number | null; nextId: number | null }> {
  const out: Array<{ currentId: number | null; nextId: number | null }> = [];
  let state = { current_category_id: startCurrentId, next_category_id: nextCategoryAfter(categories, startCurrentId)?.id ?? null, auto_rotate: autoRotate ? 1 : 0 };
  for (let i = 0; i < steps; i++) {
    const res = resolveRotation(categories, state, null);
    out.push({ currentId: res.currentId, nextId: res.nextId });
    state = { current_category_id: res.currentId, next_category_id: res.nextId, auto_rotate: autoRotate ? 1 : 0 };
  }
  return out;
}

// ===== Poll results =====

/** Largest-remainder rounding so percentages add up to exactly 100. */
export function computePercentages(counts: number[]): number[] {
  const total = counts.reduce((a, b) => a + b, 0);
  if (total <= 0) return counts.map(() => 0);
  const raw = counts.map((c) => (c / total) * 100);
  const floors = raw.map((r) => Math.floor(r));
  let remainder = 100 - floors.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac);
  const result = [...floors];
  for (let k = 0; k < order.length && remainder > 0; k++, remainder--) result[order[k].i]++;
  return result;
}

export function buildBar(percent: number, width = 10): string {
  const filled = Math.round((Math.max(0, Math.min(100, percent)) / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}

// ===== Emoji progress bar (5 custom emoji slots: left + mids + right) =====
export interface BarEmojiSet {
  fullLeft: string;
  fullMid: string;
  fullRight: string;
  emptyLeft: string;
  emptyMid: string;
  emptyRight: string;
}

/**
 * Builds a 6-slot emoji bar (left + 4 mids + right). Slot 0 uses the "left"
 * pieces, the last slot the "right" pieces and everything in between the "mid"
 * pieces, so the bar always looks correct in visual left→right order. The whole
 * bar is wrapped in an LTR isolate (U+2066 … U+2069) so RTL Arabic text around
 * it cannot flip it.
 */
export function buildEmojiBar(percent: number, set: BarEmojiSet, slots = 6): string {
  const n = Math.max(2, Math.floor(slots));
  const pct = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const filled = Math.round((pct / 100) * n);
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const isFull = i < filled;
    if (i === 0) parts.push(isFull ? set.fullLeft : set.emptyLeft);
    else if (i === n - 1) parts.push(isFull ? set.fullRight : set.emptyRight);
    else parts.push(isFull ? set.fullMid : set.emptyMid);
  }
  return `\u2066${parts.join('')}\u2069`;
}

export function computePollResults(
  options: Array<{ id: number; movie_name: string; release_year: number | null; position: number }>,
  votes: Array<{ user_id: string; option_id: number }>,
): PollResults {
  const uniqueVoters = new Map<string, number>();
  for (const v of votes) uniqueVoters.set(v.user_id, v.option_id);

  const counts = new Map<number, number>();
  for (const opt of options) counts.set(opt.id, 0);
  for (const optionId of uniqueVoters.values()) counts.set(optionId, (counts.get(optionId) ?? 0) + 1);

  const totalVotes = uniqueVoters.size;
  const countsArr = options.map((o) => counts.get(o.id) ?? 0);
  const percents = computePercentages(countsArr);
  const maxVotes = Math.max(0, ...countsArr);
  const winnerIds = totalVotes > 0 ? options.filter((o, i) => countsArr[i] === maxVotes).map((o) => o.id) : [];
  const tie = totalVotes > 0 && winnerIds.length > 1;

  const entries: PollResultsEntry[] = options.map((o, i) => ({
    optionId: o.id,
    position: o.position,
    movieName: o.movie_name,
    releaseYear: o.release_year,
    votes: countsArr[i],
    percent: percents[i],
    bar: buildBar(percents[i]),
    isWinner: totalVotes > 0 && winnerIds.includes(o.id),
  }));

  entries.sort((a, b) => b.votes - a.votes || a.position - b.position);

  return { totalVotes, entries, winnerIds, tie, noVotes: totalVotes === 0 };
}

// ===== Poll lifecycle =====

export function isPollOpen(status: string, closesAt: number, now = Date.now()): boolean {
  return status === 'open' && now < closesAt;
}

export function pollRemainingMs(closesAt: number, now = Date.now()): number {
  return Math.max(0, closesAt - now);
}

export function formatDurationLabel(ms: number): string {
  const safe = Math.max(0, ms);
  const h = Math.floor(safe / 3_600_000);
  const m = Math.floor((safe % 3_600_000) / 60_000);
  if (h > 0 && m > 0) return `${h}h ${m}m`;
  if (h > 0) return `${h}h`;
  const s = Math.floor((safe % 60_000) / 1000);
  if (m > 0) return `${m}m`;
  return `${s}s`;
}

// ===== Roulette =====

export type RandomIntFn = (minInclusive: number, maxExclusive: number) => number;

export const cryptoRandomInt: RandomIntFn = (min, max) => randomInt(min, max);

export function pickRandomIndex(length: number, rng: RandomIntFn = cryptoRandomInt): number {
  if (length <= 0) throw new Error('pickRandomIndex: empty list');
  return rng(0, length);
}

export function pickRouletteWinner<T>(items: T[], rng: RandomIntFn = cryptoRandomInt): { item: T; index: number; random: number } {
  const index = pickRandomIndex(items.length, rng);
  return { item: items[index], index, random: index };
}

/**
 * Total clockwise rotation (degrees) so the given segment ends up under the
 * top pointer after `spins` full turns. A small jitter keeps repeats varied
 * while staying safely inside the winning segment.
 */
export function computeWheelTargetRotation(
  winnerIndex: number,
  segmentCount: number,
  spins = 4,
  jitterFraction = 0,
  rng: RandomIntFn = cryptoRandomInt,
): number {
  if (segmentCount <= 0) return 0;
  const seg = 360 / segmentCount;
  const center = (winnerIndex + 0.5) * seg;
  let target = (360 - (center % 360)) % 360;
  const maxJitter = seg * 0.25 * Math.max(0, Math.min(1, jitterFraction));
  if (maxJitter > 0) {
    const jitter = ((rng(0, 10_000) / 10_000) * 2 - 1) * maxJitter;
    target = (target + jitter + 360) % 360;
  }
  return 360 * Math.max(0, Math.floor(spins)) + target;
}

export function easeOutCubic(t: number): number { return 1 - Math.pow(1 - t, 3); }
export function easeOutQuint(t: number): number { return 1 - Math.pow(1 - t, 5); }
export function easeOutExpo(t: number): number { return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); }

export function applyEasing(kind: string, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (kind === 'easeOutQuint') return easeOutQuint(clamped);
  if (kind === 'easeOutExpo') return easeOutExpo(clamped);
  return easeOutCubic(clamped);
}

/** Frame rotations for an animated spin. */
export function buildSpinFrames(totalRotation: number, frameCount: number, easing = 'easeOutCubic'): number[] {
  const n = Math.max(2, Math.floor(frameCount));
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    out.push(totalRotation * applyEasing(easing, t));
  }
  out[n - 1] = totalRotation;
  return out;
}

// ===== Manager config validation =====

export const POLL_DURATIONS = [1, 3, 6, 12, 24, 48];

export function clampNumber(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function validateMovieManagerConfig(raw: unknown, fallback: MovieManagerConfig): { config: MovieManagerConfig; errors: string[] } {
  const errors: string[] = [];
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<MovieManagerConfig>;
  const clone = structuredClone(fallback);

  const bool = (v: unknown, def: boolean): boolean => (typeof v === 'boolean' ? v : def);
  const str = (v: unknown, def: string | null): string | null => (typeof v === 'string' && v.trim() ? v.trim() : v === null ? null : def);
  const id = (v: unknown, def: string | null): string | null => {
    if (v === null || v === '') return null;
    if (typeof v === 'string' && /^\d{17,20}$/.test(v.trim())) return v.trim();
    if (typeof v === 'string' && v.trim()) { errors.push(`معرّف غير صالح: ${v}`); return def; }
    return def;
  };
  const url = (v: unknown, def: string | null): string | null => {
    if (v === null || v === '') return null;
    if (typeof v === 'string' && isValidHttpUrl(v)) return v.trim();
    if (typeof v === 'string') errors.push(`رابط غير صالح: ${v.slice(0, 60)}`);
    return def;
  };

  const s = (input.suggestions ?? {}) as Partial<MovieManagerConfig['suggestions']>;
  clone.suggestions = {
    enabled: bool(s.enabled, clone.suggestions.enabled),
    channelId: id(s.channelId, clone.suggestions.channelId),
    testChannelId: id(s.testChannelId, clone.suggestions.testChannelId),
    maxPerMember: Math.floor(clampNumber(s.maxPerMember, 0, 25, clone.suggestions.maxPerMember)),
    allowDuplicateAcrossMembers: bool(s.allowDuplicateAcrossMembers, clone.suggestions.allowDuplicateAcrossMembers),
    buttonStyle: (['Primary', 'Secondary', 'Success', 'Danger'] as const).includes(s.buttonStyle as any) ? s.buttonStyle as any : clone.suggestions.buttonStyle,
    attendanceNoticeEnabled: bool(s.attendanceNoticeEnabled, clone.suggestions.attendanceNoticeEnabled),
    displayMemberAvatar: bool(s.displayMemberAvatar, clone.suggestions.displayMemberAvatar),
    useCategoryColor: bool(s.useCategoryColor, clone.suggestions.useCategoryColor),
    thumbnailUrl: url(s.thumbnailUrl, clone.suggestions.thumbnailUrl),
    imageUrl: url(s.imageUrl, clone.suggestions.imageUrl),
    footerIconUrl: url(s.footerIconUrl, clone.suggestions.footerIconUrl),
    embedColor: typeof s.embedColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(s.embedColor) ? s.embedColor : clone.suggestions.embedColor,
    mentionOutside: bool(s.mentionOutside, clone.suggestions.mentionOutside),
  };

  const p = (input.poll ?? {}) as Partial<MovieManagerConfig['poll']>;
  clone.poll = {
    channelId: id(p.channelId, clone.poll.channelId),
    announcementRoleId: id(p.announcementRoleId, clone.poll.announcementRoleId),
    resultsRoleId: id(p.resultsRoleId, clone.poll.resultsRoleId),
    durationMs: Math.round(clampNumber(p.durationMs, 60_000, 7 * 86_400_000, clone.poll.durationMs)),
    allowVoteChanges: bool(p.allowVoteChanges, clone.poll.allowVoteChanges),
    minMovies: Math.floor(clampNumber(p.minMovies, 2, 25, clone.poll.minMovies)),
    maxMovies: Math.floor(clampNumber(p.maxMovies, 2, 20, clone.poll.maxMovies)),
    autoClose: bool(p.autoClose, clone.poll.autoClose),
    publishResults: bool(p.publishResults, clone.poll.publishResults),
    tieAutoRoulette: bool(p.tieAutoRoulette, clone.poll.tieAutoRoulette),
    thumbnailUrl: url(p.thumbnailUrl, clone.poll.thumbnailUrl),
    imageUrl: url(p.imageUrl, clone.poll.imageUrl),
    closingImageUrl: url(p.closingImageUrl, clone.poll.closingImageUrl),
    authorName: str(p.authorName, clone.poll.authorName),
    authorIconUrl: url(p.authorIconUrl, clone.poll.authorIconUrl),
    footerIconUrl: url(p.footerIconUrl, clone.poll.footerIconUrl),
    showTimestamp: bool(p.showTimestamp, clone.poll.showTimestamp),
  };
  if (clone.poll.minMovies > clone.poll.maxMovies) {
    errors.push('الحد الأدنى للأفلام أكبر من الحد الأقصى');
    clone.poll.minMovies = clone.poll.maxMovies;
  }

  const r = (input.roulette ?? {}) as Partial<MovieManagerConfig['roulette']>;
  const hex = (v: unknown, def: string): string => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v : def);
  const segmentColors = Array.isArray(r.segmentColors)
    ? r.segmentColors.filter((x): x is string => typeof x === 'string' && /^#[0-9a-fA-F]{6}$/.test(x)).slice(0, 8)
    : clone.roulette.segmentColors;
  clone.roulette = {
    enabled: bool(r.enabled, clone.roulette.enabled),
    autoOnTie: bool(r.autoOnTie, clone.roulette.autoOnTie),
    theme: (['blade', 'silver', 'mono'] as const).includes(r.theme as any) ? r.theme as any : clone.roulette.theme,
    spinDurationMs: Math.round(clampNumber(r.spinDurationMs, 1500, 30_000, clone.roulette.spinDurationMs)),
    frames: Math.floor(clampNumber(r.frames, 4, 24, clone.roulette.frames)),
    spins: Math.floor(clampNumber(r.spins, 1, 10, clone.roulette.spins)),
    soundEnabled: bool(r.soundEnabled, clone.roulette.soundEnabled),
    pointerStyle: (['triangle', 'arrow', 'diamond'] as const).includes(r.pointerStyle as any) ? r.pointerStyle as any : clone.roulette.pointerStyle,
    easing: (['easeOutCubic', 'easeOutQuint', 'easeOutExpo'] as const).includes(r.easing as any) ? r.easing as any : clone.roulette.easing,
    backgroundColor: hex(r.backgroundColor, clone.roulette.backgroundColor),
    segmentColors: segmentColors.length >= 2 ? segmentColors : clone.roulette.segmentColors,
    textColor: hex(r.textColor, clone.roulette.textColor),
    resultImageUrl: url(r.resultImageUrl, clone.roulette.resultImageUrl),
  };

  return { config: clone, errors };
}
