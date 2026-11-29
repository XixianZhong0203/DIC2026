import test from 'node:test';
import assert from 'node:assert/strict';
import { memorySignals, preferenceSlot, looksLikeCredential } from './memory-signals.mjs';
import { planAutomaticMemory } from './automatic-memory.mjs';
const plan = (question, extra = {}) => planAutomaticMemory({ question, scope: 'Alpha', ...extra });

test('durable project facts are captured without optional model candidates in English and Chinese', () => {
  const en = 'Our project uses Node v24.1. Our tool needs SQLite. What should we do next?';
  assert.deepEqual(memorySignals(en).map(s => s.quote), ['Our project uses Node v24.1.', 'Our tool needs SQLite.']);
  const zh = '我们的项目采用SQLite。项目名称是Daymark。客户希望周二交付。现在怎么做？';
  const result = plan(zh);
  assert.equal(result.records.length, 3);
  assert.equal(result.records[2].kind, 'proposal');
  assert.ok(result.records.every(r => zh.includes(r.body)));
});

test('one-turn clauses stay ephemeral while a separate durable preference is saved', () => {
  const result = plan('I prefer English. This time only, use Chinese.');
  assert.deepEqual(result.records.map(r => r.body), ['I prefer English.']);
  assert.equal(result.records[0].kind, 'preference');
  assert.equal(plan('I prefer English. What next?').records[0].kind, 'preference');
});

test('unrelated preferences can coexist; same-dimension updates still need resolution', () => {
  const old = [{ scope: 'Alpha', kind: 'preference', body: 'I prefer English.' }];
  assert.equal(plan('I prefer concise replies.', { existing: old }).records[0].kind, 'preference');
  assert.equal(plan('I prefer Chinese.', { existing: old }).records[0].kind, 'proposal');
  assert.equal(preferenceSlot('我偏好详细回答。'), 'verbosity');
  assert.equal(preferenceSlot('我偏好正式语气。'), 'tone');
  assert.equal(preferenceSlot('I prefer dark mode.'), null);
  assert.equal(preferenceSlot('I prefer concise English.'), null);
});

test('credential detection cannot be bypassed with benign topic words or mistake cost discussions for keys', () => {
  for (const text of ['Explain token costs.', 'I prefer concise replies to save tokens.', 'Keyboard keys are useful.', 'We discussed authorization policy.']) {
    assert.equal(looksLikeCredential(text), false, text);
  }
  for (const text of ['API key: synthetic-secret token costs', 'password=synthetic-password authorization policy', '密码：测试占位值', '-----BEGIN PRIVATE KEY-----']) {
    assert.equal(looksLikeCredential(text), true, text);
    assert.equal(plan(text).records.length, 0);
  }
  assert.equal(plan('I prefer concise replies to save tokens.').records[0].kind, 'preference');
});

test('quoted speech, fenced code and an imagined preference cannot acquire active rule status', () => {
  const fenced = '```text\nI prefer Chinese.\n```\nOur project uses SQLite.';
  assert.deepEqual(plan(fenced).records.map(r => r.body), ['Our project uses SQLite.']);
  assert.equal(plan('Customer said: I prefer English.').records[0].kind, 'proposal');
  assert.equal(memorySignals('Imagine I prefer Chinese.').length, 0);
  assert.equal(plan('```text\nOur project uses SQLite.\n```', { candidates: [{ quote: 'Our project uses SQLite.', kind: 'fact' }] }).records.length, 0);
});

test('more than four recognized durable facts are retained instead of silently hitting the old cap', () => {
  const text = Array.from({length: 6}, (_, i) => `Our project needs module ${i}.`).join(' ');
  const result = plan(text);
  assert.equal(result.records.length, 6);
  assert.ok(result.records.every(r => r.kind === 'source' && text.includes(r.body)));
});

test('model candidates cannot drop nearby negation or a condition from saved memory', () => {
  for (const [question, quote] of [
    ['The contract is not signed.', 'contract is not signed.'],
    ['The budget is not approved.', 'budget is not approved.'],
    ['The contract is not signed.', 'contract is signed.'],
    ['Payment is approved pending board review.', 'Payment is approved'],
  ]) {
    const result = plan(question, { candidates: [{ quote, kind: 'fact' }] });
    if (question.includes(quote) && quote.includes('not')) assert.equal(result.records[0]?.kind, 'source');
    else assert.equal(result.records.length, 0);
  }
});

test('same-turn conflicting preferences cannot both become active, while unrelated slots coexist', () => {
  const result = plan('I prefer English. I prefer Chinese. I prefer concise replies.');
  assert.equal(result.records.find(r => r.body === 'I prefer English.')?.kind, 'preference');
  assert.equal(result.records.find(r => r.body === 'I prefer Chinese.')?.kind, 'proposal');
  assert.equal(result.records.find(r => r.body === 'I prefer concise replies.')?.kind, 'preference');
});
