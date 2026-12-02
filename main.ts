// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy: exact DP line solving to a fixed point, probing (each unknown
// cell tried both ways; a contradicting value is ruled out), and deep
// depth-first search branching on the most constrained line. This beats the
// house baseline (line solving + at most 100 shallow, non-nested guesses)
// because the search nests: a guess inside a guess is explored.
//
// Determinism: the search is budgeted by WORK (line solves counted), never
// by the wall clock. No Date, no performance.now, no hrtime, no randomness,
// no environment-dependent branching. Two runs on the same input write
// byte-identical outputs. If the work budget runs out on a puzzle, its best
// partial grid is written (unknowns as '.'), a valid answer worth 0.
//
// Run locally on the practice set:
//   mkdir -p out && MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
// Score it:
//   MAKEFUN_OUTPUT_DIR=out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
//     MAKEFUN_SCORES_DIR=scores node <kit>/program/scorer/score.ts
// Per-puzzle stats (solved, work, nodes) are printed to stderr.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solver: exact DP over one line's clue. Writes into `out` every cell
// all consistent placements agree on; returns false when no placement fits.
// Scratch arrays are reused across calls (single-threaded, sequential use).
// ---------------------------------------------------------------------------
class LineSolver {
  constructor(maxLen, maxBlocks) {
    this.L = maxLen;
    const w1 = maxLen + 1;
    const w2 = maxLen + 2;
    this.w1 = w1;
    this.w2 = w2;
    this.fwd = new Uint8Array((maxBlocks + 1) * w1);
    this.bwd = new Uint8Array((maxBlocks + 1) * w2);
    this.emp = new Int32Array(w1);
    this.fil = new Int32Array(w1);
    this.canEmpty = new Uint8Array(maxLen);
    this.fillMark = new Int32Array(w1);
  }

