// KUBIK — a Rubik's Cube solver, written from scratch.
//
// Kociemba's two-phase algorithm. Phase 1 drives the cube into the G1
// subgroup (corners and edges oriented, the four middle-slice edges back
// in the slice); phase 2 finishes it using only U/D quarter turns and
// half turns of R/L/F/B. The search is IDA* over coordinates, guided by
// pruning tables generated at start-up by breadth-first search. Work is
// budgeted by node count, never by the clock, so two runs produce
// byte-identical output.
//
// The six face turns below are the puzzle's definition in Kociemba's
// cubie numbering (corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF
// UL UB DR DF DL DB FR FL BL BR), the same numbering the kit's subject
// model uses to define the 54-letter facelet string. Everything else —
// the facelet conversion, the coordinate transforms, the move and pruning
// tables, the search itself — is written here from first principles.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const MOVE_NAMES: string[] = [];
for (let f = 0; f < 6; f++) {
  for (const s of ['', '2', "'"]) MOVE_NAMES.push(FACES[f] + s);
}

// One clockwise quarter turn of each face, as cubie permutations and
// orientation changes. Convention: new[to] = old[from], and the
// orientation change of the cubie arriving at `to` is added.
// Faces in order U, R, F, D, L, B.
const CP_MOVE = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO_MOVE = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_MOVE = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO_MOVE = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet positions (0-based) of each cubie, in Kociemba's facelet order
// U, R, F, D, L, B, nine facelets each, row by row as seen from outside.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// Scratch arrays for cubie moves.
const TCP = [0, 0, 0, 0, 0, 0, 0, 0];
const TCO = [0, 0, 0, 0, 0, 0, 0, 0];
const TEP = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const TEO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

function applyFace(cp: number[], co: number[], ep: number[], eo: number[], face: number): void {
  const cpm = CP_MOVE[face];
  const com = CO_MOVE[face];
  const epm = EP_MOVE[face];
  const eom = EO_MOVE[face];
  for (let i = 0; i < 8; i++) {
    TCP[i] = cp[cpm[i]];
    TCO[i] = (co[cpm[i]] + com[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    TEP[i] = ep[epm[i]];
    TEO[i] = (eo[epm[i]] + eom[i]) % 2;
  }
  for (let i = 0; i < 8; i++) { cp[i] = TCP[i]; co[i] = TCO[i]; }
  for (let i = 0; i < 12; i++) { ep[i] = TEP[i]; eo[i] = TEO[i]; }
}

// Move number m = face * 3 + power (0 quarter, 1 half, 2 counter-quarter).
function applyMove(cp: number[], co: number[], ep: number[], eo: number[], m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) applyFace(cp, co, ep, eo, face);
}

function toFacelets(cp: number[], co: number[], ep: number[], eo: number[]): string {
  const out = new Array<string>(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + co[i]) % 3]] = CORNER_COLOR[cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + eo[i]) % 2]] = EDGE_COLOR[ep[i]][n];
    }
  }
  return out.join('');
}

// The cube a facelet string names, or null when it names no cube.
function fromFacelets(s: string): { cp: number[]; co: number[]; ep: number[]; eo: number[] } | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = [0, 1, 2, 3, 4, 5, 6, 7];
  const co = [0, 0, 0, 0, 0, 0, 0, 0];
  const ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const first = s[CORNER_FACELET[i][ori]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === first && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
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
    ep[i] = j;
    eo[i] = o;
  }
  if (toFacelets(cp, co, ep, eo) !== s) return null;
  return { cp, co, ep, eo };
}

// ---------- Coordinates ----------
// twist: corner orientation as a base-3 number over co[0..6] (co[7] is
// forced by the orientation sum). flip: edge orientation as a base-2
// number over eo[0..10]. slice: the combination index of the positions
// of the four middle-slice edges (values 8..11) among the 12 edge slots.
// Permutations are factorial (Lehmer) numbers.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k === 0 || k === n) CNK[n][k] = 1;
    else if (k > n) CNK[n][k] = 0;
    else CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
  }
}

