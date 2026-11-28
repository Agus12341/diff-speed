// A fast drop-in for make.fun's makefun-diff 1.0.0: run(input) returns, for a case's { old, new },
// exactly the patch string makefun-diff returns, computed with integer line ids and a flat-array
// Myers search instead of per-step path objects.
//
// The answer's shape (makefun-diff's own rule): a text is cut into lines after every "\n" (a "\r"
// belongs to its line; a last line without "\n" is a line of its own, and line equality includes the
// newline or its absence). The edit script keeps the longest common prefix of lines, then the
// longest common suffix of what is left, and between them follows Myers's greedy search: for
// d = 0, 1, 2, ... edits, on each diagonal k = x - y the path that reaches furthest into the old
// text wins, a deletion's path preferred when a deletion and an insertion reach the same point,
// no move past either text's end, no edge diagonal pruned, every snake followed as far as it goes;
// the first path reaching both ends is the script. The patch prints a header line, then hunks with
// up to 3 kept lines of context, change runs at most 6 kept lines apart sharing a hunk, deletions
// before insertions inside a run, and a "%" line after any line that ends its text with no newline.

/** Run kinds in an edit script. */
const KEEP = 0;
const DEL = 1;
const INS = 2;

/** The Myers trace buffer, kept between calls and grown as needed (see editRuns). */
let traceCap = 1024;
let traceBuffer = new Int32Array((traceCap + 1) * (traceCap + 1));

/** The kept lines of context a hunk shows around its change runs (makefun-diff's CONTEXT). */
const CONTEXT = 3;

/**
 * A text's lines and their ids. parts[i] is the i-th line's text without its "\n"; bare says the
 * last line has no "\n" (only a last line can lack one). ids[i] is a small integer naming that
 * line's exact contents - newline or its absence included - shared across the two texts of one
 * case through the state { nl, bare, next }: one map for lines that end in "\n", one for a bare
 * last line, so the search compares integers, never strings, and no line string is ever built just
 * to be compared. The split parts serve both as map keys and as the patch's raw material.
 */
function tokenize(text, state) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const bare = parts[last] !== '';
  const count = bare ? last + 1 : last;
  const ids = new Int32Array(count);
  const nl = state.nl;
  for (let i = 0; i < last; i++) {
    const part = parts[i];
    let id = nl.get(part);
    if (id === undefined) {
      id = state.next++;
      nl.set(part, id);
    }
    ids[i] = id;
  }
  if (bare) {
    const part = parts[last];
    let id = state.bare.get(part);
    if (id === undefined) {
      id = state.next++;
      state.bare.set(part, id);
    }
    ids[last] = id;
  }
  return { parts, bare, ids, count };
}

/**
 * The edit runs of the middle sections a (ids, length N) into b (ids, length M), as two parallel
 * arrays of kinds and counts, by the header's Myers rule. The forward pass keeps, per diagonal,
 * only the furthest old position reached (an integer), and stores every step's row in one flat
 * Int32Array laid out as a triangle (step d's row starts at d * d, its diagonals -d..d in steps of
 * 2 at slots 0..d): the row just written is the frontier the next step reads, so no second frontier
 * array is kept. The winning path is walked back at the end from the stored positions, each step's
 * predecessor choice recomputed with the same rule the forward pass used, so no second trace of
 * choices is needed either.
 */
function editRuns(a, b) {
  const N = a.length;
  const M = b.length;
  if (N === 0) return M === 0 ? [[], []] : [[INS], [M]];
  if (M === 0) return [[DEL], [N]];

  // The d = 0 snake from the first lines of both middles. A snake's test needs only the old-side
  // bound: a read past the new text's end gives undefined, which no line id equals, so the walk
  // stops there on its own (a live path's positions never go negative).
  let x0 = 0;
  while (x0 < N && a[x0] === b[x0]) x0++;
  if (x0 >= N && x0 >= M) return x0 > 0 ? [[KEEP], [x0]] : [[], []];

  // The trace lives in a buffer kept between calls (traceBuffer, sized for steps up to traceCap):
  // a run answers many cases, and reusing it spares each case the allocation and first-touch cost
  // of tens of megabytes. Only slots the current search writes are ever read, so what a previous
  // case left in it is never seen.
  let capD = traceCap;
  let trace = traceBuffer;
  trace[0] = x0;

  let D = -1;
  let endJ = 0;
  search:
  for (let d = 1; ; d++) {
    if (d > capD) {
      const grown = new Int32Array((capD * 2 + 1) * (capD * 2 + 1));
      grown.set(trace.subarray(0, (capD + 1) * (capD + 1)));
      trace = grown;
      traceBuffer = grown;
      capD *= 2;
      traceCap = capD;
    }
    const prevOff = (d - 1) * (d - 1);
    const rowOff = d * d;
    // The insertion predecessor of slot j is the deletion predecessor of slot j + 1, so it is
    // carried in a variable across the row instead of read twice.
    let carry = trace[prevOff];
    for (let j = 0; j <= d; j++) {
      const k = 2 * j - d;
      const xInsPrev = j < d ? trace[prevOff + j] : -1;
      const xDelPrev = j > 0 ? carry : -1;
      carry = xInsPrev;
      // The winning candidate is picked by the one comparison, then checked: the loser of the
      // comparison is the answer exactly when the winner is no real move (its predecessor is
      // absent or already at its text's end), which the checks below fall back to.
      let x;
      if (xDelPrev + 1 >= xInsPrev) {
        if (xDelPrev >= 0 && xDelPrev < N) x = xDelPrev + 1;
        else if (xInsPrev >= 0 && xInsPrev - (k + 1) < M) x = xInsPrev;
        else {
          trace[rowOff + j] = -1;
          continue;
        }
      } else {
        if (xInsPrev >= 0 && xInsPrev - (k + 1) < M) x = xInsPrev;
        else if (xDelPrev >= 0 && xDelPrev < N) x = xDelPrev + 1;
        else {
          trace[rowOff + j] = -1;
          continue;
        }
      }
      while (x < N && a[x] === b[x - k]) x++;
      trace[rowOff + j] = x;
      if (x >= N && x - k >= M) {
        D = d;
        endJ = j;
        break search;
      }
    }
  }

  // Walk the winning path back from step D's slot endJ, collecting runs in reverse (merging
  // neighbours): at each step the deletion's predecessor sits in slot j - 1 of the row above, the
  // insertion's in slot j, and the forward pass's own comparison says which one was taken.
  const kinds = [];
  const counts = [];
  const push = (kind, count) => {
    if (count <= 0) return;
    if (kinds[kinds.length - 1] === kind) counts[counts.length - 1] += count;
    else {
      kinds.push(kind);
      counts.push(count);
    }
  };
  let x = trace[D * D + endJ];
  let j = endJ;
  for (let d = D; d >= 1; d--) {
    const k = 2 * j - d;
    const prevOff = (d - 1) * (d - 1);
    const xDelPrev = j > 0 ? trace[prevOff + j - 1] : -1;
    const xInsPrev = j < d ? trace[prevOff + j] : -1;
    const canDel = xDelPrev >= 0 && xDelPrev < N;
    const canIns = xInsPrev >= 0 && xInsPrev - (k + 1) < M;
    let kind;
    let xPre;
    if (canDel && (!canIns || xDelPrev + 1 >= xInsPrev)) {
      kind = DEL;
      xPre = xDelPrev + 1;
      x = xDelPrev;
      j = j - 1;
    } else {
      kind = INS;
      xPre = xInsPrev;
      x = xInsPrev;
    }
    push(KEEP, trace[d * d + (kind === DEL ? j + 1 : j)] - xPre);
    push(kind, 1);
  }
  if (x > 0) push(KEEP, x);
  kinds.reverse();
  counts.reverse();
  return [kinds, counts];
}

