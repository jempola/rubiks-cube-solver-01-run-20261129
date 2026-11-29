// My own two-phase Rubik's Cube solver (Kociemba's algorithm), written from scratch for
// rubiks-cube-solver-01-run-20261129. Dependency-free TypeScript (erasable syntax only).
//
// Design: cubie model + coordinates (twist/flip/slice for phase 1; corner/edge permutation
// of the U/D pieces + slice permutation for phase 2) + runtime-generated move and pruning
// tables + IDA* search. The driver (main.ts) also tries the cube under the three choices
// of U/D axis and keeps the shortest solution found. Search is budgeted by node count
// only, never by the clock, so two runs produce identical bytes.

export const FACES = 'URFDLB';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7; edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11.
// A basic quarter turn is {cp, co, ep, eo}: cp[to] is the corner position whose cubie moves
// INTO position `to`; co[to] the twist added to the cubie arriving there (same for edges, mod 2).
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

export class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  /** Apply one basic quarter turn of face f (0..5). */
  turnFace(f: number): Cube {
    const m = BASIC[f];
    const cp = new Array(8);
    const co = new Array(8);
    const ep = new Array(12);
    const eo = new Array(12);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
    return this;
  }
  /** Apply move number m = face*3 + power (0 quarter, 1 half, 2 counter-quarter). */
  turn(m: number): Cube {
    const f = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.turnFace(f);
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

const fIdx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fIdx('U', 9), fIdx('R', 1), fIdx('F', 3)], [fIdx('U', 7), fIdx('F', 1), fIdx('L', 3)],
  [fIdx('U', 1), fIdx('L', 1), fIdx('B', 3)], [fIdx('U', 3), fIdx('B', 1), fIdx('R', 3)],
  [fIdx('D', 3), fIdx('F', 9), fIdx('R', 7)], [fIdx('D', 1), fIdx('L', 9), fIdx('F', 7)],
  [fIdx('D', 7), fIdx('B', 9), fIdx('L', 7)], [fIdx('D', 9), fIdx('R', 9), fIdx('B', 7)],
];
const EDGE_FACELET = [
  [fIdx('U', 6), fIdx('R', 2)], [fIdx('U', 8), fIdx('F', 2)], [fIdx('U', 4), fIdx('L', 2)], [fIdx('U', 2), fIdx('B', 2)],
  [fIdx('D', 6), fIdx('R', 8)], [fIdx('D', 2), fIdx('F', 8)], [fIdx('D', 4), fIdx('L', 8)], [fIdx('D', 8), fIdx('B', 8)],
  [fIdx('F', 6), fIdx('R', 4)], [fIdx('F', 4), fIdx('L', 6)], [fIdx('B', 6), fIdx('L', 4)], [fIdx('B', 4), fIdx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function cubeFromFacelets(s: string): Cube | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (cubeToFacelets(c) !== s) return null;
  return c;
}

export function cubeToFacelets(c: Cube): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

export const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
export const moveNumber = (face: string, power: number): number => FACES.indexOf(face) * 3 + power;

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function cnk(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) { s *= i; s /= j; }
  return s;
}
/** Colex rank of the k-subset `sub` (ascending) of {0..n-1}. */
function colexRank(sub: number[]): number {
  let r = 0;
  for (let i = 0; i < sub.length; i++) r += cnk(sub[i], i + 1);
  return r;
}
/** The k-subset of {0..n-1} with colex rank r (ascending). */
function colexUnrank(r: number, k: number, n: number): number[] {
  const sub: number[] = [];
  let x = k;
  for (let s = n - 1; s >= 0 && x > 0; s--) {
    const c = cnk(s, x);
    if (r >= c) { r -= c; sub.unshift(s); x--; }
  }
  return sub;
}
/** Lehmer code of permutation `p` of 0..k-1. */
function lehmer(p: number[]): number {
  let code = 0;
  const used = new Array(p.length).fill(false);
  for (let i = 0; i < p.length; i++) {
    let smaller = 0;
    for (let v = 0; v < p[i]; v++) if (!used[v]) smaller++;
    code = code * (p.length - i) + smaller;
    used[p[i]] = true;
  }
  return code;
}
/** Permutation of 0..k-1 with Lehmer code `code` (code = d_0*(k-1)! + d_1*(k-2)! + ...). */
function unlehmer(code: number, k: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < k; i++) avail.push(i);
  const p: number[] = [];
  for (let i = 0; i < k; i++) {
    const f = FACT[k - 1 - i];
    const d = (code / f) | 0;
    code -= d * f;
    p.push(avail.splice(d, 1)[0]);
  }
  return p;
}

