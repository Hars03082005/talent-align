export interface CopilotEnv {
  TALENTALIGN_API_ORIGIN?: string;
  TALENTALIGN_COPILOT_TOKEN?: string;
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
}

async function signedIn(request: Request, env: CopilotEnv) {
  if (!env.SUPABASE_URL && !env.SUPABASE_PUBLISHABLE_KEY) {
    return Boolean(request.headers.get('oai-authenticated-user-id'));
  }
  const authorization = request.headers.get('authorization');
  if (!authorization?.startsWith('Bearer ') || !env.SUPABASE_URL?.startsWith('https://') ||
      !env.SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) return false;
  try {
    const response = await fetch(new URL('/auth/v1/user', env.SUPABASE_URL), {
      headers: { authorization, apikey: env.SUPABASE_PUBLISHABLE_KEY },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok && typeof (await response.json() as { id?: unknown }).id === 'string';
  } catch {
    return false;
  }
}

export async function hostedCopilot(request: Request, env: CopilotEnv) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const reply = (error: string, status: number) => Response.json({ error }, { headers, status });
  if (request.method !== 'POST') return new Response(null, { headers: { ...headers, Allow: 'POST' }, status: 405 });
  const origin = request.headers.get('origin');
  if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
    return reply('Origin not allowed.', 403);
  }
  if (!await signedIn(request, env)) return reply('Sign in to use Copilot.', 401);
  if (!env.TALENTALIGN_API_ORIGIN || !env.TALENTALIGN_COPILOT_TOKEN) return reply('Copilot is unavailable on this deployment.', 503);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply('Expected JSON.', 415);
  if (Number(request.headers.get('content-length')) > 8192) return reply('Copilot request is too large.', 413);
  const body = await request.text();
  if (body.length > 8192) return reply('Copilot request is too large.', 413);
  let payload;
  try { payload = JSON.parse(body); } catch { return reply('Invalid JSON.', 400); }
  const message = payload?.message;
  if (typeof message !== 'string' || !message.trim() || message.length > 2000) return reply('Enter a question up to 2,000 characters.', 400);
  const role_id = typeof payload.role_id === 'string' && payload.role_id.length <= 80 ? payload.role_id : undefined;
  try {
    const upstream = new URL('/ai/hosted-chat', env.TALENTALIGN_API_ORIGIN);
    if (upstream.protocol !== 'https:' || upstream.username || upstream.password) return reply('Copilot is unavailable on this deployment.', 503);
    const response = await fetch(upstream, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + env.TALENTALIGN_COPILOT_TOKEN },
      body: JSON.stringify({ message, role_id }),
      redirect: 'error',
      signal: AbortSignal.timeout(90_000),
    });
    if (!response.ok) return reply('The Copilot service is unavailable.', 503);
    return Response.json(await response.json(), { headers });
  } catch {
    return reply('The Copilot service is unavailable.', 503);
  }
}
