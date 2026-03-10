/* ============================================================
   GAMEZONE — SUPABASE CLIENT & API
   Replace the two constants below with your project values:
   Supabase Dashboard → Project Settings → API
   ============================================================ */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://eiryozmjkzaplzxemtqt.supabase.co';
export const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImVpcnlvem1qa3phcGx6eGVtdHF0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzMxNjMwMjAsImV4cCI6MjA4ODczOTAyMH0.-YjJfb0N2QE5z7g3qYQWOGaGLZEo0lkeNhtEO0MWx1Q';
export const db = createClient(SUPABASE_URL, SUPABASE_KEY);

/* ── AUTH ─────────────────────────────────────────────────── */
export async function signUp(email, password, username) {
  const { data, error } = await db.auth.signUp({ email, password, options: { data: { username } } });
  if (error) throw error;
  if (data.user) {
    const { error: pe } = await db.from('profiles').insert({
      id: data.user.id, username, email,
      elo_chess: 1000, elo_checkers: 1000,
      wins: 0, losses: 0, draws: 0,
      created_at: new Date().toISOString()
    });
    if (pe) throw pe;
  }
  return data;
}

export async function signIn(email, password) {
  const { data, error } = await db.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const { error } = await db.auth.signOut();
  if (error) throw error;
}

export async function getSession() {
  const { data: { session } } = await db.auth.getSession();
  return session;
}

export async function getCurrentUser() {
  const s = await getSession();
  if (!s) return null;
  const { data, error } = await db.from('profiles').select('*').eq('id', s.user.id).single();
  if (error) throw error;
  return data;
}

/* ── PROFILES ─────────────────────────────────────────────── */
export async function getProfile(userId) {
  const { data, error } = await db.from('profiles').select('*').eq('id', userId).single();
  if (error) throw error;
  return data;
}

export async function updateProfile(userId, updates) {
  const { data, error } = await db.from('profiles').update(updates).eq('id', userId).select().single();
  if (error) throw error;
  return data;
}

/* ── MATCHMAKING ──────────────────────────────────────────── */
export async function joinQueue(userId, gameType) {
  await db.from('matchmaking_queue').delete().eq('player_id', userId);
  const { data, error } = await db.from('matchmaking_queue')
    .insert({ player_id: userId, game_type: gameType, joined_at: new Date().toISOString() })
    .select().single();
  if (error) throw error;
  return data;
}

export async function leaveQueue(userId) {
  await db.from('matchmaking_queue').delete().eq('player_id', userId);
}

export async function findOpponent(userId, gameType) {
  const { data } = await db.from('matchmaking_queue')
    .select('*, profiles(username, elo_chess, elo_checkers)')
    .eq('game_type', gameType)
    .neq('player_id', userId)
    .order('joined_at', { ascending: true })
    .limit(1)
    .maybeSingle();
  return data;
}

export async function createGame(p1Id, p2Id, gameType) {
  const board = gameType === 'chess' ? initialChess() : initialCheckers();
  const { data, error } = await db.from('games').insert({
    player1_id: p1Id, player2_id: p2Id,
    game_type: gameType, status: 'active',
    current_turn: p1Id, board_state: board,
    move_history: [], created_at: new Date().toISOString()
  }).select().single();
  if (error) throw error;
  await db.from('matchmaking_queue').delete().in('player_id', [p1Id, p2Id]);
  return data;
}

/* ── GAMES ────────────────────────────────────────────────── */
export async function getGame(gameId) {
  const { data, error } = await db.from('games').select(`
    *, 
    player1:profiles!games_player1_id_fkey(id,username,elo_chess,elo_checkers,avatar_url),
    player2:profiles!games_player2_id_fkey(id,username,elo_chess,elo_checkers,avatar_url)
  `).eq('id', gameId).single();
  if (error) throw error;
  return data;
}

export async function pushMove(gameId, newState, moveRecord, nextPlayerId) {
  const { error } = await db.from('games').update({
    board_state: newState,
    current_turn: nextPlayerId,
    move_history: db.sql`move_history || ${JSON.stringify([moveRecord])}::jsonb`
  }).eq('id', gameId);
  if (error) throw error;
}

