/**
 * Minimal AgentOps Guard SDK example for real Node/CI scripts.
 *
 * Usage:
 *   AGENTOPS_URL=https://agentops-guard.santyyt346.workers.dev \
 *   AGENT_TOKEN=your_agent_token \
 *   node scripts/agentops-gate-example.mjs
 */

const baseUrl = (process.env.AGENTOPS_URL || 'https://agentops-guard.santyyt346.workers.dev').replace(/\/$/, '');
const token = process.env.AGENT_TOKEN;

if (!token) {
  console.error('Set AGENT_TOKEN in your environment first.');
  process.exit(1);
}

const createRes = await fetch(`${baseUrl}/v1/gate/request`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  },
  body: JSON.stringify({
    agent: 'ci-release-agent',
    tool: 'github.open_pr',
    title: 'Open release PR v1.2.0',
    risk: 'high',
    externalWrite: true,
    estimatedCostUsd: 0.02,
    budgetCapUsd: 0.5,
    payload: { branch: 'release/v1.2.0', base: 'main' },
  }),
});

const data = await createRes.json();
console.log('Gate response:', createRes.status, data);

if (data.decision === 'awaiting_approval') {
  console.log('Paused for human approval. Poll:', `${baseUrl}${data.pollUrl}`);
}
