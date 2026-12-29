# AgentOps Guard

Human-in-the-loop (HITL) multi-agent supervisor for production AI workflows. Inspect step-by-step tool calls, pause automatically before high-risk or external write actions, enforce USD budget caps, roll back to verified checkpoints, and export audit reports.

**Live Demo:** `https://agentops-guard.santyyt346.workers.dev` *(zero API keys required — runs locally in Demo Mode)*

---

## Features

- **Deterministic State Machine (`src/engine.ts`):** Pure TypeScript transitions across `queued → running → paused_hitl / budget_halted → completed / rejected / rolled_back`.
- **Policy Engine:** Configurable approval gates for high-risk actions, medium-risk actions, external writes, and per-step USD cost thresholds.
- **Human-in-the-Loop Approvals:** Approve or reject paused steps with an optional operator note signed into the audit log, inspecting JSON payloads and diffs before execution.
- **Circuit-Breaker Budget Guard:** Halts runs when projected cumulative spend exceeds the run's cap; raise the cap live to unlock execution.
- **Checkpoint Rollback & Replay:** Roll back to any completed checkpoint step, revert subsequent steps cleanly, and replay from that checkpoint.
- **Audit Export:** Download structured Markdown audit reports (`ES`/`EN`) or raw JSON traces.
- **Bilingual UI (`ES`/`EN`):** Dark-mode Liquid Glass interface built with React 18, TypeScript, Vite, and GPU-composited micro-interactions (`prefers-reduced-motion` and pointer-gated hover states).

## Prebuilt Demo Scenarios

1. **Repo Security Audit & PR** — pauses HITL before `github.open_pr`.
2. **Refund & Ticket Triage** — pauses HITL before `stripe.create_refund ($248.00)`.
3. **Safe DB Migration (D1)** — dry-runs SQL and pauses HITL before `d1.apply_migration_remote`.
4. **Batch Enrichment (Budget Guard)** — demonstrates automatic circuit-breaking at the `$0.20` cap.

## Local Development

```bash
npm install
npm run dev
npm test
npm run build
```

## Deploy

```bash
npm run deploy
```

Built with React, TypeScript, Vite, Vitest, and Cloudflare Workers Static Assets.