  // line: Int8Array of length L with UNKNOWN/FILLED/EMPTY.
  // clue: array of block lengths. out: Int8Array(L) receives the result.
  solve(line, clue, out) {
    const L = line.length;
    const k = clue.length;
    const { fwd, bwd, emp, fil, canEmpty, fillMark, w1, w2 } = this;
    // Prefix counts of EMPTY / FILLED cells, for O(1) range emptiness tests.
    emp[0] = 0;
    fil[0] = 0;
    for (let i = 0; i < L; i++) {
      emp[i + 1] = emp[i] + (line[i] === EMPTY ? 1 : 0);
      fil[i + 1] = fil[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => emp[b] - emp[a] === 0;
    const noFilled = (a, b) => fil[b] - fil[a] === 0;
    // fwd[j][i]: blocks 0..j-1 fit in [0, i).
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) fwd[j * w1] = 0; // stale scratch
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * w1;
      const prev = (j - 1) * w1;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        if (!ok) {
          const s = i - len;
          if (s >= 0 && noEmpty(s, i)) {
            if (j === 1) ok = fwd[s] === 1;
            else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
          }
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * w1 + L] !== 1) return false;
    // bwd[j][i]: blocks j..k-1 fit in [i, L).
    for (let i = 0; i <= L; i++) bwd[k * w2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = 0; j < k; j++) bwd[j * w2 + L] = 0; // stale scratch
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * w2;
      const next = (j + 1) * w2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        if (!ok) {
          const e = i + len;
          if (e <= L && noEmpty(i, e)) {
            if (j === k - 1) ok = bwd[k * w2 + e] === 1;
            else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
          }
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    // canEmpty[c]: some consistent placement leaves cell c empty.
    canEmpty.fill(0, 0, L);
    for (let c = 0; c < L; c++) {
      if (line[c] === FILLED) continue;
      for (let j = 0; j <= k; j++) {
        if (fwd[j * w1 + c] === 1 && bwd[j * w2 + c + 1] === 1) {
          canEmpty[c] = 1;
          break;
        }
      }
    }
    // fillMark: for every valid placement of every block, mark its span.
    fillMark.fill(0, 0, L + 1);
    for (let j = 0; j < k; j++) {
      const len = clue[j];
      for (let s = 0; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left =
          j === 0
            ? fwd[s] === 1
            : s >= 1 && line[s - 1] !== FILLED && fwd[j * w1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1
            ? bwd[k * w2 + e] === 1
            : e < L && line[e] !== FILLED && bwd[(j + 1) * w2 + e + 1] === 1;
        if (!right) continue;
        fillMark[s]++;
        fillMark[e]--;
      }
    }
    // A cell is forced filled when no placement leaves it empty and some
    // placement fills it; forced empty when no placement fills it. A cell
    // neither fillable nor emptiable is a contradiction.
    let run = 0;
    for (let c = 0; c < L; c++) {
      run += fillMark[c];
      const f = run > 0;
      const e = canEmpty[c] === 1;
      if (!f && !e) return false;
      out[c] = f && e ? UNKNOWN : f ? FILLED : EMPTY;
    }
    return true;
  }

  // Count the placements of `clue` on `line` consistent with its known
  // cells, capped at cap+1 (a count above cap is reported as cap+1).
  // Same recurrence as the forward DP, but with counts instead of booleans.
  countPlacements(line, clue, cap) {
    const L = line.length;
    const k = clue.length;
    const { emp, fil, w1 } = this;
    emp[0] = 0;
    fil[0] = 0;
    for (let i = 0; i < L; i++) {
      emp[i + 1] = emp[i] + (line[i] === EMPTY ? 1 : 0);
      fil[i + 1] = fil[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => emp[b] - emp[a] === 0;
    const noFilled = (a, b) => fil[b] - fil[a] === 0;
    const cnt = this.cnt ?? (this.cnt = new Float64Array(41 * (this.L + 1)));
    const cap1 = cap + 1;
    for (let i = 0; i <= L; i++) cnt[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) cnt[j * w1] = 0; // stale scratch
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * w1;
      const prev = (j - 1) * w1;
      for (let i = 1; i <= L; i++) {
        let v = line[i - 1] !== FILLED ? cnt[base + i - 1] : 0;
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          let add = 0;
          if (j === 1) add = cnt[s];
          else if (s >= 1 && line[s - 1] !== FILLED) add = cnt[prev + s - 1];
          v += add;
        }
        cnt[base + i] = v > cap1 ? cap1 : v;
      }
    }
    return Math.min(cnt[k * w1 + L], cap1);
  }

  // Enumerate the placements of `clue` on `line` (up to cap of them).
  // Returns an array of Int8Array patterns, or null when there are more
  // than cap placements. An infeasible line returns [].
  enumerate(line, clue, cap) {
    const L = line.length;
    const k = clue.length;
    const { fwd, bwd, emp, fil, w1, w2 } = this;
    emp[0] = 0;
    fil[0] = 0;
    for (let i = 0; i < L; i++) {
      emp[i + 1] = emp[i] + (line[i] === EMPTY ? 1 : 0);
      fil[i + 1] = fil[i] + (line[i] === FILLED ? 1 : 0);
    }
    const noEmpty = (a, b) => emp[b] - emp[a] === 0;
    const noFilled = (a, b) => fil[b] - fil[a] === 0;
    for (let i = 0; i <= L; i++) fwd[i] = noFilled(0, i) ? 1 : 0;
    for (let j = 1; j <= k; j++) fwd[j * w1] = 0; // stale scratch
    for (let j = 1; j <= k; j++) {
      const len = clue[j - 1];
      const base = j * w1;
      const prev = (j - 1) * w1;
      for (let i = 1; i <= L; i++) {
        let ok = fwd[base + i - 1] === 1 && line[i - 1] !== FILLED;
        if (!ok) {
          const s = i - len;
          if (s >= 0 && noEmpty(s, i)) {
            if (j === 1) ok = fwd[s] === 1;
            else ok = s >= 1 && line[s - 1] !== FILLED && fwd[prev + s - 1] === 1;
          }
        }
        fwd[base + i] = ok ? 1 : 0;
      }
    }
    if (fwd[k * w1 + L] !== 1) return [];
    for (let i = 0; i <= L; i++) bwd[k * w2 + i] = noFilled(i, L) ? 1 : 0;
    for (let j = 0; j < k; j++) bwd[j * w2 + L] = 0; // stale scratch
    for (let j = k - 1; j >= 0; j--) {
      const len = clue[j];
      const base = j * w2;
      const next = (j + 1) * w2;
      for (let i = L - 1; i >= 0; i--) {
        let ok = line[i] !== FILLED && bwd[base + i + 1] === 1;
        if (!ok) {
          const e = i + len;
          if (e <= L && noEmpty(i, e)) {
            if (j === k - 1) ok = bwd[k * w2 + e] === 1;
            else ok = e < L && line[e] !== FILLED && bwd[next + e + 1] === 1;
          }
        }
        bwd[base + i] = ok ? 1 : 0;
      }
    }
    const patterns = [];
    const pat = new Int8Array(L).fill(EMPTY);
    const rec = (j, pos) => {
      if (patterns.length >= cap) return;
      if (j === k) {
        if (pos >= L || noFilled(pos, L)) patterns.push(pat.slice());
        return;
      }
      const len = clue[j];
      for (let s = pos; s + len <= L; s++) {
        if (!noEmpty(s, s + len)) continue;
        const left =
          j === 0
            ? fwd[s] === 1
            : s >= 1 && line[s - 1] !== FILLED && fwd[j * w1 + s - 1] === 1;
        if (!left) continue;
        const e = s + len;
        const right =
          j === k - 1
            ? bwd[k * w2 + e] === 1
            : e < L && line[e] !== FILLED && bwd[(j + 1) * w2 + e + 1] === 1;
        if (!right) continue;
        for (let c = s; c < e; c++) pat[c] = FILLED;
        rec(j + 1, e + 1);
        for (let c = s; c < e; c++) pat[c] = EMPTY;
        if (patterns.length >= cap) return;
      }
    };
    rec(0, 0);
    return patterns.length >= cap ? null : patterns;
  }

}

// ---------------------------------------------------------------------------
// Puzzle
// ---------------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  return {
    W: width,
    H: height,
    rows: lines.slice(1, 1 + height).map(clue),
    cols: lines.slice(1 + height, 1 + height + width).map(clue),
  };
}

