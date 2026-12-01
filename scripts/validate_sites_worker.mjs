import assert from 'node:assert/strict';
import site from '../dist/server/index.js';

const origin = 'https://talentalign.example';
const homepage = await site.fetch(new Request(origin + '/jobs'));
assert.equal(homepage.status, 200);
const html = await homepage.text();
assert.match(html, /TalentAlign \| Career Intelligence/);
for (const match of html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)) {
  const asset = await site.fetch(new Request(origin + match[1]));
  assert.equal(asset.status, 200, match[1]);
  assert.ok((await asset.arrayBuffer()).byteLength > 0, match[1]);
}
assert.equal((await site.fetch(new Request(origin + '/roles/ROLE_1001'))).status, 200);
assert.equal((await site.fetch(new Request(origin + '/missing.png'))).status, 404);
assert.equal((await site.fetch(new Request(origin + '/api/workspace/jobs', { method: 'POST' }))).status, 405);

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async () => Response.json({ jobs: [{
    id: 456, internal_job_id: 1, title: 'Software Engineer', location: { name: 'Bengaluru, India' },
    absolute_url: 'https://example.com/careers/456',
    content: '<h3>Minimum qualifications</h3><ul><li>3+ years of experience with Python and PostgreSQL</li></ul>' +
      '<h3>Preferred qualifications</h3><ul><li>Docker</li></ul><h3>Benefits</h3><p>Our Terraform workshop</p>',
  }] });
  const live = await (await site.fetch(new Request(origin + '/api/workspace/jobs?refresh=1'))).json();
  assert.equal(live.status, 'live');
  assert.equal(live.sources.length, 8);
  assert.ok(live.jobs[0].skills.includes('Python'));
  assert.ok(live.jobs[0].skills.includes('PostgreSQL'));
  assert.deepEqual(live.jobs[0].preferred, ['Docker']);
  assert.ok(!live.jobs[0].skills.includes('Terraform'));
  assert.equal(live.jobs[0].level, 'Mid Level');

  globalThis.fetch = async () => new Response(null, { status: 503 });
  const fallback = await (await site.fetch(new Request(origin + '/api/workspace/jobs?refresh=1'))).json();
  assert.equal(fallback.status, 'snapshot');
  assert.equal(fallback.checked, live.checked);
  assert.equal(fallback.unavailable.length, 8);
  assert.equal(fallback.jobs[0].title, 'Software Engineer');
} finally {
  globalThis.fetch = originalFetch;
}
console.log('Worker asset, route, primary feed, extraction, and fallback checks passed.');

const { DatabaseSync } = await import('node:sqlite');
const { readFile } = await import('node:fs/promises');
const database = new DatabaseSync(':memory:');
database.exec(await readFile('drizzle/0000_saved_assessments.sql', 'utf8'));
const env = { DB: {
  prepare(sql) {
    const statement = database.prepare(sql);
    return { bind: (...values) => ({
      first: async () => statement.get(...values) ?? null,
      run: async () => statement.run(...values),
    }) };
  },
} };
const path = origin + '/api/workspace/assessment';
const user = id => ({ 'oai-authenticated-user-id': id });
const put = (id, result, extraHeaders = {}) => site.fetch(new Request(path, {
  method: 'PUT',
  headers: { ...user(id), 'Content-Type': 'application/json', 'X-TalentAlign-Account': id, ...extraHeaders },
  body: JSON.stringify(result),
}), env);
const get = id => site.fetch(new Request(path, { headers: user(id) }), env);
const earlier = { completedAt: 1720000000000, vector: [.4, .3, .2, .1], interests: [], workStyles: [] };
const later = { ...earlier, completedAt: earlier.completedAt + 1, vector: [.2, .5, .2, .1] };

