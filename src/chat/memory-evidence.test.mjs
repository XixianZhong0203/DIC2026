import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMemoryEvidencePolicy } from './memory-evidence.mjs';
import { chatClaimSummary } from './chat-claims.mjs';
const record = (id, extra = {}) => ({ id, kind: 'source', body: 'The contract has been signed.', ...extra });
const claim = (ids = ['1']) => ({ id: 'signing', dimension: '签约', text: 'The contract has been signed.', status: 'supported',
  items: ids.map(id => ({ valid: true, stance: 'supports', quote: 'The contract has been signed.',
    source: { id, text: 'The contract has been signed.', kind: 'source' } })) });
const apply = (claims, records, options) => applyMemoryEvidencePolicy({ claims }, records, options);

test('saved user reports cannot independently verify a world claim, including string source IDs', () => {
  const original = { claims: [claim()] }; const before = JSON.stringify(original);
  const checked = applyMemoryEvidencePolicy(original, [record(1, { evidence_status: 'user_report', automatic_origin: 1 })]);
  assert.equal(checked.claims[0].status, 'unknown');
  assert.equal(checked.claims[0].originalStatus, 'supported');
  assert.ok(checked.claims[0].independentEvidenceRequired);
  assert.match(checked.claims[0].missing, /Independent evidence/);
  assert.match(checked.claims[0].rewrite, /The saved statement reports/);
  assert.equal(chatClaimSummary(checked.claims).status, 'attention');
  assert.equal(JSON.stringify(original), before);
  const again = applyMemoryEvidencePolicy(checked, [record(1, { evidence_status: 'user_report' })]);
  assert.deepEqual(again, checked);
});

test('duplicate, imported and revised copies of a report do not independently corroborate it', () => {
  const result = apply([claim(['1', '2'])], [record(1, { automatic_origin: 1 }), record(2, { automatic_origin: 1 })]);
  assert.equal(result.claims[0].status, 'unknown');
  assert.equal(result.freshness.independentEvidenceClaims, 1);
});

test('a valid independent supporting record remains available, but a neutral record is not corroboration', () => {
  assert.equal(apply([claim(['1', '2'])], [record(1, { automatic_origin: 1 }), record(2)]).claims[0].status, 'supported');
  const mixed = claim(['1', '2']); mixed.items[1].stance = 'neutral';
  assert.equal(apply([mixed], [record(1, { automatic_origin: 1 }), record(2)]).claims[0].status, 'unknown');
});

test('changed, revised, missing and relabeled evidence revoke historical passing status', () => {
  for (const records of [[], [record(1, { superseded: true })], [record(1, { body: 'It was not signed.' })], [record(1, { kind: 'preference' })]]) {
    const checked = apply([claim()], records);
    assert.equal(checked.claims[0].status, 'incomplete');
    assert.ok(checked.claims[0].evidenceChanged);
    assert.equal(checked.freshness.staleClaims, 1);
    assert.equal(checked.claims[0].items[0].source.text, 'The contract has been signed.');
    assert.deepEqual(applyMemoryEvidencePolicy(checked, records), checked);
  }
});

test('a remembered taint cannot be erased by removing metadata and Chinese has localized next steps', () => {
  const old = claim(); old.items[0].source.evidenceStatus = 'user_report';
  const checked = apply([old], [record(1)], { language: 'zh-CN' });
  assert.equal(checked.claims[0].status, 'unknown');
  assert.match(checked.claims[0].missing, /独立来源/);
});

test('malformed evidence never triggers unsupported trust, and old failures retain their priority', () => {
  assert.equal(applyMemoryEvidencePolicy(null, []), null);
  const invalid = claim(); invalid.items[0].valid = false;
  assert.equal(apply([invalid], []).freshness.staleClaims, 0);
  const failed = applyMemoryEvidencePolicy({ claims: [claim()], error: 'offline' }, [record(1)]);
  assert.equal(chatClaimSummary(failed.claims, failed.error).status, 'failed');
});

test('an omitted extraction cannot clear a high-risk assertion based on retrieved user reports', () => {
  const records = [record(1, { automatic_origin: 1 })];
  const checked = applyMemoryEvidencePolicy({ claims: [] }, records, {
    answer: 'The contract has been signed.', contextRecordIds: ['1'],
  });
  assert.equal(checked.claims[0].status, 'incomplete');
  assert.equal(checked.freshness.uncheckedClaims, 1);
  assert.equal(chatClaimSummary(checked.claims).status, 'attention');
  assert.deepEqual(applyMemoryEvidencePolicy(checked, records, { answer: 'The contract has been signed.' }), checked);
  const unrelated = applyMemoryEvidencePolicy({ claims: [] }, records, {
    answer: 'The contract has been signed.', contextRecordIds: ['99'],
  });
  assert.equal(unrelated.claims.length, 0);
});

test('an AI reply saved to memory cannot confirm itself, including an imported or relabeled copy', () => {
  const reports = [record(1, { evidence_status: 'assistant_report' }), record(2, { evidence_status: 'assistant_report' })];
  const result = apply([claim(['1', '2'])], reports);
  assert.equal(result.claims[0].status, 'unknown');
  assert.ok(result.claims[0].independentEvidenceRequired);
  assert.equal(chatClaimSummary(result.claims).status, 'attention');
});
