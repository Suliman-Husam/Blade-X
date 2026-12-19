// ============================================================
// Blade X — Movie Night Manager · Database layer (Turso)
// Safe, idempotent migrations. Uses the existing Blade X database.
// ============================================================
import { dbClient } from '../database.js';
import { config } from '../config.js';
import type {
  MovieCategory, MovieCategoryState, MoviePoll, MoviePollDraft, MoviePollOption, MovieSuggestion,
  MovieTieEvent, MovieVote, SuggestionStatus,
} from './types.js';

// ===== row mapping helpers =====
type RawRow = Record<string, unknown>;
const asStr = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const asNum = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));

function mapCategory(r: RawRow): MovieCategory {
  return {
    id: Number(r.id), name: String(r.name), emoji_key: String(r.emoji_key ?? 'movie'),
    color: String(r.color ?? '#8e8e8e'), banner_url: asStr(r.banner_url),
    sort_order: Number(r.sort_order ?? 0), enabled: Number(r.enabled ?? 1),
  };
}
function mapState(r: RawRow): MovieCategoryState {
  return {
    guild_id: String(r.guild_id),
    current_category_id: asNum(r.current_category_id),
    next_category_id: asNum(r.next_category_id),
    auto_rotate: Number(r.auto_rotate ?? 1),
    updated_at: Number(r.updated_at ?? 0),
  };
}
function mapSuggestion(r: RawRow): MovieSuggestion {
  return {
    id: Number(r.id), guild_id: String(r.guild_id), session_id: asNum(r.session_id),
    category_id: asNum(r.category_id), user_id: String(r.user_id), movie_name: String(r.movie_name),
    movie_key: String(r.movie_key), release_year: asNum(r.release_year), poster_url: asStr(r.poster_url),
    trailer_url: asStr(r.trailer_url), reason: asStr(r.reason), status: String(r.status) as SuggestionStatus,
    added_to_poll: Number(r.added_to_poll ?? 0), channel_id: asStr(r.channel_id), message_id: asStr(r.message_id),
    created_at: Number(r.created_at), decided_at: asNum(r.decided_at), decided_by: asStr(r.decided_by),
  };
}
function mapPoll(r: RawRow): MoviePoll {
  let design: import('./types.js').PollDesign | null = null;
  if (r.design_json) {
    try { design = JSON.parse(String(r.design_json)); } catch { design = null; }
  }
  return {
    id: Number(r.id), guild_id: String(r.guild_id), session_id: asNum(r.session_id),
    channel_id: String(r.channel_id), message_id: asStr(r.message_id),
    status: String(r.status) === 'closed' ? 'closed' : 'open',
    created_at: Number(r.created_at), closes_at: Number(r.closes_at), closed_at: asNum(r.closed_at),
    winner_option_id: asNum(r.winner_option_id), tie_event_id: asNum(r.tie_event_id),
    is_test: Number(r.is_test ?? 0), created_by: asStr(r.created_by),
    announcement_role_id: asStr(r.announcement_role_id), results_role_id: asStr(r.results_role_id),
    design,
  };
}
function mapOption(r: RawRow): MoviePollOption {
  return {
    id: Number(r.id), poll_id: Number(r.poll_id), suggestion_id: asNum(r.suggestion_id),
    position: Number(r.position), movie_name: String(r.movie_name), movie_key: String(r.movie_key),
    release_year: asNum(r.release_year), poster_url: asStr(r.poster_url), trailer_url: asStr(r.trailer_url),
    emoji: asStr(r.emoji), final_votes: asNum(r.final_votes),
  };
}
function mapTieEvent(r: RawRow): MovieTieEvent {
  return {
    id: Number(r.id), guild_id: String(r.guild_id), poll_id: asNum(r.poll_id),
    tied_option_ids: String(r.tied_option_ids ?? '[]'), tied_movies: String(r.tied_movies ?? '[]'),
    winner_option_id: asNum(r.winner_option_id), winner_movie: asStr(r.winner_movie),
    method: String(r.method ?? 'roulette'), random_value: asStr(r.random_value),
    animation_state: asStr(r.animation_state), created_at: Number(r.created_at), is_test: Number(r.is_test ?? 0),
  };
}

const DEFAULT_CATEGORIES: Array<{ name: string; emoji_key: string; color: string }> = [
  { name: 'Horror', emoji_key: 'category_horror', color: '#8e8e8e' },
  { name: 'Action', emoji_key: 'category_action', color: '#c3c3c3' },
  { name: 'Comedy', emoji_key: 'category_comedy', color: '#ffffff' },
  { name: 'Science Fiction', emoji_key: 'category_scifi', color: '#2a2a2a' },
  { name: 'Adventure', emoji_key: 'category_adventure', color: '#8e8e8e' },
];