export async function endGame(gameId, winnerId, reason = 'checkmate') {
  const game = await getGame(gameId);
  await db.from('games').update({
    status: 'finished', winner_id: winnerId,
    end_reason: reason, ended_at: new Date().toISOString()
  }).eq('id', gameId);

  // ELO update
  const p1 = await getProfile(game.player1_id);
  const p2 = await getProfile(game.player2_id);
  const field = game.game_type === 'chess' ? 'elo_chess' : 'elo_checkers';
  const isDraw = winnerId === null;
  const o1 = isDraw ? 0.5 : winnerId === game.player1_id ? 1 : 0;
  const o2 = isDraw ? 0.5 : winnerId === game.player2_id ? 1 : 0;
  const g1 = p1.wins + p1.losses + p1.draws;
  const g2 = p2.wins + p2.losses + p2.draws;
  const r1 = calcElo(p1[field], p2[field], o1, g1);
  const r2 = calcElo(p2[field], p1[field], o2, g2);
  await Promise.all([
    updateProfile(game.player1_id, { [field]: r1 }),
    updateProfile(game.player2_id, { [field]: r2 })
  ]);

  // Win/loss/draw counters
  if (isDraw) {
    await Promise.all([
      db.rpc('increment_draws', { uid: game.player1_id }),
      db.rpc('increment_draws', { uid: game.player2_id })
    ]);
  } else {
    const loserId = winnerId === game.player1_id ? game.player2_id : game.player1_id;
    await Promise.all([
      db.rpc('increment_wins',   { uid: winnerId }),
      db.rpc('increment_losses', { uid: loserId })
    ]);
  }
}

export async function getHistory(userId, limit = 30) {
  const { data, error } = await db.from('games').select(`
    id, game_type, status, winner_id, created_at, ended_at,
    player1:profiles!games_player1_id_fkey(id,username),
    player2:profiles!games_player2_id_fkey(id,username)
  `)
    .or(`player1_id.eq.${userId},player2_id.eq.${userId}`)
    .eq('status', 'finished')
    .order('ended_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

export async function getLeaderboard(gameType = 'chess', limit = 50) {
  const field = gameType === 'chess' ? 'elo_chess' : 'elo_checkers';
  const { data, error } = await db.from('profiles')
    .select(`id,username,${field},wins,losses,draws,avatar_url`)
    .order(field, { ascending: false }).limit(limit);
  if (error) throw error;
  return data;
}

/* ── REALTIME ─────────────────────────────────────────────── */
export function subscribeGame(gameId, cb) {
  return db.channel(`game:${gameId}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'games', filter: `id=eq.${gameId}` }, cb)
    .subscribe();
}

export function subscribeQueue(gameType, cb) {
  return db.channel(`queue:${gameType}`)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'matchmaking_queue', filter: `game_type=eq.${gameType}` }, cb)
    .subscribe();
}

export function unsub(channel) { db.removeChannel(channel); }

/* ── ELO CALCULATION ─────────────────────────────────────── */
function calcElo(myRating, oppRating, outcome, gamesPlayed) {
  const K        = gamesPlayed < 30 ? 32 : 16;
  const expected = 1 / (1 + Math.pow(10, (oppRating - myRating) / 400));
  return Math.max(100, Math.round(myRating + K * (outcome - expected)));
}

/* ── INITIAL BOARD STATES ────────────────────────────────── */
function initialCheckers() {
  const b = Array.from({ length: 8 }, () => Array(8).fill(0));
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 8; c++)
      if ((r + c) % 2 === 1) b[r][c] = 1; // black
  for (let r = 5; r < 8; r++)
    for (let c = 0; c < 8; c++)
      if ((r + c) % 2 === 1) b[r][c] = 2; // white
  return { board: b, turn: 'black' };
}

function initialChess() {
  return {
    board: [
      ['r','n','b','q','k','b','n','r'],
      ['p','p','p','p','p','p','p','p'],
      [null,null,null,null,null,null,null,null],
      [null,null,null,null,null,null,null,null],
      [null,null,null,null,null,null,null,null],
      [null,null,null,null,null,null,null,null],
      ['P','P','P','P','P','P','P','P'],
      ['R','N','B','Q','K','B','N','R']
    ],
    turn: 'white',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    enPassant: null,
    halfClock: 0,
    fullMove: 1
  };
}