// ---------------------------------------------------------------- coordinates
// twist: orientation of corners 0..6, base 3 -> 2187. flip: orientation of edges 0..10, base 2 -> 2048.
// FRtoBR: slice edges 8..11: combination rank of their positions counted from the B end (0 = in the
// slice positions) times 24 plus the Lehmer code of their order -> 495*24 = 11880. slice = FRtoBR/24.
// URFtoDLF: corners 0..5 among positions 0..7: colex rank (28) times 720 plus Lehmer code -> 20160.
// URtoDF: edges 0..5 among positions 0..7: same shape -> 20160.
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE = 495;
const N_URFTODLF = 20160;
const N_URTODF = 20160;

export function getTwist(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}
export function setTwist(c: Cube, v: number): void {
  let parity = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; parity += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (parity % 3)) % 3;
}
export function getFlip(c: Cube): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}
export function setFlip(c: Cube, v: number): void {
  let parity = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; parity += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = parity % 2;
}
/** Positions (ascending) holding the tracked cubies, plus their values in position order. */
function trackedPositions(perm: number[], lo: number, hi: number, upto: number): { pos: number[]; vals: number[] } {
  const pos: number[] = [];
  const vals: number[] = [];
  for (let j = 0; j <= upto; j++) if (perm[j] >= lo && perm[j] <= hi) { pos.push(j); vals.push(perm[j]); }
  return { pos, vals };
}
export function getURFtoDLF(c: Cube): number {
  const { pos, vals } = trackedPositions(c.cp, 0, 5, 7);
  return colexRank(pos) * 720 + lehmer(vals);
}
export function setURFtoDLF(c: Cube, idx: number): void {
  const a = (idx / 720) | 0;
  const b = idx % 720;
  const pos = colexUnrank(a, 6, 8);
  const vals = unlehmer(b, 6);
  c.cp = [-1, -1, -1, -1, -1, -1, -1, -1];
  for (let i = 0; i < 6; i++) c.cp[pos[i]] = vals[i];
  const rest = [6, 7];
  for (let j = 0; j < 8; j++) if (c.cp[j] === -1) c.cp[j] = rest.shift()!;
  c.co = [0, 0, 0, 0, 0, 0, 0, 0];
}
export function getURtoDF(c: Cube): number {
  const { pos, vals } = trackedPositions(c.ep, 0, 5, 7);
  return colexRank(pos) * 720 + lehmer(vals);
}
export function setURtoDF(c: Cube, idx: number): void {
  const a = (idx / 720) | 0;
  const b = idx % 720;
  const pos = colexUnrank(a, 6, 8);
  const vals = unlehmer(b, 6);
  c.ep = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  for (let i = 0; i < 6; i++) c.ep[pos[i]] = vals[i];
  const rest = [6, 7, 8, 9, 10, 11];
  for (let j = 0; j < 12; j++) if (c.ep[j] === -1) c.ep[j] = rest.shift()!;
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
export function getFRtoBR(c: Cube): number {
  // combination rank counted from the B end so that 0 means the slice edges sit in the slice.
  const { pos, vals } = trackedPositions(c.ep, 8, 11, 11);
  const rev = pos.map((p) => 11 - p).sort((x, y) => x - y);
  return colexRank(rev) * 24 + lehmer(vals.map((v) => v - 8));
}
export function setFRtoBR(c: Cube, idx: number): void {
  const a = (idx / 24) | 0;
  const b = idx % 24;
  const rev = colexUnrank(a, 4, 12);
  const pos = rev.map((q) => 11 - q).sort((x, y) => x - y);
  const vals = unlehmer(b, 4).map((v) => v + 8);
  c.ep = [-1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1, -1];
  for (let i = 0; i < 4; i++) c.ep[pos[i]] = vals[i];
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let j = 0; j < 12; j++) if (c.ep[j] === -1) c.ep[j] = rest.shift()!;
  c.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
}
export function cornerParity(c: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2 (move numbers). */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const MOVE2_INDEX = new Map<number, number>(MOVES2.map((m, i) => [m, i] as [number, number]));
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face `last` (6 = none): no face twice running, opposite faces in U D, R L, F B order. */
const NEXT1: Int8Array[] = [];
const NEXT2: Int8Array[] = [];
for (let last = 0; last < 7; last++) {
  const a: number[] = [];
  const b: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) a.push(face * 3 + p);
    }
  }
  for (const m of MOVES2) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) b.push(m);
  }
  NEXT1.push(Int8Array.from(a));
  NEXT2.push(Int8Array.from(b));
}

interface Tables {
  twistMove: Int32Array; flipMove: Int32Array; frtobrMove: Int32Array;
  urftodlfMove: Int32Array; urtodfMove: Int32Array;
  sliceFlipPrun: Uint8Array; sliceTwistPrun: Uint8Array;
  sliceUrfParityPrun: Uint8Array; sliceUrParityPrun: Uint8Array;
  slicePermMove: Int32Array; // [24][10] slice-permutation image under a phase-2 move
}
let T: Tables | null = null;

