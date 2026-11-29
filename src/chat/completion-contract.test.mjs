import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completionContent, verificationTokenBudget, verificationTimeout } from './completion-contract.mjs';

test('verification budgets are bounded and can grow for the one retry', () => {
  assert.equal(verificationTokenBudget(undefined), 8192);
  assert.equal(verificationTokenBudget('4096'), 4096);
  assert.equal(verificationTokenBudget('4096', 2), 8192);
  assert.equal(verificationTokenBudget(32768, 2), 32768);
  for (const value of ['bad', 0, -1, Infinity, 50000, 2000.5]) assert.equal(verificationTokenBudget(value), 8192);
});

test('truncated JSON is rejected even if its prefix looks usable', () => {
  assert.throws(() => completionContent({ choices: [{ finish_reason: 'length', message: { content: '{"claims":[]}' } }] }), { reason: 'output_truncated' });
  assert.throws(() => completionContent({ choices: [{ finish_reason: 'content_filter', message: { content: 'partial' } }] }), { retryable: false });
});

test('text blocks are supported but tools and hidden reasoning are never returned as answer text', () => {
  assert.equal(completionContent({ choices: [{ message: { content: [
    { type: 'reasoning', text: 'hidden' }, { type: 'text', text: '{"claims":[]}' },
  ] } }] }), '{"claims":[]}');
  assert.throws(() => completionContent({ choices: [{ message: { content: null, reasoning_content: 'hidden' } }] }), { reason: 'empty_response' });
});


test('verification timeouts have a separate bounded budget from chat', () => {
  assert.equal(verificationTimeout(undefined), 90000);
  assert.equal(verificationTimeout('45000'), 45000);
  for (const value of [0, -1, 999, 180001, NaN, Infinity]) assert.equal(verificationTimeout(value), 90000);
});
