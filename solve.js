// A faster drop-in for makefun-diff 1.0.0, written from the competition's own
// specification (RULES.txt / competition.yaml): the same patch of { old, new },
// byte for byte, computed with the same greedy Myers search and the same
// deletion-first tie-break, but without the reference's per-step object
// allocations.
//
// How it works, in brief:
//  1. Lines are cut after every "\n" (a "\r" stays part of its line); a last
//     line with no "\n" is a line too. Each distinct line is interned once to
//     a small integer id (the id also carries whether the line ends in "\n"),
//     so every later comparison is one integer compare on Int32Arrays.
//  2. The common prefix of lines is kept, then the common suffix of what is
//     left. Between them runs Myers's greedy search: for d = 0, 1, 2, ... and
//     each diagonal k = x - y from -d to d in steps of 2, the furthest point a
//     path of d edits reaches on k is one old line past the (d-1)-point on
//     k - 1 (a deletion) or one new line past the (d-1)-point on k + 1 (an
//     insertion), whichever lies further into the old text, the deletion when
//     both reach the same point; a move past the end of either text is no
//     candidate; no edge diagonal is pruned; from that point the path follows
//     every run of lines equal in both as far as it goes. The first path to
//     reach both ends is the script.
//  3. Instead of the reference's linked list of path-component objects (one
//     allocation per step), the furthest-x of every (d, k) is kept in one
//     Int32Array row per d (diagonal k at row[k + d]), and the script is
//     recovered by walking those rows backwards with the same choice rule.
//  4. The patch is then built from the runs: header line, hunks with up to 3
//     kept lines of context on each side, runs at most 6 kept lines apart
//     sharing a hunk, deletions before insertions in each run, and a line
//     with no trailing newline written with one and followed by "%".
//
// No dependencies, no network, no reads outside this module's inputs.
// Deterministic: the same input always returns the same string.

const CONTEXT = 3;

/** Intern one text's lines to integer ids; keeps the split parts for output. */
function tokenize(text, ids) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  // The last part is a line only when it is not empty (a text ending in "\n"
  // has no line after it); every line but possibly the last ends in "\n".
  const count = parts[last] === '' ? last : parts.length;
  const arr = new Int32Array(Math.max(count, 1));
  for (let i = 0; i < count; i++) {
    const part = parts[i];
    let id = ids.get(part);
    if (id === undefined) {
      id = ids.size;
      ids.set(part, id);
    }
    // Bit 0 set only for the one line that may lack its "\n": the last line
    // of a text that does not end in one.
    arr[i] = (id << 1) | (i < last ? 0 : 1);
  }
  return { parts, count, ids: arr };
}

/** The edit runs of the trimmed middles, as [{ kind, count }] in order.
 *  A and B are the middles' line-id arrays (subarrays, no copies). */
