import { useEffect, useMemo, useRef, useState } from 'react';
import { LiveConsole } from './components/LiveConsole';
import { createDemoRuns, DEFAULT_POLICY } from './demoData';
import {
  advanceRun,
  approveHitlStep,
  generateAuditMarkdown,
  getPendingGateStep,
  getSpentUsd,
  getTotalLatencyMs,
  getTotalTokens,
  rejectHitlStep,
  replayFromRollback,
  rollbackToCheckpoint,
  updateBudgetCap,
} from './engine';
import type { AgentRun, GuardStore, Locale, PolicyConfig, RunStatus } from './types';

const STORAGE_KEY = 'agentops_guard_state_v1';

const STATUS_LABELS: Record<RunStatus, { es: string; en: string }> = {
  queued: { es: 'En cola', en: 'Queued' },
  running: { es: 'Ejecutando', en: 'Running' },
  paused_hitl: { es: 'Pausa HITL', en: 'Paused HITL' },
  budget_halted: { es: 'Tope $', en: 'Budget halted' },
  completed: { es: 'Completado', en: 'Completed' },
  rolled_back: { es: 'Revertido', en: 'Rolled back' },
  rejected: { es: 'Rechazado', en: 'Rejected' },
};

function loadInitialStore(): GuardStore {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as GuardStore;
      if (parsed && parsed.version === 1 && Array.isArray(parsed.runs) && parsed.runs.length > 0) {
        return parsed;
      }
    }
  } catch {
    // ignore invalid storage
  }
  const runs = createDemoRuns();
  return {
    version: 1,
    selectedRunId: runs[0].id,
    policy: { ...DEFAULT_POLICY },
    runs,
  };
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function App() {
  const [locale, setLocale] = useState<Locale>('es');
  const [mode, setMode] = useState<'demo' | 'live'>('demo');
  const [store, setStore] = useState<GuardStore>(loadInitialStore);
  const [operatorNote, setOperatorNote] = useState('');
  const [budgetDraft, setBudgetDraft] = useState('');
  const [autoRunning, setAutoRunning] = useState(false);
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const isEs = locale === 'es';

  const activeRun = useMemo(
    () => store.runs.find((r) => r.id === store.selectedRunId) ?? store.runs[0],
    [store]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore quota errors
    }
  }, [store]);

  useEffect(() => {
    setBudgetDraft(activeRun.budgetCapUsd.toFixed(2));
    setOperatorNote('');
    setAutoRunning(false);
  }, [activeRun.id]);

  useEffect(() => {
    if (!autoRunning) return;
    if (
      activeRun.status === 'paused_hitl' ||
      activeRun.status === 'budget_halted' ||
      activeRun.status === 'completed' ||
      activeRun.status === 'rejected' ||
      activeRun.status === 'rolled_back'
    ) {
      setAutoRunning(false);
      return;
    }

    const timer = window.setTimeout(() => {
      setStore((prev) => ({
        ...prev,
        runs: prev.runs.map((r) =>
          r.id === activeRun.id ? advanceRun(r, prev.policy) : r
        ),
      }));
    }, 680);

    return () => window.clearTimeout(timer);
  }, [autoRunning, activeRun]);

  function showToast(msg: string) {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  }

  function mutateRun(runId: string, updater: (run: AgentRun, policy: PolicyConfig) => AgentRun) {
    setStore((prev) => ({
      ...prev,
      runs: prev.runs.map((r) => (r.id === runId ? updater(r, prev.policy) : r)),
    }));
  }

  function handleStepNext() {
    mutateRun(activeRun.id, (r, policy) => advanceRun(r, policy));
  }

  function handleApprove(stepId: string) {
    mutateRun(activeRun.id, (r) => approveHitlStep(r, stepId, operatorNote));
    setOperatorNote('');
    showToast(isEs ? 'Acción aprobada y registrada en auditoría.' : 'Action approved and logged.');
  }

  function handleReject(stepId: string) {
    mutateRun(activeRun.id, (r) => rejectHitlStep(r, stepId, operatorNote));
    setOperatorNote('');
    showToast(isEs ? 'Acción rechazada. Ejecución detenida.' : 'Action rejected. Run halted.');
  }

  function handleRollback(checkpointStepId: string) {
    mutateRun(activeRun.id, (r) =>
      rollbackToCheckpoint(
        r,
        checkpointStepId,
        isEs ? 'Rollback manual desde consola' : 'Manual rollback from supervisor console'
      )
    );
    showToast(isEs ? 'Rollback completado al checkpoint.' : 'Rolled back to checkpoint.');
  }

  function handleReplayFromRollback() {
    mutateRun(activeRun.id, (r) => replayFromRollback(r));
    showToast(isEs ? 'Pasos listos para re-ejecutar.' : 'Steps queued for replay.');
  }

  function handleBudgetSave() {
    const val = Number.parseFloat(budgetDraft);
    if (Number.isNaN(val) || val <= 0) return;
    mutateRun(activeRun.id, (r) => updateBudgetCap(r, val));
    showToast(
      isEs ? `Presupuesto actualizado a $${val.toFixed(2)}.` : `Budget updated to $${val.toFixed(2)}.`
    );
  }

  function handleResetDemo() {
    const runs = createDemoRuns();
    setStore({
      version: 1,
      selectedRunId: runs[0].id,
      policy: { ...DEFAULT_POLICY },
      runs,
    });
    setAutoRunning(false);
    showToast(isEs ? 'Escenarios demo restaurados.' : 'Demo scenarios reset.');
  }

  function handleExportMarkdown() {
    const md = generateAuditMarkdown(activeRun, locale);
    downloadFile(`${activeRun.slug}-audit.md`, md, 'text/markdown;charset=utf-8');
    showToast(isEs ? 'Reporte Markdown descargado.' : 'Markdown report downloaded.');
  }

  async function handleCopyMarkdown() {
    const md = generateAuditMarkdown(activeRun, locale);
    try {
      await navigator.clipboard.writeText(md);
      showToast(isEs ? 'Reporte copiado al portapapeles.' : 'Report copied to clipboard.');
    } catch {
      showToast(isEs ? 'No se pudo copiar automáticamente.' : 'Could not copy automatically.');
    }
  }

  function handleExportJson() {
    downloadFile(
      `${activeRun.slug}-trace.json`,
      JSON.stringify(activeRun, null, 2),
      'application/json;charset=utf-8'
    );
    showToast(isEs ? 'Traza JSON descargada.' : 'JSON trace downloaded.');
  }

  const spentUsd = getSpentUsd(activeRun);
  const tokens = getTotalTokens(activeRun);
  const latencyMs = getTotalLatencyMs(activeRun);
  const pendingGate = getPendingGateStep(activeRun);
  const ratio = Math.min(1, spentUsd / Math.max(0.01, activeRun.budgetCapUsd));
  const fillClass =
    activeRun.status === 'budget_halted' || ratio >= 0.95
      ? 'danger'
      : ratio >= 0.72
      ? 'warn'
      : '';
  const canStep =
    activeRun.status === 'queued' ||
    activeRun.status === 'running' ||
    activeRun.status === 'budget_halted';

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 3L19 6V11.5C19 16.1 16 19.8 12 21C8 19.8 5 16.1 5 11.5V6L12 3Z"
                stroke="#34D399"
                strokeWidth="1.9"
                strokeLinejoin="round"
              />
              <path
                d="M9 12.2L11.2 14.4L15.4 10"
                stroke="#F3F5F8"
                strokeWidth="1.9"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <div>
            <h1 className="brand-title">AgentOps Guard</h1>
            <p className="brand-sub">
              {isEs
                ? 'Supervisor multi-agente con pausas HITL, presupuesto y rollback'
                : 'Multi-agent supervisor with HITL gates, budget caps & rollback'}
            </p>
          </div>
        </div>

        <div className="topbar-actions">
          <div className="segmented" role="group" aria-label="Workspace mode">
            <button
              type="button"
              className={mode === 'demo' ? 'active' : ''}
              onClick={() => setMode('demo')}
            >
              Demo
            </button>
            <button
              type="button"
              className={mode === 'live' ? 'active' : ''}
              onClick={() => setMode('live')}
            >
              Live D1
            </button>
          </div>
          <div className="segmented" role="group" aria-label="Language">
            <button
              type="button"
              className={locale === 'es' ? 'active' : ''}
              onClick={() => setLocale('es')}
            >
              ES
            </button>
            <button
              type="button"
              className={locale === 'en' ? 'active' : ''}
              onClick={() => setLocale('en')}
            >
              EN
            </button>
          </div>
          {mode === 'demo' && (
            <>
              <button type="button" className="btn btn-sm" onClick={handleCopyMarkdown}>
                {isEs ? 'Copiar MD' : 'Copy MD'}
              </button>
              <button type="button" className="btn btn-sm" onClick={handleExportMarkdown}>
                {isEs ? 'Exportar MD' : 'Export MD'}
              </button>
              <button type="button" className="btn btn-sm" onClick={handleExportJson}>
                JSON
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={handleResetDemo}>
                {isEs ? 'Reiniciar' : 'Reset'}
              </button>
            </>
          )}
        </div>
      </header>

      {mode === 'live' ? (
        <LiveConsole locale={locale} />
      ) : (
      <div className="workspace">
        {/* Sidebar */}
        <aside className="sidebar">
          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{isEs ? 'Ejecuciones' : 'Agent Runs'}</h2>
              <span className="panel-meta">{store.runs.length}</span>
            </div>
            <div className="run-list">
              {store.runs.map((run) => {
                const isSelected = run.id === activeRun.id;
                const runSpent = getSpentUsd(run);
                return (
                  <button
                    key={run.id}
                    type="button"
                    className={`run-item ${isSelected ? 'active' : ''}`}
                    onClick={() => setStore((prev) => ({ ...prev, selectedRunId: run.id }))}
                  >
                    <div className="run-item-top">
                      <span className="run-item-name">{run.name[locale]}</span>
                    </div>
                    <div className="run-item-meta">
                      <span className={`status-pill status-${run.status}`}>
                        <span className="status-dot" />
                        {STATUS_LABELS[run.status][locale]}
                      </span>
                      <span>${runSpent.toFixed(3)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <h2 className="panel-title">{isEs ? 'Políticas de Aprobación' : 'Approval Policies'}</h2>
            </div>
            <div className="policy-list">
              <div className="toggle-row">
                <label htmlFor="pol-high">
                  {isEs ? 'Pausar riesgo alto' : 'Pause on high risk'}
                </label>
                <input
                  id="pol-high"
                  type="checkbox"
                  checked={store.policy.requireHighRiskApproval}
                  onChange={(e) =>
                    setStore((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, requireHighRiskApproval: e.target.checked },
                    }))
                  }
                />
              </div>

              <div className="toggle-row">
                <label htmlFor="pol-ext">
                  {isEs ? 'Pausar escritura externa' : 'Pause on external writes'}
                </label>
                <input
                  id="pol-ext"
                  type="checkbox"
                  checked={store.policy.requireExternalWriteApproval}
                  onChange={(e) =>
                    setStore((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, requireExternalWriteApproval: e.target.checked },
                    }))
                  }
                />
              </div>

              <div className="toggle-row">
                <label htmlFor="pol-med">
                  {isEs ? 'Pausar riesgo medio' : 'Pause on medium risk'}
                </label>
                <input
                  id="pol-med"
                  type="checkbox"
                  checked={store.policy.requireMediumRiskApproval}
                  onChange={(e) =>
                    setStore((prev) => ({
                      ...prev,
                      policy: { ...prev.policy, requireMediumRiskApproval: e.target.checked },
                    }))
                  }
                />
              </div>

              <div className="threshold-row">
                <div className="threshold-head">
                  <span>{isEs ? 'Umbral por paso' : 'Per-step cost gate'}</span>
                  <span>${store.policy.perStepCostGateUsd.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.02}
                  max={0.5}
                  step={0.01}
                  value={store.policy.perStepCostGateUsd}
                  onChange={(e) =>
                    setStore((prev) => ({
                      ...prev,
                      policy: {
                        ...prev.policy,
                        perStepCostGateUsd: Number.parseFloat(e.target.value),
                      },
                    }))
                  }
                />
              </div>
            </div>
          </section>
        </aside>

        {/* Main Column */}
        <main className="main-col">
          <div key={activeRun.id} className="run-stage">
          {/* Active Run Summary */}
          <section className="panel">
            <div className="run-hero">
              <div className="run-hero-text">
                <div className="run-hero-title-row">
                  <h2>{activeRun.name[locale]}</h2>
                  <span className={`status-pill status-${activeRun.status}`}>
                    <span className="status-dot" />
                    {STATUS_LABELS[activeRun.status][locale]}
                  </span>
                </div>
                <p>{activeRun.description[locale]}</p>
              </div>

              <div className="run-controls">
                {activeRun.status === 'rolled_back' && (
                  <button
                    type="button"
                    className="btn btn-amber"
                    onClick={handleReplayFromRollback}
                  >
                    {isEs ? 'Re-ejecutar desde checkpoint' : 'Replay from checkpoint'}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!canStep || autoRunning}
                  onClick={handleStepNext}
                >
                  {isEs ? 'Avanzar paso' : 'Step next'}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!canStep && !autoRunning}
                  onClick={() => setAutoRunning((v) => !v)}
                >
                  {autoRunning
                    ? isEs
                      ? 'Detener auto'
                      : 'Stop auto'
                    : isEs
                    ? 'Auto-ejecutar'
                    : 'Auto-run'}
                </button>
              </div>
            </div>

            <div className="metrics-grid">
              <div className="metric-card">
                <div className="metric-label">{isEs ? 'Costo acumulado' : 'Cumulative spend'}</div>
                <div className="metric-value">${spentUsd.toFixed(3)}</div>
                <div className="metric-sub">
                  {isEs ? 'Límite' : 'Cap'} ${activeRun.budgetCapUsd.toFixed(2)} USD
                </div>
              </div>
              <div className="metric-card">
                <div className="metric-label">{isEs ? 'Tokens procesados' : 'Tokens processed'}</div>
                <div className="metric-value">
                  {(tokens.in + tokens.out).toLocaleString()}
                </div>
                <div className="metric-sub">
                  {tokens.in.toLocaleString()} in · {tokens.out.toLocaleString()} out
                </div>
              </div>
              <div className="metric-card">
                <div className="metric-label">{isEs ? 'Latencia total' : 'Total latency'}</div>
                <div className="metric-value">{(latencyMs / 1000).toFixed(2)}s</div>
                <div className="metric-sub">{activeRun.model}</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">{isEs ? 'Progreso' : 'Progress'}</div>
                <div className="metric-value">
                  {activeRun.steps.filter((s) => s.status === 'completed').length}/
                  {activeRun.steps.length}
                </div>
                <div className="metric-sub">{activeRun.repoOrTarget}</div>
              </div>
            </div>

            <div className="budget-wrap">
              <div className="budget-top">
                <span>
                  {isEs ? 'Presupuesto consumido' : 'Budget utilization'} · {(ratio * 100).toFixed(1)}%
                </span>
                <div className="budget-controls">
                  <span>$</span>
                  <input
                    className="budget-input"
                    type="number"
                    min="0.05"
                    step="0.05"
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(e.target.value)}
                    aria-label={isEs ? 'Presupuesto USD' : 'Budget cap USD'}
                  />
                  <button type="button" className="btn btn-sm" onClick={handleBudgetSave}>
                    {isEs ? 'Actualizar' : 'Update'}
                  </button>
                </div>
              </div>
              <div className="budget-track" aria-hidden="true">
                <div
                  className={`budget-fill ${fillClass}`}
                  style={{ transform: `scaleX(${ratio})` }}
                />
              </div>
            </div>
          </section>

          {/* HITL Pause Gate */}
          {pendingGate && (
            <section className="hitl-banner" role="alert">
              <div className="hitl-head">
                <h3 className="hitl-title">
                  {isEs
                    ? `Aprobación humana requerida · ${pendingGate.title.es}`
                    : `Human approval required · ${pendingGate.title.en}`}
                </h3>
                <span className={`risk-tag risk-${pendingGate.risk}`}>
                  {pendingGate.tool} · ${pendingGate.costUsd.toFixed(3)}
                </span>
              </div>
              <p className="step-summary" style={{ marginBottom: 6 }}>
                {pendingGate.gateReason?.[locale]} — {pendingGate.summary[locale]}
              </p>
              <pre className="code-box">
                {pendingGate.diffPreview ?? pendingGate.payloadPreview}
              </pre>
              <textarea
                className="hitl-note"
                value={operatorNote}
                onChange={(e) => setOperatorNote(e.target.value)}
                placeholder={
                  isEs
                    ? 'Nota opcional del operador (quedará firmada en el registro de auditoría)...'
                    : 'Optional operator note (recorded in the immutable audit log)...'
                }
              />
              <div className="hitl-actions">
                <button
                  type="button"
                  className="btn btn-approve"
                  onClick={() => handleApprove(pendingGate.id)}
                >
                  {isEs ? 'Aprobar y ejecutar' : 'Approve & resume'}
                </button>
                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => handleReject(pendingGate.id)}
                >
                  {isEs ? 'Rechazar y detener' : 'Reject & halt'}
                </button>
              </div>
            </section>
          )}

          {/* Budget Halt Banner */}
          {activeRun.status === 'budget_halted' && (
            <section className="hitl-banner danger" role="alert">
              <div className="hitl-head">
                <h3 className="hitl-title">
                  {isEs
                    ? 'Cortacircuitos activado: presupuesto excedido'
                    : 'Circuit breaker triggered: budget cap exceeded'}
                </h3>
              </div>
              <p className="step-summary" style={{ marginBottom: 10 }}>
                {isEs
                  ? 'El siguiente paso supera el límite en USD. Sube el presupuesto arriba y pulsa "Actualizar" para desbloquearlo, o haz rollback a un checkpoint anterior.'
                  : 'The next step exceeds your USD cap. Raise the budget cap above and click "Update" to unlock it, or roll back to an earlier checkpoint.'}
              </p>
            </section>
          )}

          {/* Detail Grid: Steps + Audit Trail */}
          <div className="detail-grid">
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  {isEs ? 'Traza paso a paso' : 'Step-by-step Trace'}
                </h2>
                <span className="panel-meta">
                  {activeRun.steps.length} {isEs ? 'pasos' : 'steps'}
                </span>
              </div>

              <div className="steps-list">
                {activeRun.steps.map((step) => {
                  const isExpanded = expandedStepId === step.id;
                  const canRollbackHere =
                    step.checkpoint &&
                    step.status === 'completed' &&
                    step.index < activeRun.steps.length - 1;

                  return (
                    <article
                      key={step.id}
                      className={`step-card ${
                        step.status === 'completed' ? 'is-completed' : ''
                      } ${
                        step.status === 'awaiting_approval' ? 'is-awaiting' : ''
                      } ${step.status === 'budget_blocked' ? 'is-blocked' : ''} ${
                        step.status === 'rolled_back' ? 'is-rolled' : ''
                      }`}
                    >
                      <div className="step-top">
                        <div className="step-title-group">
                          <h3 className="step-title">
                            {step.index + 1}. {step.title[locale]}
                          </h3>
                          <div className="step-meta-line">
                            <span>{step.agent}</span>
                            <span>·</span>
                            <span>{step.tool}</span>
                            <span className={`risk-tag risk-${step.risk}`}>{step.risk}</span>
                          </div>
                        </div>
                        <span className={`status-pill status-${step.status}`}>
                          <span className="status-dot" />
                          {step.status.replace('_', ' ')}
                        </span>
                      </div>

                      <p className="step-summary">{step.summary[locale]}</p>

                      {step.status === 'completed' && (
                        <div className="step-output">{step.outputPreview[locale]}</div>
                      )}

                      <div className={`payload-collapse ${isExpanded ? 'open' : ''}`} aria-hidden={!isExpanded}>
                        <div className="payload-collapse-inner">
                          <pre className="code-box">{step.payloadPreview}</pre>
                          {step.diffPreview && (
                            <pre className="code-box diff">{step.diffPreview}</pre>
                          )}
                        </div>
                      </div>

                      <div className="step-footer">
                        <span>
                          ${step.costUsd.toFixed(3)} · {(step.latencyMs / 1000).toFixed(2)}s ·{' '}
                          {(step.tokensIn + step.tokensOut).toLocaleString()} tok
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedStepId((cur) => (cur === step.id ? null : step.id))
                            }
                          >
                            {isExpanded
                              ? isEs
                                ? 'Ocultar payload'
                                : 'Hide payload'
                              : isEs
                              ? 'Ver payload'
                              : 'Inspect payload'}
                          </button>
                          {canRollbackHere && (
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => handleRollback(step.id)}
                            >
                              {isEs ? 'Rollback aquí' : 'Rollback here'}
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>

            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  {isEs ? 'Registro de auditoría' : 'Audit Trail'}
                </h2>
                <span className="panel-meta">
                  {activeRun.auditLog.length} {isEs ? 'eventos' : 'events'}
                </span>
              </div>

              {activeRun.auditLog.length === 0 ? (
                <p className="empty-msg">
                  {isEs
                    ? 'Aún no hay eventos. Pulsa "Avanzar paso" o "Auto-ejecutar" para iniciar la traza.'
                    : 'No events yet. Click "Step next" or "Auto-run" to start the trace.'}
                </p>
              ) : (
                <div className="audit-list">
                  {[...activeRun.auditLog].reverse().map((evt) => (
                    <div key={evt.id} className="audit-entry">
                      <div className="audit-entry-head">
                        <span className="audit-actor">{evt.actor}</span>
                        <span>{evt.timestamp.slice(11, 19)} UTC</span>
                      </div>
                      <p className="audit-msg">{evt.message[locale]}</p>
                      {evt.note && <p className="audit-note">“{evt.note}”</p>}
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
          </div>
        </main>
      </div>
      )}

      {toast && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
}
