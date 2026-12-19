// ============================================================
// Blade X — Movie Night Manager · Config (stored in settings)
// ============================================================
import { getSetting, setSetting } from '../database.js';
import { validateMovieManagerConfig } from './logic.js';
import type { MovieManagerConfig } from './types.js';

export const MOVIE_MANAGER_CONFIG_KEY = 'movie_manager_config';

export const DEFAULT_MOVIE_MANAGER_CONFIG: MovieManagerConfig = {
  enabled: true,
  suggestions: {
    enabled: true,
    channelId: null,
    testChannelId: null,
    maxPerMember: 3,
    allowDuplicateAcrossMembers: true,
    buttonStyle: 'Secondary',
    attendanceNoticeEnabled: true,
    displayMemberAvatar: true,
    useCategoryColor: true,
    thumbnailUrl: null,
    imageUrl: null,
    footerIconUrl: null,
    embedColor: '#8e8e8e',
    mentionOutside: false,
  },
  poll: {
    channelId: null,
    announcementRoleId: null,
    resultsRoleId: null,
    durationMs: 6 * 3_600_000,
    allowVoteChanges: true,
    minMovies: 2,
    maxMovies: 10,
    autoClose: true,
    publishResults: true,
    tieAutoRoulette: true,
    thumbnailUrl: null,
    imageUrl: null,
    closingImageUrl: null,
    authorName: null,
    authorIconUrl: null,
    footerIconUrl: null,
    showTimestamp: true,
  },
  roulette: {
    enabled: true,
    autoOnTie: true,
    theme: 'blade',
    spinDurationMs: 9000,
    frames: 14,
    spins: 4,
    soundEnabled: false,
    pointerStyle: 'triangle',
    easing: 'easeOutCubic',
    backgroundColor: '#2a2a2a',
    segmentColors: ['#2a2a2a', '#8e8e8e', '#c3c3c3', '#ffffff'],
    textColor: '#ffffff',
    resultImageUrl: null,
  },
};

export function getMovieManagerConfig(): MovieManagerConfig {
  const raw = getSetting(MOVIE_MANAGER_CONFIG_KEY);
  if (!raw) return structuredClone(DEFAULT_MOVIE_MANAGER_CONFIG);
  try {
    const parsed = JSON.parse(raw);
    return validateMovieManagerConfig(parsed, DEFAULT_MOVIE_MANAGER_CONFIG).config;
  } catch {
    return structuredClone(DEFAULT_MOVIE_MANAGER_CONFIG);
  }
}

export async function saveMovieManagerConfig(patch: unknown): Promise<{ ok: boolean; config: MovieManagerConfig; errors: string[] }> {
  const current = getMovieManagerConfig();
  const merged = deepMerge(current, patch);
  const { config, errors } = validateMovieManagerConfig(merged, DEFAULT_MOVIE_MANAGER_CONFIG);
  await setSetting(MOVIE_MANAGER_CONFIG_KEY, JSON.stringify(config));
  return { ok: errors.length === 0, config, errors };
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (patch === null || patch === undefined) return base;
  if (Array.isArray(base) || typeof base !== 'object') return patch as T;
  if (typeof patch !== 'object' || Array.isArray(patch)) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[k] = k in out ? deepMerge((base as Record<string, unknown>)[k], v) : v;
  }
  return out as T;
}

export function movieManagerEnabled(): boolean {
  return getMovieManagerConfig().enabled;
}
