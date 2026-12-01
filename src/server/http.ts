// Browser mutations must come from this installation. Never trust forwarded host headers.
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const expected = new URL(process.env.APP_ORIGIN || request.url).origin;
    return new URL(origin).origin === expected && origin === expected;
  } catch {
    return false;
  }
}
