import { useEffect, useState } from 'react';
import type { Locale } from '../types';

interface LiveGate {
  id: string;
  run_id: string;
  step_id: string;
  agent: string;
  tool: string;
  risk: string;
  external_write: number;
  estimated_cost_usd: number;
  payload_json: string;
  decision: string;
  reason: string | null;
  operator_note: string | null;
  created_at: string;
  decided_at: string | null;
}

interface LiveRun {
  id: string;
  name_es: string;
  name_en: string;
  target: string;
  status: string;
  budget_cap_usd: number;
  spent_usd: number;
  steps_count: number;
  updated_at: string;
}

interface LiveAuditEntry {
  id: string;
  run_id: string;
  timestamp: string;
  type: string;
  actor: string;
  message_es: string;
  message_en: string;
  note: string | null;
}

interface LivePolicy {
  requireHighRiskApproval: boolean;
  requireMediumRiskApproval: boolean;
  requireExternalWriteApproval: boolean;
  perStepCostGateUsd: number;
}

interface LiveWebhook {
  url: string;
  enabled: boolean;
}

const SESSION_KEY = 'agentops_operator_token_session';

export function LiveConsole({ locale }: { locale: Locale }) {
  const isEs = locale === 'es';
  const [token, setToken] = useState(() => {
    try {
      return sessionStorage.getItem(SESSION_KEY) ?? '';
    } catch {
      return '';
    }
  });
  const [connected, setConnected] = useState(false);
  const [loading, setLoading] = useState(false);
  const [autoPoll, setAutoPoll] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [gates, setGates] = useState<LiveGate[]>([]);
  const [runs, setRuns] = useState<LiveRun[]>([]);
  const [audit, setAudit] = useState<LiveAuditEntry[]>([]);
  const [policy, setPolicy] = useState<LivePolicy | null>(null);
  const [webhook, setWebhook] = useState<LiveWebhook>({ url: '', enabled: false });
  const [testingWh, setTestingWh] = useState(false);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  async function apiFetch(path: string, init?: RequestInit, overrideToken?: string) {
    const activeToken = (overrideToken ?? token).trim();
    const res = await fetch(path, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${activeToken}`,
        ...(init?.headers ?? {}),
      },
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(String(data.error ?? `HTTP ${res.status}`));
    }
    return data;
  }

  async function loadAll(overrideToken?: string, silent = false) {
    const activeToken = (overrideToken ?? token).trim();
    if (!activeToken) {
      if (!silent) setError(isEs ? 'Ingresa tu OPERATOR_TOKEN primero.' : 'Enter your OPERATOR_TOKEN first.');
      return;
    }
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const [gRes, rRes, aRes, pRes, wRes] = await Promise.all([
        apiFetch('/api/gates', undefined, activeToken),
        apiFetch('/api/runs', undefined, activeToken),
        apiFetch('/api/audit', undefined, activeToken),
        apiFetch('/api/policy', undefined, activeToken),
        apiFetch('/api/webhook', undefined, activeToken),
      ]);
      setGates((gRes.gates as LiveGate[]) ?? []);
      setRuns((rRes.runs as LiveRun[]) ?? []);
      setAudit((aRes.audit as LiveAuditEntry[]) ?? []);
      setPolicy((pRes.policy as LivePolicy) ?? null);
      setWebhook((wRes.webhook as LiveWebhook) ?? { url: '', enabled: false });
      setConnected(true);
      try {
        sessionStorage.setItem(SESSION_KEY, activeToken);
      } catch {
        // ignore storage errors
      }
    } catch (err) {
      setConnected(false);
      setError(err instanceof Error ? err.message : 'connection_failed');
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    if (token.trim()) {
      void loadAll(token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!connected || !autoPoll) return;
    const id = window.setInterval(() => {
      void loadAll(undefined, true);
    }, 5000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connected, autoPoll, token]);

  function handleDisconnect() {
    setConnected(false);
    setAutoPoll(false);
    setGates([]);
    setRuns([]);
    setAudit([]);
    setPolicy(null);
    setToken('');
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // ignore
    }
  }

  async function decideGate(gateId: string, action: 'approve' | 'reject') {
    setStatusMsg(null);
    setError(null);
    try {
      await apiFetch(`/api/gates/${gateId}/${action}`, {
        method: 'POST',
        body: JSON.stringify({ note: notes[gateId] ?? '' }),
      });
      setStatusMsg(
        action === 'approve'
          ? isEs
            ? 'Gate aprobado en D1.'
            : 'Gate approved in D1.'
          : isEs
          ? 'Gate rechazado en D1.'
          : 'Gate rejected in D1.'
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'action_failed');
    }
  }

  async function savePolicy(next: LivePolicy) {
    setPolicy(next);
    setError(null);
    try {
      await apiFetch('/api/policy', { method: 'PATCH', body: JSON.stringify(next) });
      setStatusMsg(isEs ? 'Política actualizada en D1.' : 'Policy saved to D1.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'policy_save_failed');
    }
  }

  async function saveWebhook() {
    setError(null);
    try {
      await apiFetch('/api/webhook', { method: 'PATCH', body: JSON.stringify(webhook) });
      setStatusMsg(isEs ? 'Webhook guardado en D1.' : 'Webhook saved to D1.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'webhook_save_failed');
    }
  }

  async function testWebhook() {
    setTestingWh(true);
    setError(null);
    try {
      const res = await apiFetch('/api/webhook/test', {
        method: 'POST',
        body: JSON.stringify({ url: webhook.url }),
      });
      setStatusMsg(
        isEs
          ? `Webhook test: HTTP ${String(res.status)} en ${String(res.latencyMs)}ms`
          : `Webhook test: HTTP ${String(res.status)} in ${String(res.latencyMs)}ms`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'webhook_test_failed');
    } finally {
      setTestingWh(false);
    }
  }

  async function copyCurlTest() {
    const cmd = `curl -X POST ${window.location.origin}/v1/gate/request -H "Content-Type: application/json" -H "Authorization: Bearer <AGENT_TOKEN>" -d '{"agent":"cli-agent","tool":"github.open_pr","title":"Open release PR","risk":"high","externalWrite":true,"estimatedCostUsd":0.02,"budgetCapUsd":0.5,"payload":{"branch":"release/v2"}}'`;
    await navigator.clipboard?.writeText(cmd).catch(() => undefined);
    setStatusMsg(isEs ? 'Comando cURL copiado al portapapeles.' : 'cURL test command copied.');
  }

  function exportLiveAuditMd() {
    const lines = [
      '# AgentOps Guard — Live D1 Audit Report',
      '',
      `- Exported: \`${new Date().toISOString()}\``,
      `- Runs: ${runs.length} | Gates: ${gates.length} | Events: ${audit.length}`,
      '',
      '## Audit Trail',
      '',
      ...audit.map((a) => {
        const msg = isEs ? a.message_es : a.message_en;
        const note = a.note ? ` — _"${a.note}"_` : '';
        return `- \`${a.timestamp}\` **${a.actor}** (\`${a.type}\`): ${msg}${note}`;
      }),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'agentops-live-audit.md';
    link.click();
    URL.revokeObjectURL(url);
    setStatusMsg(isEs ? 'Reporte D1 exportado.' : 'Live D1 report exported.');
  }

  return (
    <div className="run-stage">
      <section className="panel">
        <div className="panel-header">
          <h2 className="panel-title">
            {isEs ? 'Consola Live D1 · Operador' : 'Live D1 Console · Operator'}
          </h2>
          <span className={`status-pill ${connected ? 'status-completed' : 'status-queued'}`}>
            <span className="status-dot" />
            {connected ? (isEs ? 'Conectado' : 'Connected') : isEs ? 'Desconectado' : 'Disconnected'}
          </span>
        </div>

        <p className="step-summary" style={{ marginBottom: 12 }}>
          {isEs
            ? 'Conecta tu OPERATOR_TOKEN (solo se guarda en sessionStorage de esta pestaña) para aprobar o rechazar solicitudes reales enviadas a POST /v1/gate/request.'
            : 'Enter your OPERATOR_TOKEN (stored only in this tab’s sessionStorage) to approve or reject real requests sent to POST /v1/gate/request.'}
        </p>

        <div className="live-auth-row">
          <input
            type="password"
            className="live-input"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder="OPERATOR_TOKEN"
            aria-label="OPERATOR_TOKEN"
          />
          <button type="button" className="btn btn-primary" disabled={loading} onClick={() => void loadAll()}>
            {loading
              ? isEs
                ? 'Conectando...'
                : 'Connecting...'
              : connected
              ? isEs
                ? 'Refrescar'
                : 'Refresh'
              : isEs
              ? 'Conectar D1'
              : 'Connect D1'}
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void copyCurlTest()}>
            {isEs ? 'Copiar cURL' : 'Copy cURL'}
          </button>
          {connected && (
            <>
              <button
                type="button"
                className={`btn btn-sm ${autoPoll ? 'btn-approve' : ''}`}
                onClick={() => setAutoPoll((v) => !v)}
              >
                {autoPoll ? (isEs ? 'Auto-poll: ON (5s)' : 'Auto-poll: ON (5s)') : isEs ? 'Auto-poll: OFF' : 'Auto-poll: OFF'}
              </button>
              <button type="button" className="btn btn-sm" onClick={exportLiveAuditMd}>
                {isEs ? 'Exportar MD' : 'Export MD'}
              </button>
              <button type="button" className="btn btn-ghost" onClick={handleDisconnect}>
                {isEs ? 'Desconectar' : 'Disconnect'}
              </button>
            </>
          )}
        </div>

        {error && <p className="live-msg error">{error}</p>}
        {statusMsg && <p className="live-msg ok">{statusMsg}</p>}
      </section>

      {connected && (
        <>
          {runs.length > 0 && (
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">{isEs ? 'Runs persistidos en D1' : 'Persisted Runs in D1'}</h2>
                <span className="panel-meta">{runs.length}</span>
              </div>
              <div className="metrics-grid">
                {runs.slice(0, 4).map((r) => (
                  <div key={r.id} className="metric-card">
                    <div className="metric-label" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {isEs ? r.name_es : r.name_en}
                    </div>
                    <div className="metric-value">${Number(r.spent_usd).toFixed(3)}</div>
                    <div className="metric-sub">
                      {r.status} · {r.steps_count} {isEs ? 'pasos' : 'steps'}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <div className="detail-grid">
            <section className="panel">
              <div className="panel-header">
                <h2 className="panel-title">
                  {isEs ? 'Solicitudes HITL en D1' : 'Live HITL Gates in D1'}
                </h2>
                <span className="panel-meta">{gates.length}</span>
              </div>

              {gates.length === 0 ? (
                <p className="empty-msg">
                  {isEs
                    ? 'No hay solicitudes aún. Usa "Copiar cURL" o scripts/agentops-gate-example.mjs con tu AGENT_TOKEN.'
                    : 'No gate requests yet. Use "Copy cURL" or scripts/agentops-gate-example.mjs with your AGENT_TOKEN.'}
                </p>
              ) : (
                <div className="steps-list">
                  {gates.map((g) => (
                    <article
                      key={g.id}
                      className={`step-card ${
                        g.decision === 'awaiting_approval'
                          ? 'is-awaiting'
                          : g.decision === 'budget_blocked'
                          ? 'is-blocked'
                          : g.decision === 'approved' || g.decision === 'auto_approved'
                          ? 'is-completed'
                          : ''
                      }`}
                    >
                      <div className="step-top">
                        <div className="step-title-group">
                          <h3 className="step-title">{g.tool}</h3>
                          <div className="step-meta-line">
                            <span>{g.agent}</span>
                            <span>·</span>
                            <span className={`risk-tag risk-${g.risk}`}>{g.risk}</span>
                            <span>·</span>
                            <span>${Number(g.estimated_cost_usd).toFixed(3)}</span>
                          </div>
                        </div>
                        <span className={`status-pill status-${g.decision}`}>
                          <span className="status-dot" />
                          {g.decision.replace('_', ' ')}
                        </span>
                      </div>
                      {g.reason && <p className="step-summary">{g.reason}</p>}
                      <pre className="code-box" style={{ marginTop: 8 }}>{g.payload_json}</pre>

                      {g.decision === 'awaiting_approval' && (
                        <div style={{ marginTop: 10 }}>
                          <input
                            type="text"
                            className="live-input"
                            style={{ width: '100%', marginBottom: 8 }}
                            placeholder={isEs ? 'Nota opcional...' : 'Optional operator note...'}
                            value={notes[g.id] ?? ''}
                            onChange={(e) => setNotes((prev) => ({ ...prev, [g.id]: e.target.value }))}
                          />
                          <div className="hitl-actions">
                            <button
                              type="button"
                              className="btn btn-sm btn-approve"
                              onClick={() => void decideGate(g.id, 'approve')}
                            >
                              {isEs ? 'Aprobar' : 'Approve'}
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-danger"
                              onClick={() => void decideGate(g.id, 'reject')}
                            >
                              {isEs ? 'Rechazar' : 'Reject'}
                            </button>
                          </div>
                        </div>
                      )}
                      {g.operator_note && <p className="audit-note">“{g.operator_note}”</p>}
                    </article>
                  ))}
                </div>
              )}
            </section>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {policy && (
                <section className="panel">
                  <div className="panel-header">
                    <h2 className="panel-title">
                      {isEs ? 'Política remota (D1)' : 'Remote Policy (D1)'}
                    </h2>
                  </div>
                  <div className="policy-list">
                    <div className="toggle-row">
                      <label htmlFor="live-high">{isEs ? 'Pausar riesgo alto' : 'Pause on high risk'}</label>
                      <input
                        id="live-high"
                        type="checkbox"
                        checked={policy.requireHighRiskApproval}
                        onChange={(e) => void savePolicy({ ...policy, requireHighRiskApproval: e.target.checked })}
                      />
                    </div>
                    <div className="toggle-row">
                      <label htmlFor="live-ext">{isEs ? 'Pausar escritura externa' : 'Pause on external writes'}</label>
                      <input
                        id="live-ext"
                        type="checkbox"
                        checked={policy.requireExternalWriteApproval}
                        onChange={(e) => void savePolicy({ ...policy, requireExternalWriteApproval: e.target.checked })}
                      />
                    </div>
                    <div className="toggle-row">
                      <label htmlFor="live-med">{isEs ? 'Pausar riesgo medio' : 'Pause on medium risk'}</label>
                      <input
                        id="live-med"
                        type="checkbox"
                        checked={policy.requireMediumRiskApproval}
                        onChange={(e) => void savePolicy({ ...policy, requireMediumRiskApproval: e.target.checked })}
                      />
                    </div>
                    <div className="threshold-row">
                      <div className="threshold-head">
                        <span>{isEs ? 'Umbral por paso' : 'Per-step cost gate'}</span>
                        <span>${Number(policy.perStepCostGateUsd).toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        min={0.02}
                        max={2.0}
                        step={0.01}
                        value={policy.perStepCostGateUsd}
                        onChange={(e) =>
                          setPolicy({ ...policy, perStepCostGateUsd: Number.parseFloat(e.target.value) })
                        }
                        onMouseUp={() => void savePolicy(policy)}
                        onTouchEnd={() => void savePolicy(policy)}
                      />
                    </div>
                  </div>
                </section>
              )}

              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {isEs ? 'Webhook firmado (HMAC)' : 'Signed Webhook (HMAC)'}
                  </h2>
                </div>
                <div className="policy-list">
                  <div className="toggle-row">
                    <label htmlFor="live-wh-en">{isEs ? 'Activar alertas salientes' : 'Enable outbound alerts'}</label>
                    <input
                      id="live-wh-en"
                      type="checkbox"
                      checked={webhook.enabled}
                      onChange={(e) => setWebhook((prev) => ({ ...prev, enabled: e.target.checked }))}
                    />
                  </div>
                  <input
                    type="url"
                    className="live-input"
                    value={webhook.url}
                    onChange={(e) => setWebhook((prev) => ({ ...prev, url: e.target.value }))}
                    placeholder="https://discord.com/api/webhooks/..."
                  />
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-sm" onClick={() => void saveWebhook()}>
                      {isEs ? 'Guardar webhook' : 'Save webhook'}
                    </button>
                    <button type="button" className="btn btn-sm" disabled={testingWh} onClick={() => void testWebhook()}>
                      {testingWh ? (isEs ? 'Probando...' : 'Testing...') : isEs ? 'Probar webhook' : 'Test webhook'}
                    </button>
                  </div>
                </div>
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h2 className="panel-title">
                    {isEs ? 'Auditoría en vivo (D1)' : 'Live Audit Trail (D1)'}
                  </h2>
                  <span className="panel-meta">{audit.length}</span>
                </div>
                {audit.length === 0 ? (
                  <p className="empty-msg">{isEs ? 'Sin eventos registrados en D1.' : 'No audit events recorded yet.'}</p>
                ) : (
                  <div className="audit-list" style={{ maxHeight: 320 }}>
                    {audit.map((a) => (
                      <div key={a.id} className="audit-entry">
                        <div className="audit-entry-head">
                          <span className="audit-actor">{a.actor}</span>
                          <span>{a.timestamp.slice(11, 19)} UTC</span>
                        </div>
                        <p className="audit-msg">{isEs ? a.message_es : a.message_en}</p>
                        {a.note && <p className="audit-note">“{a.note}”</p>}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
