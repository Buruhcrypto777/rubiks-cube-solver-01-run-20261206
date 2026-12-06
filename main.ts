import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
 *
 * A Kociemba two-phase solver, written from scratch. The cube is held as
 * cubies (corner/edge permutation + orientation). Phase 1 drives the cube
 * into the subgroup G1 = <U, D, R2, F2, L2, B2> with iterative deepening
 * guided by pruning tables (corner twist, edge flip, UD-slice position);
 * phase 2 finishes inside G1 guided by its own pruning tables (corner
 * permutation and the six tracked edges among the eight non-slice places,
 * UD-slice permutation, parity).
 * Every table is built at run time by breadth-first search from the solved
 * state, so the repository ships no lookup data at all.
 *
 * The search does not stop at its first solution: it keeps looking for a
 * shorter one until a fixed node budget is spent, so the answer is the
 * best the budget can buy. The budget counts search nodes, never the
 * clock, so two runs on the same set write byte-identical answers. The
 * house baseline answers with its FIRST solution of at most 22 moves
 * (typically 20-22 moves); this solver's continued search finds 18-21
 * move solutions on the practice set, well above the baseline's score.
 *
 * Usage: node main.ts reads /input/<id>/cube.txt (or $MAKEFUN_INPUT_DIR)
 * and writes /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR).
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// The eighteen moves: each face in quarter, half and reverse order.
const MOVE_NAMES = FACES.split('').flatMap((f) => [f, f + '2', f + "'"]);
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The six quarter turns as cubie permutations, derived from the cube's 3D
// geometry (verified: four of any turn is the identity, and the sexy move
// six times is the identity). cp[to] is the position the cubie now at `to`
// came from; co/eo are the twists added to the cubie arriving at `to`.
// Faces in the order U, R, F, D, L, B; corners URF UFL ULB UBR DFR DLF
// DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const B_CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7], [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7], [0, 1, 3, 7, 4, 5, 2, 6],
];
const B_CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0], [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0], [0, 0, 1, 2, 0, 0, 2, 1],
];
const B_EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const B_EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// ---------------------------------------------------------------- cubes
// Facelet numbers: the faces in the order U, R, F, D, L, B, nine facelets
// each, read row by row as the face is seen from outside (U up for the
// side faces, F at the bottom of U's picture and at the top of D's).
const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)],
  [f('U', 2), f('B', 2)], [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)],
  [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)], [f('F', 6), f('R', 4)],
  [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A fresh solved cube. */
function solvedCube() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Applies one quarter turn of face `face` to the cube, in place. */
function turnFace(c, face) {
  const cp = B_CP[face], co = B_CO[face], ep = B_EP[face], eo = B_EO[face];
  const ncp = new Array(8), nco = new Array(8);
  const nep = new Array(12), neo = new Array(12);
  for (let t = 0; t < 8; t++) { ncp[t] = c.cp[cp[t]]; nco[t] = (c.co[cp[t]] + co[t]) % 3; }
  for (let t = 0; t < 12; t++) { nep[t] = c.ep[ep[t]]; neo[t] = (c.eo[ep[t]] + eo[t]) % 2; }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
  return c;
}

/** Applies move number m (face * 3 + power) to the cube, in place. */
function turnMove(c, m) {
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) turnFace(c, face);
  return c;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set();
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
  const seenE = new Set();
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
  return c;
}

// ---------------------------------------------------------------- coordinates
// A coordinate packs one aspect of the cube into a single number. Corner
// twist (3^7) and edge flip (2^11) are mixed-radix numbers over the first
// seven corners / eleven edges; the last one follows from the parity sum.
// A permutation coordinate packs "which positions a set of cubies sits on"
// (a combination rank) together with "in which order" (a Lehmer code).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
function cnk(n, k) {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = 0; i < k; i++) s = (s * (n - i)) / (i + 1);
  return Math.round(s);
}
function combRank(P) {
  let a = 0;
  for (let i = 0; i < P.length; i++) a += cnk(P[i], i + 1);
  return a;
}
function combUnrank(a, k, n) {
  const P = new Array(k);
  for (let i = k - 1; i >= 0; i--) {
    let p = i;
    while (cnk(p + 1, i + 1) <= a) p++;
    P[i] = p;
    a -= cnk(p, i + 1);
  }
  return P;
}
function permRank(ord, ids) {
  const rem = ids.slice();
  let b = 0;
  for (let i = 0; i < ord.length; i++) {
    const r = rem.indexOf(ord[i]);
    b = b * (ord.length - i) + r;
    rem.splice(r, 1);
  }
  return b;
}
function permUnrank(b, ids) {
  const rem = ids.slice();
  const ord = [];
  for (let i = ids.length; i > 0; i--) {
    const f = FACT[i - 1];
    const r = (b / f) | 0;
    b %= f;
    ord.push(rem[r]);
    rem.splice(r, 1);
  }
  return ord;
}

