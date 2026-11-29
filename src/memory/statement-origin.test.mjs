import test from 'node:test';
import assert from 'node:assert/strict';
import { isUnverifiedStatement, savedStatementOrigin } from './statement-origin.mjs';

test('source names and model confidence cannot manufacture or erase a statement origin', () => {
  assert.equal(isUnverifiedStatement({ source: 'AI reply', confidence: 1 }), false);
  assert.equal(isUnverifiedStatement({ evidence_origin: 'assistant_report', source: 'Signed customer contract' }), true);
  assert.equal(isUnverifiedStatement({ evidence_status: 'user_report' }), true);
  assert.equal(isUnverifiedStatement(null), false);
});

test('saved chat roles establish provenance and parent origins survive relabeling', () => {
  assert.equal(savedStatementOrigin({ messageRole: 'assistant' }), 'assistant_report');
  assert.equal(savedStatementOrigin({ messageRole: 'user' }), 'user_report');
  assert.equal(savedStatementOrigin({ messageRole: 'user', parent: { evidence_status: 'assistant_report' } }), 'assistant_report');
  assert.equal(savedStatementOrigin({ parent: { automatic_origin: 9 } }), 'user_report');
  assert.equal(savedStatementOrigin({ parent: { provenance_root: 9 } }), null);
  assert.equal(savedStatementOrigin(), null);
});
