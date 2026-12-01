type Reply = {
  data?: { id?: string; email?: string; retryAfter?: number; state?: string; status?: string; result?: { id?: string }; resultId?: string };
  statusUrl?: string; error?: { code?: string };
};
export async function api(path: string, body?: object, intent?: string, expectedAccount?: string) {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(intent ? { 'Idempotency-Key': intent } : {}),
      ...(expectedAccount ? { 'X-Expected-Account': expectedAccount } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const reply: Reply = await response.json();
  return { response, reply };
}