/** makefun-diff 1.0.0's patch of input.old into input.new. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const state = { nl: new Map(), bare: new Map(), next: 0 };
  const A = tokenize(input.old, state);
  const B = tokenize(input.new, state);
  const aIds = A.ids;
  const bIds = B.ids;
  const n = A.count;
  const m = B.count;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const [midKinds, midCounts] = editRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix));
  const kinds = [];
  const counts = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    if (kinds[kinds.length - 1] === kind) counts[counts.length - 1] += count;
    else {
      kinds.push(kind);
      counts.push(count);
    }
  };
  pushRun(KEEP, prefix);
  for (let i = 0; i < midKinds.length; i++) pushRun(midKinds[i], midCounts[i]);
  pushRun(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old
  // line o and new line p (a run's deletions are contiguous in the old text, its insertions in
  // the new, whatever order the script lists them in).
  const chO = [];
  const chP = [];
  const chDels = [];
  const chIns = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const count = counts[i];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    const last = chO.length - 1;
    if (last < 0 || chO[last] + chDels[last] !== o || chP[last] + chIns[last] !== p) {
      chO.push(o);
      chP.push(p);
      chDels.push(0);
      chIns.push(0);
    }
    const at = chO.length - 1;
    if (kind === DEL) {
      chDels[at] += count;
      o += count;
      deleted += count;
    } else {
      chIns[at] += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunkFirst = [];
  const hunkLast = [];
  for (let i = 0; i < chO.length; i++) {
    const h = hunkLast.length - 1;
    if (h >= 0 && chO[i] - (chO[hunkLast[h]] + chDels[hunkLast[h]]) <= 2 * CONTEXT) hunkLast[h] = i;
    else {
      hunkFirst.push(i);
      hunkLast.push(i);
    }
  }

  // The patch itself: an array of parts joined once. A line is its part plus "\n"; a text's bare
  // last line is written the same and followed by a "%" line.
  const aParts = A.parts;
  const bParts = B.parts;
  const parts = [`makefun-diff/1 old=${n} new=${m} hunks=${hunkFirst.length} deleted=${deleted} inserted=${inserted}\n`];
  const writeOld = (idx, op) => {
    if (idx === n - 1 && A.bare) parts.push(op + aParts[idx] + '\n%\n');
    else parts.push(op + aParts[idx] + '\n');
  };
  const writeNew = (idx, op) => {
    if (idx === m - 1 && B.bare) parts.push(op + bParts[idx] + '\n%\n');
    else parts.push(op + bParts[idx] + '\n');
  };
  for (let h = 0; h < hunkFirst.length; h++) {
    const first = hunkFirst[h];
    const last = hunkLast[h];
    const oldStart = Math.max(0, chO[first] - CONTEXT);
    const newStart = chP[first] - (chO[first] - oldStart);
    const after = Math.min(CONTEXT, n - (chO[last] + chDels[last]));
    const oldEnd = chO[last] + chDels[last] + after;
    const newEnd = chP[last] + chIns[last] + after;
    parts.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let c = first; c <= last; c++) {
      for (; at < chO[c]; at++) writeOld(at, '=');
      for (let i = 0; i < chDels[c]; i++) writeOld(chO[c] + i, '-');
      for (let i = 0; i < chIns[c]; i++) writeNew(chP[c] + i, '+');
      at = chO[c] + chDels[c];
    }
    for (; at < oldEnd; at++) writeOld(at, '=');
  }
  return parts.join('');
}
