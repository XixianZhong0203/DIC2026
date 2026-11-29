import test from 'node:test';
import assert from 'node:assert/strict';
import { checkedSupportBasis, chatClaimSummary } from './chat-claims.mjs';
import { claimTopTitle } from '../../dist/claim-top.mjs';
import { translate } from '../../dist/i18n.js';

const supported = kind => ({ id: 'signing', dimension: 'Signing', text: 'The contract is signed.', status: 'supported',
  items: [{ valid: true, stance: 'supports', quote: 'The contract is signed.',
    source: { id: '1', kind, source: 'Customer email', text: 'The contract is signed.' } }],
});

test('founder and generic workspace sources never receive independent-source reassurance', () => {
  const founder = chatClaimSummary([supported('founder')]);
  assert.equal(founder.status, 'record_based');
  assert.equal(founder.founderOnlyCount, 1);
  assert.equal(founder.recordBasedCount, 1);
  const saved = chatClaimSummary([supported('source')]);
  assert.equal(saved.status, 'record_based');
  assert.equal(saved.unconfirmedCount, 1);
  assert.equal(checkedSupportBasis(supported('fact')), 'workspace');
});

test('a free-text customer source label and model-authored metadata cannot establish identity', () => {
  const claim = { ...supported('source'), basis: 'customer', provenance: 'independent', confidence: 1 };
  assert.equal(checkedSupportBasis(claim), 'workspace');
  assert.equal(chatClaimSummary([claim]).status, 'record_based');
});

test('mixed sources retain a conservative count and explicitly marked customer sources remain usable', () => {
  const summary = chatClaimSummary([supported('customer'), supported('founder')]);
  assert.equal(summary.total, 2);
  assert.equal(summary.recordBasedCount, 1);
  assert.equal(summary.status, 'record_based');
  assert.equal(chatClaimSummary([supported('customer')]).status, 'verified');
});

test('historic supported claims with missing or invalid quotes require attention', () => {
  for (const items of [[], [{ valid: true, stance: 'supports', quote: 'missing', source: { kind: 'customer', text: 'Other text.' } }]]) {
    const summary = chatClaimSummary([{ ...supported('customer'), items }]);
    assert.equal(summary.status, 'attention');
    assert.equal(summary.missingBasisCount, 1);
    assert.equal(summary.flagged[0].status, 'incomplete');
  }
  assert.equal(chatClaimSummary([{ status: 'verified', items: supported('customer').items }]).status, 'attention');
});

test('failure and conflict priorities survive provenance annotation without changing the claim', () => {
  const claim = supported('founder');
  const before = structuredClone(claim);
  assert.equal(chatClaimSummary([claim], 'request_failed').status, 'failed');
  assert.equal(chatClaimSummary([claim, { status: 'refuted' }]).status, 'refuted');
  assert.equal(chatClaimSummary([claim, { status: 'conflict' }]).status, 'conflict');
  assert.deepEqual(claim, before);
  assert.equal(chatClaimSummary([null, 42]).status, 'none');
});

test('English and Chinese top labels disclose record identity and extracted-claim coverage', () => {
  const summary = chatClaimSummary([supported('founder')]);
  const en = claimTopTitle(summary, text => translate('en', text));
  const zh = claimTopTitle(summary, text => translate('zh-CN', text));
  assert.match(en, /1.*1/);
  assert.match(en, /unverified source identity/);
  assert.match(en, /limited to extracted claims/);
  assert.ok(!/\p{Script=Han}/u.test(en));
  assert.match(zh, /来源身份待核实/);
});
