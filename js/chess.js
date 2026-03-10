/* ============================================================
   GAMEZONE — CHESS ENGINE
   Full rules: castling, en passant, promotion, check detection
   ============================================================ */
import { db, getGame, endGame, subscribeGame, unsub, getSession } from './supabase.js';
import { toast, fmtTime } from './ui.js';

const GLYPHS = {
  K:'♔',Q:'♕',R:'♖',B:'♗',N:'♘',P:'♙',
  k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟'
};

export class Chess {
  constructor(gameId, canvasId, uid) {
    this.gameId = gameId;
    this.uid    = uid;
    this.cvs    = document.getElementById(canvasId);
    this.ctx    = this.cvs.getContext('2d');
    this.game   = null;
    this.st     = null;   // board_state
    this.sel    = null;
    this.moves  = [];
    this.sub    = null;
    this.myCol  = null;   // 'white' | 'black'
    this.lastMv = null;
    this.promo  = null;   // pending promotion
    this.tW = 600; this.tB = 600;
    this.timer  = null;
    this.cvs.addEventListener('click', e => this.click(e));
    window.addEventListener('resize', () => this.resize());
    this.resize();
  }
  get cs() { return Math.floor(this.cvs.width / 8); }

  resize() {
    const s = Math.min(window.innerWidth - 32, 540);
    this.cvs.width = this.cvs.height = s;
    if (this.st) this.draw();
  }

  async load() {
    this.game  = await getGame(this.gameId);
    const s    = await getSession();
    this.myCol = this.game.player1_id === s.user.id ? 'white' : 'black';
    this.st    = this.game.board_state;
    this.draw(); this.updateUI();
    this.startTimer();
    this.sub = subscribeGame(this.gameId, ({ new: g }) => {
      this.game = { ...this.game, ...g };
      this.st   = g.board_state;
      this.sel  = null; this.moves = [];
      this.draw(); this.updateUI();
      if (g.status === 'finished') this.showEnd(g.winner_id);
    });
  }
  destroy() { clearInterval(this.timer); if (this.sub) unsub(this.sub); }

  startTimer() {
    this.timer = setInterval(() => {
      const turn = this.st.turn;
      if (turn === 'white') this.tW--; else this.tB--;
      const wEl = document.getElementById('t-white');
      const bEl = document.getElementById('t-black');
      if (wEl) { wEl.textContent = fmtTime(this.tW); wEl.classList.toggle('low', this.tW < 30); }
      if (bEl) { bEl.textContent = fmtTime(this.tB); bEl.classList.toggle('low', this.tB < 30); }
      if (this.tW <= 0 || this.tB <= 0) {
        clearInterval(this.timer);
        const win = this.tW <= 0 ? this.game.player2_id : this.game.player1_id;
        endGame(this.gameId, win, 'timeout');
      }
    }, 1000);
  }