function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}

function twistToCo(t: number, co: number[]): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}

function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}

function flipToEo(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    s += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = (2 - (s % 2)) % 2;
}

function sliceOf(ep: number[]): number {
  // Combination index of the slice-edge positions, counted from the D
  // end (position p counts as 11 - p), so that the solved state — slice
  // edges on positions 8, 9, 10, 11 — has coordinate 0, like every
  // other coordinate here.
  let idx = 0;
  let k = 0;
  for (let p = 11; p >= 0; p--) {
    if (ep[p] >= 8) {
      idx += CNK[11 - p][k + 1];
      k++;
    }
  }
  return idx;
}

// The four slice-edge positions of combination index s, increasing.
function slicePositions(s: number): number[] {
  const q: number[] = [];
  let rem = s;
  let prev = 12;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 < prev && CNK[p + 1][k] <= rem) p++;
    q.unshift(p);
    rem -= CNK[p][k];
    prev = p;
  }
  // q counts positions from the D end; convert back and sort.
  return q.map((x) => 11 - x).sort((a, b) => a - b);
}

const SLICE_POS: number[][] = [];
for (let s = 0; s < 495; s++) SLICE_POS.push(slicePositions(s));

function permOf(arr: number[], n: number): number {
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}

function permFrom(code: number, n: number, out: number[]): void {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (code / f) | 0;
    code %= f;
    out[i] = avail[d];
    avail.splice(d, 1);
  }
}

// ---------- Move tables (generated at start-up) ----------
// twistMove[t * 18 + m], flipMove[f * 18 + m], sliceMove[s * 18 + m]:
// the coordinate after applying move m to a cube carrying that coordinate.
// Phase-2 tables use only the ten G1 moves P2_MOVES, indexed 0..9.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

const twistMove = new Int16Array(2187 * 18);
const flipMove = new Int16Array(2048 * 18);
const sliceMove = new Int16Array(495 * 18);
const cpMove2 = new Int32Array(40320 * 10);
const epMove2 = new Int32Array(40320 * 10);
const slicePermMove2 = new Int8Array(24 * 10);

