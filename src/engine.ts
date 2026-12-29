import type {
  AgentRun,
  AgentStep,
  AuditEntry,
  LocalizedText,
  PolicyConfig,
} from './types';

export interface PolicyEvaluation {
  action: 'auto_approve' | 'pause_hitl';
  reason?: LocalizedText;
}

export function evaluatePolicy(step: AgentStep, policy: PolicyConfig): PolicyEvaluation {
  if (policy.requireHighRiskApproval && step.risk === 'high') {
    return {
      action: 'pause_hitl',
      reason: {
        es: `Acción de riesgo alto (${step.tool})`,
        en: `High-risk action (${step.tool})`,
      },
    };
  }
  if (policy.requireExternalWriteApproval && step.externalWrite) {
    return {
      action: 'pause_hitl',
      reason: {
        es: `Escritura externa irreversible (${step.tool})`,
        en: `External write operation (${step.tool})`,
      },
    };
  }
  if (policy.requireMediumRiskApproval && step.risk === 'medium') {
    return {
      action: 'pause_hitl',
      reason: {
        es: `Política activa para riesgo medio (${step.tool})`,
        en: `Medium-risk approval gate (${step.tool})`,
      },
    };
  }
  if (step.costUsd >= policy.perStepCostGateUsd) {
    return {
      action: 'pause_hitl',
      reason: {
        es: `Costo por paso ($${step.costUsd.toFixed(3)}) alcanza el umbral ($${policy.perStepCostGateUsd.toFixed(2)})`,
        en: `Step cost ($${step.costUsd.toFixed(3)}) meets gate threshold ($${policy.perStepCostGateUsd.toFixed(2)})`,
      },
    };
  }
  return { action: 'auto_approve' };
}

export function getSpentUsd(run: AgentRun): number {
  return run.steps
    .filter((s) => s.status === 'completed' || s.status === 'approved')
    .reduce((acc, s) => acc + s.costUsd, 0);
}

export function getTotalProjectedUsd(run: AgentRun): number {
  return run.steps
    .filter((s) => s.status !== 'rolled_back' && s.status !== 'rejected')
    .reduce((acc, s) => acc + s.costUsd, 0);
}

export function getTotalTokens(run: AgentRun): { in: number; out: number } {
  return run.steps
    .filter((s) => s.status === 'completed' || s.status === 'approved')
    .reduce(
      (acc, s) => ({ in: acc.in + s.tokensIn, out: acc.out + s.tokensOut }),
      { in: 0, out: 0 }
    );
}

export function getTotalLatencyMs(run: AgentRun): number {
  return run.steps
    .filter((s) => s.status === 'completed' || s.status === 'approved')
    .reduce((acc, s) => acc + s.latencyMs, 0);
}

export function getPendingGateStep(run: AgentRun): AgentStep | undefined {
  return run.steps.find((s) => s.status === 'awaiting_approval');
}

export function getRollbackCheckpoints(run: AgentRun): AgentStep[] {
  return run.steps.filter((s) => s.checkpoint && s.status === 'completed');
}

