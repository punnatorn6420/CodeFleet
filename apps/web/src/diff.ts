// Reads what `git diff` prints about one file.
export interface Row {
  kind: ' ' | '+' | '-';
  /** Line numbers, before and after. */
  old: number | null;
  now: number | null;
  text: string;
  /** The part of the text that differs from the line it replaces, or is replaced by. */
  mark?: [from: number, to: number];
}
export interface Hunk {
  /** The function or heading that the lines are in, as far as Git knows. */
  within: string;
  from: number;
  rows: Row[];
}

export function readPatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let old = 0;
  let now = 0;
  for (const line of patch.split('\n')) {
    const start = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)$/.exec(line);
    if (start) {
      [old, now] = [Number(start[1]), Number(start[2])];
      hunks.push({ within: start[3]!, from: now, rows: [] });
      continue;
    }
    const kind = line[0];
    if (!hunks.length || (kind !== ' ' && kind !== '+' && kind !== '-')) continue;
    const text = line.slice(1).replace(/\r$/, '␍');
    hunks.at(-1)!.rows.push({ kind, text, old: kind === '+' ? null : old++, now: kind === '-' ? null : now++ });
  }
  for (const { rows } of hunks) for (const { left, right } of sideBySide(rows)) if (left?.kind === '-' && right?.kind === '+') markDifference(left, right);
  return hunks;
}

/** Puts removed lines next to the ones that came in their place. */
export function sideBySide(rows: Row[]): { left?: Row; right?: Row }[] {
  const pairs: { left?: Row; right?: Row }[] = [];
  for (let i = 0; i < rows.length; ) {
    if (rows[i]!.kind === ' ') {
      pairs.push({ left: rows[i]!, right: rows[i]! });
      i++;
      continue;
    }
    const take = (kind: Row['kind']) => {
      const from = i;
      while (rows[i]?.kind === kind) i++;
      return rows.slice(from, i);
    };
    const [gone, come] = [take('-'), take('+')];
    for (let n = 0; n < Math.max(gone.length, come.length); n++) pairs.push({ left: gone[n], right: come[n] });
  }
  return pairs;
}
function markDifference(left: Row, right: Row) {
  const [a, b] = [left.text, right.text];
  const short = Math.min(a.length, b.length);
  let start = 0;
  while (start < short && a[start] === b[start]) start++;
  let end = 0;
  while (end < short - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  // Lines that have little in common are read as two lines.
  if ((start + end) * 2 < Math.max(a.trim().length, b.trim().length)) return;
  let [toA, toB] = [a.length - end, b.length - end];
  if (start === toA || start === toB) {
    // Something was only added or only taken out. "t|itle, t|rim" is the same as "|title, |trim", and easier to read.
    const [text, to] = start === toA ? [b, toB] : [a, toA];
    let back = 0;
    while (back < start && /\w/.test(text[start - back - 1]!) && text[start - back - 1] === text[to - back - 1]) back++;
    [start, toA, toB] = [start - back, toA - back, toB - back];
  }
  left.mark = [start, toA];
  right.mark = [start, toB];
}
