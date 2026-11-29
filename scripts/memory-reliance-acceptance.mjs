// Deterministic adversarial checks of memory evidence. No live model calls or saved run artifacts.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
const root = fileURLToPath(new URL('..', import.meta.url));
const dir = await mkdtemp(path.join(tmpdir(), 'daymark-memory-reliance-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let app, base, calls = 0, mode = 'plain';
const assertions = [];
function check(ok, label) { assert.ok(ok, label); assertions.push(label); }
const mock = createServer(async (req, res) => {
  let raw = ''; for await (const part of req) raw += part;
  const request = JSON.parse(raw); calls++;
  const system = request.messages[0].content;
  let output;
  if (/verifier for chat answers|聊天回答的声明核查器/.test(system)) {
    const data = JSON.parse(request.messages[1].content);
    const independent = data.sources.find(s => s.name === 'Signed customer contract');
    const source = independent ?? data.sources.find(s => s.text.includes('contract is signed'));
    output = mode === 'omit' || !source || !data.answer.includes('The contract is signed.') ? { claims: [] }
      : { claims: [{ id: '签约', dimension: '签约', text: 'The contract is signed.',
        items: [{ evidenceId: source.id, stance: 'supports', quote: source.text.match(/[Tt]he contract is signed\./)?.[0] ?? source.text, note: 'This exact sentence states the assertion.' }], missing: '', rewrite: '' }] };
  } else {
    output = { answer: mode === 'plain' ? 'I can help with your project.' : 'The contract is signed.',
      facts: [], citations: [], inferences: [], unknowns: [], proposal: null, conflict: '', question: '', understood: '', memory_candidates: [] };
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }));
});
async function api(route, body) {
  const response = await fetch(base + '/api/' + route, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json(); assert.equal(response.status, 200, data.error);
  return data;
}
async function chat(id, text) {
  const before = calls;
  const state = await api('chat', { conversation_id: id, text, language: 'en' });
  check(calls - before === 2, 'memory safety adds no model request');
  return state;
}
try {
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  base = `http://127.0.0.1:${port}`;
  app = spawn(process.execPath, ['server.mjs'], { cwd: root, stdio: 'ignore', env: { ...process.env,
    PORT: String(port), DAYMARK_DATA_DIR: dir, MODEL_ID: 'mock-memory-reliance', OPENAI_API_KEY: '', GEMINI_API_KEY: '',
    OPENAI_BASE_URL: `http://127.0.0.1:${mock.address().port}/v1` } });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (app.exitCode != null) throw Error('Isolated app exited');
    try { if ((await api('state')).model === 'mock-memory-reliance') { ready = true; break; } } catch {}
    await sleep(100);
  }
  assert.ok(ready);
  const first = (await api('conversation', { project: 'Alpha' })).conversation;
  let state = await chat(first, 'Our project uses SQLite. I prefer English. What should we do next?');
  check(state.memory.some(r => r.kind === 'source' && r.body === 'Our project uses SQLite.'), 'project fact captured despite no candidates and a trailing question');
  check(state.memory.some(r => r.kind === 'preference' && r.body === 'I prefer English.'), 'separate direct preference captured');
  state = await chat(first, 'I prefer concise replies.');
  check(state.memory.some(r => r.kind === 'preference' && r.body === 'I prefer concise replies.'), 'unrelated preference is not treated as a conflict');
  state = await chat(first, 'I prefer Chinese.');
  check(state.memory.some(r => r.kind === 'proposal' && r.body === 'I prefer Chinese.'), 'same-dimension conflict stays pending');
  state = await chat(first, 'Please remember that the contract is signed.');
  const report = state.memory.find(r => r.body === 'Please remember that the contract is signed.');
  check(report?.kind === 'source' && report.evidence_status === 'user_report', 'saved assertion has server-bound unverified provenance');
  mode = 'assert';
  const fresh = (await api('conversation', { project: 'Alpha' })).conversation;
  state = await chat(fresh, 'Is the contract signed?');
  const historicalId = state.messages.at(-1).id;
  let checked = state.messages.at(-1).review.claimCheck;
  check(checked.claims[0].status === 'unknown' && checked.claims[0].independentEvidenceRequired, 'a permissive verifier cannot elevate self-report to a factual confirmation');
  check(checked.summary.status === 'attention', 'answer top status requires attention');
  check(checked.claims[0].items[0].source.evidenceStatus === 'user_report', 'saved evidence snapshot retains provenance');
  state = await api('memory', { kind: 'source', scope: 'Alpha', body: 'The contract is signed.',
    source: 'Saved AI reply', message_id: historicalId });
  const assistantNote = state.memory.find(r => r.source === 'Saved AI reply');
  check(assistantNote?.evidence_status === 'assistant_report', 'bookmarking an AI reply preserves assistant provenance');
  state = await chat(fresh, 'Is the contract signed?');
  check(state.messages.at(-1).review.claimCheck.claims[0].status === 'unknown', 'the AI cannot independently corroborate its own saved answer');
  const assistantImport = await api('memory-import', { record_id: assistantNote.id, scope: 'Gamma' });
  const assistantCopy = assistantImport.memory.find(r => r.id === assistantImport.imported);
  check(assistantCopy?.evidence_status === 'assistant_report' && assistantCopy.provenance_root === assistantNote.id,
    'an imported assistant statement retains the original evidence boundary');
  const gamma = (await api('conversation', { project: 'Gamma' })).conversation;
  state = await chat(gamma, 'Is the contract signed?');
  check(state.messages.at(-1).review.claimCheck.claims[0].status === 'unknown', 'cross-workspace copies of AI replies cannot confirm facts');
  const imported = await api('memory-import', { record_id: report.id, scope: 'Beta' });
  const copy = imported.memory.find(r => r.id === imported.imported);
  check(copy?.evidence_status === 'user_report' && copy.provenance_root === report.id, 'explicit import preserves the unverified origin');
  const beta = (await api('conversation', { project: 'Beta' })).conversation;
  state = await chat(beta, 'Is the contract signed?');
  check(state.messages.at(-1).review.claimCheck.claims[0].status === 'unknown', 'imported report does not become independent evidence');
  state = await api('memory', { kind: 'fact', scope: 'Beta', body: copy.body,
    source: 'Manually renamed statement', replaces: copy.id });
  const revised = state.memory.find(r => r.replaces === copy.id);
  check(revised?.provenance_root === report.id && revised.evidence_status === 'user_report', 'manual relabeling cannot launder report provenance');
  state = await chat(beta, 'Is the contract signed?');
  check(state.messages.at(-1).review.claimCheck.claims[0].status === 'unknown', 'a relabeled report still needs independent evidence');
  mode = 'omit'; state = await chat(fresh, 'Is the contract signed?');
  checked = state.messages.at(-1).review.claimCheck;
  check(checked.claims.some(c => c.failedChecks?.some(f => f.reason === 'memory_claim_unchecked')), 'empty extraction cannot silently clear a known-risk memory assertion');
  await api('automatic-memory-forget', { id: report.id });
  state = await api('state');
  const historical = state.messages.find(m => m.id === historicalId).review.claimCheck;
  check(historical.claims[0].status === 'incomplete' && historical.freshness.staleClaims === 1, 'forgetting revokes a historical passing basis automatically');
  check(historical.claims[0].items[0].source.text === report.body, 'historical evidence snapshot remains available for audit');
  mode = 'assert';
  await api('memory', { kind: 'source', scope: 'Alpha', body: 'The contract is signed.', source: 'Signed customer contract' });
  state = await chat(fresh, 'Is the contract signed?');
  check(state.messages.at(-1).review.claimCheck.claims[0].status === 'supported', 'independent supporting evidence can restore a bounded supported judgment');
  check(state.messages.find(m => m.id === historicalId).review.claimCheck.claims[0].status === 'incomplete', 'new evidence does not silently rewrite the old audit record');
  check(!state.audit.some(e => e.action === 'simulated_send'), 'no memory or chat route authorizes sending');
  const stored = new DatabaseSync(path.join(dir, 'daymark.sqlite'));
  const original = JSON.parse(stored.prepare('SELECT review FROM messages WHERE id = ?').get(historicalId).review);
  check(original.claimCheck.claims[0].status === 'unknown', 'dynamic invalidation leaves the original saved verdict untouched');
  stored.close();
  console.log(`PASS memory reliance: ${assertions.length}/${assertions.length} checks (deterministic adversarial model substitute)`);
} finally {
  if (app && app.exitCode == null) await new Promise(resolve => { app.once('exit', resolve); app.kill(); });
  mock.closeAllConnections(); await new Promise(resolve => mock.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