assert.equal((await site.fetch(new Request(path), env)).status, 401);
assert.equal((await site.fetch(new Request(path, { headers: user('alice') }))).status, 503);
assert.equal((await put('alice', earlier, { Origin: 'https://example.org' })).status, 403);
assert.equal((await put('bob', earlier, { 'X-TalentAlign-Account': 'alice' })).status, 409);
assert.equal((await put('alice', { ...earlier, vector: [] })).status, 400);
assert.deepEqual((await (await put('alice', earlier)).json()).result, earlier);
assert.equal((await get('alice')).headers.get('cache-control'), 'private, no-store');
assert.deepEqual((await (await get('alice')).json()).result, earlier);
assert.equal((await (await get('bob')).json()).result, null);
const legacy = { ...earlier, completedAt: null };
assert.deepEqual((await (await put('bob', legacy)).json()).result, legacy);
assert.deepEqual((await (await put('bob', later)).json()).result, later);
assert.deepEqual((await (await put('alice', later)).json()).result, later);
assert.deepEqual((await (await put('alice', earlier)).json()).result, later);
assert.deepEqual((await (await put('alice', { ...later, vector: earlier.vector })).json()).result, later);
const candidatePath = origin + '/api/workspace/candidate';
const candidateGet = id => site.fetch(new Request(candidatePath, { headers: user(id) }), env);
const candidatePut = (id, revision, state, expected = id) => site.fetch(new Request(candidatePath, {
  method: 'PUT',
  headers: { ...user(id), 'Content-Type': 'application/json', 'X-TalentAlign-Account': expected },
  body: JSON.stringify({ revision, state }),
}), env);
assert.equal((await candidateGet('alice')).status, 503);
database.exec(await readFile('drizzle/0001_candidate_workspace.sql', 'utf8'));
const state = { profile: null, saved: [], progress: ['phase-1'] };
assert.equal((await site.fetch(new Request(candidatePath), env)).status, 401);
assert.equal((await candidatePut('alice', 0, state, 'bob')).status, 409);
assert.equal((await candidatePut('alice', 0, { ...state, saved: [null] })).status, 400);
assert.equal((await candidatePut('alice', 0, state)).status, 200);
assert.equal((await candidatePut('alice', 0, state)).status, 200);
assert.equal((await candidatePut('alice', 0, { ...state, progress: [] })).status, 409);
assert.deepEqual(await (await candidateGet('alice')).json(), { account: 'alice', revision: 1, state });
assert.deepEqual((await (await candidateGet('bob')).json()).state.progress, []);
assert.equal((await candidatePut('alice', 1, { ...state, progress: [] })).status, 200);
assert.deepEqual((await (await get('alice')).json()).result, later);
const readOnly = { ...env, TALENTALIGN_D1_READ_ONLY: '1' };
assert.equal((await site.fetch(new Request(candidatePath, { headers: user('alice') }), readOnly)).status, 200);
assert.equal((await site.fetch(new Request(candidatePath, { method: 'PUT', headers: user('alice') }), readOnly)).status, 503);
assert.equal((await site.fetch(new Request(path, { headers: user('alice') }), readOnly)).status, 200);
assert.equal((await site.fetch(new Request(path, { method: 'PUT', headers: user('alice') }), readOnly)).status, 503);
database.close();
console.log('Assessment and candidate persistence, migration, retries, stale writes, and account isolation passed.');

const copilotRequest = headers => new Request(origin + '/api/ai/chat', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify({ message: 'Explain this catalog role', user_id: 'ignored' }),
});
assert.equal((await site.fetch(copilotRequest({}))).status, 401);
assert.equal((await site.fetch(copilotRequest(user('alice')))).status, 503);
try {
  globalThis.fetch = async (url, options) => {
    assert.equal(url.href, 'https://service.example/ai/hosted-chat');
    assert.equal(options.headers.Authorization, 'Bearer test-service-token');
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), { message: 'Explain this catalog role' });
    return Response.json({ answer: 'Test response', tools_used: [], citations: [], validation_passed: false, fallback_used: true });
  };
  const served = await site.fetch(copilotRequest(user('alice')), {
    TALENTALIGN_API_ORIGIN: 'https://service.example',
    TALENTALIGN_COPILOT_TOKEN: 'test-service-token',
  });
  assert.equal(served.status, 200);
  assert.equal((await served.json()).fallback_used, true);
} finally {
  globalThis.fetch = originalFetch;
}
console.log('Copilot request forwarding and unavailable state checks passed.');
