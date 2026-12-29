export type AuthRole = 'agent' | 'operator';

export interface AuthResult {
  ok: boolean;
  role?: AuthRole;
  error?: string;
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization') ?? '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function verifyRoleAuth(
  request: Request,
  tokens: { operator?: string; agent?: string },
  allowedRoles: AuthRole[]
): AuthResult {
  const provided = extractBearerToken(request);
  if (!provided) {
    return { ok: false, error: 'missing_bearer_token' };
  }
  if (allowedRoles.includes('operator') && tokens.operator && timingSafeEqual(provided, tokens.operator)) {
    return { ok: true, role: 'operator' };
  }
  if (allowedRoles.includes('agent') && tokens.agent && timingSafeEqual(provided, tokens.agent)) {
    return { ok: true, role: 'agent' };
  }
  return { ok: false, error: 'forbidden_or_invalid_token' };
}

export async function signHmacSha256(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(body));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const PRIVATE_IPV4_RE = /^(127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/;

export function validateOutboundWebhookUrl(rawUrl: string): { ok: boolean; error?: string; url?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { ok: false, error: 'invalid_url' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, error: 'https_required' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === '[::1]' ||
    host.startsWith('[fc') ||
    host.startsWith('[fd') ||
    host.startsWith('[fe80:') ||
    PRIVATE_IPV4_RE.test(host)
  ) {
    return { ok: false, error: 'ssrf_blocked_host' };
  }
  return { ok: true, url: parsed.toString() };
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    },
  });
}