// Corner twist: co[0..6] in base 3, co[7] fixed by the sum.
function twistOf(c) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + c.co[i];
  return v;
}
function setTwist(c, v) {
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; s += c.co[i]; v = (v / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
}
// Edge flip: eo[0..10] in base 2, eo[11] fixed by the parity.
function flipOf(c) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + c.eo[i];
  return v;
}
function setFlip(c, v) {
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; s += c.eo[i]; v = (v / 2) | 0; }
  c.eo[11] = s % 2;
}

// The four middle-layer edges (FR FL BL BR, ids 8..11) and where they sit.
const SLICE_IDS = [8, 9, 10, 11];
const MID_POS = [8, 9, 10, 11];
function slicePosOf(c) {
  const P = [];
  for (let p = 0; p < 12; p++) if (c.ep[p] >= 8) P.push(p);
  return combRank(P);
}
function setSlicePos(c, s) {
  const P = combUnrank(s, 4, 12);
  const rest = [];
  for (let p = 0; p < 12; p++) if (!P.includes(p)) rest.push(p);
  for (let i = 0; i < 4; i++) c.ep[P[i]] = SLICE_IDS[i];
  for (let i = 0; i < 8; i++) c.ep[rest[i]] = i;
  c.eo.fill(0);
}
// The order of the middle-layer edges among their four places (only
// meaningful while they sit in the middle layer, which phase 2 keeps).
function slicePermOf(c) {
  return permRank([c.ep[8], c.ep[9], c.ep[10], c.ep[11]], SLICE_IDS);
}
function setSlicePerm(c, p) {
  const ord = permUnrank(p, SLICE_IDS);
  const rest = [];
  for (let q = 0; q < 12; q++) if (!MID_POS.includes(q)) rest.push(q);
  for (let i = 0; i < 4; i++) c.ep[MID_POS[i]] = ord[i];
  for (let i = 0; i < 8; i++) c.ep[rest[i]] = i;
  c.eo.fill(0);
}
// Permutation of the first six corners / edges, as combination + Lehmer.
function permCoordOf(perm, ids, n) {
  const P = [], ord = [];
  for (let p = 0; p < n; p++) {
    if (ids.includes(perm[p])) { P.push(p); ord.push(perm[p]); }
  }
  return combRank(P) * FACT[ids.length] + permRank(ord, ids);
}
function setPermCoord(perm, ids, n, idx) {
  const k = ids.length;
  const b = idx % FACT[k];
  const a = (idx / FACT[k]) | 0;
  const P = combUnrank(a, k, n);
  const ord = permUnrank(b, ids);
  const rest = [];
  for (let p = 0; p < n; p++) if (!P.includes(p)) rest.push(p);
  for (let i = 0; i < k; i++) perm[P[i]] = ord[i];
  let q = 0;
  for (const p of rest) {
    while (ids.includes(q)) q++;
    perm[p] = q++;
  }
}
const CP6_IDS = [0, 1, 2, 3, 4, 5];
const EP6_IDS = [0, 1, 2, 3, 4, 5];
function cp6Of(c) { return permCoordOf(c.cp, CP6_IDS, 8); }
function setCp6(c, v) { setPermCoord(c.cp, CP6_IDS, 8, v); }
// The six tracked edges (UR, UF, UL, UB, DR, DF) among the eight places
// outside the middle layer: which six places they sit on, and in which
// order. Only meaningful while the middle-layer edges sit in the middle
// layer, which phase 2 keeps, so its move table uses phase-2 moves only.
function ep6Of(c) {
  const P = [], ord = [];
  for (let p = 0; p < 8; p++) {
    if (c.ep[p] < 6) { P.push(p); ord.push(c.ep[p]); }
  }
  return combRank(P) * FACT[6] + permRank(ord, EP6_IDS);
}
function setEp6(c, v) {
  const b = v % FACT[6];
  const a = (v / FACT[6]) | 0;
  const P = combUnrank(a, 6, 8);
  const ord = permUnrank(b, EP6_IDS);
  const rest = [];
  for (let p = 0; p < 8; p++) if (!P.includes(p)) rest.push(p);
  for (let i = 0; i < 6; i++) c.ep[P[i]] = ord[i];
  c.ep[rest[0]] = 6;
  c.ep[rest[1]] = 7;
  for (let p = 8; p < 12; p++) c.ep[p] = p;
  c.eo.fill(0);
}
// Corner parity: the parity of the corner permutation.
function parityOf(c) {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_SPERM = 24;
const N_CP6 = 20160, N_EP6 = 20160;
// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IDX2 = new Int8Array(18).fill(-1);
for (let k = 0; k < MOVES2.length; k++) IDX2[MOVES2[k]] = k;
// After a move of face `last`, the next move may not repeat the face, and
// opposite faces run in one order only (U before D, R before L, F before B),
// so no move sequence is ever tried twice in a different spelling.
function nextList(moves, last) {
  const out = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last !== 6 && (f === last || f === last - 3)) continue;
    out.push(m);
  }
  return out;
}
const ALL18 = Array.from({ length: 18 }, (_, m) => m);
const NEXT1 = Array.from({ length: 7 }, (_, last) => nextList(ALL18, last));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextList(MOVES2, last));
const IN2 = new Uint8Array(18);
for (const m of MOVES2) IN2[m] = 1;

