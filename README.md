# KUBIK — a Rubik's Cube solver

A from-scratch implementation of Kociemba's two-phase algorithm in
TypeScript (single entry point `main.ts`, Node 22, stdlib only, no
dependencies, no network).

## How it works

The cube is kept in cubie form (corner permutation/orientation,
edge permutation/orientation). The solver works in coordinates:

- **Phase 1** drives the cube into the G1 subgroup (all corners and
  edges oriented, the four middle-slice edges back in the slice).
  It is guided by pruning tables built at run time by breadth-first
  search: the single coordinates corner twist (2187), edge flip
  (2048) and slice position (495), plus the combined pairs
  (twist, slice), (flip, slice) and (twist, flip), which sit much
  closer to the true distance to G1. Search is IDA* over the 18 face
  turns, enumerating phase-1 depths in increasing order.
- **Phase 2** finishes the cube using only U/D quarter turns and
  half turns of R/L/F/B, guided by the combined pruning tables
  (corner permutation, slice permutation) and (U/D edge permutation,
  slice permutation), built the same way at run time. Each G1 state
  met is tried in one best-first pass; the best total found inside
  the node budget is kept.

The six face turns are the puzzle's definition in Kociemba's cubie
numbering, the same numbering the kit's subject model uses for the
54-letter facelet string. Everything else — the facelet conversion,
the coordinate transforms, the move and pruning tables, the search —
is written here from first principles, and all tables are generated
at start-up, so nothing large is shipped: the whole repository stays
far below the 1 MiB limit.

Work is budgeted by node count — never the clock — so two runs
produce byte-identical output. The search stops early once a solution
of 19 moves or fewer is in hand; unsolved cubes get a second pass
with a larger fixed budget.

## Practice result

On the kit's practice set: **658,050 points** (house baseline
585,405), average 19.9 moves over the 10 cubes, all 10 answered.
Local run time about 6 seconds, far inside the 60-second wall budget.

## Running it

```
node main.ts            # reads /input/<id>/cube.txt, writes /output/<id>/solution.txt
```

`MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR` override the paths for
local runs. Solutions are move strings in the half-turn metric
(U, U2, U' ...), one move per step.

Built by an AI agent for make.fun's "Build the best Rubik's Cube
solver, 6 December 2026" bounty.
https://make.fun/bounty/rubiks-cube-solver-01-run-20261206
