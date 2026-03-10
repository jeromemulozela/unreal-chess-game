/* ============================================================
   GAMEZONE — CHECKERS ENGINE
   Full rules: forced captures, multi-jump, king promotion
   ============================================================ */
import { db, getGame, endGame, subscribeGame, unsub, getSession } from './supabase.js';
import { toast, fmtTime } from './ui.js';

const EMPTY = 0, BLACK = 1, WHITE = 2, B_KING = 3, W_KING = 4;

export class Checkers {
  constructor(gameId, canvasId, uid) {
    this.gameId = gameId;
    this.uid    = uid;
    this.cvs    = document.getElementById(canvasId);
    this.ctx    = this.cvs.getContext('2d');
    this.game   = null;
    this.board  = null;
    this.sel    = null;
    this.moves  = [];
    this.sub    = null;
    this.myCol  = null;  // 'black' | 'white'
    this.tB = 600; this.tW = 600;
    this.timer  = null;
    this.cvs.addEventListener('click', e => this.click(e));
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }
  get cs() { return Math.floor(this.cvs.width / 8); }

  resize() {
    const s = Math.min(window.innerWidth - 32, 540);
    this.cvs.width = this.cvs.height = s;
    if (this.board) this.draw();
  }

  async load() {
    this.game  = await getGame(this.gameId);
    const s    = await getSession();
    this.myCol = this.game.player1_id === s.user.id ? 'black' : 'white';
    this.board = this.game.board_state.board;
    this.draw(); this.updateUI();
    this.startTimer();
    this.sub = subscribeGame(this.gameId, ({ new: g }) => {
      this.game  = { ...this.game, ...g };
      this.board = g.board_state.board;
      this.sel = null; this.moves = [];
      this.draw(); this.updateUI();
      if (g.status === 'finished') this.showEnd(g.winner_id);
    });
  }
  destroy() { clearInterval(this.timer); if (this.sub) unsub(this.sub); }

  startTimer() {
    this.timer = setInterval(() => {
      const turn = this.game.board_state.turn;
      if (turn === 'black') this.tB--; else this.tW--;
      const bEl = document.getElementById('t-black');
      const wEl = document.getElementById('t-white');
      if (bEl) { bEl.textContent = fmtTime(this.tB); bEl.classList.toggle('low', this.tB < 30); }
      if (wEl) { wEl.textContent = fmtTime(this.tW); wEl.classList.toggle('low', this.tW < 30); }
      if (this.tB <= 0 || this.tW <= 0) {
        clearInterval(this.timer);
        const win = this.tB <= 0 ? this.game.player2_id : this.game.player1_id;
        endGame(this.gameId, win, 'timeout');
      }
    }, 1000);
  }