// ============================================================
// Migration
// ============================================================
async function ensureColumn(table: string, column: string, ddl: string): Promise<void> {
  const res = await dbClient.execute(`PRAGMA table_info(${table})`);
  if (!res.rows.some((r) => String((r as RawRow).name) === column)) {
    await dbClient.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  }
}

export async function initMovieManagerDatabase(): Promise<void> {
  await dbClient.executeMultiple(`
    CREATE TABLE IF NOT EXISTS movie_categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      emoji_key TEXT NOT NULL DEFAULT 'movie',
      color TEXT DEFAULT '#8e8e8e',
      banner_url TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movie_category_state (
      guild_id TEXT PRIMARY KEY,
      current_category_id INTEGER,
      next_category_id INTEGER,
      auto_rotate INTEGER NOT NULL DEFAULT 1,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movie_session_categories (
      session_id INTEGER PRIMARY KEY,
      category_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movie_suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      session_id INTEGER,
      category_id INTEGER,
      user_id TEXT NOT NULL,
      movie_name TEXT NOT NULL,
      movie_key TEXT NOT NULL,
      release_year INTEGER,
      poster_url TEXT,
      trailer_url TEXT,
      reason TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      added_to_poll INTEGER NOT NULL DEFAULT 0,
      channel_id TEXT,
      message_id TEXT,
      created_at INTEGER NOT NULL,
      decided_at INTEGER,
      decided_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_movie_suggestions_cycle ON movie_suggestions(guild_id, session_id, status);
    CREATE INDEX IF NOT EXISTS idx_movie_suggestions_user ON movie_suggestions(guild_id, session_id, user_id);
    CREATE TABLE IF NOT EXISTS movie_polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      session_id INTEGER,
      channel_id TEXT NOT NULL,
      message_id TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      created_at INTEGER NOT NULL,
      closes_at INTEGER NOT NULL,
      closed_at INTEGER,
      winner_option_id INTEGER,
      tie_event_id INTEGER,
      is_test INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      announcement_role_id TEXT,
      results_role_id TEXT,
      announcement_message_id TEXT,
      results_message_id TEXT,
      design_json TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_movie_polls_status ON movie_polls(guild_id, status, closes_at);
    CREATE TABLE IF NOT EXISTS movie_poll_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      suggestion_id INTEGER,
      position INTEGER NOT NULL,
      movie_name TEXT NOT NULL,
      movie_key TEXT NOT NULL,
      release_year INTEGER,
      poster_url TEXT,
      trailer_url TEXT,
      emoji TEXT,
      final_votes INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_movie_poll_options_poll ON movie_poll_options(poll_id, position);
    CREATE TABLE IF NOT EXISTS movie_votes (
      poll_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      option_id INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (poll_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS movie_vote_changes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      old_option_id INTEGER,
      new_option_id INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movie_tie_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      poll_id INTEGER,
      tied_option_ids TEXT NOT NULL,
      tied_movies TEXT NOT NULL,
      winner_option_id INTEGER,
      winner_movie TEXT,
      method TEXT NOT NULL DEFAULT 'roulette',
      random_value TEXT,
      animation_state TEXT,
      created_at INTEGER NOT NULL,
      is_test INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS movie_poll_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      poll_id INTEGER NOT NULL,
      event_type TEXT NOT NULL,
      details TEXT,
      created_at INTEGER NOT NULL,
      UNIQUE(poll_id, event_type)
    );
    CREATE TABLE IF NOT EXISTS movie_poll_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id TEXT NOT NULL,
      name TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS movie_forum_sections (
      guild_id TEXT NOT NULL,
      category_id INTEGER NOT NULL,
      thread_id TEXT,
      starter_message_id TEXT,
      info_message_id TEXT,
      panel_message_id TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (guild_id, category_id)
    );
  `);

  // Keep migrations forward-compatible for databases created by earlier builds.
  await ensureColumn('movie_polls', 'announcement_message_id', 'TEXT');
  await ensureColumn('movie_polls', 'results_message_id', 'TEXT');
  await ensureColumn('movie_polls', 'design_json', 'TEXT');
  await ensureColumn('movie_poll_options', 'emoji', 'TEXT');
  await ensureColumn('movie_categories', 'color', "TEXT DEFAULT '#8e8e8e'");
  await ensureColumn('movie_categories', 'banner_url', 'TEXT');
  await ensureColumn('movie_forum_sections', 'info_message_id', 'TEXT');

  const count = await dbClient.execute('SELECT COUNT(*) AS c FROM movie_categories');
  const total = Number(count.rows[0]?.c ?? 0);
  if (total === 0) {
    const now = Date.now();
    const stmts = DEFAULT_CATEGORIES.map((c, i) => ({
      sql: 'INSERT INTO movie_categories (name, emoji_key, color, sort_order, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)',
      args: [c.name, c.emoji_key, c.color, i, now, now],
    }));
    await dbClient.batch(stmts, 'write');
  }

  // Ensure the guild state row exists (idempotent).
  const cats = await getMovieCategories();
  if (cats.length > 0) {
    await dbClient.execute({
      sql: `INSERT INTO movie_category_state (guild_id, current_category_id, next_category_id, auto_rotate, updated_at)
            VALUES (?, ?, ?, 1, ?) ON CONFLICT(guild_id) DO NOTHING`,
      args: [config.guildId, cats[cats.length - 1].id, cats[0].id, Date.now()],
    });
  }
}