function makeAudit(
  type: AuditEntry['type'],
  actor: string,
  message: LocalizedText,
  extra?: Partial<Pick<AuditEntry, 'stepId' | 'stepTitle' | 'costUsd' | 'note'>>,
  nowIso?: string
): AuditEntry {
  const ts = nowIso ?? new Date().toISOString();
  return {
    id: `evt-${ts}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: ts,
    type,
    actor,
    message,
    ...extra,
  };
}

function cloneRun(run: AgentRun): AgentRun {
  return {
    ...run,
    steps: run.steps.map((s) => ({ ...s })),
    auditLog: run.auditLog.map((e) => ({ ...e })),
  };
}

function findNextRunnableIndex(steps: AgentStep[]): number {
  return steps.findIndex((s) => s.status === 'pending' || s.status === 'budget_blocked');
}

export function advanceRun(
  inputRun: AgentRun,
  policy: PolicyConfig,
  nowIso?: string
): AgentRun {
  const ts = nowIso ?? new Date().toISOString();
  if (
    inputRun.status === 'completed' ||
    inputRun.status === 'paused_hitl' ||
    inputRun.status === 'rejected'
  ) {
    return inputRun;
  }

  const run = cloneRun(inputRun);
  const nextIdx = findNextRunnableIndex(run.steps);

  if (nextIdx === -1) {
    run.status = 'completed';
    run.updatedAt = ts;
    run.auditLog.push(
      makeAudit(
        'run_completed',
        'system',
        {
          es: `Ejecución completada. Costo total: $${getSpentUsd(run).toFixed(3)} USD.`,
          en: `Run completed. Total spend: $${getSpentUsd(run).toFixed(3)} USD.`,
        },
        { costUsd: getSpentUsd(run) },
        ts
      )
    );
    return run;
  }

  if (run.status === 'queued') {
    run.auditLog.push(
      makeAudit(
        'run_started',
        'supervisor',
        {
          es: `Ejecución iniciada con presupuesto límite de $${run.budgetCapUsd.toFixed(2)} USD.`,
          en: `Run started with budget cap of $${run.budgetCapUsd.toFixed(2)} USD.`,
        },
        undefined,
        ts
      )
    );
  }

  const step = run.steps[nextIdx];
  const spent = getSpentUsd(run);
  const projected = spent + step.costUsd;

  if (projected > run.budgetCapUsd + 1e-9) {
    step.status = 'budget_blocked';
    run.status = 'budget_halted';
    run.currentStepIndex = nextIdx;
    run.updatedAt = ts;
    run.auditLog.push(
      makeAudit(
        'budget_halted',
        'budget-guard',
        {
          es: `Bloqueado por presupuesto en "${step.title.es}": proyectado $${projected.toFixed(3)} > límite $${run.budgetCapUsd.toFixed(2)}.`,
          en: `Halted by budget guard at "${step.title.en}": projected $${projected.toFixed(3)} > cap $${run.budgetCapUsd.toFixed(2)}.`,
        },
        { stepId: step.id, stepTitle: step.title, costUsd: step.costUsd },
        ts
      )
    );
    return run;
  }

  const evaluation = evaluatePolicy(step, policy);
  if (evaluation.action === 'pause_hitl') {
    step.status = 'awaiting_approval';
    step.gateReason = evaluation.reason;
    run.status = 'paused_hitl';
    run.currentStepIndex = nextIdx;
    run.updatedAt = ts;
    run.auditLog.push(
      makeAudit(
        'hitl_paused',
        'policy-engine',
        {
          es: `Pausa HITL antes de ${step.tool}: ${evaluation.reason?.es ?? ''}`,
          en: `HITL pause before ${step.tool}: ${evaluation.reason?.en ?? ''}`,
        },
        { stepId: step.id, stepTitle: step.title, costUsd: step.costUsd },
        ts
      )
    );
    return run;
  }

  step.status = 'completed';
  step.executedAt = ts;
  step.gateReason = undefined;
  run.currentStepIndex = nextIdx;
  run.updatedAt = ts;

  run.auditLog.push(
    makeAudit(
      'step_completed',
      step.agent,
      {
        es: `Auto-aprobado y completado: ${step.tool} ($${step.costUsd.toFixed(3)}).`,
        en: `Auto-approved and completed: ${step.tool} ($${step.costUsd.toFixed(3)}).`,
      },
      { stepId: step.id, stepTitle: step.title, costUsd: step.costUsd },
      ts
    )
  );

  const remaining = findNextRunnableIndex(run.steps);
  if (remaining === -1) {
    run.status = 'completed';
    run.auditLog.push(
      makeAudit(
        'run_completed',
        'system',
        {
          es: `Ejecución completada. Costo total: $${getSpentUsd(run).toFixed(3)} USD.`,
          en: `Run completed. Total spend: $${getSpentUsd(run).toFixed(3)} USD.`,
        },
        { costUsd: getSpentUsd(run) },
        ts
      )
    );
  } else {
    run.status = 'running';
  }

  return run;
}

export function approveHitlStep(
  inputRun: AgentRun,
  stepId: string,
  operatorNote?: string,
  nowIso?: string
): AgentRun {
  const ts = nowIso ?? new Date().toISOString();
  const run = cloneRun(inputRun);
  const idx = run.steps.findIndex((s) => s.id === stepId);
  if (idx === -1) return inputRun;
  const step = run.steps[idx];
  if (step.status !== 'awaiting_approval') return inputRun;

  const trimmedNote = operatorNote?.trim() || undefined;
  step.status = 'completed';
  step.executedAt = ts;
  step.operatorNote = trimmedNote;
  run.currentStepIndex = idx;
  run.updatedAt = ts;

  run.auditLog.push(
    makeAudit(
      'hitl_approved',
      'human-operator',
      {
        es: `Aprobado por humano y ejecutado: ${step.tool} ($${step.costUsd.toFixed(3)}).`,
        en: `Approved by human and executed: ${step.tool} ($${step.costUsd.toFixed(3)}).`,
      },
      { stepId: step.id, stepTitle: step.title, costUsd: step.costUsd, note: trimmedNote },
      ts
    )
  );

  const remaining = findNextRunnableIndex(run.steps);
  if (remaining === -1) {
    run.status = 'completed';
    run.auditLog.push(
      makeAudit(
        'run_completed',
        'system',
        {
          es: `Ejecución completada tras aprobación humana. Total: $${getSpentUsd(run).toFixed(3)} USD.`,
          en: `Run completed after human approval. Total: $${getSpentUsd(run).toFixed(3)} USD.`,
        },
        { costUsd: getSpentUsd(run) },
        ts
      )
    );
  } else {
    run.status = 'running';
  }

  return run;
}

export function rejectHitlStep(
  inputRun: AgentRun,
  stepId: string,
  operatorNote?: string,
  nowIso?: string
): AgentRun {
  const ts = nowIso ?? new Date().toISOString();
  const run = cloneRun(inputRun);
  const idx = run.steps.findIndex((s) => s.id === stepId);
  if (idx === -1) return inputRun;
  const step = run.steps[idx];
  if (step.status !== 'awaiting_approval') return inputRun;

  const trimmedNote = operatorNote?.trim() || undefined;
  step.status = 'rejected';
  step.operatorNote = trimmedNote;
  run.status = 'rejected';
  run.currentStepIndex = idx;
  run.updatedAt = ts;

  run.auditLog.push(
    makeAudit(
      'hitl_rejected',
      'human-operator',
      {
        es: `Acción rechazada (${step.tool}). Ejecución detenida de forma segura.`,
        en: `Action rejected (${step.tool}). Run halted safely.`,
      },
      { stepId: step.id, stepTitle: step.title, note: trimmedNote },
      ts
    )
  );

  return run;
}

export function rollbackToCheckpoint(
  inputRun: AgentRun,
  checkpointStepId: string,
  operatorNote?: string,
  nowIso?: string
): AgentRun {
  const ts = nowIso ?? new Date().toISOString();
  const run = cloneRun(inputRun);
  const cpIdx = run.steps.findIndex((s) => s.id === checkpointStepId);
  if (cpIdx === -1) return inputRun;
  const cpStep = run.steps[cpIdx];
  if (!cpStep.checkpoint || cpStep.status !== 'completed') return inputRun;

  let revertedCount = 0;
  for (let i = cpIdx + 1; i < run.steps.length; i++) {
    const s = run.steps[i];
    if (s.status !== 'pending') {
      revertedCount++;
    }
    s.status = 'rolled_back';
    s.gateReason = undefined;
  }

  run.status = 'rolled_back';
  run.currentStepIndex = cpIdx;
  run.updatedAt = ts;

  const trimmedNote = operatorNote?.trim() || undefined;
  run.auditLog.push(
    makeAudit(
      'rollback_executed',
      'human-operator',
      {
        es: `Rollback ejecutado al checkpoint #${cpStep.index + 1} (${cpStep.tool}). Pasos revertidos: ${revertedCount}.`,
        en: `Rolled back to checkpoint #${cpStep.index + 1} (${cpStep.tool}). Steps reverted: ${revertedCount}.`,
      },
      { stepId: cpStep.id, stepTitle: cpStep.title, note: trimmedNote },
      ts
    )
  );

  return run;
}