function editRuns(A, B) {
  const N = A.length;
  const M = B.length;
  // The furthest-x of every (d, k), one typed-array row per d: row d holds
  // 2d + 1 entries, diagonal k at row[k + d]. Rows are kept whole so the
  // script can be walked back with the same rule. x never exceeds the line
  // count, so 16-bit rows do whenever the texts are short enough for them.
  const Wide = N < 65535 && M < 65535 ? Uint16Array : Int32Array;
  const SENT = Wide === Uint16Array ? 65535 : -1;
  const rows = [];
  rows[0] = new Wide(1);

  // d = 0: the snake from the start.
  let x = 0;
  let y = 0;
  while (x < N && y < M && A[x] === B[y]) { x++; y++; }
  rows[0][0] = x;
  if (x >= N && y >= M) return x > 0 ? [{ kind: 0, count: x }] : [];

  let D = -1;
  let kFinal = 0;
  outer: for (let d = 1; d <= N + M; d++) {
    const row = new Wide(2 * d + 1);
    rows[d] = row;
    const prev = rows[d - 1];
    // Edge diagonals have one candidate only: k = -d inserts, k = d deletes.
    {
      const x2 = prev[0]; // V[d-1][1-d]
      if (x2 !== SENT && x2 + d - 1 < M) {
        let xx = x2;
        let yy = xx + d;
        while (xx < N && yy < M && A[xx] === B[yy]) { xx++; yy++; }
        row[0] = xx;
        if (xx === N && yy === M) { D = d; kFinal = -d; break outer; }
      } else row[0] = SENT;
    }
    for (let k = -d + 2; k <= d - 2; k += 2) {
      const x1 = prev[k + d - 2]; // V[d-1][k-1]
      const x2 = prev[k + d];     // V[d-1][k+1]
      const canRemove = x1 !== SENT && x1 < N;
      // addPath.oldPos - k < M, i.e. y2 = x2 - (k + 1) < M
      const canAdd = x2 !== SENT && x2 - (k + 1) < M;
      // Deletion-first tie-break, on the old position each move reaches:
      // deletion wins when it reaches at least as far (x1 >= x2 - 1).
      let xx;
      if (canRemove && (!canAdd || x1 >= x2 - 1)) xx = x1 + 1;
      else if (canAdd) xx = x2;
      else { row[k + d] = SENT; continue; }
      let yy = xx - k;
      while (xx < N && yy < M && A[xx] === B[yy]) { xx++; yy++; }
      row[k + d] = xx;
      if (xx === N && yy === M) { D = d; kFinal = k; break outer; }
    }
    {
      const x1 = prev[2 * d - 2]; // V[d-1][d-1]
      if (x1 !== SENT && x1 < N) {
        let xx = x1 + 1;
        let yy = xx - d;
        while (xx < N && yy < M && A[xx] === B[yy]) { xx++; yy++; }
        row[2 * d] = xx;
        if (xx === N && yy === M) { D = d; kFinal = d; break outer; }
      } else row[2 * d] = SENT;
    }
  }
  if (D < 0) throw new Error('makefun-diff: the search ended without reaching both ends');

  // Walk the stored rows backwards with the same choice rule, collecting
  // the runs in reverse: each step is a snake of kept lines, then one edit.
  const rk = []; // kinds, reversed: 0 keep, 1 delete, 2 insert
  const rc = []; // counts, reversed
  const push = (kind, count) => {
    if (count <= 0) return;
    const n = rk.length;
    if (n > 0 && rk[n - 1] === kind) rc[n - 1] += count;
    else { rk.push(kind); rc.push(count); }
  };
  let k = kFinal;
  x = N;
  // y = x - k = M at the end; tracked implicitly through k.
  for (let d = D; d >= 1; d--) {
    const prev = rows[d - 1];
    const x1 = k > -d ? prev[k + d - 2] : SENT;
    const x2 = k < d ? prev[k + d] : SENT;
    const canRemove = x1 !== SENT && x1 < N;
    const canAdd = x2 !== SENT && x2 - (k + 1) < M;
    if (canRemove && (!canAdd || x1 >= x2 - 1)) {
      // Deletion of old line x1; the snake runs from (x1 + 1) to (x).
      push(0, x - (x1 + 1));
      push(1, 1);
      x = x1;
      k = k - 1;
    } else {
      // Insertion of new line x2 - (k + 1); the snake runs from (x2) to (x).
      push(0, x - x2);
      push(2, 1);
      x = x2;
      k = k + 1;
    }
  }
  // The opening snake, from (0, 0) to (x, x - 0).
  push(0, x);
  // Reverse into forward runs.
  const runs = [];
  for (let i = rk.length - 1; i >= 0; i--) runs.push({ kind: rk[i], count: rc[i] });
  return runs;
}

/** make.fun's own patch of input.old into input.new, as one string. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  // Intern both texts through one map, so equal lines share one id.
  const ids = new Map();
  const aTok = tokenize(input.old, ids);
  const aIds = aTok.ids;
  const bTok = tokenize(input.new, ids);
  const bIds = bTok.ids;

  const aParts = aTok.parts;
  const bParts = bTok.parts;
  const n = aTok.count;
  const m = bTok.count;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && aIds[prefix] === bIds[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && aIds[n - 1 - suffix] === bIds[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: 0, count: prefix });
  for (const r of editRuns(aIds.subarray(prefix, n - suffix), bIds.subarray(prefix, m - suffix))) runs.push(r);
  if (suffix > 0) runs.push({ kind: 0, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two
  // kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === 0) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === 1) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length ? hunks[hunks.length - 1] : undefined;
    const prev = h ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  // A line as the patch writes it: its op, the line, a newline, and "%" on a
  // line of its own when the line had none. A line's text is its part plus
  // its "\n" when it has one; parts[i] is the text without the separator.
  const lineHasNL = (parts, i) => i < parts.length - 1;
  const written = (op, parts, i) => {
    const part = parts[i];
    return lineHasNL(parts, i) ? `${op}${part}\n` : `${op}${part}\n%\n`;
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aParts, at));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aParts, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bParts, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aParts, at));
  }
  return out.join('');
}
