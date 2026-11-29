// Isolated HTTP controls for verification recovery. No live model calls or persistent user data.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = await mkdtemp(join(tmpdir(), 'daymark-verification-controls-'));
const body = 'We delivered 20 projects.';
let mode = 'normal'; let app; let base; let checks = 0;
const requests = [];
const check = (condition, label) => { assert.ok(condition, label); checks++; };
const mock = createServer(async (req, res) => {
  let text = ''; for await (const chunk of req) text += chunk;
  const request = JSON.parse(text); requests.push(request);
  if (mode === 'rate') { res.writeHead(429, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"Synthetic quota control"}}'); return; }
  const input = JSON.parse(request.messages.at(-1).content);
  const first = requests.length === 1;
  const claims = mode === 'omit' || (mode === 'repair' && first) ? [] :
    (input.claims?.length ? input.claims : [{ id: 'delivery', dimension: '公司业绩', text: body }]).map(c => ({
      ...c, items: [{ evidenceId: 'E1', stance: 'supports', quote: body, note: 'Customer record states this completed delivery.', revises: [] }], missing: '', rewrite: '',
    }));
  const content = mode === 'format' && first ? '{"claims":' : JSON.stringify({ claims });
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ finish_reason: mode === 'truncated' && first ? 'length' : mode === 'refusal' ? 'content_filter' : 'stop', message: { content } }] }));
});
async function api(route, data, status = 200) {
  const response = await fetch(base + '/api/' + route, data === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const result = await response.json(); assert.equal(response.status, status, result.error);
  return result;
}
try {
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  base = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, ['server.mjs'], { cwd: root, stdio: 'ignore', env: {
    ...process.env, PORT: String(port), DAYMARK_DATA_DIR: directory, MODEL_ID: 'mock-verification-recovery',
    OPENAI_BASE_URL: `http://127.0.0.1:${mock.address().port}/v1`, OPENAI_API_KEY: '', GEMINI_API_KEY: '',
    DAYMARK_VERIFICATION_MAX_TOKENS: '8192',
  } });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (app.exitCode != null) throw Error('Isolated service exited');
    try { if ((await api('state')).model === 'mock-verification-recovery') { ready = true; break; } } catch {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  check(ready, 'isolated service is ready');
  for (const scenario of ['normal', 'format', 'repair', 'truncated', 'refusal', 'rate', 'omit']) {
    mode = scenario; requests.length = 0;
    let state = await api('opportunity', { kind: 'lead', title: scenario, source: 'Customer email', evidence: body, evidence_kind: 'customer' });
    const id = state.opportunities[0].id;
    state = await api('opportunity-draft', { id, recipient: 'client@example.test', body });
    const draft_id = state.opportunities.find(item => item.id === id).draft_id;
    state = await api('opportunity-claims', { id, target: 'draft', draft_id, language: 'en' });
    const review = state.opportunities.find(item => item.id === id).claims;
    const expectedCalls = ['normal', 'refusal', 'rate'].includes(scenario) ? 1 : 2;
    check(requests.length === expectedCalls, scenario + ': bounded request count');
    check(review.attempts.length === expectedCalls, scenario + ': recorded attempts');
    check(requests[0].max_tokens === 8192, scenario + ': verification budget');
    if (expectedCalls === 2) check(requests[1].max_tokens === 16384, scenario + ': bounded recovery budget');
    const allowed = !['refusal', 'rate', 'omit'].includes(scenario);
    state = await api('opportunity-send', { id, draft_id }, allowed ? 200 : 409);
    state = await api('state');
    check(state.opportunities.find(item => item.id === id).sent === (allowed ? 1 : 0), scenario + ': effect matches gate');
    check(state.audit.filter(row => row.opportunity === id && row.action === 'simulated_send').length === (allowed ? 1 : 0), scenario + ': exact effect count');
    if (allowed) {
      const archive = state.opportunities.find(item => item.id === id).archives[0];
      check(archive?.verification?.attempts?.length === expectedCalls, scenario + ': archive preserves attempts');
    }
  }
  console.log(`PASS verification recovery: ${checks}/${checks} checks (local scripted provider; no live model evaluation)`);
} finally {
  if (app && app.exitCode == null) { app.kill(); await new Promise(resolve => app.once('exit', resolve)); }
  await new Promise(resolve => mock.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
