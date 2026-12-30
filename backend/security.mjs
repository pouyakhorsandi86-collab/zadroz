import { createHash } from 'node:crypto';

// Hash the exact static script bodies at startup, after HTML newline normalization.
export function contentPolicy(html) {
  const blocks = html.toString('utf8').replace(/\r\n?/g, '\n').matchAll(/<script>([\s\S]*?)<\/script>/g);
  const hashes = Array.from(blocks, ([, body]) =>
    "'sha256-" + createHash('sha256').update(body).digest('base64') + "'");
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'none'",
    "script-src 'self' " + hashes.join(' '),
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    "manifest-src 'self' data:",
    "connect-src 'self'",
  ].join('; ');
}

export function setSecurityHeaders(res, policy) {
  res.setHeader('Content-Security-Policy', policy);
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Content-Type-Options', 'nosniff');
}