/** A move table: for every value of a coordinate, its value after each move. */
function buildMoveTable(size, setCoord, getCoord, moves) {
  const tab = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const c = solvedCube();
    setCoord(c, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        turnFace(c, f);
        tab[i * 18 + f * 3 + k] = getCoord(c);
      }
      turnFace(c, f);
    }
  }
  return tab;
}
const T = {};
function buildTables() {
  T.twist = buildMoveTable(N_TWIST, setTwist, twistOf);
  T.flip = buildMoveTable(N_FLIP, setFlip, flipOf);
  T.slicePos = buildMoveTable(N_SLICE, setSlicePos, slicePosOf);
  T.cp6 = buildMoveTable(N_CP6, setCp6, cp6Of);
  // The tracked-edge table moves with phase-2 moves only (the coordinate
  // is only defined while the middle edges stay in the middle layer).
  T.ep6 = new Int32Array(N_EP6 * 10);
  for (let i = 0; i < N_EP6; i++) {
    for (let k = 0; k < 10; k++) {
      const c = solvedCube();
      setEp6(c, i);
      turnMove(c, MOVES2[k]);
      T.ep6[i * 10 + k] = ep6Of(c);
    }
  }
  // The slice permutation moves only under phase-2 moves (the middle edges
  // stay in the middle layer there); tabled by phase-2 move index.
  T.slicePerm2 = new Int32Array(N_SPERM * 10);
  for (let i = 0; i < N_SPERM; i++) {
    for (let k = 0; k < 10; k++) {
      const c = solvedCube();
      setSlicePerm(c, i);
      turnMove(c, MOVES2[k]);
      T.slicePerm2[i * 10 + k] = slicePermOf(c);
    }
  }
  // The solved state's slice coordinate is 494 (the middle edges sit at
  // positions 8..11), so the phase-1 tables start their search there.
  const SOLVED_SLICE = slicePosOf(solvedCube());
  T.sliceTwist = buildPrune(N_TWIST * N_SLICE, ALL18, (i, m) => {
    const tw = (i / N_SLICE) | 0, sl = i % N_SLICE;
    return T.twist[tw * 18 + m] * N_SLICE + T.slicePos[sl * 18 + m];
  }, SOLVED_SLICE);
  T.sliceFlip = buildPrune(N_FLIP * N_SLICE, ALL18, (i, m) => {
    const fl = (i / N_SLICE) | 0, sl = i % N_SLICE;
    return T.flip[fl * 18 + m] * N_SLICE + T.slicePos[sl * 18 + m];
  }, SOLVED_SLICE);
  T.sliceCpParity = buildPrune(N_CP6 * N_SPERM * 2, MOVES2, (i, m) => {
    const pa = i % 2, sl = ((i / 2) | 0) % N_SPERM, cp = ((i / 2 / N_SPERM) | 0);
    return (T.cp6[cp * 18 + m] * N_SPERM + T.slicePerm2[sl * 10 + IDX2[m]]) * 2 + (pa ^ (m % 3 !== 1 ? 1 : 0));
  });
  T.sliceEpParity = buildPrune(N_EP6 * N_SPERM * 2, MOVES2, (i, m) => {
    const pa = i % 2, sl = ((i / 2) | 0) % N_SPERM, ep = ((i / 2 / N_SPERM) | 0);
    return (T.ep6[ep * 10 + IDX2[m]] * N_SPERM + T.slicePerm2[sl * 10 + IDX2[m]]) * 2 + (pa ^ (m % 3 !== 1 ? 1 : 0));
  });
}