function identityCube(): { cp: number[]; co: number[]; ep: number[]; eo: number[] } {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function buildMoveTables(): void {
  // Twist and flip: a cube with identity permutations and the given
  // orientation, moved once.
  for (let t = 0; t < 2187; t++) {
    for (let m = 0; m < 18; m++) {
      const c = identityCube();
      twistToCo(t, c.co);
      applyMove(c.cp, c.co, c.ep, c.eo, m);
      twistMove[t * 18 + m] = twistOf(c.co);
    }
  }
  for (let f = 0; f < 2048; f++) {
    for (let m = 0; m < 18; m++) {
      const c = identityCube();
      flipToEo(f, c.eo);
      applyMove(c.cp, c.co, c.ep, c.eo, m);
      flipMove[f * 18 + m] = flipOf(c.eo);
    }
  }
  // Slice: a cube with identity permutations, slice edges at the given
  // positions (in increasing order), other edges filling the rest.
  for (let s = 0; s < 495; s++) {
    const pos = SLICE_POS[s];
    for (let m = 0; m < 18; m++) {
      const c = identityCube();
      let si = 0;
      let oi = 0;
      for (let p = 0; p < 12; p++) {
        if (si < 4 && pos[si] === p) {
          c.ep[p] = 8 + si;
          si++;
        } else {
          c.ep[p] = oi;
          oi++;
        }
      }
      applyMove(c.cp, c.co, c.ep, c.eo, m);
      sliceMove[s * 18 + m] = sliceOf(c.ep);
    }
  }
  // Phase-2 permutation tables: corners, the eight U/D edges, slice edges.
  const perm = [0, 0, 0, 0, 0, 0, 0, 0];
  for (let p = 0; p < 40320; p++) {
    for (let j = 0; j < 10; j++) {
      const c = identityCube();
      permFrom(p, 8, perm);
      for (let i = 0; i < 8; i++) c.cp[i] = perm[i];
      applyMove(c.cp, c.co, c.ep, c.eo, P2_MOVES[j]);
      cpMove2[p * 10 + j] = permOf(c.cp, 8);
    }
  }
  for (let p = 0; p < 40320; p++) {
    for (let j = 0; j < 10; j++) {
      const c = identityCube();
      permFrom(p, 8, perm);
      for (let i = 0; i < 8; i++) c.ep[i] = perm[i];
      applyMove(c.cp, c.co, c.ep, c.eo, P2_MOVES[j]);
      const ud = [c.ep[0], c.ep[1], c.ep[2], c.ep[3], c.ep[4], c.ep[5], c.ep[6], c.ep[7]];
      epMove2[p * 10 + j] = permOf(ud, 8);
    }
  }
  const perm4 = [0, 0, 0, 0];
  for (let p = 0; p < 24; p++) {
    for (let j = 0; j < 10; j++) {
      const c = identityCube();
      permFrom(p, 4, perm4);
      for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + perm4[i];
      applyMove(c.cp, c.co, c.ep, c.eo, P2_MOVES[j]);
      const sp = [c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8];
      slicePermMove2[p * 10 + j] = permOf(sp, 4);
    }
  }
}

// ---------- Pruning tables (breadth-first search from solved) ----------

function bfsPrune(moveTable: Int16Array | Int32Array | Int8Array, size: number, nMoves: number): Int8Array {
  const prun = new Int8Array(size).fill(-1);
  prun[0] = 0;
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const d = prun[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[s * nMoves + m];
      if (prun[ns] < 0) {
        prun[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

let twistPrune: Int8Array;
let flipPrune: Int8Array;
let slicePrune: Int8Array;
let cpPrune: Int8Array;
let epPrune: Int8Array;
let slicePermPrune: Int8Array;
// Combined phase-1 pruning tables: (twist, slice), (flip, slice) and
// (twist, flip). Each is at least the max of its two single tables, and
// usually much closer to the true distance to G1, which is what keeps
// the phase-1 search small.
let tsPrune: Int8Array;
let fsPrune: Int8Array;
let tfPrune: Int8Array;
// Combined phase-2 pruning tables: (corner permutation, slice
// permutation) and (U/D edge permutation, slice permutation). Same idea
// as the phase-1 pair: each dominates its single tables and sits much
// closer to the true phase-2 distance.
let csPrune: Int8Array;
let esPrune: Int8Array;

// Breadth-first search over pairs of coordinates, using the two
// single-coordinate move tables.
function bfsPair(moveA: Int16Array | Int32Array | Int8Array, sizeA: number, moveB: Int16Array | Int32Array | Int8Array, sizeB: number, nMoves: number): Int8Array {
  const total = sizeA * sizeB;
  const prun = new Int8Array(total).fill(-1);
  prun[0] = 0;
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const d = prun[s] + 1;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (prun[ns] < 0) {
        prun[ns] = d;
        queue[tail++] = ns;
      }
    }
  }
  return prun;
}

function buildPruneTables(): void {
  twistPrune = bfsPrune(twistMove, 2187, 18);
  flipPrune = bfsPrune(flipMove, 2048, 18);
  slicePrune = bfsPrune(sliceMove, 495, 18);
  cpPrune = bfsPrune(cpMove2, 40320, 10);
  epPrune = bfsPrune(epMove2, 40320, 10);
  slicePermPrune = bfsPrune(slicePermMove2, 24, 10);
  tsPrune = bfsPair(twistMove, 2187, sliceMove, 495, 18);
  fsPrune = bfsPair(flipMove, 2048, sliceMove, 495, 18);
  tfPrune = bfsPair(twistMove, 2187, flipMove, 2048, 18);
  csPrune = bfsPair(cpMove2, 40320, slicePermMove2, 24, 10);
  esPrune = bfsPair(epMove2, 40320, slicePermMove2, 24, 10);
}

// ---------- Search ----------
// IDA* over coordinates. Phase 1 uses the 18 face turns; a move never
// repeats the face of the previous move, and of two commuting opposite
// faces only the canonical order is tried (U before D, R before L,
// F before B) — any minimal solution has such a form, since a reversed
// opposite pair can be swapped, and a swap that creates a repeated face
// shortens the solution. Phase 2 uses the ten G1 moves with the same
// restrictions. Node budgets are fixed counts, so the search is fully
// deterministic.

const OPP = [3, 4, 5, 0, 1, 2];

let nodeLimit = 600000;
let nodes = 0;
let aborted = false;
let solveTarget = 19;
let phase2Limit = 50000;
let phase2Nodes = 0;
let phase2Aborted = false;
// Node budget for one G1 state's whole iterative-deepening ladder.
let phase2AttemptLimit = 150000;
let phase2AttemptNodes = 0;
let foundLen1 = 0;
let foundLen2 = 0;
// Best solution found for the cube being solved, and its length.
let bestMoves: number[] | null = null;
let bestLen = 23;
const path1 = new Int8Array(24);
const path2 = new Int8Array(24);

// The scrambled cube, kept for replaying a phase-1 path to a G1 state.
const SCR_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const SCR_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const SCR_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const SCR_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
const W_CP = [0, 1, 2, 3, 4, 5, 6, 7];
const W_CO = [0, 0, 0, 0, 0, 0, 0, 0];
const W_EP = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const W_EO = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

// Best-first move ordering scratch for dfs2, indexed by depth so a
// recursive call does not clobber its parent's ordering.
const candH = new Int8Array(32 * 10);
const candUsed = new Int16Array(32);

function dfs2(cp: number, ep: number, sp: number, depth: number, maxDepth: number, lastFace: number): boolean {
  if (aborted || phase2Aborted) return false;
  phase2Nodes++;
  if (phase2Nodes > phase2Limit) {
    phase2Aborted = true;
    return false;
  }
  nodes++;
  if (nodes > nodeLimit) {
    aborted = true;
    return false;
  }
  const h = Math.max(csPrune[cp * 24 + sp], esPrune[ep * 24 + sp]);
  if (h > maxDepth - depth) return false;
  if (cp === 0 && ep === 0 && sp === 0) {
    foundLen2 = depth;
    return true;
  }
  if (depth === maxDepth) return false;
  // Best-first order: score every move by the heuristic after it, then
  // try the most promising first. Moves that cannot finish in the
  // remaining depth are marked 99 and never tried.
  const base = depth * 10;
  const remain = maxDepth - depth - 1;
  for (let j = 0; j < 10; j++) {
    const face = P2_FACE[j];
    if (face === lastFace || (lastFace >= 0 && OPP[lastFace] === face && lastFace > face)) {
      candH[base + j] = 99;
      continue;
    }
    const hj = Math.max(
      csPrune[cpMove2[cp * 10 + j] * 24 + slicePermMove2[sp * 10 + j]],
      esPrune[epMove2[ep * 10 + j] * 24 + slicePermMove2[sp * 10 + j]],
    );
    candH[base + j] = hj > remain ? 99 : hj;
  }
  candUsed[depth] = 0;
  for (;;) {
    let bestJ = -1;
    let bestH = 99;
    for (let j = 0; j < 10; j++) {
      if (candUsed[depth] & (1 << j)) continue;
      if (candH[base + j] < bestH) {
        bestH = candH[base + j];
        bestJ = j;
      }
    }
    if (bestJ < 0) return false;
    candUsed[depth] |= 1 << bestJ;
    path2[depth] = bestJ;
    if (dfs2(cpMove2[cp * 10 + bestJ], epMove2[ep * 10 + bestJ], slicePermMove2[sp * 10 + bestJ], depth + 1, maxDepth, P2_FACE[bestJ])) return true;
    if (aborted || phase2Aborted) return false;
  }
}

// At a G1 state reached after `d1` phase-1 moves, try to finish the cube
// with the optimal phase-2 length for this state: iterative deepening
// over the phase-2 depth, from the heuristic lower bound up to the depth
// that can still beat the best total so far. The first depth that
// succeeds is the best this state can give — a single best-first pass
// (v1) could return a phase-2 up to ~2 moves longer than optimal, and
// that slack is what v1 left on the table. States whose lower bound
// already cannot beat the best total are skipped without searching.
function tryPhase2(d1: number, lastFace: number): void {
  for (let i = 0; i < 8; i++) { W_CP[i] = SCR_CP[i]; W_CO[i] = SCR_CO[i]; }
  for (let i = 0; i < 12; i++) { W_EP[i] = SCR_EP[i]; W_EO[i] = SCR_EO[i]; }
  for (let i = 0; i < d1; i++) applyMove(W_CP, W_CO, W_EP, W_EO, path1[i]);
  const cp = permOf(W_CP, 8);
  const ud = [W_EP[0], W_EP[1], W_EP[2], W_EP[3], W_EP[4], W_EP[5], W_EP[6], W_EP[7]];
  const ep = permOf(ud, 8);
  const sp = permOf([W_EP[8] - 8, W_EP[9] - 8, W_EP[10] - 8, W_EP[11] - 8], 4);
  const h2 = Math.max(csPrune[cp * 24 + sp], esPrune[ep * 24 + sp]);
  if (d1 + h2 >= bestLen) return;
  const cap = Math.min(22 - d1, bestLen - d1 - 1);
  if (cap < h2) return;
  phase2AttemptNodes = 0;
  for (let maxD = h2; maxD <= cap; maxD++) {
    if (aborted) return;
    const remaining = phase2AttemptLimit - phase2AttemptNodes;
    if (remaining <= 0) return;
    phase2Nodes = 0;
    phase2Aborted = false;
    phase2Limit = remaining;
    foundLen2 = 0;
    if (dfs2(cp, ep, sp, 0, maxD, lastFace)) {
      const moves: number[] = [];
      for (let i = 0; i < d1; i++) moves.push(path1[i]);
      for (let i = 0; i < foundLen2; i++) moves.push(P2_MOVES[path2[i]]);
      bestMoves = moves;
      bestLen = moves.length;
      return;
    }
    phase2AttemptNodes += phase2Nodes;
    if (phase2Aborted) return;
  }
}

// Phase 1, enumerated at exact depth `maxDepth`: only states reached at
// exactly that depth are tried in phase 2, because a G1 state reached
// shallower was already tried when its own depth was enumerated. The
// combined pruning tables keep the threshold tight.
function dfs1(twist: number, flip: number, slice: number, depth: number, maxDepth: number, lastFace: number): void {
  if (aborted || bestLen <= solveTarget) return;
  nodes++;
  if (nodes > nodeLimit) {
    aborted = true;
    return;
  }
  const h = Math.max(tsPrune[twist * 495 + slice], fsPrune[flip * 495 + slice], tfPrune[twist * 2048 + flip]);
  if (h > maxDepth - depth) return;
  if (depth === maxDepth) {
    if (twist === 0 && flip === 0 && slice === 0) tryPhase2(depth, lastFace);
    return;
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace) continue;
    if (lastFace >= 0 && OPP[lastFace] === face && lastFace > face) continue;
    path1[depth] = m;
    dfs1(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depth + 1, maxDepth, face);
    if (aborted || bestLen <= solveTarget) return;
  }
}

// Solve one cube. Returns move numbers, or null when the node budget
// runs out before any solution up to 22 moves is found. Phase-1 depth
// rises from its lower bound to maxD1 (12 in the first pass; a later
// pass may ask for depth 13 only, to reach G1 states whose shortest
// phase-1 path is longer than 12 — the optimal solution's first G1
// state can sit there, and the depth-12 search never sees it). The
// search stops early once a solution of `targetLen` moves or fewer is
// in hand. `initMoves`/`initLen` seed the best solution from an earlier
// pass, so a later pass only replaces it with something shorter.
// `lastNodes` reports how many nodes this call spent, for budgeting.
let lastNodes = 0;
function solveCube(cp0: number[], co0: number[], ep0: number[], eo0: number[], budget: number, targetLen: number, minD1: number, maxD1: number, initMoves: number[] | null, initLen: number): number[] | null {
  for (let i = 0; i < 8; i++) { SCR_CP[i] = cp0[i]; SCR_CO[i] = co0[i]; }
  for (let i = 0; i < 12; i++) { SCR_EP[i] = ep0[i]; SCR_EO[i] = eo0[i]; }
  const twist = twistOf(co0);
  const flip = flipOf(eo0);
  const slice = sliceOf(ep0);
  if (twist === 0 && flip === 0 && slice === 0) {
    const cp = permOf(cp0, 8);
    const ud = [ep0[0], ep0[1], ep0[2], ep0[3], ep0[4], ep0[5], ep0[6], ep0[7]];
    const ep = permOf(ud, 8);
    const sp = permOf([ep0[8] - 8, ep0[9] - 8, ep0[10] - 8, ep0[11] - 8], 4);
    if (cp === 0 && ep === 0 && sp === 0) { lastNodes = 0; return []; }
  }
  const lb = Math.max(tsPrune[twist * 495 + slice], fsPrune[flip * 495 + slice], tfPrune[twist * 2048 + flip]);
  solveTarget = targetLen;
  nodeLimit = budget;
  nodes = 0;
  aborted = false;
  bestMoves = initMoves;
  bestLen = initLen;
  lastNodes = 0;
  for (let d1 = Math.max(lb, minD1); d1 <= maxD1; d1++) {
    if (bestLen <= d1 || bestLen <= targetLen) break;
    dfs1(twist, flip, slice, 0, d1, -1);
    if (aborted) break;
  }
  lastNodes = nodes;
  return bestMoves;
}

// ---------- Input / output ----------

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

function writeSolution(id: string, moves: number[] | null): void {
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  const text = moves === null ? '\n' : moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n';
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), text);
}