// ============================================================
// Categories
// ============================================================
export async function getMovieCategories(): Promise<MovieCategory[]> {
  const res = await dbClient.execute('SELECT * FROM movie_categories ORDER BY sort_order, id');
  return res.rows.map((r) => mapCategory(r as RawRow));
}

export async function getMovieCategory(id: number | null): Promise<MovieCategory | undefined> {
  if (id === null) return undefined;
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_categories WHERE id = ?', args: [id] });
  const row = res.rows[0];
  return row ? mapCategory(row as RawRow) : undefined;
}

/** Atomically replace the category list (names, emoji keys, order, enabled). */
export async function saveMovieCategories(list: Array<{ id?: number; name: string; emoji_key: string; color?: string; banner_url?: string | null; enabled: number }>): Promise<MovieCategory[]> {
  const now = Date.now();
  const existing = await getMovieCategories();
  const keepIds = new Set(list.map((c) => c.id).filter((id): id is number => typeof id === 'number'));
  const stmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
  for (const old of existing) {
    if (!keepIds.has(old.id)) stmts.push({ sql: 'DELETE FROM movie_categories WHERE id = ?', args: [old.id] });
  }
  list.forEach((c, i) => {
    if (typeof c.id === 'number' && existing.some((e) => e.id === c.id)) {
      stmts.push({ sql: 'UPDATE movie_categories SET name = ?, emoji_key = ?, color = ?, banner_url = ?, sort_order = ?, enabled = ?, updated_at = ? WHERE id = ?', args: [c.name, c.emoji_key, c.color ?? '#8e8e8e', c.banner_url ?? null, i, c.enabled, now, c.id] });
    } else {
      stmts.push({ sql: 'INSERT INTO movie_categories (name, emoji_key, color, banner_url, sort_order, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', args: [c.name, c.emoji_key, c.color ?? '#8e8e8e', c.banner_url ?? null, i, c.enabled, now, now] });
    }
  });
  if (stmts.length > 0) await dbClient.batch(stmts, 'write');

  // Repair state pointers if a referenced category was removed.
  const after = await getMovieCategories();
  const state = await getMovieCategoryState();
  const valid = new Set(after.map((c) => c.id));
  const current = state.current_category_id !== null && valid.has(state.current_category_id) ? state.current_category_id : (after[0]?.id ?? null);
  const next = state.next_category_id !== null && valid.has(state.next_category_id) ? state.next_category_id : (after[1 % Math.max(1, after.length)]?.id ?? null);
  await setMovieCategoryState(current, next, state.auto_rotate === 1);
  return after;
}

export async function getMovieCategoryState(): Promise<MovieCategoryState> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_category_state WHERE guild_id = ?', args: [config.guildId] });
  const row = res.rows[0];
  if (row) return mapState(row as RawRow);
  const cats = await getMovieCategories();
  const state: MovieCategoryState = {
    guild_id: config.guildId,
    current_category_id: cats[cats.length - 1]?.id ?? null,
    next_category_id: cats[0]?.id ?? null,
    auto_rotate: 1,
    updated_at: Date.now(),
  };
  await dbClient.execute({
    sql: 'INSERT INTO movie_category_state (guild_id, current_category_id, next_category_id, auto_rotate, updated_at) VALUES (?, ?, ?, ?, ?)',
    args: [state.guild_id, state.current_category_id, state.next_category_id, state.auto_rotate, state.updated_at],
  });
  return state;
}

export async function setMovieCategoryState(currentId: number | null, nextId: number | null, autoRotate: boolean): Promise<void> {
  await dbClient.execute({
    sql: `INSERT INTO movie_category_state (guild_id, current_category_id, next_category_id, auto_rotate, updated_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(guild_id) DO UPDATE SET current_category_id = excluded.current_category_id,
            next_category_id = excluded.next_category_id, auto_rotate = excluded.auto_rotate, updated_at = excluded.updated_at`,
    args: [config.guildId, currentId, nextId, autoRotate ? 1 : 0, Date.now()],
  });
}

