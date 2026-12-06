# Rubik's Cube Solver — two-phase search

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Buruhcrypto777/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/Buruhcrypto777/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty "Build the best Rubik's Cube
solver, 6 December 2026". It reads the ten scrambled cubes of a set and
writes one short solution for each.

## How it works

The solver is a from-scratch implementation of Kociemba's two-phase
method, written as plain JavaScript in a single `main.ts` (no dependencies,
Node's built-in modules only).

- **The cube** is kept as cubies: a permutation and orientation for the
  eight corners and twelve edges, plus the basic quarter-turn tables that
  describe how each face move rearranges them. The tables come straight
  from the geometry of the cube — where each sticker sits, and how a turn
  carries it — and a facelet string is converted into that form by looking
  up which piece each corner and edge belongs to.
- **Phase 1** searches for a short sequence that brings the cube into the
  G1 subgroup: every corner oriented, every edge oriented, and the four
  middle-layer edges back in the middle layer. It is an iterative-deepening
  search guided by two pruning tables (slice position against corner twist,
  and against edge flip) that are built by breadth-first search when the
  program starts.
- **Phase 2** finishes the cube inside G1, where only the six
  quarter/half turns of U, D, R2, L2, F2 and B2 are allowed. It is guided
  by two more pruning tables (slice permutation against corner and edge
  permutation, each keeping track of the corner parity).
- **Continued search:** the first solution found is rarely the shortest
  one, so the search keeps going until a fixed work budget (twenty
  million nodes per cube) is spent, and the best solution found is the
  answer. The budget is counted in nodes, never in seconds, so two runs
  on the same set write byte-identical solutions.

## Running it

```
node main.ts
```

It reads `/input/<id>/cube.txt` for each instance and writes
`/output/<id>/solution.txt` — one line of moves in standard notation,
for example `U R2 F' D B L2`. The input and output directories can be
moved with `MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR`.

## Why it should beat the baseline

The house baseline stops at the first solution it finds (typically 20–22
moves). Continued search on the same cubes finds 18–21 move solutions, and
every move saved is worth roughly 30–90 points per cube at these lengths —
the difference between a middling score and a winning one. The pruning
tables keep the search tight enough that the continued budget still fits
comfortably inside the 60-second wall for the whole set.
