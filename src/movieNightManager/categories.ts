// ============================================================
// Blade X — Movie Night Manager · Category rotation
// ============================================================
import {
  getMovieCategories, getMovieCategory, getMovieCategoryState, setMovieCategoryState,
  setSessionCategory, getSessionCategory,
} from './database.js';
import { resolveRotation, enabledCategories, nextCategoryAfter } from './logic.js';
import type { MovieCategory } from './types.js';

export interface CategoryPair { current: MovieCategory | null; next: MovieCategory | null; }

async function pairFromIds(currentId: number | null, nextId: number | null): Promise<CategoryPair> {
  const [current, next] = await Promise.all([getMovieCategory(currentId), getMovieCategory(nextId)]);
  return { current: current ?? null, next: next ?? null };
}

export async function getCategoryPair(): Promise<CategoryPair> {
  const state = await getMovieCategoryState();
  return pairFromIds(state.current_category_id, state.next_category_id);
}

/**
 * Called once when a Movie Night review session starts.
 * Persists the category of the movie that is starting and rotates the pointer.
 * Never advances twice for the same session (guarded by movie_session_categories PK).
 */
export async function onMovieSessionStarted(sessionId: number, overrideCategoryId?: number | null): Promise<CategoryPair> {
  const existing = await getSessionCategory(sessionId);
  if (existing) {
    const state = await getMovieCategoryState();
    return pairFromIds(existing.id, state.next_category_id);
  }

  const [categories, state] = await Promise.all([getMovieCategories(), getMovieCategoryState()]);
  const result = resolveRotation(categories, state, overrideCategoryId ?? null);
  await setSessionCategory(sessionId, result.currentId);
  await setMovieCategoryState(result.currentId, result.nextId, state.auto_rotate === 1);
  return pairFromIds(result.currentId, result.nextId);
}

export async function setCategoryPair(currentId: number | null, nextId: number | null, autoRotate: boolean): Promise<void> {
  await setMovieCategoryState(currentId, nextId, autoRotate);
}

export async function setAutoRotate(enabled: boolean): Promise<void> {
  const state = await getMovieCategoryState();
  await setMovieCategoryState(state.current_category_id, state.next_category_id, enabled);
}

/** The category suggestions should target: the upcoming movie's category. */
export async function getSuggestionCategory(): Promise<MovieCategory | null> {
  const [categories, state] = await Promise.all([getMovieCategories(), getMovieCategoryState()]);
  const list = enabledCategories(categories);
  if (list.length === 0) return null;
  const configuredNext = list.find((c) => c.id === state.next_category_id);
  if (configuredNext) return configuredNext;
  return nextCategoryAfter(list, state.current_category_id) ?? list[0];
}
