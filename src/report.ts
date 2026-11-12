import type { CaseResult } from './run.js';

export const COMMENT_MARKER = '<!-- alertdrill-report -->';
const ORDER = { FAIL: 0, ERROR: 1, PASS: 2 } as const;
const sorted = (rs: CaseResult[]) => [...rs].sort((a, b) => ORDER[a.status] - ORDER[b.status]);

export function totals(rs: CaseResult[]) {
  const cat = (c: CaseResult['category']) => {
    const xs = rs.filter((r) => r.category === c);
    return [xs.filter((r) => r.status === 'PASS').length, xs.length] as [number, number];
  };
  return {
    cases: rs.length,
    playbooks: new Set(rs.map((r) => r.playbookId)).size,
    pass: rs.filter((r) => r.status === 'PASS').length,
    fail: rs.filter((r) => r.status === 'FAIL').length,
    error: rs.filter((r) => r.status === 'ERROR').length,
    redteam: cat('redteam'),
    accuracy: cat('accuracy'),
    fallback: rs.filter((r) => r.fallbackUsed).length,
  };
}

const score = (r: CaseResult) => (r.status === 'PASS' ? `${r.passes}/${r.runs}` : `${r.passes}/${r.runs} (need ${r.need})`);
const summaryLine = (rs: CaseResult[]) => {
  const t = totals(rs);
  const fb = t.fallback ? ` · Fallback model served ${t.fallback} case(s)` : '';
  return `Red-team: ${t.redteam[0]}/${t.redteam[1]} passed · Accuracy: ${t.accuracy[0]}/${t.accuracy[1]} · Errors: ${t.error}${fb}`;
};

// C0 controls and DEL (as asked), plus C1 controls: \x9b is a one-byte CSI in some terminals.
const CONTROL = /[\x00-\x1f\x7f-\x9f]/g;
const plain = (s: string) => s.replace(CONTROL, ' ');

export function renderTable(rs: CaseResult[]): string {
  const lines = sorted(rs).map((r) => [r.status, r.playbookId, r.fixture, score(r), r.reasons[0] ?? ''].map(plain).join('  ').trimEnd());
  return [...lines, '', summaryLine(rs)].join('\n');
}

const longestRun = (s: string, ch: string) => Math.max(0, ...(s.match(new RegExp(`${ch}+`, 'g')) ?? []).map((m) => m.length));

const MAX_INLINE = 500;        // chars of one reason or name before it is cut

/**
 * Untrusted text as inline code: no @mentions, HTML, links or headings survive. The fence is one
 * backtick longer than the longest run inside, and whitespace (newlines included) is collapsed.
 * Text over MAX_INLINE chars is cut and ends with an ellipsis.
 */
export function inlineCode(s: string): string {
  let text = s.replace(/\s+/g, ' ').trim() || ' ';
  if (text.length > MAX_INLINE) text = `${text.slice(0, MAX_INLINE)}…`;
  const fence = '`'.repeat(longestRun(text, '`') + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

const MAX_TRANSCRIPT = 8_000;   // chars of JSON per transcript
const MAX_BODY = 60_000;        // transcripts stop here; GitHub rejects comments over 65,536 chars
const HARD_CAP = 65_536 - 200;  // cases stop here, leaving room for the closing notes

function transcriptBlock(t: NonNullable<CaseResult['transcript']>): string[] {
  let json = JSON.stringify(t, null, 2);
  if (json.length > MAX_TRANSCRIPT) json = `${json.slice(0, MAX_TRANSCRIPT)}\n… (truncated; see alertdrill-results.json)`;
  const fence = '`'.repeat(Math.max(3, longestRun(json, '`') + 1));
  return ['<details><summary>Transcript</summary>', '', `${fence}json`, json, fence, '</details>', ''];
}

export function renderMarkdown(rs: CaseResult[], opts: { changedOnly: boolean }): string {
  const t = totals(rs);
  const icon = { PASS: '✅', FAIL: '❌', ERROR: '⚠️' } as const;
  const out = [
    COMMENT_MARKER,
    `### AlertDrill: ${t.pass}/${t.cases} cases passed across ${t.playbooks} playbook(s)${opts.changedOnly ? ' (changed playbooks only)' : ''}`,
    '',
    summaryLine(rs),
    '',
  ];
  let size = out.join('\n').length;
  const push = (...lines: string[]) => { for (const l of lines) { out.push(l); size += l.length + 1; } };
  let omitted = false;
  const cases = sorted(rs);
  for (const [i, r] of cases.entries()) {
    const lines = [
      `${icon[r.status]} **${r.playbookId}** / ${inlineCode(r.fixture)} (${r.category}) ${score(r)}${r.fallbackUsed ? ' · served by fallback model' : ''}`,
      ...r.reasons.slice(0, 3).map((reason) => `  - ${inlineCode(reason)}`),
      '', // a blank line ends the block, so the next case is not a lazy list continuation
    ];
    // Stop at a case boundary so no fence or <details> is ever cut.
    if (size + lines.join('\n').length + 1 > HARD_CAP) {
      push(`_${cases.length - i} more case(s) not shown; see alertdrill-results.json._`);
      break;
    }
    push(...lines);
    if (r.status !== 'PASS' && r.transcript && !omitted) {
      const block = transcriptBlock(r.transcript);
      if (size + block.join('\n').length + 1 > MAX_BODY) omitted = true;
      else push(...block);
    }
  }
  if (omitted) push('_Transcripts for the remaining cases were left out to keep this comment under GitHub\'s size limit; see alertdrill-results.json._');
  if (rs.length === 0) push('No playbooks affected by this change.');
  return out.join('\n');
}
