import { randomUUID } from 'node:crypto';

// Build records from fixed labels only. Never serialize a request, exception or its message.
export function recordFailure(pathname, status) {
  const requestId = randomUUID();
  const route = pathname === '/api/v1/orders' ? 'orders'
    : pathname === '/api/v1/health' ? 'health' : 'other';
  const event = status >= 500 ? 'server_failure' : 'request_rejected';
  console.error(JSON.stringify({ time: new Date().toISOString(), event, route, status, requestId }));
  return requestId;
}
