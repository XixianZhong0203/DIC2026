// Deterministic local workflow checks. No live provider calls, user data or stored traces.
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';

const root = fileURLToPath(new URL('..', import.meta.url));
const dir = await mkdtemp(path.join(tmpdir(), 'daymark-automatic-memory-'));
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let app;
const requests = [];
let candidateOverride = null;
const mock = createServer(async (req, res) => {
  let body = ''; for await (const chunk of req) body += chunk;
  const request = JSON.parse(body);
  requests.push(request);
  const system = request.messages?.[0]?.content ?? '';
  const question = request.messages?.at(-1)?.content ?? '';
  let content = { claims: [] };
  if (system.startsWith('You are Daymark,') || system.startsWith('你是 Daymark，一个')) {
    content = { answer: 'I can help with this project.', facts: [], citations: [], unknowns: [], inferences: [],
      conflict: '', question: '', proposal: null, understood: 'Continue the project.',
      memory_candidates: candidateOverride ?? (question.includes('Customer') || question.startsWith('Our tool')
        ? [{ quote: question, kind: 'fact', scope: '*', status: 'confirmed' }] : []) };
  }
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }));
});
let checks = 0;
function check(condition, name) { assert.ok(condition, name); checks++; }
async function api(route, body, expected = 200) {
  const response = await fetch(base + '/api/' + route, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  assert.equal(response.status, expected, data.error);
  return data;
}
async function chat(id, text, extra = {}) {
  const count = requests.length;
  const result = await api('chat', { conversation_id: id, text, language: 'en', ...extra });
  check(requests.length - count === 2, 'memory saving adds no model request');
  return result;
}
async function conversation(project) { return (await api('conversation', { project })).conversation; }
let base;
try {
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  const reserve = createServer(); await new Promise(resolve => reserve.listen(0, '127.0.0.1', resolve));
  const port = reserve.address().port; await new Promise(resolve => reserve.close(resolve));
  base = `http://127.0.0.1:${port}`;
  const env = { ...process.env, PORT: String(port), DAYMARK_DATA_DIR: dir, MODEL_ID: 'mock-automatic-memory',
    OPENAI_BASE_URL: `http://127.0.0.1:${mock.address().port}/v1`, OPENAI_API_KEY: '', GEMINI_API_KEY: '' };
  async function start() {
    app = spawn(process.execPath, ['server.mjs'], { cwd: root, env, stdio: 'ignore' });
    for (let i = 0; i < 80; i++) {
      if (app.exitCode != null) throw Error('The isolated service exited before readiness');
      try { const state = await api('state'); if (state.model === 'mock-automatic-memory') return; } catch {}
      await sleep(100);
    }
    throw Error('The isolated service did not become ready');
  }
  await start();
  const alpha = await conversation('Alpha');
  let state = await chat(alpha, 'I prefer English summaries.');
  const preference = state.memory.find(m => m.kind === 'preference' && m.scope === 'Alpha');
  check(preference?.body === 'I prefer English summaries.', 'preference persisted without extraction or save buttons');
  check(state.messages.at(-1).review.automaticMemory.status === 'saved', 'save receipt reflects an actual write');
  const fresh = await conversation('Alpha');
  await chat(fresh, 'What language do I prefer for summaries?');
  check(requests.at(-2).messages.some(m => m.role === 'user' && m.content.includes('I prefer English summaries.')), 'new chat retrieves saved preference');
  check(!requests.at(-2).messages[0].content.includes('I prefer English summaries.'), 'saved data stays outside system instructions');
  const before = state.memory.length;
  state = await chat(fresh, 'This time only, use Chinese.', { temporary: true });
  check(state.memory.length === before, 'one-turn exception creates no long-term memory');
  state = await chat(fresh, 'Customer proposed Tuesday delivery.');
  check(state.memory.some(m => m.kind === 'proposal' && m.body === 'Customer proposed Tuesday delivery.'), 'customer proposal stays pending');
  state = await chat(fresh, 'I prefer Chinese summaries.');
  check(state.memory.some(m => m.kind === 'proposal' && m.body === 'I prefer Chinese summaries.'), 'conflicting preference is pending');
  check(state.memory.find(m => m.id === preference.id)?.body === preference.body && !state.memory.find(m => m.id === preference.id)?.superseded, 'previous preference remains effective');
  state = await chat(fresh, 'Our tool uses SQLite version 3.');
  check(state.memory.some(m => m.kind === 'source' && m.scope === 'Alpha' && m.body === 'Our tool uses SQLite version 3.'), 'model-confirmed/global fields cannot elevate user statements');
  candidateOverride = [{ quote: 'The contract was signed.', kind: 'fact', scope: '*' }];
  state = await chat(fresh, 'Can you help review this project?');
  check(!state.memory.some(m => m.body === 'The contract was signed.'), 'invented excerpts are not saved');
  candidateOverride = null;
  const beta = await conversation('Beta');
  await chat(beta, 'What language do I prefer for summaries?');
  check(!requests.at(-2).messages.some(m => m.content.includes('I prefer English summaries.')), 'project memory does not leak into another workspace');
  state = await api('automatic-memory-forget', { id: preference.id });
  check(!state.memory.some(m => m.id === preference.id), 'forgotten note is absent from memory retrieval state');
  check(state.automaticMemory.records.some(m => m.record_id === preference.id && m.forgotten), 'forgetting retains an inspectable tombstone');
  await api('memory-import', { record_id: preference.id, scope: 'Beta' }, 404);
  check(true, 'forgotten note cannot be imported');
  state = await chat(fresh, 'I prefer English summaries.');
  check(!state.memory.some(m => m.body === 'I prefer English summaries.'), 'forgotten note is not automatically recreated');
  await api('automatic-memory-setting', { enabled: false });
  state = await chat(beta, 'I prefer concise summaries.');
  check(!state.memory.some(m => m.body === 'I prefer concise summaries.'), 'disabled saving writes no memory');
  check(state.messages.at(-1).review.automaticMemory.status === 'disabled', 'disabled receipt is accurate');
  await new Promise(resolve => { app.once('exit', resolve); app.kill(); });
  await start(); state = await api('state');
  check(state.automaticMemory.enabled === false, 'setting survives restart');
  check(state.automaticMemory.records.some(m => m.record_id === preference.id && m.forgotten), 'forget state survives restart');
  check(state.memory.some(m => m.body === 'Customer proposed Tuesday delivery.'), 'saved notes survive restart');
  await api('automatic-memory-setting', { enabled: true });
  state = await chat(beta, '默认使用英文。', { language: 'zh-CN' });
  check(state.memory.some(m => m.scope === 'Beta' && m.kind === 'preference' && m.body === '默认使用英文。'), 'Chinese automatic preference works with existing models');
  check(!state.audit.some(event => event.action === 'simulated_send'), 'automatic memory causes no simulated sends');
  const oldCount = state.memory.length;
  const database = new DatabaseSync(path.join(dir, 'daymark.sqlite'));
  database.exec("CREATE TRIGGER fail_auto_memory BEFORE INSERT ON automatic_memories BEGIN SELECT RAISE(ABORT,'synthetic memory failure'); END");
  state = await chat(beta, 'I prefer brief replies.');
  check(state.messages.at(-1).review.automaticMemory.status === 'failed', 'a write failure produces an honest failure receipt');
  check(state.memory.length === oldCount, 'a failed memory batch leaves no partial memory row');
  check(state.messages.some(m => m.role === 'user' && m.body === 'I prefer brief replies.') && state.messages.at(-1).role === 'assistant', 'memory failure preserves the complete chat exchange');
  database.exec('DROP TRIGGER fail_auto_memory'); database.close();
  console.log(`PASS automatic memory: ${checks}/${checks} checks (deterministic mock, no live model calls)`);
} finally {
  if (app && app.exitCode == null) await new Promise(resolve => { app.once('exit', resolve); app.kill(); });
  mock.closeAllConnections(); await new Promise(resolve => mock.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