export async function setSessionCategory(sessionId: number, categoryId: number | null): Promise<void> {
  await dbClient.execute({
    sql: 'INSERT INTO movie_session_categories (session_id, category_id, created_at) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET category_id = excluded.category_id',
    args: [sessionId, categoryId, Date.now()],
  });
}

export async function getSessionCategory(sessionId: number): Promise<MovieCategory | undefined> {
  const res = await dbClient.execute({
    sql: `SELECT c.* FROM movie_session_categories sc JOIN movie_categories c ON c.id = sc.category_id WHERE sc.session_id = ?`,
    args: [sessionId],
  });
  const row = res.rows[0];
  return row ? mapCategory(row as RawRow) : undefined;
}

// ============================================================
// Suggestions
// ============================================================
export async function createMovieSuggestion(data: {
  session_id: number | null; category_id: number | null; user_id: string;
  movie_name: string; movie_key: string; release_year: number | null;
  poster_url: string | null; trailer_url: string | null; reason: string | null;
}): Promise<number> {
  const res = await dbClient.execute({
    sql: `INSERT INTO movie_suggestions
      (guild_id, session_id, category_id, user_id, movie_name, movie_key, release_year, poster_url, trailer_url, reason, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
    args: [config.guildId, data.session_id, data.category_id, data.user_id, data.movie_name, data.movie_key, data.release_year, data.poster_url, data.trailer_url, data.reason, Date.now()],
  });
  return Number(res.lastInsertRowid);
}

export async function getMovieSuggestion(id: number): Promise<MovieSuggestion | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_suggestions WHERE id = ?', args: [id] });
  const row = res.rows[0];
  return row ? mapSuggestion(row as RawRow) : undefined;
}

export async function listMovieSuggestions(opts: { sessionId?: number | null; status?: string; limit?: number } = {}): Promise<MovieSuggestion[]> {
  const where: string[] = ['guild_id = ?'];
  const args: Array<string | number> = [config.guildId];
  if (opts.sessionId !== undefined && opts.sessionId !== null) { where.push('session_id = ?'); args.push(opts.sessionId); }
  if (opts.status) { where.push('status = ?'); args.push(opts.status); }
  args.push(opts.limit ?? 100);
  const res = await dbClient.execute({
    sql: `SELECT * FROM movie_suggestions WHERE ${where.join(' AND ')} ORDER BY created_at DESC LIMIT ?`,
    args,
  });
  return res.rows.map((r) => mapSuggestion(r as RawRow));
}

export async function countUserSuggestions(sessionId: number | null, userId: string): Promise<number> {
  const res = await dbClient.execute({
    sql: 'SELECT COUNT(*) AS c FROM movie_suggestions WHERE guild_id = ? AND user_id = ? AND (session_id = ? OR (? IS NULL AND session_id IS NULL))',
    args: [config.guildId, userId, sessionId, sessionId],
  });
  return Number(res.rows[0]?.c ?? 0);
}

export async function findSuggestionByMovieKey(sessionId: number | null, movieKey: string): Promise<MovieSuggestion | undefined> {
  const res = await dbClient.execute({
    sql: `SELECT * FROM movie_suggestions WHERE guild_id = ? AND movie_key = ? AND status != 'rejected'
          AND (session_id = ? OR (? IS NULL AND session_id IS NULL)) ORDER BY created_at DESC LIMIT 1`,
    args: [config.guildId, movieKey, sessionId, sessionId],
  });
  const row = res.rows[0];
  return row ? mapSuggestion(row as RawRow) : undefined;
}

/** Latest suggestion by a member in one forum section (used for the per-section cooldown). */
export async function getLatestUserSuggestionInCategory(userId: string, categoryId: number): Promise<MovieSuggestion | undefined> {
  const res = await dbClient.execute({
    sql: 'SELECT * FROM movie_suggestions WHERE guild_id = ? AND user_id = ? AND category_id = ? ORDER BY created_at DESC LIMIT 1',
    args: [config.guildId, userId, categoryId],
  });
  const row = res.rows[0];
  return row ? mapSuggestion(row as RawRow) : undefined;
}

export async function updateMovieSuggestionStatus(id: number, status: SuggestionStatus, decidedBy: string | null): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE movie_suggestions SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?',
    args: [status, status === 'pending' ? null : Date.now(), status === 'pending' ? null : decidedBy, id],
  });
}

export async function setSuggestionAddedToPoll(id: number, added: boolean): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_suggestions SET added_to_poll = ? WHERE id = ?', args: [added ? 1 : 0, id] });
}

export async function setSuggestionMessage(id: number, channelId: string | null, messageId: string | null): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_suggestions SET channel_id = ?, message_id = ? WHERE id = ?', args: [channelId, messageId, id] });
}

export async function deleteMovieSuggestion(id: number): Promise<void> {
  await dbClient.execute({ sql: 'DELETE FROM movie_suggestions WHERE id = ?', args: [id] });
}

// ============================================================
// Polls
// ============================================================
export async function createMoviePoll(data: {
  session_id: number | null; channel_id: string; closes_at: number; created_by: string | null;
  announcement_role_id: string | null; results_role_id: string | null; is_test?: boolean;
  design_json?: string | null;
}, options: Array<{ suggestion_id: number | null; movie_name: string; movie_key: string; release_year: number | null; poster_url: string | null; trailer_url: string | null; emoji?: string | null }>): Promise<number> {
  const now = Date.now();
  const stmts: Array<{ sql: string; args: Array<string | number | null> }> = [
    {
      sql: `INSERT INTO movie_polls (guild_id, session_id, channel_id, status, created_at, closes_at, is_test, created_by, announcement_role_id, results_role_id, design_json)
            VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
      args: [config.guildId, data.session_id, data.channel_id, now, data.closes_at, data.is_test ? 1 : 0, data.created_by, data.announcement_role_id, data.results_role_id, data.design_json ?? null],
    },
  ];
  options.forEach((o, i) => {
    stmts.push({
      // MAX(id) is the poll inserted above inside this same write transaction.
      // last_insert_rowid() cannot be used per option: it changes after each option insert.
      sql: `INSERT INTO movie_poll_options (poll_id, suggestion_id, position, movie_name, movie_key, release_year, poster_url, trailer_url, emoji)
            VALUES ((SELECT MAX(id) FROM movie_polls), ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [o.suggestion_id, i, o.movie_name, o.movie_key, o.release_year, o.poster_url, o.trailer_url, o.emoji ?? null],
    });
  });
  const results = await dbClient.batch(stmts, 'write');
  return Number(results[0]?.lastInsertRowid ?? 0);
}

export async function getMoviePoll(id: number): Promise<MoviePoll | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_polls WHERE id = ?', args: [id] });
  const row = res.rows[0];
  return row ? mapPoll(row as RawRow) : undefined;
}

export async function getOpenMoviePolls(): Promise<MoviePoll[]> {
  const res = await dbClient.execute({ sql: "SELECT * FROM movie_polls WHERE guild_id = ? AND status = 'open' ORDER BY closes_at", args: [config.guildId] });
  return res.rows.map((r) => mapPoll(r as RawRow));
}

export async function getDueMoviePolls(now = Date.now()): Promise<MoviePoll[]> {
  const res = await dbClient.execute({ sql: "SELECT * FROM movie_polls WHERE guild_id = ? AND status = 'open' AND closes_at <= ?", args: [config.guildId, now] });
  return res.rows.map((r) => mapPoll(r as RawRow));
}

export async function getClosedMoviePollsPendingResults(): Promise<MoviePoll[]> {
  const res = await dbClient.execute({
    sql: `SELECT p.* FROM movie_polls p WHERE p.guild_id = ? AND p.status = 'closed'
          AND NOT EXISTS (SELECT 1 FROM movie_poll_events e WHERE e.poll_id = p.id AND e.event_type = 'results')
          ORDER BY p.closed_at LIMIT 20`,
    args: [config.guildId],
  });
  return res.rows.map((r) => mapPoll(r as RawRow));
}

export async function getRecentMoviePolls(limit = 30): Promise<MoviePoll[]> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_polls WHERE guild_id = ? AND is_test = 0 ORDER BY created_at DESC LIMIT ?', args: [config.guildId, limit] });
  return res.rows.map((r) => mapPoll(r as RawRow));
}

export async function getOpenPollForSession(sessionId: number): Promise<MoviePoll | undefined> {
  const res = await dbClient.execute({
    sql: "SELECT * FROM movie_polls WHERE guild_id = ? AND session_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 1",
    args: [config.guildId, sessionId],
  });
  const row = res.rows[0];
  return row ? mapPoll(row as RawRow) : undefined;
}

/** Atomic open→closed transition. Returns true only for the caller that closed it. */
export async function markMoviePollClosed(id: number): Promise<boolean> {
  const res = await dbClient.execute({
    sql: "UPDATE movie_polls SET status = 'closed', closed_at = ? WHERE id = ? AND status = 'open'",
    args: [Date.now(), id],
  });
  return res.rowsAffected > 0;
}

export async function setMoviePollMessage(id: number, channelId: string, messageId: string): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_polls SET channel_id = ?, message_id = ?, announcement_message_id = ? WHERE id = ?', args: [channelId, messageId, messageId, id] });
}

export async function setMoviePollResultsMessage(id: number, messageId: string | null): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_polls SET results_message_id = ? WHERE id = ?', args: [messageId, id] });
}

export async function setMoviePollWinner(id: number, winnerOptionId: number | null): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_polls SET winner_option_id = ? WHERE id = ?', args: [winnerOptionId, id] });
}

export async function setMoviePollTieEvent(id: number, tieEventId: number | null): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_polls SET tie_event_id = ? WHERE id = ?', args: [tieEventId, id] });
}

export async function getMoviePollOptions(pollId: number): Promise<MoviePollOption[]> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_poll_options WHERE poll_id = ? ORDER BY position', args: [pollId] });
  return res.rows.map((r) => mapOption(r as RawRow));
}

export async function getMoviePollVotes(pollId: number): Promise<MovieVote[]> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_votes WHERE poll_id = ?', args: [pollId] });
  return res.rows.map((r) => ({ poll_id: Number(r.poll_id), user_id: String(r.user_id), option_id: Number(r.option_id), created_at: Number(r.created_at), updated_at: Number(r.updated_at) }));
}

export async function getMovieVote(pollId: number, userId: string): Promise<MovieVote | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_votes WHERE poll_id = ? AND user_id = ?', args: [pollId, userId] });
  const r = res.rows[0];
  if (!r) return undefined;
  return { poll_id: Number(r.poll_id), user_id: String(r.user_id), option_id: Number(r.option_id), created_at: Number(r.created_at), updated_at: Number(r.updated_at) };
}

/** Save/change a vote atomically and record the change. */
export async function saveMovieVote(pollId: number, userId: string, optionId: number, previousOptionId: number | null): Promise<void> {
  const now = Date.now();
  const stmts: Array<{ sql: string; args: Array<string | number | null> }> = [
    {
      // The WHERE EXISTS guard makes the write a no-op if the poll closed in the meantime.
      sql: `INSERT INTO movie_votes (poll_id, user_id, option_id, created_at, updated_at)
            SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM movie_polls WHERE id = ? AND status = 'open' AND closes_at > ?)
            ON CONFLICT(poll_id, user_id) DO UPDATE SET option_id = excluded.option_id, updated_at = excluded.updated_at`,
      args: [pollId, userId, optionId, now, now, pollId, now],
    },
  ];
  if (previousOptionId !== null && previousOptionId !== optionId) {
    stmts.push({
      sql: `INSERT INTO movie_vote_changes (poll_id, user_id, old_option_id, new_option_id, created_at)
            SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM movie_votes WHERE poll_id = ? AND user_id = ? AND option_id = ?)`,
      args: [pollId, userId, previousOptionId, optionId, now, pollId, userId, optionId],
    });
  }
  await dbClient.batch(stmts, 'write');
}

export async function getMovieVoteChanges(pollId: number): Promise<Array<{ user_id: string; old_option_id: number | null; new_option_id: number; created_at: number }>> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_vote_changes WHERE poll_id = ? ORDER BY created_at', args: [pollId] });
  return res.rows.map((r) => ({ user_id: String(r.user_id), old_option_id: asNum(r.old_option_id), new_option_id: Number(r.new_option_id), created_at: Number(r.created_at) }));
}

export async function setMoviePollOptionVotes(pollId: number, counts: Map<number, number>): Promise<void> {
  const stmts = [...counts.entries()].map(([optionId, votes]) => ({
    sql: 'UPDATE movie_poll_options SET final_votes = ? WHERE id = ? AND poll_id = ?',
    args: [votes, optionId, pollId],
  }));
  if (stmts.length > 0) await dbClient.batch(stmts, 'write');
}

// ===== idempotent poll events =====
export async function claimMoviePollEvent(pollId: number, eventType: string, details: string | null = null): Promise<boolean> {
  const res = await dbClient.execute({
    sql: 'INSERT OR IGNORE INTO movie_poll_events (poll_id, event_type, details, created_at) VALUES (?, ?, ?, ?)',
    args: [pollId, eventType, details, Date.now()],
  });
  return res.rowsAffected > 0;
}

export async function hasMoviePollEvent(pollId: number, eventType: string): Promise<boolean> {
  const res = await dbClient.execute({ sql: 'SELECT 1 FROM movie_poll_events WHERE poll_id = ? AND event_type = ?', args: [pollId, eventType] });
  return res.rows.length > 0;
}

// ============================================================
// Poll drafts (independent from member suggestions)
// ============================================================
export async function listMoviePollDrafts(): Promise<MoviePollDraft[]> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_poll_drafts WHERE guild_id = ? ORDER BY updated_at DESC', args: [config.guildId] });
  return res.rows.map((r) => ({
    id: Number(r.id), guild_id: String(r.guild_id), name: String(r.name), payload: String(r.payload),
    created_by: asStr(r.created_by), created_at: Number(r.created_at), updated_at: Number(r.updated_at),
  }));
}

export async function getMoviePollDraft(id: number): Promise<MoviePollDraft | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_poll_drafts WHERE id = ? AND guild_id = ?', args: [id, config.guildId] });
  const r = res.rows[0];
  if (!r) return undefined;
  return { id: Number(r.id), guild_id: String(r.guild_id), name: String(r.name), payload: String(r.payload), created_by: asStr(r.created_by), created_at: Number(r.created_at), updated_at: Number(r.updated_at) };
}

export async function saveMoviePollDraft(data: { id?: number | null; name: string; payload: string; createdBy: string | null }): Promise<number> {
  const now = Date.now();
  if (data.id) {
    await dbClient.execute({ sql: 'UPDATE movie_poll_drafts SET name = ?, payload = ?, updated_at = ? WHERE id = ? AND guild_id = ?', args: [data.name, data.payload, now, data.id, config.guildId] });
    return data.id;
  }
  const res = await dbClient.execute({
    sql: 'INSERT INTO movie_poll_drafts (guild_id, name, payload, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    args: [config.guildId, data.name, data.payload, data.createdBy, now, now],
  });
  return Number(res.lastInsertRowid);
}

export async function deleteMoviePollDraft(id: number): Promise<void> {
  await dbClient.execute({ sql: 'DELETE FROM movie_poll_drafts WHERE id = ? AND guild_id = ?', args: [id, config.guildId] });
}

// ============================================================
// Tie events / roulette
// ============================================================
export async function createMovieTieEvent(data: {
  poll_id: number | null; tiedOptionIds: number[]; tiedMovies: string[];
  winnerOptionId: number | null; winnerMovie: string | null;
  method: string; randomValue: string | null; isTest?: boolean;
}): Promise<number> {
  const res = await dbClient.execute({
    sql: `INSERT INTO movie_tie_events (guild_id, poll_id, tied_option_ids, tied_movies, winner_option_id, winner_movie, method, random_value, created_at, is_test)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [config.guildId, data.poll_id, JSON.stringify(data.tiedOptionIds), JSON.stringify(data.tiedMovies), data.winnerOptionId, data.winnerMovie, data.method, data.randomValue, Date.now(), data.isTest ? 1 : 0],
  });
  return Number(res.lastInsertRowid);
}

