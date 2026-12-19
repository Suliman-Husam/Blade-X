// ============================================================
// Blade X — Movie Night Manager · Shared types
// ============================================================

export type ButtonStyleName = 'Primary' | 'Secondary' | 'Success' | 'Danger';

export interface SuggestionSettings {
  enabled: boolean;
  channelId: string | null;
  testChannelId: string | null;
  maxPerMember: number;
  allowDuplicateAcrossMembers: boolean;
  buttonStyle: ButtonStyleName;
  attendanceNoticeEnabled: boolean;
  displayMemberAvatar: boolean;
  useCategoryColor: boolean;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  footerIconUrl: string | null;
  embedColor: string;
  mentionOutside: boolean;
}

export interface PollSettings {
  channelId: string | null;
  announcementRoleId: string | null;
  resultsRoleId: string | null;
  durationMs: number;
  allowVoteChanges: boolean;
  minMovies: number;
  maxMovies: number;
  autoClose: boolean;
  publishResults: boolean;
  tieAutoRoulette: boolean;
  thumbnailUrl: string | null;
  imageUrl: string | null;
  closingImageUrl: string | null;
  authorName: string | null;
  authorIconUrl: string | null;
  footerIconUrl: string | null;
  showTimestamp: boolean;
}

export type PointerStyle = 'triangle' | 'arrow' | 'diamond';
export type SpinEasing = 'easeOutCubic' | 'easeOutQuint' | 'easeOutExpo';
export type RouletteTheme = 'blade' | 'silver' | 'mono';

export interface RouletteSettings {
  enabled: boolean;
  autoOnTie: boolean;
  theme: RouletteTheme;
  spinDurationMs: number;
  frames: number;
  spins: number;
  soundEnabled: boolean;
  pointerStyle: PointerStyle;
  easing: SpinEasing;
  backgroundColor: string;
  segmentColors: string[];
  textColor: string;
  resultImageUrl: string | null;
}

export interface MovieManagerConfig {
  enabled: boolean;
  suggestions: SuggestionSettings;
  poll: PollSettings;
  roulette: RouletteSettings;
}

// ===== DB rows =====
export interface MovieCategory {
  id: number;
  name: string;
  emoji_key: string;
  color: string;
  sort_order: number;
  enabled: number;
}

export interface MovieCategoryState {
  guild_id: string;
  current_category_id: number | null;
  next_category_id: number | null;
  auto_rotate: number;
  updated_at: number;
}

export type SuggestionStatus = 'pending' | 'approved' | 'rejected';

export interface MovieSuggestion {
  id: number;
  guild_id: string;
  session_id: number | null;
  category_id: number | null;
  user_id: string;
  movie_name: string;
  movie_key: string;
  release_year: number | null;
  poster_url: string | null;
  trailer_url: string | null;
  reason: string | null;
  status: SuggestionStatus;
  added_to_poll: number;
  channel_id: string | null;
  message_id: string | null;
  created_at: number;
  decided_at: number | null;
  decided_by: string | null;
}

export interface PollDesign {
  title?: string | null;
  description?: string | null;
  footer?: string | null;
  authorName?: string | null;
  authorIconUrl?: string | null;
  footerIconUrl?: string | null;
  thumbnailUrl?: string | null;
  imageUrl?: string | null;
  color?: string | null;
  showTimestamp?: boolean | null;
}

export interface MoviePoll {
  id: number;
  guild_id: string;
  session_id: number | null;
  channel_id: string;
  message_id: string | null;
  status: 'open' | 'closed';
  created_at: number;
  closes_at: number;
  closed_at: number | null;
  winner_option_id: number | null;
  tie_event_id: number | null;
  is_test: number;
  created_by: string | null;
  announcement_role_id: string | null;
  results_role_id: string | null;
  design: PollDesign | null;
}

export interface MoviePollOption {
  id: number;
  poll_id: number;
  suggestion_id: number | null;
  position: number;
  movie_name: string;
  movie_key: string;
  release_year: number | null;
  poster_url: string | null;
  trailer_url: string | null;
  emoji: string | null;
  final_votes: number | null;
}

export interface MoviePollDraft {
  id: number;
  guild_id: string;
  name: string;
  payload: string;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}

export interface MovieVote {
  poll_id: number;
  user_id: string;
  option_id: number;
  created_at: number;
  updated_at: number;
}

export interface MovieTieEvent {
  id: number;
  guild_id: string;
  poll_id: number | null;
  tied_option_ids: string;
  tied_movies: string;
  winner_option_id: number | null;
  winner_movie: string | null;
  method: string;
  random_value: string | null;
  animation_state: string | null;
  created_at: number;
  is_test: number;
}

export interface PollResultsEntry {
  optionId: number;
  position: number;
  movieName: string;
  releaseYear: number | null;
  votes: number;
  percent: number;
  bar: string;
  isWinner: boolean;
}

export interface PollResults {
  totalVotes: number;
  entries: PollResultsEntry[];
  winnerIds: number[];
  tie: boolean;
  noVotes: boolean;
}