  /* ── Rendering ─────────────────────────────────────────── */
  draw() {
    const { ctx, st, cs } = this;
    if (!st) return;
    ctx.clearRect(0, 0, this.cvs.width, this.cvs.height);

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        // Flip board for black player
        const dr = this.myCol === 'black' ? 7-r : r;
        const dc = this.myCol === 'black' ? 7-c : c;

        ctx.fillStyle = (r+c)%2===1 ? '#1c1c30' : '#e8e2d0';
        ctx.fillRect(c*cs, r*cs, cs, cs);

        // Last move
        if (this.lastMv && ((this.lastMv.fr===dr&&this.lastMv.fc===dc)||(this.lastMv.tr===dr&&this.lastMv.tc===dc))) {
          ctx.fillStyle='rgba(184,255,87,0.17)'; ctx.fillRect(c*cs,r*cs,cs,cs);
        }
        // Selected
        if (this.sel?.r===dr&&this.sel?.c===dc) {
          ctx.fillStyle='rgba(184,255,87,0.32)'; ctx.fillRect(c*cs,r*cs,cs,cs);
        }
        // Valid moves
        const vm = this.moves.find(m=>m.tr===dr&&m.tc===dc);
        if (vm) {
          if (st.board[dr][dc]) {
            ctx.strokeStyle='rgba(255,80,80,0.7)'; ctx.lineWidth=3;
            ctx.strokeRect(c*cs+2,r*cs+2,cs-4,cs-4);
          } else {
            ctx.beginPath(); ctx.arc(c*cs+cs/2,r*cs+cs/2,cs*.16,0,Math.PI*2);
            ctx.fillStyle='rgba(184,255,87,0.55)'; ctx.fill();
          }
        }
        // King in check
        const p = st.board[dr][dc];
        if ((p==='K'&&st.turn==='white'||p==='k'&&st.turn==='black')&&this.inCheck(st.turn,st.board)) {
          ctx.fillStyle='rgba(255,60,60,0.32)'; ctx.fillRect(c*cs,r*cs,cs,cs);
        }
        if (p) this.drawPiece(r, c, p);
      }
    }
    // Coord labels
    ctx.font=`bold ${cs*.16}px monospace`; ctx.fillStyle='rgba(255,255,255,0.18)';
    const files = this.myCol==='white' ? 'abcdefgh'.split('') : 'hgfedcba'.split('');
    const ranks = this.myCol==='white'
      ? ['8','7','6','5','4','3','2','1']
      : ['1','2','3','4','5','6','7','8'];
    files.forEach((l,i) => ctx.fillText(l, i*cs+cs*.04, this.cvs.height-2));
    ranks.forEach((n,i) => ctx.fillText(n, 2, i*cs+cs*.22));
  }

  drawPiece(row, col, p) {
    const { ctx, cs } = this;
    const x = col*cs+cs/2, y = row*cs+cs/2;
    const isW = p===p.toUpperCase();
    ctx.shadowColor='rgba(0,0,0,0.5)'; ctx.shadowBlur=5; ctx.shadowOffsetY=2;
    ctx.font=`${cs*.68}px serif`; ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.strokeStyle = isW ? 'rgba(0,0,0,0.45)' : 'rgba(255,255,255,0.25)';
    ctx.lineWidth=1.5; ctx.strokeText(GLYPHS[p]||p, x, y+1);
    ctx.fillStyle = isW ? '#f5f0e8' : '#1a1a2e';
    ctx.fillText(GLYPHS[p]||p, x, y+1);
    ctx.shadowColor='transparent'; ctx.shadowBlur=0; ctx.shadowOffsetY=0;
    ctx.textAlign='left'; ctx.textBaseline='alphabetic';
  }

  /* ── Click ──────────────────────────────────────────────── */
  click(e) {
    if (this.promo) return;
    const rect = this.cvs.getBoundingClientRect();
    const sx = this.cvs.width/rect.width, sy = this.cvs.height/rect.height;
    let col = Math.floor((e.clientX-rect.left)*sx/this.cs);
    let row = Math.floor((e.clientY-rect.top) *sy/this.cs);
    if (this.myCol==='black') { row=7-row; col=7-col; }
    if (row<0||row>7||col<0||col>7) return;

    if (this.st.turn !== this.myCol) { toast("Not your turn",'info'); return; }

    const vm = this.moves.find(m=>m.tr===row&&m.tc===col);
    if (vm && this.sel) { this.exec(vm); return; }

    const p = this.st.board[row][col];
    if (p && this.myPiece(p)) {
      this.sel = {r:row,c:col};
      this.moves = this.legal(row,col,this.st);
      this.draw();
    } else {
      this.sel=null; this.moves=[]; this.draw();
    }
  }
  myPiece(p) {
    return this.myCol==='white' ? p===p.toUpperCase() : p===p.toLowerCase();
  }

  /* ── Move logic ─────────────────────────────────────────── */
  legal(r, c, st) {
    return this.raw(r,c,st).filter(mv => {
      const nb = this.apply(st.board, mv);
      return !this.inCheck(st.turn, nb);
    });
  }

  raw(r, c, st) {
    const p = st.board[r][c]; if (!p) return [];
    const isW = p===p.toUpperCase();
    const lc  = p.toLowerCase();
    const mvs = [];

    if (lc==='p') {
      const d=isW?-1:1, s=isW?6:1;
      if (this.ib(r+d,c)&&!st.board[r+d][c]) {
        mvs.push({fr:r,fc:c,tr:r+d,tc:c});
        if (r===s&&!st.board[r+2*d][c]) mvs.push({fr:r,fc:c,tr:r+2*d,tc:c,dp:true});
      }
      for (const dc of [-1,1]) {
        const nr=r+d,nc=c+dc; if (!this.ib(nr,nc)) continue;
        const t=st.board[nr][nc];
        if (t&&(isW?t===t.toLowerCase():t===t.toUpperCase())) mvs.push({fr:r,fc:c,tr:nr,tc:nc});
        if (st.enPassant?.r===nr&&st.enPassant?.c===nc) mvs.push({fr:r,fc:c,tr:nr,tc:nc,ep:true});
      }
    }
    if (lc==='n') {
      for (const [dr,dc] of [[-2,-1],[-2,1],[-1,-2],[-1,2],[1,-2],[1,2],[2,-1],[2,1]]) {
        const nr=r+dr,nc=c+dc; if (!this.ib(nr,nc)) continue;
        const t=st.board[nr][nc];
        if (!t||(isW?t===t.toLowerCase():t===t.toUpperCase())) mvs.push({fr:r,fc:c,tr:nr,tc:nc});
      }
    }
    if (lc==='b'||lc==='q') for (const [dr,dc] of [[-1,-1],[-1,1],[1,-1],[1,1]]) this.slide(mvs,r,c,dr,dc,isW,st.board);
    if (lc==='r'||lc==='q') for (const [dr,dc] of [[-1,0],[1,0],[0,-1],[0,1]])    this.slide(mvs,r,c,dr,dc,isW,st.board);
    if (lc==='k') {
      for (const [dr,dc] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) {
        const nr=r+dr,nc=c+dc; if (!this.ib(nr,nc)) continue;
        const t=st.board[nr][nc];
        if (!t||(isW?t===t.toLowerCase():t===t.toUpperCase())) mvs.push({fr:r,fc:c,tr:nr,tc:nc});
      }
      // Castling
      const rank=isW?7:0;
      if (r===rank&&c===4) {
        if (st.castling[isW?'wK':'bK']&&!st.board[rank][5]&&!st.board[rank][6])
          mvs.push({fr:rank,fc:4,tr:rank,tc:6,castle:'K'});
        if (st.castling[isW?'wQ':'bQ']&&!st.board[rank][3]&&!st.board[rank][2]&&!st.board[rank][1])
          mvs.push({fr:rank,fc:4,tr:rank,tc:2,castle:'Q'});
      }
    }
    return mvs;
  }

  slide(mvs,r,c,dr,dc,isW,board) {
    let nr=r+dr,nc=c+dc;
    while (this.ib(nr,nc)) {
      const t=board[nr][nc];
      if (!t) { mvs.push({fr:r,fc:c,tr:nr,tc:nc}); }
      else { if (isW?t===t.toLowerCase():t===t.toUpperCase()) mvs.push({fr:r,fc:c,tr:nr,tc:nc}); break; }
      nr+=dr; nc+=dc;
    }
  }

  ib(r,c) { return r>=0&&r<8&&c>=0&&c<8; }

  apply(board, mv) {
    const b = board.map(r=>[...r]);
    const p = b[mv.fr][mv.fc];
    b[mv.tr][mv.tc]=p; b[mv.fr][mv.fc]=null;
    if (mv.ep)      b[mv.fr][mv.tc]=null;
    if (mv.castle==='K') { const rk=mv.fr; b[rk][5]=b[rk][7]; b[rk][7]=null; }
    if (mv.castle==='Q') { const rk=mv.fr; b[rk][3]=b[rk][0]; b[rk][0]=null; }
    return b;
  }

  findKing(col, board) {
    const k = col==='white'?'K':'k';
    for (let r=0;r<8;r++) for (let c=0;c<8;c++) if (board[r][c]===k) return {r,c};
    return null;
  }

  attacked(row,col,byCol,board) {
    const fakeSt = { board, turn:byCol, castling:{wK:false,wQ:false,bK:false,bQ:false}, enPassant:null };
    for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
      const p=board[r][c]; if (!p) continue;
      const isW=p===p.toUpperCase();
      if ((byCol==='white')!==isW) continue;
      if (this.raw(r,c,fakeSt).some(m=>m.tr===row&&m.tc===col)) return true;
    }
    return false;
  }

  inCheck(col, board) {
    const k=this.findKing(col,board); if (!k) return false;
    return this.attacked(k.r,k.c,col==='white'?'black':'white',board);
  }

  hasLegal(col, st) {
    for (let r=0;r<8;r++) for (let c=0;c<8;c++) {
      const p=st.board[r][c]; if (!p) continue;
      const isW=p===p.toUpperCase();
      if ((col==='white')!==isW) continue;
      if (this.legal(r,c,st).length) return true;
    }
    return false;
  }

  /* ── Execute move ───────────────────────────────────────── */
  async exec(mv) {
    const nb   = this.apply(this.st.board, mv);
    const p    = this.st.board[mv.fr][mv.fc];
    const isPromo = p.toLowerCase()==='p' && (mv.tr===0||mv.tr===7);
    if (isPromo) { this.promo={mv,nb,p}; this.showPromo(p); return; }
    await this.commit(mv, nb, p);
  }

  showPromo(p) {
    const isW   = p===p.toUpperCase();
    const opts  = isW ? ['Q','R','B','N'] : ['q','r','b','n'];
    const modal = document.getElementById('promo-modal');
    modal?.querySelectorAll('.promo-btn').forEach((btn,i) => {
      btn.textContent  = GLYPHS[opts[i]];
      btn.dataset.piece = opts[i];
      btn.onclick = () => { this.finishPromo(opts[i]); };
    });
    modal?.classList.add('show');
  }

  finishPromo(piece) {
    const { mv, nb } = this.promo;
    nb[mv.tr][mv.tc] = piece;
    document.getElementById('promo-modal')?.classList.remove('show');
    this.promo = null;
    this.commit(mv, nb, piece);
  }

  async commit(mv, nb, p) {
    const isW = p===p.toUpperCase();
    // Update castling rights
    const c = { ...this.st.castling };
    if (p==='K') { c.wK=false; c.wQ=false; }
    if (p==='k') { c.bK=false; c.bQ=false; }
    if (p==='R') { if(mv.fc===7)c.wK=false; if(mv.fc===0)c.wQ=false; }
    if (p==='r') { if(mv.fc===7)c.bK=false; if(mv.fc===0)c.bQ=false; }
    const ep   = mv.dp ? { r:(mv.fr+mv.tr)/2, c:mv.fc } : null;
    const next = this.st.turn==='white' ? 'black' : 'white';
    const newSt = {
      board:nb, turn:next, castling:c, enPassant:ep,
      halfClock: (p.toLowerCase()==='p'||nb[mv.tr][mv.tc]) ? 0 : this.st.halfClock+1,
      fullMove:  next==='white' ? this.st.fullMove+1 : this.st.fullMove
    };
    const note = this.san(mv, p, nb);
    const rec  = { fr:mv.fr,fc:mv.fc,tr:mv.tr,tc:mv.tc, p, note, ts:new Date().toISOString() };
    this.lastMv = mv;

    const nextPId = next==='white' ? this.game.player1_id : this.game.player2_id;
    const { error } = await db.from('games').update({
      board_state: newSt, current_turn: nextPId,
      move_history: db.sql`move_history || ${JSON.stringify([rec])}::jsonb`
    }).eq('id', this.gameId);

    if (error) { toast('Move failed','error'); return; }
    this.sel=null; this.moves=[];
    this.addMoveEntry(note, next==='white'?'black':'white');

    // Game over checks
    if (newSt.halfClock >= 100) { await endGame(this.gameId,null,'50move'); return; }
    if (!this.hasLegal(next, newSt)) {
      if (this.inCheck(next,nb)) {
        const win = next==='white'?this.game.player2_id:this.game.player1_id;
        await endGame(this.gameId,win,'checkmate');
      } else {
        await endGame(this.gameId,null,'stalemate');
      }
    }
  }

  san(mv, p, board) {
    const f = 'abcdefgh';
    if (mv.castle==='K') return 'O-O';
    if (mv.castle==='Q') return 'O-O-O';
    const cap = board[mv.tr]?.[mv.tc] || mv.ep ? 'x' : '';
    const pp  = p.toLowerCase()==='p' ? '' : p.toUpperCase();
    return `${pp}${cap}${f[mv.tc]}${8-mv.tr}`;
  }

  addMoveEntry(note, color) {
    const list = document.getElementById('move-list');
    if (!list) return;
    const span = document.createElement('span');
    span.className = `mv-entry ${color}`;
    span.textContent = note;
    list.appendChild(span);
    list.scrollTop = list.scrollHeight;
  }

  updateUI() {
    const el = document.getElementById('turn-ind');
    if (!el) return;
    const mine = this.st.turn === this.myCol;
    el.textContent = mine ? 'Your turn' : "Opponent's turn";
    el.className = `turn-ind ${mine ? 'mine' : 'theirs'}`;
  }

  showEnd(winnerId) {
    clearInterval(this.timer);
    const won  = winnerId === this.uid;
    const draw = winnerId === null;
    const modal = document.getElementById('end-modal');
    const title = document.getElementById('end-title');
    const msg   = document.getElementById('end-msg');
    if (!modal) return;
    title.textContent = draw ? 'Draw!' : won ? '🏆 You Won!' : 'You Lost';
    title.className   = draw ? 'draw'  : won ? 'win'         : 'loss';
    msg.textContent   = draw ? 'A hard-fought draw.' : won ? 'Great play! ELO updated.' : 'Keep going!';
    modal.classList.add('show');
  }
}