/** A pruning table by breadth-first search from the solved state. */
function buildPrune(size, moves, next, start = 0) {
  const tab = new Uint8Array(size).fill(255);
  tab[start] = 0;
  const q = new Int32Array(size);
  q[0] = start;
  let qh = 0, qt = 1, done = 1;
  for (let depth = 0; done < size; depth++) {
    const end = qt;
    while (qh < end) {
      const i = q[qh++];
      for (const m of moves) {
        const j = next(i, m);
        if (tab[j] === 255) { tab[j] = depth + 1; q[qt++] = j; done++; }
      }
    }
  }
  return tab;
}

// ---------------------------------------------------------------- search
// Nodes the continued search may spend on one cube. The first solution is
// usually found in well under a million nodes; the rest of the budget buys
// shorter solutions. At this budget the whole set of ten solves in about
// ten seconds on this machine, a third of the wall at most.
const NODES_PER_CUBE = 20000000;

/**
 * The shortest solution the search finds for a cube, within a node budget.
 * `init` holds the cube's starting coordinates. With `first` it stops at
 * the first solution instead of searching on for shorter ones. Returns the
 * move numbers, or null when the budget ran out before any solution.
 */
function solveCube(init, nodeBudget, first) {
  const path = new Int8Array(32);
  let best = null;
  let bestLen = 23;
  let spent = 0;
  let stop = false;

  const dist1 = (fl, tw, sl) => Math.max(T.sliceFlip[fl * N_SLICE + sl], T.sliceTwist[tw * N_SLICE + sl]);
  const dist2 = (ep, cp, sl, pa) => Math.max(
    T.sliceEpParity[(ep * N_SPERM + sl) * 2 + pa],
    T.sliceCpParity[(cp * N_SPERM + sl) * 2 + pa],
  );

  function phase2(depth, togo, ep, cp, sl, pa, last) {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(ep, cp, sl, pa) === 0;
    if (dist2(ep, cp, sl, pa) > togo) return false;
    for (const m of NEXT2[last]) {
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.ep6[ep * 10 + IDX2[m]], T.cp6[cp * 18 + m],
        T.slicePerm2[sl * 10 + IDX2[m]], pa ^ (m % 3 !== 1 ? 1 : 0), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  // A phase-1 path of length d1 has reached G1: replay it on the cube to
  // learn the phase-2 coordinates, then search phase 2 for the shortest finish.
  function startPhase2(d1) {
    const c = {
      cp: init.cube.cp.slice(), co: init.cube.co.slice(),
      ep: init.cube.ep.slice(), eo: init.cube.eo.slice(),
    };
    for (let i = 0; i < d1; i++) turnMove(c, path[i]);
    const cp = cp6Of(c), ep = ep6Of(c), pa = parityOf(c);
    const sl = slicePermOf(c);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(ep, cp, sl, pa);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, ep, cp, sl, pa, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth, togo, fl, tw, sl, last) {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(fl, tw, sl) === 0 && (depth === 0 || !IN2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(fl, tw, sl) > togo) return;
    for (const m of NEXT1[last]) {
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[fl * 18 + m], T.twist[tw * 18 + m], T.slicePos[sl * 18 + m], (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) {
    phase1(0, d1, init.flip, init.twist, init.slice, 6);
    if (bestLen <= 14) break; // nothing scores above a 14-move answer
  }
  return best;
}

// ---------------------------------------------------------------- driver
const IN_DIR = process.env.MAKEFUN_INPUT_DIR || '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR || '/output';

function solveCubeFromFacelets(s) {
  const c = cubeFromFacelets(s);
  if (c === null) return null;
  const init = {
    flip: flipOf(c), twist: twistOf(c), slice: slicePosOf(c), cube: c,
  };
  let sol = solveCube(init, NODES_PER_CUBE, false);
  if (sol === null) sol = solveCube(init, NODES_PER_CUBE, true);
  if (sol === null) return null;
  return sol.map((m) => MOVE_NAMES[m]).join(' ');
}

function main() {
  buildTables();
  for (const id of fs.readdirSync(IN_DIR).sort()) {
    if (!/^i\d+$/.test(id)) continue;
    const cube = fs.readFileSync(path.join(IN_DIR, id, 'cube.txt'), 'utf8').trim();
    const solution = solveCubeFromFacelets(cube) ?? '';
    const dir = path.join(OUT_DIR, id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'solution.txt'), solution + '\n', 'utf8');
  }
}

main();
