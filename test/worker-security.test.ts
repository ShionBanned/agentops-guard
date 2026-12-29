import { describe, expect, it } from 'vitest';
import {
  signHmacSha256,
  timingSafeEqual,
  validateOutboundWebhookUrl,
  verifyRoleAuth,
} from '../worker/src/security';

describe('AgentOps Guard Worker security', () => {
  it('performs constant-time equality checks accurately', () => {
    expect(timingSafeEqual('secret-123', 'secret-123')).toBe(true);
    expect(timingSafeEqual('secret-123', 'secret-124')).toBe(false);
    expect(timingSafeEqual('short', 'longer')).toBe(false);
  });

  it('prevents an agent token from accessing operator-only endpoints', () => {
    const tokens = { operator: 'op-tok-abc', agent: 'ag-tok-xyz' };
    const agentReq = new Request('https://example.com/api/gates/g1/approve', {
      headers: { Authorization: 'Bearer ag-tok-xyz' },
    });
    const opReq = new Request('https://example.com/api/gates/g1/approve', {
      headers: { Authorization: 'Bearer op-tok-abc' },
    });

    expect(verifyRoleAuth(agentReq, tokens, ['operator']).ok).toBe(false);
    expect(verifyRoleAuth(opReq, tokens, ['operator'])).toEqual({ ok: true, role: 'operator' });
    expect(verifyRoleAuth(agentReq, tokens, ['agent'])).toEqual({ ok: true, role: 'agent' });
  });

  it('blocks SSRF targets and non-HTTPS webhook URLs', () => {
    expect(validateOutboundWebhookUrl('http://discord.com/api/webhooks/1').ok).toBe(false);
    expect(validateOutboundWebhookUrl('https://localhost:3000/hook').ok).toBe(false);
    expect(validateOutboundWebhookUrl('https://127.0.0.1/hook').ok).toBe(false);
    expect(validateOutboundWebhookUrl('https://169.254.169.254/latest/meta-data').ok).toBe(false);
    expect(validateOutboundWebhookUrl('https://192.168.1.50/hook').ok).toBe(false);
    expect(validateOutboundWebhookUrl('https://discord.com/api/webhooks/123/abc').ok).toBe(true);
  });

  it('generates deterministic HMAC-SHA256 webhook signatures', async () => {
    const sig1 = await signHmacSha256('my-secret', '{"event":"paused_hitl"}');
    const sig2 = await signHmacSha256('my-secret', '{"event":"paused_hitl"}');
    const sig3 = await signHmacSha256('other-secret', '{"event":"paused_hitl"}');

    expect(sig1).toMatch(/^[0-9a-f]{64}$/);
    expect(sig1).toBe(sig2);
    expect(sig1).not.toBe(sig3);
  });
});