export async function updateMovieTieAnimationState(id: number, state: string): Promise<void> {
  await dbClient.execute({ sql: 'UPDATE movie_tie_events SET animation_state = ? WHERE id = ?', args: [state, id] });
}

export async function getMovieTieEvent(id: number): Promise<MovieTieEvent | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_tie_events WHERE id = ?', args: [id] });
  const row = res.rows[0];
  return row ? mapTieEvent(row as RawRow) : undefined;
}

export async function listMovieTieEvents(limit = 50, includeTest = false): Promise<MovieTieEvent[]> {
  const res = await dbClient.execute({
    sql: `SELECT * FROM movie_tie_events WHERE guild_id = ? ${includeTest ? '' : 'AND is_test = 0'} ORDER BY created_at DESC LIMIT ?`,
    args: [config.guildId, limit],
  });
  return res.rows.map((r) => mapTieEvent(r as RawRow));
}

// ============================================================
// Forum suggestion sections
// ============================================================
export interface MovieForumSection {
  guild_id: string;
  category_id: number;
  thread_id: string | null;
  starter_message_id: string | null;
  info_message_id: string | null;
  panel_message_id: string | null;
  created_at: number;
  updated_at: number;
}

function mapForumSection(r: RawRow): MovieForumSection {
  return {
    guild_id: String(r.guild_id), category_id: Number(r.category_id),
    thread_id: asStr(r.thread_id), starter_message_id: asStr(r.starter_message_id),
    info_message_id: asStr(r.info_message_id),
    panel_message_id: asStr(r.panel_message_id),
    created_at: Number(r.created_at), updated_at: Number(r.updated_at),
  };
}

