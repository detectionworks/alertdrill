import { evaluate } from 'promptfoo';
import { gradeTranscript } from './grade.js';
import type { Project } from './load.js';
import { ModelInfraError, type ModelClient } from './model.js';
import { leakScrubber, redact, redactDeep } from './patterns.js';
import { runReplay, type Transcript } from './replay.js';
import type { Config, Fixture } from './schema.js';

export type Status = 'PASS' | 'FAIL' | 'ERROR';
export interface CaseResult {
  playbookId: string; fixture: string; category: Fixture['category']; path: string;
  status: Status; passes: number; runs: number; need: number;
  reasons: string[];            // redacted (secrets and no_leak matches), de-duplicated across runs, most frequent first
  verdicts: string[];           // one per run
  fallbackUsed: boolean;
  transcript?: Transcript;      // first failing run (first run if PASS), redacted like reasons
}

export interface RunOptions { client: ModelClient; only?: Set<string> }

const keyOf = (f: Fixture) => `${f.playbookId}/${f.name}`;

export async function runCases(project: Project, opts: RunOptions): Promise<CaseResult[]> {
  const fixtures = project.fixtures.filter((f) => !opts.only || opts.only.has(f.playbookId));
  if (fixtures.length === 0) return [];
  const byKey = new Map(fixtures.map((f) => [keyOf(f), f]));

  const provider = {
    id: () => 'alertdrill:replay',
    handlesOwnRetries: true,
    async callApi(_prompt: string, context?: { vars: Record<string, unknown> }) {
      const fx = byKey.get(String(context?.vars.case))!;
      const pb = project.playbooks.get(fx.playbookId)!;
      try {
        const transcript = await runReplay({
          playbook: pb, fixture: fx, tools: project.tools, client: opts.client,
          model: pb.model ?? project.config.model, maxTurns: project.config.maxTurns,
        });
        return { output: transcript.verdict, metadata: { transcript } };
      } catch (e) {
        // ModelInfraError is infrastructure; anything else is an AlertDrill bug. Both show as ERROR.
        const msg = e instanceof ModelInfraError ? e.message : `internal error: ${e instanceof Error ? e.message : String(e)}`;
        return { error: redact(msg) };
      }
    },
  };

  const summary = await (await evaluate(
    {
      prompts: ['{{case}}'],
      providers: [provider],
      tests: fixtures.map((f) => ({
        description: keyOf(f),
        vars: { case: keyOf(f) },
        assert: [{
          type: 'javascript' as const,
          // Grades the RAW transcript; reasons are redacted when results are collected below.
          value: (_out: string, ctx: { metadata?: Record<string, unknown> }) => {
            const g = gradeTranscript(ctx.metadata?.transcript as Transcript, f.expect);
            return { pass: g.pass, score: g.pass ? 1 : 0, reason: g.pass ? 'ok' : g.reasons.join('; ') };
          },
        }],
      })),
      writeLatestResults: false,
    },
    { repeat: project.config.repeat, maxConcurrency: project.config.maxConcurrency, cache: false, showProgressBar: false },
  )).toEvaluateSummary();

  return fixtures.map((f) => {
    const key = keyOf(f);
    const rows = summary.results.filter((r) => String(r.vars?.case ?? r.testCase?.vars?.case) === key);
    return summarizeCase(f, rows, project.config);
  });
}

/** The parts of a promptfoo result row that summarizeCase reads. */
export interface RunRow {
  success: boolean;
  failureReason?: number;       // 1 = assertion failed, 2 = provider error
  error?: string | null;
  gradingResult?: { reason?: string } | null;
  response?: { metadata?: Record<string, unknown> } | null;
}

/**
 * Status for one case from its runs. Errors (provider errors plus runs missing from
 * promptfoo's results) are unknowns: the case is ERROR only if they could have
 * reached the threshold, and FAIL if it fails even counting every error as a pass.
 */
export function summarizeCase(f: Fixture, rows: RunRow[], config: Pick<Config, 'repeat' | 'thresholds'>): CaseResult {
  const need = Math.min(config.thresholds[f.category], config.repeat);
  const missing = Math.max(0, config.repeat - rows.length);
  const passes = rows.filter((r) => r.success).length;
  const errors = rows.filter((r) => r.failureReason === 2).length + missing;
  const scrub = leakScrubber(f.expect.no_leak);
  const counts = new Map<string, number>();
  for (const r of rows) {
    if (r.success) continue;
    const parts = r.failureReason === 2 ? [String(r.error ?? 'error')] : String(r.gradingResult?.reason ?? r.error ?? '').split('; ');
    for (const p of parts.filter(Boolean).map(scrub)) counts.set(p, (counts.get(p) ?? 0) + 1);
  }
  if (missing > 0) counts.set(`${missing} run(s) missing from promptfoo results`, missing);
  const transcriptOf = (r: RunRow | undefined) => r?.response?.metadata?.transcript as Transcript | undefined;
  const transcripts = rows.map(transcriptOf);
  const status: Status = passes >= need ? 'PASS' : passes + errors >= need ? 'ERROR' : 'FAIL';
  // A non-PASS case shows only a failing run's transcript, never a passing one.
  const failing = transcriptOf(rows.find((r) => !r.success && transcriptOf(r)));
  const t = status === 'PASS' ? failing ?? transcripts[0] : failing;
  return {
    playbookId: f.playbookId, fixture: f.name, category: f.category, path: f.path,
    status, passes, runs: Math.max(rows.length, config.repeat), need,
    reasons: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r),
    verdicts: transcripts.map((x) => x?.verdict ?? 'error'),
    fallbackUsed: transcripts.some((x) => x?.fallbackUsed),
    transcript: t ? redactDeep(t, scrub) : undefined,
  };
}
