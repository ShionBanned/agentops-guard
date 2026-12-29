-- AgentOps Guard v2 — D1 Schema
CREATE TABLE IF NOT EXISTS policies (
  id TEXT PRIMARY KEY,
  require_high_risk_approval INTEGER NOT NULL DEFAULT 1,
  require_medium_risk_approval INTEGER NOT NULL DEFAULT 0,
  require_external_write_approval INTEGER NOT NULL DEFAULT 1,
  per_step_cost_gate_usd REAL NOT NULL DEFAULT 0.15,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL,
  name_es TEXT NOT NULL,
  name_en TEXT NOT NULL,
  description_es TEXT NOT NULL,
  description_en TEXT NOT NULL,
  target TEXT NOT NULL,
  model TEXT NOT NULL,
  budget_cap_usd REAL NOT NULL,
  status TEXT NOT NULL,
  current_step_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS steps (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  agent TEXT NOT NULL,
  tool TEXT NOT NULL,
  title_es TEXT NOT NULL,
  title_en TEXT NOT NULL,
  summary_es TEXT NOT NULL,
  summary_en TEXT NOT NULL,
  risk TEXT NOT NULL,
  external_write INTEGER NOT NULL DEFAULT 0,
  checkpoint INTEGER NOT NULL DEFAULT 0,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  payload_preview TEXT NOT NULL,
  diff_preview TEXT,
  status TEXT NOT NULL,
  gate_reason_es TEXT,
  gate_reason_en TEXT,
  operator_note TEXT,
  executed_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  timestamp TEXT NOT NULL,
  type TEXT NOT NULL,
  actor TEXT NOT NULL,
  step_id TEXT,
  cost_usd REAL,
  message_es TEXT NOT NULL,
  message_en TEXT NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS gate_requests (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  step_id TEXT NOT NULL REFERENCES steps(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  tool TEXT NOT NULL,
  risk TEXT NOT NULL,
  external_write INTEGER NOT NULL DEFAULT 0,
  estimated_cost_usd REAL NOT NULL DEFAULT 0,
  payload_json TEXT NOT NULL,
  decision TEXT NOT NULL,
  reason TEXT,
  operator_note TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE TABLE IF NOT EXISTS webhooks (
  id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_steps_run ON steps(run_id, step_index);
CREATE INDEX IF NOT EXISTS idx_audit_run_ts ON audit_log(run_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_gate_decision ON gate_requests(decision, created_at DESC);

INSERT OR IGNORE INTO policies (
  id,
  require_high_risk_approval,
  require_medium_risk_approval,
  require_external_write_approval,
  per_step_cost_gate_usd,
  updated_at
) VALUES ('default', 1, 0, 1, 0.15, '2026-12-29T00:00:00.000Z');