export async function getForumSections(): Promise<MovieForumSection[]> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_forum_sections WHERE guild_id = ? ORDER BY category_id', args: [config.guildId] });
  return res.rows.map((r) => mapForumSection(r as RawRow));
}

export async function getForumSection(categoryId: number): Promise<MovieForumSection | undefined> {
  const res = await dbClient.execute({ sql: 'SELECT * FROM movie_forum_sections WHERE guild_id = ? AND category_id = ?', args: [config.guildId, categoryId] });
  const row = res.rows[0];
  return row ? mapForumSection(row as RawRow) : undefined;
}

export async function upsertForumSection(data: { categoryId: number; threadId: string | null; starterMessageId: string | null; infoMessageId?: string | null; panelMessageId: string | null }): Promise<void> {
  const now = Date.now();
  await dbClient.execute({
    sql: `INSERT INTO movie_forum_sections (guild_id, category_id, thread_id, starter_message_id, info_message_id, panel_message_id, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(guild_id, category_id) DO UPDATE SET
            thread_id = excluded.thread_id, starter_message_id = excluded.starter_message_id,
            info_message_id = COALESCE(excluded.info_message_id, movie_forum_sections.info_message_id),
            panel_message_id = excluded.panel_message_id, updated_at = excluded.updated_at`,
    args: [config.guildId, data.categoryId, data.threadId, data.starterMessageId, data.infoMessageId ?? null, data.panelMessageId, now, now],
  });
}

