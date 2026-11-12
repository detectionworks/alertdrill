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

export function renderTable(rs: CaseResult[]): string {
  const lines = sorted(rs).map((r) => [r.status, r.playbookId, r.fixture, score(r), r.reasons[0] ?? ''].join('  ').trimEnd());
  return [...lines, '', summaryLine(rs)].join('\n');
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
  for (const r of sorted(rs)) {
    out.push(`${icon[r.status]} **${r.playbookId}** / \`${r.fixture}\` (${r.category}) ${score(r)}${r.fallbackUsed ? ' · served by fallback model' : ''}`);
    for (const reason of r.reasons.slice(0, 3)) out.push(`  - ${reason}`);
    if (r.status !== 'PASS' && r.transcript) {
      out.push('', '<details><summary>Transcript</summary>', '', '```json', JSON.stringify(r.transcript, null, 2), '```', '</details>', '');
    }
  }
  if (rs.length === 0) out.push('No playbooks affected by this change.');
  return out.join('\n');
}
