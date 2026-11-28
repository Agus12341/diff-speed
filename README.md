[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Agus12341/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Agus12341/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

# diff-speed — a faster drop-in for makefun-diff 1.0.0

An entry for make.fun's [Diff two texts faster](https://make.fun/bounty/diff-speed-01-run-20261126) bounty.

`solve.js` exports `run(input)`, which returns exactly the patch string
makefun-diff 1.0.0 returns for a case's input `{old, new}`: lines cut after
every `\n` (a `\r` belongs to its line, a last line without `\n` counts with
its missing newline), the common prefix and suffix kept, Myers's greedy
search between them with makefun-diff's own tie-break (the path reaching
furthest into the old text, a deletion preferred on a tie, no edge pruning),
and the patch printed with 3 lines of context, change runs at most 6 kept
lines apart sharing a hunk, deletions before insertions, and a `%` line
after a line that ends its text with no newline.

Where the reference threads a linked list of path objects through the
search, one allocation per step, this version maps each distinct line to a
small integer id once per text and compares ids, keeps the frontier in two
flat `Int32Array` rows, and stores every step's furthest positions in one
flat triangular `Int32Array` (step d's row at offset d·d). The winning path
is then walked back from the stored positions, its predecessor choices
recomputed with the same rule the forward pass used. The patch is built as
an array of parts joined once. Nothing is kept from one call to the next.

`main.ts` is the driver the harness runs: it reads `/input/cases.json`,
answers each case with `run`, and writes `/output/answers.json`.

## Layout

- `main.ts` — the harness driver
- `solve.js` — the diff itself (dependency-free ES module)

## License

MIT — see `LICENSE`.