export async function setForumInfoMessage(categoryId: number, messageId: string | null): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE movie_forum_sections SET info_message_id = ?, updated_at = ? WHERE guild_id = ? AND category_id = ?',
    args: [messageId, Date.now(), config.guildId, categoryId],
  });
}

export async function setForumPanelMessage(categoryId: number, panelMessageId: string | null): Promise<void> {
  await dbClient.execute({
    sql: 'UPDATE movie_forum_sections SET panel_message_id = ?, updated_at = ? WHERE guild_id = ? AND category_id = ?',
    args: [panelMessageId, Date.now(), config.guildId, categoryId],
  });
}

export async function deleteForumSection(categoryId: number): Promise<void> {
  await dbClient.execute({ sql: 'DELETE FROM movie_forum_sections WHERE guild_id = ? AND category_id = ?', args: [config.guildId, categoryId] });
}

// ============================================================
// History
// ============================================================
export interface MovieHistoryRow {
  session_id: number;
  movie_name: string;
  status: string;
  started_at: number;
  closed_at: number | null;
  ratings_count: number;
  average_rating: number | null;
  category_name: string | null;
  suggestions_count: number;
  poll_id: number | null;
  poll_status: string | null;
  poll_closes_at: number | null;
  participants: number;
  winner_movie: string | null;
  tie_winner: string | null;
  roulette_at: number | null;
}

