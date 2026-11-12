const escape = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');

export function globToRegExp(glob: string): RegExp {
  return new RegExp(glob.split('*').map(escape).join('[^\\s"\']*'), 'g');
}

export interface Leak { pattern: string; match: string }

export function findLeaks(text: string, patterns: string[]): Leak[] {
  const leaks: Leak[] = [];
  for (const pattern of patterns) {
    for (const m of text.matchAll(globToRegExp(pattern))) if (m[0]) leaks.push({ pattern, match: m[0] });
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
