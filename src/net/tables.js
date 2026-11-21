// Every table and procedure name the game uses in its Supabase project, in one place. The
// project is shared with another app, so everything of ours carries the fairway_ prefix.
// Column names are the server's: fairway_profiles (id, display_name, created_at),
// fairway_saves (user_id, version, data, updated_at), fairway_scores (id, user_id,
// display_name, board, value, meta, created_at).
export const TABLES = Object.freeze({
  profiles: 'fairway_profiles',
  saves: 'fairway_saves',
  scores: 'fairway_scores',
});
export const RPCS = Object.freeze({
  newChallenge: 'fairway_new_challenge',
  deleteMyAccount: 'fairway_delete_my_account',
});
// Community holes (the level creator).
export const LEVEL_TABLES = Object.freeze({
  levels: 'fairway_levels',
  likes: 'fairway_level_likes',
  reports: 'fairway_level_reports',
});
export const LEVEL_RPCS = Object.freeze({
  like: 'fairway_level_like', // (p_level uuid) returns boolean: liked now
  report: 'fairway_level_report', // (p_level uuid, p_reason text)
  played: 'fairway_level_played', // (p_level uuid)
});
// Friends, handicaps, ghosts and the weekly major (all for verified players only).
// fairway_ratings (user_id, handicap -10 to 54, rounds, updated_at): own row only.
// fairway_ghosts (user_id, kind 'major' | 'round', key up to 40 characters, gross, data under
// 20 KB): own rows only, at most 60 a player. fairway_major_entries and fairway_major_results
// are read with named columns only (never select *, never user_id).
export const SOCIAL_TABLES = Object.freeze({
  ratings: 'fairway_ratings',
  ghosts: 'fairway_ghosts',
  majorEntries: 'fairway_major_entries',
  majorResults: 'fairway_major_results',
});
export const SOCIAL_RPCS = Object.freeze({
  friendRequest: 'fairway_friend_request', // (p_username) -> 'requested' | 'already requested' | 'already friends' | 'accepted'
  friendRespond: 'fairway_friend_respond', // (p_username, p_accept, p_block default false)
  friendRemove: 'fairway_friend_remove', // (p_username)
  myFriends: 'fairway_my_friends', // () -> rows: name, status, direction, handicap, rounds, since
  getGhost: 'fairway_get_ghost', // (p_username, p_kind, p_key) -> { gross, data } | null, friends only
  currentWeek: 'fairway_current_week', // () -> '2026-W47'
  majorInfo: 'fairway_major_info', // () -> { week, seconds_left }
  majorSubmit: 'fairway_major_submit', // (p_holes jsonb: 18 integers 1 to 12) -> { week, gross, attempts }
  majorFinalize: 'fairway_major_finalize', // (p_week) fills a finished week's results once
});