export function updateBudgetCap(
  inputRun: AgentRun,
  newBudgetCapUsd: number,
  nowIso?: string
): AgentRun {
  const ts = nowIso ?? new Date().toISOString();
  const sanitized = Math.max(0.01, Math.round(newBudgetCapUsd * 100) / 100);
  const run = cloneRun(inputRun);
  const previous = run.budgetCapUsd;
  run.budgetCapUsd = sanitized;
  run.updatedAt = ts;

  if (run.status === 'budget_halted') {
    const blocked = run.steps.find((s) => s.status === 'budget_blocked');
    if (blocked && getSpentUsd(run) + blocked.costUsd <= sanitized + 1e-9) {
      blocked.status = 'pending';
      run.status = 'running';
    }
  }

  run.auditLog.push(
    makeAudit(
      'budget_updated',
      'human-operator',
      {
        es: `Presupuesto actualizado de $${previous.toFixed(2)} a $${sanitized.toFixed(2)} USD.`,
        en: `Budget cap updated from $${previous.toFixed(2)} to $${sanitized.toFixed(2)} USD.`,
      },
      undefined,
      ts
    )
  );

  return run;
}

export function replayFromRollback(
  inputRun: AgentRun,
  nowIso?: string
): AgentRun {
  const ts = nowIso ?? new Date().toISOString();
  const run = cloneRun(inputRun);
  if (run.status !== 'rolled_back') return inputRun;

  for (const s of run.steps) {
    if (s.status === 'rolled_back') {
      s.status = 'pending';
      s.executedAt = undefined;
      s.operatorNote = undefined;
    }
  }
  run.status = 'running';
  run.updatedAt = ts;
  return run;
}

