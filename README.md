[![Diff two texts faster](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![Rank](https://make.fun/badge/diff-speed-01-run-20261126/muhamadyusufseptian6-lab/makefun-diff-speed-01-run-20261126/rank.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)
[![Reward](https://make.fun/badge/diff-speed-01-run-20261126/muhamadyusufseptian6-lab/makefun-diff-speed-01-run-20261126/reward.svg)](https://make.fun/competitions/diff-speed-01-run-20261126)

# makefun-diff-speed

A faster drop-in for make.fun's own `makefun-diff` 1.0.0: `solve.js` returns,
for every `{ old, new }` input, exactly the patch `makefun-diff` returns —
byte for byte — but computed several times faster.

## How it works

- Lines are cut after every `\n` (a `\r` stays part of its line); a last line
  with no `\n` is a line too. Each distinct line is interned once to a small
  integer id (the id also carries whether the line ends in `\n`), so every
  later comparison is one integer compare on typed arrays.
- The common prefix of lines is kept, then the common suffix of what is left.
- Between them runs Myers's greedy search with make.fun's own tie-break:
  on each diagonal the path reaching furthest into the old text wins, and
  when a deletion and an insertion reach the same point, the deletion's.
  No edge diagonal is pruned; every run of equal lines is followed as far
  as it goes; the first path to reach both ends is the script.
- Instead of a linked list of path-component objects (one allocation per
  step), the furthest-x of every `(d, k)` is kept in one typed-array row per
  `d`, and the script is recovered by walking those rows backwards with the
  same choice rule.
- The patch is then built from the runs: header line, hunks with up to 3
  kept lines of context on each side, runs at most 6 kept lines apart
  sharing a hunk, deletions before insertions in each run, and a line with
  no trailing newline written with one and followed by `%`.

No dependencies, no network, no reads outside the repository. Deterministic:
the same input always returns the same string.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff's patch.
- `main.ts` — the program the harness runs: reads `/input/cases.json`,
  answers each case with `run`, writes `/output/answers.json`.

## Verified

- `grade-local` on the kit's practice set: **passed 1, 4/4 cases identical**
  to makefun-diff 1.0.0 (`result_sha256 48a746db9023aa29dda3d12ae0d4368006b2d94f2d7a90adeec4becced346d96`).
- Local interleaved benchmark vs the house baseline on the practice set:
  **median ~3.3x faster** (baseline ~11.4 s, this entry ~3.5 s per full run
  on this machine; both include startup and input parsing).

---

Referral: `515temp1`