function buildMoveTable(size: number, set: (c: Cube, i: number) => void, get: (c: Cube) => number, moves: number[]): Int32Array {
  // For each coordinate value, set the cube to it, apply each move in turn (re-setting the
  // coordinate before each move), and record the image. `set` fills every array `get` reads,
  // so stale values in the other arrays cannot affect the result.
  const table = new Int32Array(size * moves.length);
  const c = new Cube();
  for (let i = 0; i < size; i++) {
    set(c, i);
    for (let mi = 0; mi < moves.length; mi++) {
      const m = moves[mi];
      c.turn(m);
      table[i * moves.length + mi] = get(c);
      set(c, i);
    }
  }
  return table;
}

function buildPruningTable(size: number, moves: number[], next: (i: number, mi: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (let mi = 0; mi < moves.length; mi++) {
        const j = next(i, mi);
        if (table[j] === 255) { table[j] = depth + 1; done++; }
      }
    }
  }
  return table;
}

export function buildTables(): Tables {
  if (T) return T;
  const allMoves = Array.from({ length: 18 }, (_, m) => m);
  const twistMove = buildMoveTable(N_TWIST, setTwist, getTwist, allMoves);
  const flipMove = buildMoveTable(N_FLIP, setFlip, getFlip, allMoves);
  const frtobrMove = buildMoveTable(N_FRTOBR, setFRtoBR, getFRtoBR, allMoves);
  const urftodlfMove = buildMoveTable(N_URFTODLF, setURFtoDLF, getURFtoDLF, MOVES2);
  const urtodfMove = buildMoveTable(N_URTODF, setURtoDF, getURtoDF, MOVES2);
  // Slice permutation image under a phase-2 move: a FRtoBR coordinate with slice 0 (index < 24)
  // keeps slice 0 under phase-2 moves, and its value is the new slice permutation.
  const slicePermMove = new Int32Array(24 * 10);
  for (let s = 0; s < 24; s++) for (let mi = 0; mi < 10; mi++) slicePermMove[s * 10 + mi] = frtobrMove[s * 18 + MOVES2[mi]];
  const sliceOf = (fr: number): number => (fr / 24) | 0;
  const sliceFlipPrun = buildPruningTable(N_SLICE * N_FLIP, allMoves, (i, mi) => {
    const slice = i % N_SLICE;
    const flip = (i / N_SLICE) | 0;
    return flipMove[flip * 18 + allMoves[mi]] * N_SLICE + sliceOf(frtobrMove[slice * 24 * 18 + allMoves[mi]]);
  });
  const sliceTwistPrun = buildPruningTable(N_SLICE * N_TWIST, allMoves, (i, mi) => {
    const slice = i % N_SLICE;
    const twist = (i / N_SLICE) | 0;
    return twistMove[twist * 18 + allMoves[mi]] * N_SLICE + sliceOf(frtobrMove[slice * 24 * 18 + allMoves[mi]]);
  });
  // Phase-2 pruning: state = (slicePerm 24, coord 20160, parity 2), moves = the 10 phase-2 moves.
  const parityFlip = (m: number): number => (m % 3 === 1 ? 0 : 1);
  const sliceUrfParityPrun = buildPruningTable(24 * N_URFTODLF * 2, MOVES2, (i, mi) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % 24;
    const c = ((i / 2 / 24) | 0);
    return (urftodlfMove[c * 10 + mi] * 24 + slicePermMove[slice * 10 + mi]) * 2 + (parity ^ parityFlip(MOVES2[mi]));
  });
  const sliceUrParityPrun = buildPruningTable(24 * N_URTODF * 2, MOVES2, (i, mi) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % 24;
    const c = ((i / 2 / 24) | 0);
    return (urtodfMove[c * 10 + mi] * 24 + slicePermMove[slice * 10 + mi]) * 2 + (parity ^ parityFlip(MOVES2[mi]));
  });
  T = { twistMove, flipMove, frtobrMove, urftodlfMove, urtodfMove, sliceFlipPrun, sliceTwistPrun, sliceUrfParityPrun, sliceUrParityPrun, slicePermMove };
  return T;
}

// ---------------------------------------------------------------- the search
export interface SolveResult { moves: number[] | null; nodes: number; }

/**
 * Shortest solution of `cube` found within `nodeBudget` search nodes (phase 1 + phase 2
 * counted together), of length at most `maxLength`. Phase 1 by iterative deepening to the
 * subgroup <U, D, R2, F2, L2, B2>; for each phase-1 prefix that lands in the subgroup, phase 2
 * inside it. Keeps searching for shorter solutions until the budget is spent, unless `first`
 * asks it to stop at the first solution found.
 */
