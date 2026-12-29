# AgentOps Guard

[![CI](https://github.com/ShionBanned/agentops-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/ShionBanned/agentops-guard/actions/workflows/ci.yml)

Human-in-the-loop (HITL) multi-agent supervisor for production AI workflows — backed by **Cloudflare Workers + D1**, separated Bearer auth, USD budget circuit-breakers, HMAC-SHA256 signed webhooks, and a 1-click Demo Mode.

**Live Demo & Console:** https://agentops-guard.santyyt346.workers.dev

---

## Architecture & Guarantees

- **Separated Role Auth (`worker/src/security.ts`):** `AGENT_TOKEN` can request approval (`POST /v1/gate/request`) and poll status (`GET /v1/gate/:id`), but **never** approve its own actions (`401` enforced). `OPERATOR_TOKEN` governs approvals, policy updates, and outbound webhooks.
- **Persistent State & Audit (`worker/migrations/0001_init.sql`):** Runs, steps, pending gates, policies, and immutable audit entries stored in Cloudflare D1 (`agentops-guard-db`).
- **Hardening:** `64 KB` request body limit (`413`), constant-time token compare, HTTPS-only SSRF-blocked outbound webhooks with `HMAC-SHA256` signatures, `4s` fetch timeout, and live `POST /api/webhook/test`.
- **Dual Mode UI (`Demo` / `Live D1`):** Explore 4 prebuilt multi-agent scenarios with zero setup, or switch to `Live D1` to manage real runs, remote policies (`perStepCostGateUsd` slider), `Auto-poll (5s)`, cURL generator, and Markdown/JSON audit export.

## API Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Worker, D1 binding, and auth config status |
| `POST` | `/v1/gate/request` | `AGENT_TOKEN` | Evaluate policy & budget cap (`200`, `202`, or `402`) |
| `GET` | `/v1/gate/:id` | Agent / Operator | Poll gate decision & operator note |
| `GET` | `/api/runs` | `OPERATOR_TOKEN` | Aggregated persisted runs with spend & step counts |
| `GET` | `/api/gates` | `OPERATOR_TOKEN` | List recent & pending HITL gate requests |
| `POST` | `/api/gates/:id/approve\|reject` | `OPERATOR_TOKEN` | Record human decision & trigger signed webhook |
| `GET` | `/api/audit` | `OPERATOR_TOKEN` | Latest 60 immutable audit log entries |
| `GET/PATCH` | `/api/policy` | `OPERATOR_TOKEN` | Read/update global approval gates & cost threshold |
| `GET/PATCH` | `/api/webhook` | `OPERATOR_TOKEN` | Configure HTTPS SSRF-safe outbound webhook |
| `POST` | `/api/webhook/test` | `OPERATOR_TOKEN` | Send signed `webhook_test` event and inspect status |

## Local Development

```bash
npm install
npm test      # 11 unit & security tests
npm run build
npm run deploy
```

See [scripts/agentops-gate-example.mjs](scripts/agentops-gate-example.mjs) for a minimal Node SDK integration.