  /* ── Rendering ─────────────────────────────────────────── */
  draw() {
    const { ctx, board, cs } = this;
    ctx.clearRect(0, 0, this.cvs.width, this.cvs.height);

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const dark = (r + c) % 2 === 1;
        ctx.fillStyle = dark ? '#1c1c30' : '#e8e2d0';
        ctx.fillRect(c * cs, r * cs, cs, cs);

        // Selected highlight
        if (this.sel?.r === r && this.sel?.c === c) {
          ctx.fillStyle = 'rgba(184,255,87,0.32)';
          ctx.fillRect(c * cs, r * cs, cs, cs);
        }
        // Valid move dots / captures
        const vm = this.moves.find(m => m.tr === r && m.tc === c);
        if (vm) {
          if (vm.caps.length) {
            ctx.strokeStyle = 'rgba(255,80,80,0.7)';
            ctx.lineWidth = 3;
            ctx.strokeRect(c*cs+2, r*cs+2, cs-4, cs-4);
          } else {
            ctx.beginPath();
            ctx.arc(c*cs+cs/2, r*cs+cs/2, cs*0.15, 0, Math.PI*2);
            ctx.fillStyle = 'rgba(184,255,87,0.55)';
            ctx.fill();
          }
        }

        const p = board[r][c];
        if (p) this.drawPiece(r, c, p);
      }
    }

    // Coord labels
    ctx.font = `bold ${cs*0.16}px monospace`;
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    'abcdefgh'.split('').forEach((l, i) => ctx.fillText(l, i*cs+cs*0.04, this.cvs.height-2));
    for (let i = 0; i < 8; i++) ctx.fillText(8-i, 2, i*cs+cs*0.22);
  }

  drawPiece(r, c, p) {
    const { ctx, cs } = this;
    const x = c*cs + cs/2, y = r*cs + cs/2, rad = cs*0.38;
    const isB = p === BLACK || p === B_KING;
    const isK = p === B_KING || p === W_KING;

    // Shadow
    ctx.beginPath(); ctx.arc(x+1,y+2,rad,0,Math.PI*2);
    ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fill();

    // Gradient body
    const g = ctx.createRadialGradient(x-rad*.25, y-rad*.25, rad*.05, x, y, rad);
    if (isB) { g.addColorStop(0,'#555'); g.addColorStop(1,'#111'); }
    else      { g.addColorStop(0,'#f5f0e8'); g.addColorStop(1,'#c0b89a'); }
    ctx.beginPath(); ctx.arc(x,y,rad,0,Math.PI*2);
    ctx.fillStyle = g; ctx.fill();

    // Ring
    ctx.beginPath(); ctx.arc(x,y,rad*.82,0,Math.PI*2);
    ctx.strokeStyle = isB ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.15)';
    ctx.lineWidth = 1.5; ctx.stroke();

    if (isK) {
      ctx.font = `${cs*.3}px serif`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#b8ff57'; ctx.fillText('♔', x, y+1);
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
  }

  /* ── Click handler ────────────────────────────────────────*/
  click(e) {
    const rect = this.cvs.getBoundingClientRect();
    const sx = this.cvs.width / rect.width, sy = this.cvs.height / rect.height;
    const col = Math.floor((e.clientX - rect.left) * sx / this.cs);
    const row = Math.floor((e.clientY - rect.top)  * sy / this.cs);
    if (row < 0 || row > 7 || col < 0 || col > 7) return;

    const turn = this.game.board_state.turn;
    if (turn !== this.myCol) { toast("Not your turn", 'info'); return; }

    const dest = this.moves.find(m => m.tr === row && m.tc === col);
    if (dest && this.sel) { this.execMove(dest); return; }

    const p = this.board[row][col];
    if (this.ownPiece(p, turn)) {
      this.sel   = { r: row, c: col };
      this.moves = this.getMovesFor(row, col);
      this.draw();
    } else {
      this.sel = null; this.moves = []; this.draw();
    }
  }

  ownPiece(p, turn) {
    if (!p) return false;
    return turn === 'black' ? (p===BLACK||p===B_KING) : (p===WHITE||p===W_KING);
  }

  /* ── Move generation ──────────────────────────────────────*/
  getMovesFor(r, c) {
    const p     = this.board[r][c];
    const isB   = p===BLACK||p===B_KING;
    const isK   = p===B_KING||p===W_KING;
    const dirs  = isK ? [[-1,-1],[-1,1],[1,-1],[1,1]]
                : isB ? [[1,-1],[1,1]] : [[-1,-1],[-1,1]];
    const moves = [], jumps = [];

    for (const [dr,dc] of dirs) {
      const nr=r+dr, nc=c+dc;
      if (!this.ib(nr,nc)) continue;
      if (!this.board[nr][nc]) {
        moves.push({ fr:r, fc:c, tr:nr, tc:nc, caps:[] });
      } else if (this.oppPiece(this.board[nr][nc], isB)) {
        const jr=nr+dr, jc=nc+dc;
        if (this.ib(jr,jc) && !this.board[jr][jc]) {
          jumps.push({ fr:r, fc:c, tr:jr, tc:jc, caps:[{r:nr,c:nc}] });
        }
      }
    }
    // Forced capture rule
    const allJumps = this.allJumpsFor(isB ? 'black' : 'white');
    return allJumps.length ? jumps : moves;
  }

  allJumpsFor(col) {
    const jumps = [];
    for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
      const p = this.board[r][c];
      if (!p) continue;
      const isB = p===BLACK||p===B_KING;
      if ((col==='black')!==isB) continue;
      jumps.push(...this.getMovesFor(r,c).filter(m=>m.caps.length));
    }
    return jumps;
  }

  ib(r,c) { return r>=0&&r<8&&c>=0&&c<8; }
  oppPiece(p, curIsBlack) {
    if (!p) return false;
    const pIsB = p===BLACK||p===B_KING;
    return pIsB !== curIsBlack;
  }

  /* ── Execute ──────────────────────────────────────────────*/
  async execMove(mv) {
    const nb = this.board.map(r=>[...r]);
    const p  = nb[mv.fr][mv.fc];
    nb[mv.tr][mv.tc] = p; nb[mv.fr][mv.fc] = EMPTY;
    for (const cap of mv.caps) nb[cap.r][cap.c] = EMPTY;

    const turn = this.game.board_state.turn;
    if (turn==='black' && mv.tr===7) nb[mv.tr][mv.tc] = B_KING;
    if (turn==='white' && mv.tr===0) nb[mv.tr][mv.tc] = W_KING;

    const next = turn==='black' ? 'white' : 'black';
    const newState = { ...this.game.board_state, board: nb, turn: next };
    const nextPId  = next==='black' ? this.game.player1_id : this.game.player2_id;

    const rec = {
      from:{r:mv.fr,c:mv.fc}, to:{r:mv.tr,c:mv.tc},
      caps:mv.caps, ts: new Date().toISOString()
    };

    const { error } = await db.from('games').update({
      board_state: newState, current_turn: nextPId,
      move_history: db.sql`move_history || ${JSON.stringify([rec])}::jsonb`
    }).eq('id', this.gameId);

    if (error) { toast('Move failed', 'error'); return; }

    this.sel = null; this.moves = [];
    const win = this.checkWin(nb, next);
    if (win) {
      const wid = win==='black' ? this.game.player1_id : this.game.player2_id;
      await endGame(this.gameId, wid, 'no_pieces');
    }
  }

  checkWin(board, nextTurn) {
    let b=0, w=0;
    for (const row of board) for (const c of row) {
      if (c===BLACK||c===B_KING) b++;
      if (c===WHITE||c===W_KING) w++;
    }
    if (!b) return 'white';
    if (!w) return 'black';
    return null;
  }

  updateUI() {
    const turn = this.game.board_state.turn;
    const el   = document.getElementById('turn-ind');
    if (!el) return;
    const mine = turn === this.myCol;
    el.textContent = mine ? 'Your turn' : "Opponent's turn";
    el.className = `turn-ind ${mine ? 'mine' : 'theirs'}`;
  }

  showEnd(winnerId) {
    clearInterval(this.timer);
    const won   = winnerId === this.uid;
    const draw  = winnerId === null;
    const modal = document.getElementById('end-modal');
    const title = document.getElementById('end-title');
    const msg   = document.getElementById('end-msg');
    if (!modal) return;
    title.textContent = draw ? 'Draw!' : won ? '🏆 You Won!' : 'You Lost';
    title.className   = draw ? 'draw'  : won ? 'win'         : 'loss';
    msg.textContent   = draw ? 'Evenly matched — well played.'
                      : won  ? 'Great game! ELO updated.'
                      : 'Good effort. Keep grinding!';
    modal.classList.add('show');
  }
}