function solveOne(id: string, budget: number, targetLen: number, minD1: number, maxD1: number, initMoves: number[] | null, initLen: number): number[] | null {
  try {
    const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const cube = fromFacelets(text);
    if (cube === null) return null;
    return solveCube(cube.cp, cube.co, cube.ep, cube.eo, budget, targetLen, minD1, maxD1, initMoves, initLen);
  } catch {
    return null;
  }
}

buildMoveTables();
buildPruneTables();

const ids = readdirSync(INPUT_DIR).sort();
const results = new Map<string, number[]>();
const pending: string[] = [];
for (const id of ids) {
  const moves = solveOne(id, 15000000, 18, 0, 12, null, 23);
  if (moves === null) {
    pending.push(id);
  } else {
    writeSolution(id, moves);
    results.set(id, moves);
  }
}
// Second pass, larger budget, for any cube the first pass could not
// finish. Still a fixed count, so the run stays deterministic.
for (const id of pending) {
  const moves = solveOne(id, 30000000, 17, 0, 12, null, 23);
  writeSolution(id, moves);
  if (moves !== null) results.set(id, moves);
}
// Third pass: phase-1 depth 13, for the worst cubes only. A depth-12
// search never sees a G1 state whose shortest phase-1 path is 13 moves,
// yet the optimal solution's first G1 state can sit exactly there, so
// the worst cubes (21 moves after pass 1) gain a move from this pass.
// Depth 13 costs ~60M nodes a cube, so the pass is capped by a global
// node budget (120M) and a per-cube cap (70M), worst cubes first; once
// the budget is spent the pass stops, and any cube it did not reach
// keeps its pass-1 solution. All budgets are node counts, so the run
// stays deterministic.
let d13Budget = 120000000;
const worst = [...results.entries()]
  .filter(([, m]) => m.length >= 20)
  .sort((a, b) => b[1].length - a[1].length || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
for (const [id, cur] of worst) {
  if (d13Budget < 20000000) break;
  const cap = Math.min(70000000, d13Budget);
  const moves = solveOne(id, cap, 18, 13, 13, cur, cur.length);
  d13Budget -= lastNodes;
  if (moves !== null && moves.length < cur.length) {
    writeSolution(id, moves);
    results.set(id, moves);
  }
}