export function generateAuditMarkdown(run: AgentRun, locale: 'es' | 'en'): string {
  const spent = getSpentUsd(run);
  const tokens = getTotalTokens(run);
  const latency = getTotalLatencyMs(run);
  const isEs = locale === 'es';

  const lines: string[] = [
    `# AgentOps Guard — ${run.name[locale]}`,
    '',
    `- **Run ID:** \`${run.id}\``,
    `- **Status:** \`${run.status}\``,
    `- **Model:** \`${run.model}\``,
    `- **Target:** \`${run.repoOrTarget}\``,
    `- **Spend:** $${spent.toFixed(3)} / $${run.budgetCapUsd.toFixed(2)} USD`,
    `- **Tokens:** ${tokens.in.toLocaleString()} in / ${tokens.out.toLocaleString()} out`,
    `- **Latency:** ${(latency / 1000).toFixed(2)}s`,
    '',
    `## ${isEs ? 'Pasos del Workflow' : 'Workflow Steps'}`,
    '',
    `| # | Agent | Tool | Risk | Status | Cost (USD) |`,
    `| - | ----- | ---- | ---- | ------ | ---------- |`,
    ...run.steps.map(
      (s) =>
        `| ${s.index + 1} | \`${s.agent}\` | \`${s.tool}\` | ${s.risk} | \`${s.status}\` | $${s.costUsd.toFixed(3)} |`
    ),
    '',
    `## ${isEs ? 'Registro de Auditoría' : 'Audit Trail'}`,
    '',
    ...run.auditLog.map((e) => {
      const notePart = e.note ? ` — _${isEs ? 'Nota' : 'Note'}: "${e.note}"_` : '';
      return `- \`${e.timestamp}\` **${e.actor}** (\`${e.type}\`): ${e.message[locale]}${notePart}`;
    }),
    '',
    `_${isEs ? 'Generado localmente con AgentOps Guard (sin enviar datos a terceros).' : 'Generated locally with AgentOps Guard (no data sent to third parties).'}_`,
  ];

  return lines.join('\n');
}
