import { emptyCandidateState, isCandidateState } from '../src/workspace/candidateState';
import type { AssessmentEnv } from './assessmentStore';

export async function candidateStore(request: Request, env: AssessmentEnv) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const reply = (data: object, status = 200) => Response.json(data, { headers, status });
  const account = request.headers.get('oai-authenticated-user-id');
  const db = env.DB;
  if (!['GET', 'PUT'].includes(request.method)) return new Response(null, { headers: { ...headers, Allow: 'GET, PUT' }, status: 405 });
  if (!account) return reply({ error: 'Sign in to sync your workspace.' }, 401);
  if (!db) return reply({ error: 'Workspace storage unavailable.' }, 503);
  const select = () => db.prepare('SELECT state, revision FROM candidate_workspace WHERE user_id = ?')
    .bind(account).first<{ state: string; revision: number }>();

  try {
    if (request.method === 'GET') {
      const row = await select();
      return reply({ account, revision: row?.revision ?? 0, state: row ? JSON.parse(row.state) : emptyCandidateState });
    }
    if (env.TALENTALIGN_D1_READ_ONLY === '1') return reply({ error: 'Legacy workspace storage is read-only.' }, 503);
    if (request.headers.get('x-talentalign-account') !== account) return reply({ error: 'Account changed.' }, 409);
    const origin = request.headers.get('origin');
    if ((origin && origin !== new URL(request.url).origin) || request.headers.get('sec-fetch-site') === 'cross-site') {
      return reply({ error: 'Origin not allowed.' }, 403);
    }
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply({ error: 'Expected JSON.' }, 415);
    const limit = 512 * 1024;
    if (Number(request.headers.get('content-length')) > limit) return reply({ error: 'Workspace is too large.' }, 413);
    const body = await request.text();
    if (new TextEncoder().encode(body).length > limit) return reply({ error: 'Workspace is too large.' }, 413);
    let value;
    try { value = JSON.parse(body); } catch { return reply({ error: 'Invalid JSON.' }, 400); }
    const revision = value?.revision;
    if (!Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER || !isCandidateState(value?.state)) {
      return reply({ error: 'Invalid workspace state.' }, 400);
    }
    const state = JSON.stringify(value.state);
    const next = revision + 1;
    const query = revision === 0
      ? db.prepare('INSERT INTO candidate_workspace (state, revision, user_id) VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING revision').bind(state, next, account)
      : db.prepare('UPDATE candidate_workspace SET state = ?, revision = ? WHERE user_id = ? AND revision = ? RETURNING revision').bind(state, next, account, revision);
    const written = await query.first<{ revision: number }>();
    if (written) return reply({ account, revision: written.revision, state: value.state });
    const row = await select();
    if (row?.revision === next && row.state === state) return reply({ account, revision: next, state: value.state });
    return reply({ error: 'The workspace changed in another session.' }, 409);
  } catch {
    return reply({ error: 'Workspace storage unavailable.' }, 503);
  }
}
