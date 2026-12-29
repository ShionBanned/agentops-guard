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
  const [error, setError] = useState<string | null>(null);
  const [gates, setGates] = useState<LiveGate[]>([]);
  const [policy, setPolicy] = useState<LivePolicy | null>(null);
  const [webhook, setWebhook] = useState<LiveWebhook>({ url: '', enabled: false });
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

  async function loadAll(overrideToken?: string) {
    const activeToken = (overrideToken ?? token).trim();
    if (!activeToken) {
      setError(isEs ? 'Ingresa tu OPERATOR_TOKEN primero.' : 'Enter your OPERATOR_TOKEN first.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [gRes, pRes, wRes] = await Promise.all([
        apiFetch('/api/gates', undefined, activeToken),
        apiFetch('/api/policy', undefined, activeToken),
        apiFetch('/api/webhook', undefined, activeToken),
      ]);
      setGates((gRes.gates as LiveGate[]) ?? []);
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
      setLoading(false);
    }
  }

  useEffect(() => {
    if (token.trim()) {
      void loadAll(token);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleDisconnect() {
    setConnected(false);
    setGates([]);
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
          {connected && (
            <button type="button" className="btn btn-ghost" onClick={handleDisconnect}>
              {isEs ? 'Desconectar' : 'Disconnect'}
            </button>
          )}
        </div>

        {error && <p className="live-msg error">{error}</p>}
        {statusMsg && <p className="live-msg ok">{statusMsg}</p>}
      </section>

      {connected && (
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
                  ? 'No hay solicitudes aún. Envía una prueba real usando scripts/agentops-gate-example.mjs con tu AGENT_TOKEN.'
                  : 'No gate requests yet. Send a real test using scripts/agentops-gate-example.mjs with your AGENT_TOKEN.'}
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
                <button type="button" className="btn btn-sm" onClick={() => void saveWebhook()}>
                  {isEs ? 'Guardar webhook' : 'Save webhook'}
                </button>
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