export function solveCube(cube: Cube, nodeBudget: number, maxLength = 20, first = false): SolveResult {
  const t = buildTables();
  const flip0 = getFlip(cube);
  const twist0 = getTwist(cube);
  const frtobr0 = getFRtoBR(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = getURFtoDLF(cube);
  const urtodf0 = getURtoDF(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(t.sliceFlipPrun[N_SLICE * flip + slice], t.sliceTwistPrun[N_SLICE * twist + slice]);
  const dist2 = (urtodf: number, urftodlf: number, slicePerm: number, parity: number): number =>
    Math.max(
      t.sliceUrParityPrun[(24 * urtodf + slicePerm) * 2 + parity],
      t.sliceUrfParityPrun[(24 * urftodlf + slicePerm) * 2 + parity],
    );

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, slicePerm: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return urtodf === 0 && urftodlf === 0 && slicePerm === 0 && parity === 0;
    if (dist2(urtodf, urftodlf, slicePerm, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const mi = MOVE2_INDEX.get(m)!;
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, t.urtodfMove[urtodf * 10 + mi], t.urftodlfMove[urftodlf * 10 + mi], t.slicePermMove[slicePerm * 10 + mi], parity ^ (m % 3 === 1 ? 0 : 1), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    // Replay the phase-1 prefix on a fresh cube to read the phase-2 coordinates.
    const c = new Cube();
    c.cp = cube.cp.slice(); c.co = cube.co.slice(); c.ep = cube.ep.slice(); c.eo = cube.eo.slice();
    for (let i = 0; i < d1; i++) c.turn(path[i]);
    const urftodlf = getURFtoDLF(c);
    const urtodf = getURtoDF(c);
    const slicePerm = getFRtoBR(c) % 24;
    const parity = cornerParity(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, slicePerm, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, slicePerm, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      // Only try phase 2 when the prefix just entered the subgroup (last move not a phase-2
      // move): the same solution is otherwise already reachable at a smaller phase-1 depth.
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, t.flipMove[flip * 18 + m], t.twistMove[twist * 18 + m], (t.frtobrMove[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodeBudget) };
}

// ---------------------------------------------------------------- whole-cube rotations (axis tries)
// A rotation is a map on 3D sticker positions. Rotating the cube conjugates it: the sticker at
// p moves to rot(p) and its colour is renamed by the face map. Axis 0 keeps U/D; axis 1 makes
// the old R face the new U; axis 2 makes the old F face the new U.
const NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function stickerPos(face: number, r: number, c: number): [number, number, number] {
  let p: [number, number, number];
  switch (face) {
    case 0: p = [c - 1, 1, r - 1]; break;
    case 1: p = [1, 1 - r, 1 - c]; break;
    case 2: p = [c - 1, 1 - r, 1]; break;
    case 3: p = [c - 1, -1, 1 - r]; break;
    case 4: p = [-1, 1 - r, c - 1]; break;
    default: p = [1 - c, 1 - r, -1]; break;
  }
  return [p[0] + NORMAL[face][0], p[1] + NORMAL[face][1], p[2] + NORMAL[face][2]];
}
const POS_OF = new Map<string, number>();
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) POS_OF.set(stickerPos(f, r, c).join(','), 9 * f + 3 * r + c);
const ROT_FNS: ((p: [number, number, number]) => [number, number, number])[] = [
  ([x, y, z]) => [x, y, z],
  ([x, y, z]) => [y, -x, z],
  ([x, y, z]) => [x, -z, y],
];
function faceMapOf(rot: (p: [number, number, number]) => [number, number, number]): number[] {
  const m = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n = rot([NORMAL[f][0], NORMAL[f][1], NORMAL[f][2]] as [number, number, number]);
    m[f] = NORMAL.findIndex((v) => v[0] === n[0] && v[1] === n[1] && v[2] === n[2]);
  }
  return m;
}
const FACE_MAPS = ROT_FNS.map(faceMapOf);

/** The facelet string of the cube conjugated by rotation `axis` (0 = identity). */
export function rotateFacelets(s: string, axis: number): string {
  const rot = ROT_FNS[axis];
  const fm = FACE_MAPS[axis];
  const out = new Array(54);
  for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const q = rot(stickerPos(f, r, c));
    out[POS_OF.get(q.join(','))!] = FACES[fm[FACES.indexOf(s[9 * f + 3 * r + c])]];
  }
  return out.join('');
}
/** Map solution moves found on the rotated cube back to the original cube. */
export function unrotateMoves(moves: number[], axis: number): number[] {
  const fm = FACE_MAPS[axis];
  const inv = new Array(6);
  fm.forEach((g, f) => { inv[g] = f; });
  return moves.map((m) => {
    const face = (m / 3) | 0;
    return inv[face] * 3 + (m % 3);
  });
}
