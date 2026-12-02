# Nonogram solver — make.fun bounty entry

A deterministic exact solver for the
["Build the best nonogram solver"](https://make.fun/bounty/nonogram-solver-01-run-20261202)
bounty. Node 22, no dependencies, no network, no clock reads.

## How it works

1. **DP line solver** — forward/backward feasibility per line; every cell
   that is filled (resp. empty) in *all* placements consistent with the
   known cells is forced. Runs to a fixed point over dirty rows/columns
   only, with scratch buffers reused across calls.
2. **Probing** — at the root and at search nodes with few unknowns left,
   each unknown cell is tried both ways; a value that contradicts the
   clues is ruled out, and cells both trials agree on are set. This is
   what cracks the mid-size puzzles that line solving alone cannot finish.
3. **Deep depth-first search** — the baseline only does 100 shallow,
   non-nested guesses; this solver searches deeply, branching on the
   most constrained line. When a line has few feasible placements it
   branches over whole-line placements (first unknown cell of the
   placement whose value differs); otherwise it branches on the first
   unknown cell of the line. The branch value follows the global fill
   density of the puzzle.
4. **Deterministic work budget** — the search is budgeted by *work*
   (counted line solves), never by wall clock: 100,000 line solves per
   puzzle, 300,000 for the whole set. The entry reads no clock, no
   `performance.now()`, no randomness and no environment variable except
   the two directory variables the rules prescribe, so two runs produce
   byte-identical outputs. Puzzles are solved smallest-first so the
   (usually solvable) small ones always get budget before the big ones,
   whatever order the instance ids arrive in. An unsolved puzzle is
   answered with its best partial grid (unknowns as `.`), a valid answer
   worth 0 points for that instance, same as the baseline.

## Run locally

```sh
# practice set (from the kit)
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

# score it
MAKEFUN_OUTPUT_DIR=out \
MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
MAKEFUN_SCORES_DIR=scores \
node <kit>/program/scorer/score.ts
```

## Results on the kit practice set (10 puzzles)

| solver | score (of 1,000,000) | solved |
|---|---|---|
| this entry | **600,000** | i001–i006 |
| house baseline (line-guess) | 200,000 | i001, i003 |

Runtime on this VM: ~18 s for the whole set (limit 60 s). Two runs
produce byte-identical outputs (verified with `diff -r`).

The four 60–70-a-side puzzles (i007–i010) stay unsolved: they are dense
random grids (~51% filled, ~16 blocks per line) where line solving sets
almost nothing, a full probe pass resolves ~1 of ~4,000 cells, and the
search tree is far too large for the work budget. The kit's own reference
search and a min-conflicts local search were tried on them too and also
fail. If the scored set's big puzzles are drawn the same way, they are
likely hard for every entry; the margin over the baseline comes from the
six smaller puzzles.
