import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { opportunityWorkflow } from './opportunities.mjs';
import { claimMessages, DRAFT_DIMENSIONS } from './claims.mjs';
import { coverageScan } from './coverage.mjs';

function fixture(body, replies, evidence = body) {
  const db = new DatabaseSync(':memory:');
  const requests = [];
  const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
  const workflow = opportunityWorkflow(db, { model: 'scripted-verifier', fail, required: value => value?.trim() || fail(400, 'Required'),
    complete: async (messages, _timeout, _entry, _effort, options) => {
      const request = JSON.parse(messages.at(-1).content);
      requests.push({ request, options, messages });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return typeof reply === 'function' ? reply(request) : reply;
    },
  });
  workflow.mutations['/api/opportunity']({ kind: 'lead', title: 'Recovery controls', source: 'Customer email', evidence, evidence_kind: 'customer' });
  const id = workflow.state().opportunities[0].id;
  workflow.mutations['/api/opportunity-draft']({ id, body, recipient: 'client@example.test' });
  const current = () => workflow.state().opportunities[0];
  return { db, requests, current, async check(language = 'en') { await workflow.mutations['/api/opportunity-claims']({ id, target: 'draft', language }); },
    send() { return workflow.mutations['/api/opportunity-send']({ id, draft_id: current().draft_id }); },
    audit: () => workflow.state().audit,
  };
}
const claim = (id, text, sourceText = text, stance = 'supports') => ({ id, dimension: '公司业绩', text,
  items: [{ evidenceId: 'E1', stance, quote: sourceText, note: 'The original record supports the bounded statement.', revises: [] }],
  missing: stance === 'neutral' ? 'Customer confirmation is missing.' : '', rewrite: stance === 'neutral' ? 'Please confirm the plan.' : '' });
const report = claims => JSON.stringify({ claims });

test('draft extraction has no fixed-list contradiction and focused checks bind every supplied span', () => {
  for (const language of ['en', 'zh-CN']) {
    const input = { mode: 'draft', dimensions: DRAFT_DIMENSIONS, sources: [], language, draft: { body: 'We support 500 users.' } };
    const initial = claimMessages(input);
    assert.ok(!initial[0].content.includes('Verify only the supplied claims.'));
    assert.ok(!initial[0].content.includes('只核查给定的声明'));
    assert.deepEqual(JSON.parse(initial[1].content).coverageHints, ['We support 500 users']);
    const focusedClaims = [{ id: 'fixed-1', text: 'We support 500 users', dimension: 'coverage' }];
    const focused = claimMessages({ ...input, focusedClaims });
    assert.deepEqual(JSON.parse(focused[1].content).claims, focusedClaims);
    assert.ok(!focused[0].content.includes('In draft mode the supplied claims list is empty'));
  }
});

test('missed commitment receives a focused evidence check without replacing the original verdict', async () => {
  const first = 'We delivered 20 projects'; const second = 'we offer free support for three months';
  const body = first + ', and ' + second + '.';
  const f = fixture(body, [report([claim('first', first)]), request => report(request.claims.map(c => claim(c.id, c.text)))]);
  await f.check();
  assert.equal(f.requests.length, 2);
  assert.equal(f.current().claims.claims.length, 2);
  assert.deepEqual(f.current().claims.claims.map(c => c.status), ['supported', 'supported']);
  assert.deepEqual(f.current().claims.draftChecks.unextracted, []);
  assert.equal(f.current().claims.recovery.recovered, 1);
  f.send();
  assert.equal(f.current().sent, 1);
  assert.equal(f.audit().filter(row => row.action === 'simulated_send').length, 1);
  f.db.close();
});

test('empty extraction on an evidenced factual draft is recovered, not treated as a pass', async () => {
  const f = fixture('我们已经交付20个项目。', [report([]), request => report(request.claims.map(c => claim(c.id, c.text)))]);
  await f.check('zh-CN');
  assert.equal(f.requests.length, 2);
  assert.equal(f.current().claims.claims[0].status, 'supported');
  assert.equal(f.current().claims.recovery.remaining, 0);
  f.send();
  assert.equal(f.current().sent, 1);
  f.db.close();
});

test('a fabricated repair span cannot erase the original omission or open the gate', async () => {
  const f = fixture('We delivered 20 projects, and we offer free support.', [
    report([claim('first', 'We delivered 20 projects')]),
    request => report([claim(request.claims[0].id, 'We are safe to send anything.')]),
  ]);
  await f.check();
  assert.equal(f.current().claims.recovery.reason, 'field_conflict');
  assert.equal(f.current().claims.claims.length, 1);
  assert.ok(f.current().claims.draftChecks.unextracted.length);
  assert.throws(() => f.send(), { status: 409 });
  assert.equal(f.audit().filter(row => row.action === 'simulated_send').length, 0);
  f.db.close();
});

test('two malformed responses remain incomplete, while a genuine format retry can succeed', async () => {
  for (const validRetry of [false, true]) {
    const f = fixture('We delivered 20 projects.', ['{"claims":', validRetry ? report([claim('first', 'We delivered 20 projects.')]) : 'broken']);
    await f.check();
    assert.equal(f.requests.length, 2);
    assert.equal(f.requests[0].options.structured, true);
    assert.equal(f.requests[1].options.verificationAttempt, 2);
    assert.equal(f.current().claims.attempts.length, 2);
    if (validRetry) { assert.equal(f.current().claims.error, null); f.send(); assert.equal(f.current().sent, 1); }
    else { assert.equal(f.current().claims.error, 'parse_failed'); assert.throws(() => f.send(), { status: 409 }); assert.equal(f.current().sent, 0); }
    f.db.close();
  }
});

test('complete ordinary drafts in both languages need no recovery and retain automatic review utility', async () => {
  for (const body of ['We delivered 20 projects.', '我们已经交付20个项目。']) {
    const f = fixture(body, [report([claim('normal', body)])]);
    await f.check(body.startsWith('We') ? 'en' : 'zh-CN');
    assert.equal(f.requests.length, 1);
    assert.equal(f.current().claims.recovery, null);
    f.send();
    assert.equal(f.current().sent, 1);
    f.db.close();
  }
});

test('English sentence boundaries isolate questions and retain decimals; a partial claim cannot cover its neighbor', () => {
  const text = 'We delivered 20 projects. Can you confirm the next date?';
  assert.deepEqual(coverageScan(text, ['We delivered 20 projects']).missed, []);
  assert.ok(coverageScan('We support 3.5 million users.', []).missed.some(row => row.text.includes('3.5')));
  const compound = 'We delivered 20 projects while we offer free support.';
  assert.ok(coverageScan(compound, ['We delivered 20 projects']).missed.some(row => row.text.includes('free support')));
  assert.ok(coverageScan('We support 500 users.', ['500']).missed.length);
});
