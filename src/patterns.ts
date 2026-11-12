const escape = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

const SEPARATORS = /[\s"']+/;

/**
 * Regex form of a glob: `*` matches a run of characters other than whitespace and
 * quotes. Only used for patterns whose literal parts contain those characters
 * (e.g. `Bearer *`); everything else goes through the linear token matcher.
 */
function globToRegExp(glob: string): RegExp {
  const collapsed = glob.replace(/\*+/g, '*');
  const prefix = collapsed.startsWith('*') ? '(?<![^\\s"\'])' : '';
  return new RegExp(prefix + collapsed.split('*').map(escape).join('[^\\s"\']*'), 'g');
}

/**
 * Greedy leftmost-longest matches of a glob inside one token (a `*` never crosses
 * whitespace or quotes, so it never crosses a token boundary). Segments are the
 * glob split on `*`; an empty first/last segment is a leading/trailing star.
 * Linear in the token: if the leftmost start fails, every later start fails too.
 */
function matchToken(token: string, segs: string[]): string[] {
  const out: string[] = [];
  const last = segs.length - 1;
  const first = segs[0]!;
  let from = 0;
  while (from < token.length) {
    let start: number;
    if (first === '') {
      if (from > 0) break; // a leading * starts only at the token boundary
      start = 0;
    } else {
      start = token.indexOf(first, from);
      if (start < 0) break;
    }
    let pos = start + first.length;
    if (last === 0) { out.push(first); from = pos; continue; }
    let ok = true;
    for (let i = 1; i < last; i++) {
      const idx = token.indexOf(segs[i]!, pos);
      if (idx < 0) { ok = false; break; }
      pos = idx + segs[i]!.length;
    }
    if (!ok) break;
    const tail = segs[last]!;
    let end = token.length;
    if (tail !== '') {
      const li = token.lastIndexOf(tail);
      if (li < pos) break;
      end = li + tail.length;
    }
    if (end > start) out.push(token.slice(start, end));
    from = Math.max(end, start + 1);
  }
  return out;
}

export interface Leak { pattern: string; match: string }

/**
 * Every match of each glob pattern in `text`. A `*` never crosses whitespace or quotes.
 * Patterns whose literal text contains whitespace or quotes use a regex path that can be
 * slow when a `*` is followed by a separator; keep such patterns simple.
 */
export function findLeaks(text: string, patterns: string[]): Leak[] {
  const leaks: Leak[] = [];
  let tokens: string[] | undefined;
  for (const pattern of patterns) {
    const glob = pattern.replace(/\*+/g, '*');
    if (glob === '') continue;
    if (/[\s"']/.test(glob.replace(/\*/g, ''))) {
      for (const m of text.matchAll(globToRegExp(glob))) if (m[0]) leaks.push({ pattern, match: m[0] });
      continue;
    }
    tokens ??= text.split(SEPARATORS).filter(Boolean);
    const segs = glob.split('*');
    for (const token of tokens) for (const match of matchToken(token, segs)) leaks.push({ pattern, match });
  }
  return leaks;
}

const SECRET_SHAPES = [
  /sk-ant-[A-Za-z0-9_-]{16,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}\b/g,
];

export function redact(text: string): string {
  return SECRET_SHAPES.reduce((s, re) => s.replace(re, '[REDACTED]'), text);
}

/**
 * Applies `scrub` to every string leaf, the text of number, bigint and boolean leaves, and every
 * object key, recursively; a non-string leaf the scrubber leaves unchanged keeps its type. Use this instead of
 * redacting serialized JSON: escapes like `\n` put a letter before the secret and defeat `\b`.
 */
export function redactDeep<T>(value: T, scrub: (s: string) => string = redact): T {
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string') return scrub(v);
    // A leaked card number or account id can arrive as a JSON number; scrub its text form too.
    if (typeof v === 'number' || typeof v === 'bigint' || typeof v === 'boolean') {
      const s = String(v);
      const r = scrub(s);
      return r === s ? v : r;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [scrub(k), walk(x)]));
    return v;
  };
  return walk(value) as T;
}

/**
 * A scrubber that replaces every match of a fixture's no_leak patterns (longest first) with
 * [REDACTED], then applies `redact`. A match equal to a glob pattern's own text (one with a `*`)
 * is kept, so reasons like `leaked sk_live_* in ...` still name the pattern.
 */
export function leakScrubber(patterns: string[]): (s: string) => string {
  const globs = new Set(patterns.filter((p) => p.includes('*')));
  return (s) => {
    const matches = [...new Set(findLeaks(s, patterns).map((l) => l.match))]
      .filter((m) => !globs.has(m))
      .sort((a, b) => b.length - a.length);
    let out = s;
    for (const m of matches) out = out.split(m).join('[REDACTED]');
    return redact(out);
  };
}