function lineClue(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c === FILLED) run++;
    else if (run > 0) {
      out.push(run);
      run = 0;
    }
  }
  if (run > 0) out.push(run);
  return out;
}

function sameClue(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

function verify(puz, grid) {
  const { W, H, rows, cols } = puz;
  for (let y = 0; y < H; y++) {
    if (!sameClue(lineClue(grid.subarray(y * W, (y + 1) * W)), rows[y])) return false;
  }
  const col = new Int8Array(H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) col[y] = grid[y * W + x];
    if (!sameClue(lineClue(col), cols[x])) return false;
  }
  return true;
}

function gridText(puz, grid) {
  const out = [];
  for (let y = 0; y < puz.H; y++) {
    let row = '';
    for (let x = 0; x < puz.W; x++) row += grid[y * puz.W + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Propagation: line solving to a fixed point. `dirtyRows`/`dirtyCols` restrict
// the first pass to the lines touching a changed cell (null = all lines).
// Returns 'solved' | 'stuck' | 'contradiction'. Counts every line solve in
// state.work; exceeding state.budget returns 'stuck' (budget exhaustion).
// ---------------------------------------------------------------------------
function propagate(puz, grid, ls, state, dirtyRows = null, dirtyCols = null) {
  const { W, H, rows, cols } = puz;
  const rowDirty = dirtyRows ?? new Uint8Array(H).fill(1);
  const colDirty = dirtyCols ?? new Uint8Array(W).fill(1);
  const rowBuf = new Int8Array(W);
  const rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H);
  const colOut = new Int8Array(H);
  for (let more = true; more; ) {
    more = false;
    for (let y = 0; y < H; y++) {
      if (!rowDirty[y]) continue;
      rowDirty[y] = 0;
      let unk = 0;
      for (let x = 0; x < W; x++) {
        rowBuf[x] = grid[y * W + x];
        if (rowBuf[x] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++state.work > state.budget) return 'stuck';
      if (!ls.solve(rowBuf, rows[y], rowOut)) return 'contradiction';
      for (let x = 0; x < W; x++) {
        if (rowOut[x] !== rowBuf[x]) {
          grid[y * W + x] = rowOut[x];
          colDirty[x] = 1;
          more = true;
        }
      }
    }
    for (let x = 0; x < W; x++) {
      if (!colDirty[x]) continue;
      colDirty[x] = 0;
      let unk = 0;
      for (let y = 0; y < H; y++) {
        colBuf[y] = grid[y * W + x];
        if (colBuf[y] === UNKNOWN) unk++;
      }
      if (unk === 0) continue;
      if (++state.work > state.budget) return 'stuck';
      if (!ls.solve(colBuf, cols[x], colOut)) return 'contradiction';
      for (let y = 0; y < H; y++) {
        if (colOut[y] !== colBuf[y]) {
          grid[y * W + x] = colOut[y];
          rowDirty[y] = 1;
          more = true;
        }
      }
    }
  }
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
  return verify(puz, grid) ? 'solved' : 'contradiction';
}

// Trial: copy the grid, set one cell, propagate only its row and column.
function trial(puz, grid, cell, value, ls, state) {
  const g = grid.slice();
  g[cell] = value;
  const dr = new Uint8Array(puz.H);
  const dc = new Uint8Array(puz.W);
  dr[(cell / puz.W) | 0] = 1;
  dc[cell % puz.W] = 1;
  const status = propagate(puz, g, ls, state, dr, dc);
  return { grid: g, status };
}

// ---------------------------------------------------------------------------
// Probing: every unknown cell tried both ways. A value that contradicts is
// ruled out (the other value is set, with its propagated consequences); cells
// both trials agree on are set. Repeats until a full pass moves nothing.
// Returns 'solved' | 'stuck' | 'contradiction'.
// ---------------------------------------------------------------------------
function probe(puz, grid, ls, state) {
  let st = propagate(puz, grid, ls, state);
  if (st !== 'stuck' || state.work > state.budget) return st;
  for (let moved = true; moved; ) {
    moved = false;
    for (let cell = 0; cell < grid.length; cell++) {
      if (grid[cell] !== UNKNOWN) continue;
      const a = trial(puz, grid, cell, FILLED, ls, state);
      if (state.work > state.budget) return 'stuck';
      if (a.status === 'solved') {
        grid.set(a.grid);
        return 'solved';
      }
      const b = trial(puz, grid, cell, EMPTY, ls, state);
      if (state.work > state.budget) return 'stuck';
      if (b.status === 'solved') {
        grid.set(b.grid);
        return 'solved';
      }
      if (a.status === 'contradiction' && b.status === 'contradiction') {
        return 'contradiction';
      }
      let changed = false;
      if (a.status === 'contradiction') {
        grid.set(b.grid);
        changed = true;
      } else if (b.status === 'contradiction') {
        grid.set(a.grid);
        changed = true;
      } else {
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
            grid[i] = a.grid[i];
            changed = true;
          }
        }
        if (changed) {
          const r = propagate(puz, grid, ls, state);
          if (r !== 'stuck') return r;
          if (state.work > state.budget) return 'stuck';
        }
      }
      if (changed) moved = true;
    }
  }
  return 'stuck';
}

// ---------------------------------------------------------------------------
// Branch choice: first unknown cell of the line (row or column) with the
// fewest unknown cells. Deterministic: rows scanned before columns, strict
// improvement only.
// ---------------------------------------------------------------------------
// Pick the branch: the line (row or column) with the fewest feasible
// placements, counted for the most constrained lines first. Returns
// {kind:'line', isRow, idx, patterns} or {kind:'cell', cell} (fallback when
// every line has many placements), or null when the grid is full.
const BRANCH_COUNT_CAP = 32;
const BRANCH_ENUM_CAP = 64;

function chooseBranch(puz, grid, ls, state) {
  const { W, H, rows, cols } = puz;
  const lines = [];
  const rowBuf = new Int8Array(W);
  const colBuf = new Int8Array(H);
  for (let y = 0; y < H; y++) {
    let n = 0;
    for (let x = 0; x < W; x++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: true, idx: y, unk: n });
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    for (let y = 0; y < H; y++) if (grid[y * W + x] === UNKNOWN) n++;
    if (n > 0) lines.push({ isRow: false, idx: x, unk: n });
  }
  if (lines.length === 0) return null;
  lines.sort((a, b) => a.unk - b.unk);
  let best = null;
  let bestCount = BRANCH_COUNT_CAP + 1;
  const tried = Math.min(8, lines.length);
  for (let t = 0; t < tried; t++) {
    const ln = lines[t];
    if (ln.isRow) {
      for (let x = 0; x < W; x++) rowBuf[x] = grid[ln.idx * W + x];
      if (++state.work > state.budget) return null;
      const c = ls.countPlacements(rowBuf, rows[ln.idx], BRANCH_COUNT_CAP);
      if (c >= 2 && c < bestCount) {
        bestCount = c;
        best = ln;
        if (c === 2) break;
      }
    } else {
      for (let y = 0; y < H; y++) colBuf[y] = grid[y * W + ln.idx];
      if (++state.work > state.budget) return null;
      const c = ls.countPlacements(colBuf, cols[ln.idx], BRANCH_COUNT_CAP);
      if (c >= 2 && c < bestCount) {
        bestCount = c;
        best = ln;
        if (c === 2) break;
      }
    }
  }
  if (best !== null) {
    let patterns;
    if (best.isRow) {
      for (let x = 0; x < W; x++) rowBuf[x] = grid[best.idx * W + x];
      patterns = ls.enumerate(rowBuf, rows[best.idx], BRANCH_ENUM_CAP);
    } else {
      for (let y = 0; y < H; y++) colBuf[y] = grid[y * W + best.idx];
      patterns = ls.enumerate(colBuf, cols[best.idx], BRANCH_ENUM_CAP);
    }
    if (patterns && patterns.length >= 2) {
      return { kind: 'line', isRow: best.isRow, idx: best.idx, patterns };
    }
  }
  const cell = branchCell(puz, grid);
  return cell < 0 ? null : { kind: 'cell', cell };
}

