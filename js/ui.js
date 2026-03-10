/* ============================================================
   GAMEZONE — SHARED UI UTILITIES
   ============================================================ */
import {
  getSession, getCurrentUser, signOut,
  joinQueue, leaveQueue, findOpponent, createGame,
  subscribeQueue, unsub, getLeaderboard, getHistory
} from './supabase.js';

/* ── Toasts ───────────────────────────────────────────────── */
export function toast(msg, type = 'info', ms = 3400) {
  let wrap = document.getElementById('toasts');
  if (!wrap) {
    wrap = document.createElement('div');
    wrap.id = 'toasts';
    document.body.appendChild(wrap);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  const icon = { success:'✓', error:'✕', warning:'⚠', info:'ℹ' }[type] ?? 'ℹ';
  el.innerHTML = `<span class="t-icon">${icon}</span><span>${msg}</span>`;
  wrap.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    el.addEventListener('transitionend', () => el.remove(), { once: true });
  }, ms);
}

/* ── Format MM:SS ─────────────────────────────────────────── */
export function fmtTime(s) {
  return `${String(Math.floor(s / 60)).padStart(2,'0')}:${String(s % 60).padStart(2,'0')}`;
}

/* ── Auth guard ───────────────────────────────────────────── */
export async function requireAuth(redirectTo = '../index.html') {
  const s = await getSession();
  if (!s) { window.location.href = redirectTo; return null; }
  return s;
}

/* ── Nav user fill ────────────────────────────────────────── */
export function fillNav(profile) {
  const n = document.getElementById('nav-name');
  const ec = document.getElementById('nav-elo-chess');
  const ek = document.getElementById('nav-elo-checkers');
  if (n)  n.textContent  = profile.username;
  if (ec) ec.textContent = profile.elo_chess;
  if (ek) ek.textContent = profile.elo_checkers;
}

/* ── Matchmaking ──────────────────────────────────────────── */
export class Matchmaker {
  constructor(gameType, onFound) {
    this.type   = gameType;
    this.onFound = onFound;
    this.userId  = null;
    this.sub     = null;
    this.poll    = null;
    this.active  = false;
  }
  async start() {
    const s = await getSession();
    if (!s) return;
    this.userId = s.user.id;
    this.active = true;
    await joinQueue(this.userId, this.type);
    this.setUI(true);
    this.sub = subscribeQueue(this.type, () => this.tryMatch());
    await this.tryMatch();
    this.poll = setInterval(() => this.tryMatch(), 3000);
  }
  async tryMatch() {
    if (!this.active) return;
    const opp = await findOpponent(this.userId, this.type);
    if (!opp) return;
    await this.stop();
    const game = await createGame(this.userId, opp.player_id, this.type);
    document.querySelectorAll('.toast').forEach(t => t.remove());
    toast(`Matched! Playing vs ${opp.profiles.username}`, 'success');
    this.onFound(game);
  }
  async stop() {
    this.active = false;
    clearInterval(this.poll);
    if (this.sub) unsub(this.sub);
    if (this.userId) await leaveQueue(this.userId);
    this.setUI(false);
  }
  setUI(on) {
    const find   = document.getElementById('find-btn');
    const cancel = document.getElementById('cancel-btn');
    const spin   = document.getElementById('mm-spinner');
    if (find)   find.style.display   = on ? 'none' : 'inline-flex';
    if (cancel) cancel.style.display = on ? 'inline-flex' : 'none';
    if (spin)   spin.style.display   = on ? 'flex' : 'none';
  }
}

/* ── Leaderboard ──────────────────────────────────────────── */
export async function renderLeaderboard(containerId, type = 'chess') {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = '<div class="spinner"></div>';
  try {
    const rows  = await getLeaderboard(type, 50);
    const field = type === 'chess' ? 'elo_chess' : 'elo_checkers';
    const s     = await getSession();
    el.innerHTML = `<table class="lb-table">
      <thead><tr><th>#</th><th>Player</th><th>ELO</th><th>W</th><th>L</th><th>D</th><th>Win%</th></tr></thead>
      <tbody>${rows.map((p, i) => {
        const tot  = (p.wins + p.losses + p.draws) || 1;
        const pct  = Math.round((p.wins / tot) * 100);
        const me   = s && p.id === s.user.id;
        const badge = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : i + 1;
        const init  = p.username[0].toUpperCase();
        return `<tr class="${me ? 'is-me' : ''}">
          <td class="rank">${badge}</td>
          <td class="pname">
            ${p.avatar_url
              ? `<img src="${p.avatar_url}" class="av-sm" alt="">`
              : `<span class="av-init">${init}</span>`}
            ${p.username}${me ? ' <span class="you-tag">You</span>' : ''}
          </td>
          <td class="elo-val">${p[field]}</td>
          <td class="w-col">${p.wins}</td>
          <td class="l-col">${p.losses}</td>
          <td>${p.draws}</td>
          <td><div class="pct-wrap"><div class="pct-bar" style="width:${pct}%"></div></div>${pct}%</td>
        </tr>`;
      }).join('')}</tbody></table>`;
  } catch {
    el.innerHTML = '<p class="err-msg">Could not load leaderboard.</p>';
  }
}

/* ── Game History ─────────────────────────────────────────── */
export async function renderHistory(containerId, userId) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = '<div class="spinner"></div>';
  try {
    const games = await getHistory(userId, 30);
    if (!games.length) {
      el.innerHTML = '<p class="empty-msg">No games yet. Play to see your history!</p>';
      return;
    }
    el.innerHTML = games.map(g => {
      const me  = g.player1.id === userId;
      const opp = me ? g.player2 : g.player1;
      const res = g.winner_id === null ? 'Draw' : g.winner_id === userId ? 'Win' : 'Loss';
      const cls = res.toLowerCase();
      const dt  = new Date(g.ended_at || g.created_at)
        .toLocaleDateString('en-GB', { day:'2-digit', month:'short', year:'numeric' });
      return `<div class="hist-row ${cls}">
        <span class="res-badge ${cls}">${res}</span>
        <div class="hist-info">
          <span class="hist-type">${g.game_type}</span>
          <span class="hist-opp">vs ${opp.username}</span>
          <span class="hist-date">${dt}</span>
        </div>
        <span class="hist-icon">${g.game_type === 'chess' ? '♟' : '⬤'}</span>
      </div>`;
    }).join('');
  } catch {
    el.innerHTML = '<p class="err-msg">Could not load history.</p>';
  }
}

/* ── Sign-out button ──────────────────────────────────────── */
export function initSignOut(redirectTo = '../index.html') {
  document.querySelectorAll('[data-signout]').forEach(btn => {
    btn.addEventListener('click', async () => {
      await signOut();
      window.location.href = redirectTo;
    });
  });
}

/* ── Mobile nav burger ────────────────────────────────────── */
export function initBurger() {
  const burger = document.getElementById('burger');
  const drawer = document.getElementById('drawer');
  if (!burger || !drawer) return;
  burger.addEventListener('click', () => {
    const open = drawer.classList.toggle('open');
    burger.classList.toggle('open', open);
    document.body.style.overflow = open ? 'hidden' : '';
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) {
      drawer.classList.remove('open');
      burger.classList.remove('open');
      document.body.style.overflow = '';
    }
  });
  drawer.querySelectorAll('a').forEach(a => a.addEventListener('click', () => {
    drawer.classList.remove('open');
    burger.classList.remove('open');
    document.body.style.overflow = '';
  }));
}
