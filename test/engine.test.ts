import { describe, expect, it } from 'vitest';
import { createDemoRuns, DEFAULT_POLICY } from '../src/demoData';
import {
  advanceRun,
  approveHitlStep,
  evaluatePolicy,
  generateAuditMarkdown,
  getSpentUsd,
  rejectHitlStep,
  replayFromRollback,
  rollbackToCheckpoint,
  updateBudgetCap,
} from '../src/engine';

describe('AgentOps Guard engine', () => {
  it('auto-approves low-risk internal steps and pauses on high-risk actions', () => {
    const runs = createDemoRuns();
    const dbRun = runs.find((r) => r.slug === 'd1-migration-guard')!;

    const after1 = advanceRun(dbRun, DEFAULT_POLICY, '2026-12-28T23:20:00.000Z');
    expect(after1.status).toBe('running');
    expect(after1.steps[0].status).toBe('completed');

    const after2 = advanceRun(after1, DEFAULT_POLICY, '2026-12-28T23:20:05.000Z');
    expect(after2.status).toBe('running');
    expect(after2.steps[1].status).toBe('completed');

    const after3 = advanceRun(after2, DEFAULT_POLICY, '2026-12-28T23:20:10.000Z');
    expect(after3.status).toBe('paused_hitl');
    expect(after3.steps[2].status).toBe('awaiting_approval');
  });

  it('approves a paused HITL step with operator note and completes run', () => {
    const runs = createDemoRuns();
    const secRun = runs.find((r) => r.slug === 'repo-security-audit')!;
    const approved = approveHitlStep(secRun, 'sec-3', 'Verified CVE patch', '2026-12-28T23:25:00.000Z');

    expect(approved.steps[2].status).toBe('completed');
    expect(approved.steps[2].operatorNote).toBe('Verified CVE patch');
    expect(approved.status).toBe('running');

    const lastAudit = approved.auditLog[approved.auditLog.length - 1];
    expect(lastAudit.type).toBe('hitl_approved');
    expect(lastAudit.note).toBe('Verified CVE patch');
  });

  it('rejects a paused HITL step and halts safely', () => {
    const runs = createDemoRuns();
    const secRun = runs.find((r) => r.slug === 'repo-security-audit')!;
    const rejected = rejectHitlStep(secRun, 'sec-3', 'Wait for staging test', '2026-12-28T23:26:00.000Z');

    expect(rejected.status).toBe('rejected');
    expect(rejected.steps[2].status).toBe('rejected');
    expect(rejected.steps[3].status).toBe('pending');
  });

  it('halts when projected spend exceeds budget cap and unlocks when raised', () => {
    const runs = createDemoRuns();
    const finRun = runs.find((r) => r.slug === 'batch-budget-guard')!;
    expect(finRun.status).toBe('budget_halted');

    const raised = updateBudgetCap(finRun, 0.3, '2026-12-28T23:27:00.000Z');
    expect(raised.status).toBe('running');
    expect(raised.steps[1].status).toBe('pending');

    const afterStep = advanceRun(raised, DEFAULT_POLICY, '2026-12-28T23:27:05.000Z');
    // 0.194 >= default perStepCostGateUsd 0.15 -> pauses HITL!
    expect(afterStep.status).toBe('paused_hitl');
    expect(afterStep.steps[1].status).toBe('awaiting_approval');
  });

  it('rolls back cleanly to a completed checkpoint and supports replay', () => {
    const runs = createDemoRuns();
    const secRun = runs.find((r) => r.slug === 'repo-security-audit')!;
    const rolled = rollbackToCheckpoint(secRun, 'sec-1', 'Re-run patch', '2026-12-28T23:28:00.000Z');

    expect(rolled.status).toBe('rolled_back');
    expect(rolled.steps[0].status).toBe('completed');
    expect(rolled.steps[1].status).toBe('rolled_back');
    expect(rolled.steps[2].status).toBe('rolled_back');
    expect(getSpentUsd(rolled)).toBeCloseTo(0.018, 5);

    const replayed = replayFromRollback(rolled, '2026-12-28T23:29:00.000Z');
    expect(replayed.status).toBe('running');
    expect(replayed.steps[1].status).toBe('pending');
  });

  it('respects per-step cost gate policy evaluation', () => {
    const runs = createDemoRuns();
    const finStep = runs.find((r) => r.slug === 'batch-budget-guard')!.steps[1];
    const evalStrict = evaluatePolicy(finStep, { ...DEFAULT_POLICY, perStepCostGateUsd: 0.1 });
    expect(evalStrict.action).toBe('pause_hitl');

    const evalLoose = evaluatePolicy(finStep, {
      requireHighRiskApproval: true,
      requireMediumRiskApproval: false,
      requireExternalWriteApproval: true,
      perStepCostGateUsd: 0.5,
    });
    expect(evalLoose.action).toBe('auto_approve');
  });

  it('exports a clean markdown audit report in both ES and EN', () => {
    const runs = createDemoRuns();
    const secRun = runs[0];
    const mdEs = generateAuditMarkdown(secRun, 'es');
    const mdEn = generateAuditMarkdown(secRun, 'en');

    expect(mdEs).toContain('# AgentOps Guard — Auditoría de Seguridad y PR');
    expect(mdEs).toContain('## Registro de Auditoría');
    expect(mdEn).toContain('## Audit Trail');
  });
});