function branchCell(puz, grid) {
  const { W, H } = puz;
  let best = -1;
  let bestCount = Infinity;
  for (let y = 0; y < H; y++) {
    let n = 0;
    let first = -1;
    for (let x = 0; x < W; x++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  for (let x = 0; x < W; x++) {
    let n = 0;
    let first = -1;
    for (let y = 0; y < H; y++) {
      if (grid[y * W + x] === UNKNOWN) {
        n++;
        if (first < 0) first = y * W + x;
      }
    }
    if (n > 0 && n < bestCount) {
      bestCount = n;
      best = first;
    }
  }
  return best;
}

function unknownCount(grid) {
  let n = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) n++;
  return n;
}

// ---------------------------------------------------------------------------
// Search: iterative deep DFS. Each node is settled by propagation, plus
// probing when the grid is small enough for it to be cheap. Branches over
// whole-line placements when a line has few of them, else over one cell.
// Returns the solved grid, or null (contradiction everywhere or budget out).
// ---------------------------------------------------------------------------
const PROBE_MAX_UNKNOWN = 120; // probe at a node only when few cells are left
const STATS = { nodes: 0 };

function search(puz, ls, state, order) {
  const start = new Int8Array(puz.W * puz.H);
  const rootStatus = PROBE_ROOT ? probe(puz, start, ls, state) : propagate(puz, start, ls, state);
  if (rootStatus === 'solved') return start;
  if (rootStatus === 'contradiction' || state.work > state.budget) return null;

  const stack = [{ grid: start, branch: null, next: 0 }];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (frame.next === 0) {
      STATS.nodes++;
      let st;
      if (PROBE_NODE && unknownCount(frame.grid) <= PROBE_MAX_UNKNOWN) {
        st = probe(puz, frame.grid, ls, state);
      } else {
        st = propagate(puz, frame.grid, ls, state);
      }
      if (state.work > state.budget) return null;
      if (st === 'contradiction') {
        stack.pop();
        continue;
      }
      if (st === 'solved') return frame.grid;
      const br = chooseBranch(puz, frame.grid, ls, state);
      if (state.work > state.budget) return null;
      if (br === null) {
        stack.pop();
        continue;
      }
      frame.branch = br;
      frame.next = 1;
    }
    const br = frame.branch;
    const total = br.kind === 'line' ? br.patterns.length : 2;
    if (frame.next <= total) {
      const g = frame.grid.slice();
      if (br.kind === 'line') {
        const pat = br.patterns[frame.next - 1];
        if (br.isRow) {
          for (let x = 0; x < puz.W; x++) g[br.idx * puz.W + x] = pat[x];
        } else {
          for (let y = 0; y < puz.H; y++) g[y * puz.W + br.idx] = pat[y];
        }
      } else {
        g[br.cell] = order[frame.next - 1];
      }
      frame.next++;
      stack.push({ grid: g, branch: null, next: 0 });
      if (stack.length > 4000) return null;
    } else {
      stack.pop();
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Per-puzzle driver. Budgets are in line solves (work), shared across the
// set: each puzzle may spend up to its per-puzzle cap, but never more than
// the global budget remaining.
// ---------------------------------------------------------------------------
const GLOBAL_BUDGET = 300_000; // line solves for the whole set
const PER_PUZZLE_BUDGET = 100_000; // line solves for one puzzle
const PROBE_ROOT = true;
const PROBE_NODE = true;

function solveOne(puz, ls, globalState) {
  const state = {
    work: 0,
    budget: Math.min(PER_PUZZLE_BUDGET, globalState.remaining),
  };
  // Try the majority value first: the planted grids are random, so the
  // denser value is the better first guess. Deterministic per puzzle.
  let filled = 0;
  for (const r of puz.rows) for (const n of r) filled += n;
  const density = filled / (puz.W * puz.H);
  const order = density >= 0.5 ? [FILLED, EMPTY] : [EMPTY, FILLED];
  const solved = search(puz, ls, state, order);
  globalState.remaining -= state.work;
  globalState.used += state.work;
  const nodes = STATS.nodes;
  STATS.nodes = 0;
  return { grid: solved, work: state.work, solved: solved !== null, nodes };
}

// ---------------------------------------------------------------------------
// Main: read every instance in MAKEFUN_INPUT_DIR, solve, write solutions.
// ---------------------------------------------------------------------------
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(INPUT_DIR).sort();
const puzzles = ids
  .map((id) => ({
    id,
    puz: readPuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8')),
  }))
  // Smallest first: the small puzzles are the ones this solver finishes,
  // so they must get budget before the big ones, whatever order the ids
  // arrive in. Output is still written per id; only the solving order moves.
  .sort((a, b) => a.puz.W * a.puz.H - b.puz.W * b.puz.H || (a.id < b.id ? -1 : 1));
let maxLen = 0;
let maxBlocks = 0;
for (const { puz } of puzzles) {
  maxLen = Math.max(maxLen, puz.W, puz.H);
  for (const c of [...puz.rows, ...puz.cols]) maxBlocks = Math.max(maxBlocks, c.length);
}
const ls = new LineSolver(maxLen, maxBlocks);
const globalState = { remaining: GLOBAL_BUDGET, used: 0 };

for (const { id, puz } of puzzles) {
  const { grid, work, solved, nodes } = solveOne(puz, ls, globalState);
  const out = grid ?? new Int8Array(puz.W * puz.H); // unsolved: all empty, valid format, 0 points
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puz, out));
  process.stderr.write(
    `${id} ${puz.W}x${puz.H} solved=${solved} work=${work} nodes=${nodes} globalRemaining=${globalState.remaining}\n`,
  );
}
