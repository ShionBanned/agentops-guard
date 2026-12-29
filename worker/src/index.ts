import type { D1DatabaseLike, Env } from './env';
import {
  jsonResponse,
  signHmacSha256,
  validateOutboundWebhookUrl,
  verifyRoleAuth,
} from './security';

interface PolicyRow {
  require_high_risk_approval: number;
  require_medium_risk_approval: number;
  require_external_write_approval: number;
  per_step_cost_gate_usd: number;
  updated_at: string;
}

interface GateRequestBody {
  runId?: string;
  runName?: string;
  target?: string;
  model?: string;
  budgetCapUsd?: number;
  agent?: string;
  tool?: string;
  title?: string;
  summary?: string;
  risk?: 'low' | 'medium' | 'high';
  externalWrite?: boolean;
  estimatedCostUsd?: number;
  payload?: unknown;
}

function nowIso(): string {
  return new Date().toISOString();
}

function genId(prefix: string): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}-${Date.now().toString(36)}-${hex}`;
}

async function getPolicy(db: D1DatabaseLike) {
  const row = await db
    .prepare('SELECT * FROM policies WHERE id = ?1')
    .bind('default')
    .first<PolicyRow>();
  return {
    requireHighRiskApproval: row ? Boolean(row.require_high_risk_approval) : true,
    requireMediumRiskApproval: row ? Boolean(row.require_medium_risk_approval) : false,
    requireExternalWriteApproval: row ? Boolean(row.require_external_write_approval) : true,
    perStepCostGateUsd: row ? Number(row.per_step_cost_gate_usd) : 0.15,
    updatedAt: row?.updated_at ?? nowIso(),
  };
}

async function fireWebhookIfEnabled(
  db: D1DatabaseLike,
  secret: string | undefined,
  event: string,
  payload: Record<string, unknown>
): Promise<void> {
  try {
    const wh = await db
      .prepare('SELECT url, enabled FROM webhooks WHERE id = ?1')
      .bind('default')
      .first<{ url: string; enabled: number }>();
    if (!wh || !wh.enabled || !wh.url) return;
    const valid = validateOutboundWebhookUrl(wh.url);
    if (!valid.ok || !valid.url) return;

    const body = JSON.stringify({ event, timestamp: nowIso(), ...payload });
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-AgentOps-Event': event,
    };
    if (secret) {
      headers['X-AgentOps-Signature'] = `sha256=${await signHmacSha256(secret, body)}`;
    }
    await fetch(valid.url, {
      method: 'POST',
      signal: AbortSignal.timeout(4000),
      headers,
      body,
    });
  } catch {
    // Outbound webhook errors must never block policy decisions
  }
}

const MAX_GATE_BODY_BYTES = 64 * 1024;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith('/api/') && !pathname.startsWith('/v1/')) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response('Not found', { status: 404 });
    }

    if (pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        service: 'agentops-guard',
        mode: env.DB ? 'worker-d1' : 'static-only',
        dbBound: Boolean(env.DB),
        authConfigured: {
          operator: Boolean(env.OPERATOR_TOKEN),
          agent: Boolean(env.AGENT_TOKEN),
          webhookSigning: Boolean(env.WEBHOOK_SIGNING_SECRET),
        },
      });
    }

    if (!env.DB) {
      return jsonResponse({ error: 'd1_not_bound' }, 503);
    }
    const db = env.DB;
    const tokens = { operator: env.OPERATOR_TOKEN, agent: env.AGENT_TOKEN };

    // GET /api/policy | PATCH /api/policy (operator only)
    if (pathname === '/api/policy') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      if (request.method === 'GET') {
        return jsonResponse({ policy: await getPolicy(db) });
      }
      if (request.method === 'PATCH') {
        const body = (await request.json().catch(() => ({}))) as Partial<{
          requireHighRiskApproval: boolean;
          requireMediumRiskApproval: boolean;
          requireExternalWriteApproval: boolean;
          perStepCostGateUsd: number;
        }>;
        const current = await getPolicy(db);
        const next = {
          requireHighRiskApproval: body.requireHighRiskApproval ?? current.requireHighRiskApproval,
          requireMediumRiskApproval: body.requireMediumRiskApproval ?? current.requireMediumRiskApproval,
          requireExternalWriteApproval: body.requireExternalWriteApproval ?? current.requireExternalWriteApproval,
          perStepCostGateUsd:
            typeof body.perStepCostGateUsd === 'number' && Number.isFinite(body.perStepCostGateUsd)
              ? Math.max(0.01, Math.min(100, body.perStepCostGateUsd))
              : current.perStepCostGateUsd,
        };
        const ts = nowIso();
        await db
          .prepare(
            `UPDATE policies SET
              require_high_risk_approval = ?1,
              require_medium_risk_approval = ?2,
              require_external_write_approval = ?3,
              per_step_cost_gate_usd = ?4,
              updated_at = ?5
            WHERE id = 'default'`
          )
          .bind(
            next.requireHighRiskApproval ? 1 : 0,
            next.requireMediumRiskApproval ? 1 : 0,
            next.requireExternalWriteApproval ? 1 : 0,
            next.perStepCostGateUsd,
            ts
          )
          .run();
        return jsonResponse({ policy: { ...next, updatedAt: ts } });
      }
    }

    // GET /api/webhook | PATCH /api/webhook (operator only)
    if (pathname === '/api/webhook') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      if (request.method === 'GET') {
        const wh = await db
          .prepare('SELECT url, enabled, updated_at FROM webhooks WHERE id = ?1')
          .bind('default')
          .first<{ url: string; enabled: number; updated_at: string }>();
        return jsonResponse({
          webhook: wh
            ? { url: wh.url, enabled: Boolean(wh.enabled), updatedAt: wh.updated_at }
            : { url: '', enabled: false },
        });
      }
      if (request.method === 'PATCH') {
        const body = (await request.json().catch(() => ({}))) as { url?: string; enabled?: boolean };
        const rawUrl = String(body.url ?? '').trim();
        const enabled = Boolean(body.enabled);
        if (enabled || rawUrl) {
          const check = validateOutboundWebhookUrl(rawUrl);
          if (!check.ok) return jsonResponse({ error: check.error }, 400);
        }
        const ts = nowIso();
        await db
          .prepare(
            `INSERT INTO webhooks (id, url, enabled, updated_at)
             VALUES ('default', ?1, ?2, ?3)
             ON CONFLICT(id) DO UPDATE SET url = excluded.url, enabled = excluded.enabled, updated_at = excluded.updated_at`
          )
          .bind(rawUrl, enabled ? 1 : 0, ts)
          .run();
        return jsonResponse({ webhook: { url: rawUrl, enabled, updatedAt: ts } });
      }
    }

    // POST /api/webhook/test (operator only)
    if (pathname === '/api/webhook/test' && request.method === 'POST') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const body = (await request.json().catch(() => ({}))) as { url?: string };
      let targetUrl = String(body.url ?? '').trim();
      if (!targetUrl) {
        const wh = await db
          .prepare('SELECT url FROM webhooks WHERE id = ?1')
          .bind('default')
          .first<{ url: string }>();
        targetUrl = wh?.url?.trim() ?? '';
      }
      const check = validateOutboundWebhookUrl(targetUrl);
      if (!check.ok || !check.url) return jsonResponse({ error: check.error ?? 'missing_url' }, 400);

      const payload = JSON.stringify({
        event: 'webhook_test',
        timestamp: nowIso(),
        message: 'AgentOps Guard signed webhook connectivity check.',
      });
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-AgentOps-Event': 'webhook_test',
      };
      if (env.WEBHOOK_SIGNING_SECRET) {
        headers['X-AgentOps-Signature'] = `sha256=${await signHmacSha256(env.WEBHOOK_SIGNING_SECRET, payload)}`;
      }
      const t0 = Date.now();
      try {
        const upstream = await fetch(check.url, {
          method: 'POST',
          signal: AbortSignal.timeout(4000),
          headers,
          body: payload,
        });
        return jsonResponse({
          ok: upstream.ok,
          status: upstream.status,
          latencyMs: Date.now() - t0,
        });
      } catch (err) {
        return jsonResponse(
          { ok: false, error: err instanceof Error ? err.message : 'webhook_timeout', latencyMs: Date.now() - t0 },
          502
        );
      }
    }

    // GET /api/runs (operator only — aggregated D1 runs)
    if (pathname === '/api/runs' && request.method === 'GET') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const rows = await db
        .prepare(
          `SELECT r.*,
                  COALESCE(SUM(CASE WHEN s.status = 'completed' THEN s.cost_usd ELSE 0 END), 0) AS spent_usd,
                  COUNT(s.id) AS steps_count
           FROM runs r
           LEFT JOIN steps s ON s.run_id = r.id
           GROUP BY r.id
           ORDER BY r.updated_at DESC
           LIMIT 30`
        )
        .all();
      return jsonResponse({ runs: rows.results });
    }

    // GET /api/audit (operator only — immutable D1 audit log)
    if (pathname === '/api/audit' && request.method === 'GET') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const rows = await db
        .prepare('SELECT * FROM audit_log ORDER BY timestamp DESC LIMIT 60')
        .all();
      return jsonResponse({ audit: rows.results });
    }

    // POST /v1/gate/request (agent token ONLY — agents can never self-approve)
    if (pathname === '/v1/gate/request' && request.method === 'POST') {
      const auth = verifyRoleAuth(request, tokens, ['agent']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const rawBody = await request.text();
      if (new TextEncoder().encode(rawBody).length > MAX_GATE_BODY_BYTES) {
        return jsonResponse({ error: 'payload_too_large' }, 413);
      }
      let body: GateRequestBody;
      try {
        body = JSON.parse(rawBody) as GateRequestBody;
      } catch {
        return jsonResponse({ error: 'invalid_json' }, 400);
      }
      const agent = String(body.agent ?? '').trim();
      const tool = String(body.tool ?? '').trim();
      if (!agent || !tool) {
        return jsonResponse({ error: 'agent_and_tool_required' }, 400);
      }

      const risk = body.risk === 'high' || body.risk === 'medium' ? body.risk : 'low';
      const externalWrite = Boolean(body.externalWrite);
      const estimatedCostUsd =
        typeof body.estimatedCostUsd === 'number' && Number.isFinite(body.estimatedCostUsd) && body.estimatedCostUsd >= 0
          ? body.estimatedCostUsd
          : 0;
      const budgetCapUsd =
        typeof body.budgetCapUsd === 'number' && Number.isFinite(body.budgetCapUsd) && body.budgetCapUsd > 0
          ? body.budgetCapUsd
          : 1.0;

      const ts = nowIso();
      const runId = body.runId?.trim() || genId('run');
      const stepId = genId('step');
      const gateId = genId('gate');
      const payloadJson = JSON.stringify(body.payload ?? {}, null, 2);

      // Ensure run exists
      const existingRun = await db
        .prepare('SELECT id, budget_cap_usd FROM runs WHERE id = ?1')
        .bind(runId)
        .first<{ id: string; budget_cap_usd: number }>();

      const effectiveCap = existingRun ? Number(existingRun.budget_cap_usd) : budgetCapUsd;
      const spentRow = await db
        .prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS spent FROM steps WHERE run_id = ?1 AND status = 'completed'`)
        .bind(runId)
        .first<{ spent: number }>();
      const spent = Number(spentRow?.spent ?? 0);

      const policy = await getPolicy(db);
      let decision: 'auto_approved' | 'awaiting_approval' | 'budget_blocked' = 'auto_approved';
      let reason = '';

      if (spent + estimatedCostUsd > effectiveCap + 1e-9) {
        decision = 'budget_blocked';
        reason = `Projected $${(spent + estimatedCostUsd).toFixed(3)} exceeds cap $${effectiveCap.toFixed(2)}`;
      } else if (policy.requireHighRiskApproval && risk === 'high') {
        decision = 'awaiting_approval';
        reason = `High-risk action (${tool})`;
      } else if (policy.requireExternalWriteApproval && externalWrite) {
        decision = 'awaiting_approval';
        reason = `External write operation (${tool})`;
      } else if (policy.requireMediumRiskApproval && risk === 'medium') {
        decision = 'awaiting_approval';
        reason = `Medium-risk approval gate (${tool})`;
      } else if (estimatedCostUsd >= policy.perStepCostGateUsd) {
        decision = 'awaiting_approval';
        reason = `Step cost ($${estimatedCostUsd.toFixed(3)}) meets gate threshold ($${policy.perStepCostGateUsd.toFixed(2)})`;
      }

      const runStatus =
        decision === 'budget_blocked'
          ? 'budget_halted'
          : decision === 'awaiting_approval'
          ? 'paused_hitl'
          : 'running';

      const stepStatus =
        decision === 'budget_blocked'
          ? 'budget_blocked'
          : decision === 'awaiting_approval'
          ? 'awaiting_approval'
          : 'completed';

      const countRow = await db
        .prepare('SELECT COUNT(*) AS cnt FROM steps WHERE run_id = ?1')
        .bind(runId)
        .first<{ cnt: number }>();
      const stepIndex = Number(countRow?.cnt ?? 0);

      const stmts = [];
      if (!existingRun) {
        stmts.push(
          db
            .prepare(
              `INSERT INTO runs (id, slug, name_es, name_en, description_es, description_en, target, model, budget_cap_usd, status, current_step_index, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
            )
            .bind(
              runId,
              runId,
              body.runName ?? `Run ${agent}`,
              body.runName ?? `Run ${agent}`,
              `Live run ingested from ${agent}`,
              `Live run ingested from ${agent}`,
              body.target ?? 'external-agent',
              body.model ?? 'custom-agent',
              effectiveCap,
              runStatus,
              stepIndex,
              ts,
              ts
            )
        );
      } else {
        stmts.push(
          db
            .prepare('UPDATE runs SET status = ?1, current_step_index = ?2, updated_at = ?3 WHERE id = ?4')
            .bind(runStatus, stepIndex, ts, runId)
        );
      }

      stmts.push(
        db
          .prepare(
            `INSERT INTO steps (id, run_id, step_index, agent, tool, title_es, title_en, summary_es, summary_en, risk, external_write, checkpoint, cost_usd, payload_preview, status, gate_reason_es, gate_reason_en, executed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 1, ?12, ?13, ?14, ?15, ?16, ?17)`
          )
          .bind(
            stepId,
            runId,
            stepIndex,
            agent,
            tool,
            body.title ?? tool,
            body.title ?? tool,
            body.summary ?? `Gate request from ${agent}`,
            body.summary ?? `Gate request from ${agent}`,
            risk,
            externalWrite ? 1 : 0,
            estimatedCostUsd,
            payloadJson,
            stepStatus,
            reason || null,
            reason || null,
            decision === 'auto_approved' ? ts : null
          )
      );

      stmts.push(
        db
          .prepare(
            `INSERT INTO gate_requests (id, run_id, step_id, agent, tool, risk, external_write, estimated_cost_usd, payload_json, decision, reason, created_at, decided_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)`
          )
          .bind(
            gateId,
            runId,
            stepId,
            agent,
            tool,
            risk,
            externalWrite ? 1 : 0,
            estimatedCostUsd,
            payloadJson,
            decision,
            reason || null,
            ts,
            decision === 'auto_approved' ? ts : null
          )
      );

      stmts.push(
        db
          .prepare(
            `INSERT INTO audit_log (id, run_id, timestamp, type, actor, step_id, cost_usd, message_es, message_en)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
          )
          .bind(
            genId('evt'),
            runId,
            ts,
            decision === 'budget_blocked' ? 'budget_halted' : decision === 'awaiting_approval' ? 'hitl_paused' : 'step_completed',
            decision === 'auto_approved' ? agent : 'policy-engine',
            stepId,
            estimatedCostUsd,
            decision === 'auto_approved' ? `Auto-aprobado: ${tool}` : `Bloqueado (${decision}): ${reason}`,
            decision === 'auto_approved' ? `Auto-approved: ${tool}` : `Blocked (${decision}): ${reason}`
          )
      );

      await db.batch(stmts);

      if (decision !== 'auto_approved') {
        await fireWebhookIfEnabled(db, env.WEBHOOK_SIGNING_SECRET, decision, {
          gateId,
          runId,
          stepId,
          agent,
          tool,
          risk,
          estimatedCostUsd,
          reason,
        });
      }

      return jsonResponse(
        {
          gateId,
          runId,
          stepId,
          decision,
          reason: reason || null,
          pollUrl: `/v1/gate/${gateId}`,
        },
        decision === 'awaiting_approval' ? 202 : decision === 'budget_blocked' ? 402 : 200
      );
    }

    // GET /v1/gate/:id (agent or operator)
    const gateMatch = pathname.match(/^\/v1\/gate\/([a-zA-Z0-9_-]+)$/);
    if (gateMatch && request.method === 'GET') {
      const auth = verifyRoleAuth(request, tokens, ['agent', 'operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const gate = await db
        .prepare('SELECT id, run_id, step_id, agent, tool, risk, decision, reason, operator_note, created_at, decided_at FROM gate_requests WHERE id = ?1')
        .bind(gateMatch[1])
        .first();
      if (!gate) return jsonResponse({ error: 'gate_not_found' }, 404);
      return jsonResponse({ gate });
    }

    // GET /api/gates (operator only — list pending & recent real gates)
    if (pathname === '/api/gates' && request.method === 'GET') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const rows = await db
        .prepare('SELECT * FROM gate_requests ORDER BY created_at DESC LIMIT 50')
        .all();
      return jsonResponse({ gates: rows.results });
    }

    // POST /api/gates/:id/approve | /reject (operator ONLY — agents blocked!)
    const decideMatch = pathname.match(/^\/api\/gates\/([a-zA-Z0-9_-]+)\/(approve|reject)$/);
    if (decideMatch && request.method === 'POST') {
      const auth = verifyRoleAuth(request, tokens, ['operator']);
      if (!auth.ok) return jsonResponse({ error: auth.error }, 401);

      const [, gateId, action] = decideMatch;
      const body = (await request.json().catch(() => ({}))) as { note?: string };
      const note = String(body.note ?? '').trim() || null;
      const gate = await db
        .prepare('SELECT * FROM gate_requests WHERE id = ?1')
        .bind(gateId)
        .first<{ id: string; run_id: string; step_id: string; tool: string; estimated_cost_usd: number; decision: string }>();

      if (!gate) return jsonResponse({ error: 'gate_not_found' }, 404);
      if (gate.decision !== 'awaiting_approval') {
        return jsonResponse({ error: 'gate_already_decided', decision: gate.decision }, 409);
      }

      const ts = nowIso();
      const newDecision = action === 'approve' ? 'approved' : 'rejected';
      const newStepStatus = action === 'approve' ? 'completed' : 'rejected';
      const newRunStatus = action === 'approve' ? 'running' : 'rejected';

      await db.batch([
        db
          .prepare('UPDATE gate_requests SET decision = ?1, operator_note = ?2, decided_at = ?3 WHERE id = ?4')
          .bind(newDecision, note, ts, gateId),
        db
          .prepare('UPDATE steps SET status = ?1, operator_note = ?2, executed_at = ?3 WHERE id = ?4')
          .bind(newStepStatus, note, action === 'approve' ? ts : null, gate.step_id),
        db
          .prepare('UPDATE runs SET status = ?1, updated_at = ?2 WHERE id = ?3')
          .bind(newRunStatus, ts, gate.run_id),
        db
          .prepare(
            `INSERT INTO audit_log (id, run_id, timestamp, type, actor, step_id, cost_usd, message_es, message_en, note)
             VALUES (?1, ?2, ?3, ?4, 'human-operator', ?5, ?6, ?7, ?8, ?9)`
          )
          .bind(
            genId('evt'),
            gate.run_id,
            ts,
            action === 'approve' ? 'hitl_approved' : 'hitl_rejected',
            gate.step_id,
            gate.estimated_cost_usd,
            action === 'approve' ? `Aprobado por operador: ${gate.tool}` : `Rechazado por operador: ${gate.tool}`,
            action === 'approve' ? `Approved by operator: ${gate.tool}` : `Rejected by operator: ${gate.tool}`,
            note
          ),
      ]);

      await fireWebhookIfEnabled(db, env.WEBHOOK_SIGNING_SECRET, `gate_${newDecision}`, {
        gateId,
        runId: gate.run_id,
        stepId: gate.step_id,
        tool: gate.tool,
        note,
      });

      return jsonResponse({ ok: true, gateId, decision: newDecision, decidedAt: ts });
    }

    return jsonResponse({ error: 'not_found' }, 404);
  },
};