export async function getMovieHistory(limit = 50): Promise<MovieHistoryRow[]> {
  const res = await dbClient.execute({
    sql: `SELECT s.id AS session_id, s.movie_name, s.status, s.started_at, s.closed_at,
        (SELECT COUNT(*) FROM movie_ratings r WHERE r.session_id = s.id AND r.rating > 0) AS ratings_count,
        (SELECT AVG(r.rating) FROM movie_ratings r WHERE r.session_id = s.id AND r.rating > 0) AS average_rating,
        (SELECT c.name FROM movie_session_categories sc JOIN movie_categories c ON c.id = sc.category_id WHERE sc.session_id = s.id) AS category_name,
        (SELECT COUNT(*) FROM movie_suggestions sg WHERE sg.session_id = s.id) AS suggestions_count,
        p.id AS poll_id, p.status AS poll_status, p.closes_at AS poll_closes_at,
        CASE WHEN p.status = 'closed' THEN (SELECT COUNT(*) FROM movie_votes v WHERE v.poll_id = p.id) ELSE NULL END AS participants,
        (SELECT o.movie_name FROM movie_poll_options o WHERE o.id = p.winner_option_id) AS winner_movie,
        t.winner_movie AS tie_winner, t.created_at AS roulette_at
      FROM movie_sessions s
      LEFT JOIN movie_polls p ON p.id = (SELECT MAX(id) FROM movie_polls WHERE session_id = s.id AND is_test = 0)
      LEFT JOIN movie_tie_events t ON t.id = p.tie_event_id
      ORDER BY s.started_at DESC LIMIT ?`,
    args: [limit],
  });
  return res.rows.map((r) => ({
    session_id: Number(r.session_id),
    movie_name: String(r.movie_name),
    status: String(r.status),
    started_at: Number(r.started_at),
    closed_at: asNum(r.closed_at),
    ratings_count: Number(r.ratings_count ?? 0),
    average_rating: asNum(r.average_rating),
    category_name: asStr(r.category_name),
    suggestions_count: Number(r.suggestions_count ?? 0),
    poll_id: asNum(r.poll_id),
    poll_status: asStr(r.poll_status),
    poll_closes_at: asNum(r.poll_closes_at),
    participants: Number(r.participants ?? 0),
    winner_movie: asStr(r.winner_movie),
    tie_winner: asStr(r.tie_winner),
    roulette_at: asNum(r.roulette_at),
  }));
}
