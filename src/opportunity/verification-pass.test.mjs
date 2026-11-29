import test from 'node:test';
import assert from 'node:assert';
import { runVerificationPass } from './verification-pass.mjs';

test('valid single call', async () => {
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => '{"claims":[], "warnings":[]}',
    parse: (raw) => JSON.parse(raw)
  });
  assert.deepStrictEqual(res.parsed, { claims: [], warnings: [] });
  assert.strictEqual(res.attempts.length, 1);
  assert.strictEqual(res.attempts[0].phase, 'initial');
  assert.strictEqual(res.attempts[0].ok, true);
  assert.strictEqual(res.recovery, null);
});

test('invalid JSON regenerates english instruction and second valid', async () => {
  let callCount = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async (msgs) => {
      callCount++;
      if (callCount === 1) return 'invalid-json';
      assert.strictEqual(msgs.length, 2);
      assert.strictEqual(msgs[1].role, 'user');
      assert.match(msgs[0].content, /return the requested JSON only/);
      assert.doesNotMatch(msgs[0].content, /[\u4e00-\u9fa5]/);
      return '{"claims":[{"id":"1"}], "warnings":[]}';
    },
    parse: (raw) => JSON.parse(raw),
    language: 'en'
  });

  assert.ok(callCount <= 2);
  assert.strictEqual(res.attempts.length, 2);
  assert.strictEqual(res.attempts[0].phase, 'initial');
  assert.strictEqual(res.attempts[0].ok, false);
  assert.strictEqual(res.attempts[1].phase, 'format_retry');
  assert.strictEqual(res.attempts[1].ok, true);
  assert.deepStrictEqual(res.recovery, { kind: 'format', recovered: true });
});

test('invalid JSON regenerates chinese instruction containing Chinese', async () => {
  let callCount = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async (msgs) => {
      callCount++;
      if (callCount === 1) return 'invalid-json';
      assert.strictEqual(msgs.length, 2);
      assert.strictEqual(msgs[1].role, 'user');
      assert.match(msgs[0].content, /[\u4e00-\u9fa5]/);
      return '{"claims":[{"id":"1"}], "warnings":[]}';
    },
    parse: (raw) => JSON.parse(raw),
    language: 'zh-CN'
  });

  assert.ok(callCount <= 2);
  assert.strictEqual(res.attempts.length, 2);
  assert.strictEqual(res.attempts[1].phase, 'format_retry');
});

test('two parse failures fail closed and include attempts', async () => {
  let callCount = 0;
  try {
    await runVerificationPass({
      messages: [{ role: 'user', content: 'test' }],
      complete: async () => {
        callCount++;
        return 'invalid-json';
      },
      parse: (raw) => JSON.parse(raw)
    });
    assert.fail('Should have thrown');
  } catch (err) {
    assert.ok(callCount <= 2);
    assert.ok(err.verificationAttempts);
    assert.strictEqual(err.verificationAttempts.length, 2);
    assert.strictEqual(err.verificationAttempts[0].ok, false);
    assert.strictEqual(err.verificationAttempts[1].ok, false);
  }
});

test('authorization 409 not retried and status error telemetry request_failed', async () => {
  let callCount = 0;
  try {
    await runVerificationPass({
      messages: [{ role: 'user', content: 'test' }],
      complete: async () => {
        callCount++;
        const err = new Error('Conflict');
        err.status = 409;
        throw err;
      },
      parse: (raw) => JSON.parse(raw)
    });
    assert.fail('Should have thrown');
  } catch (err) {
    assert.strictEqual(callCount, 1);
    assert.strictEqual(err.verificationAttempts.length, 1);
    assert.strictEqual(err.verificationAttempts[0].ok, false);
  }
});

test('transient 502 retried', async () => {
  let callCount = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => {
      callCount++;
      if (callCount === 1) {
        const err = new Error('Bad Gateway');
        err.status = 502;
        throw err;
      }
      return '{"claims":[], "warnings":[]}';
    },
    parse: (raw) => JSON.parse(raw)
  });
  assert.ok(callCount <= 2);
  assert.strictEqual(res.attempts[1].phase, 'format_retry');
  assert.strictEqual(res.attempts[1].ok, true);
});

test('format retry never also does coverage repair', async () => {
  let callCount = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => {
      callCount++;
      if (callCount === 1) return 'invalid-json';
      return '{"claims":[], "warnings":[]}';
    },
    parse: (raw) => JSON.parse(raw),
    findMissed: () => ['missed1'],
    repairMessages: () => [],
    validateRepair: () => {}
  });
  assert.ok(callCount <= 2);
  assert.strictEqual(res.recovery.kind, 'format');
});

test('coverage appends only', async () => {
  let calls = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => {
      calls++;
      if (calls === 1) return '{"claims":[{"id":"c1"}], "warnings":["w1"]}';
      return '{"claims":[{"id":"c2"}], "warnings":["w2"]}';
    },
    parse: (raw) => JSON.parse(raw),
    findMissed: (parsed) => parsed.claims.length === 1 ? ['missed1'] : [],
    repairMessages: () => [],
    validateRepair: () => {}
  });
  assert.ok(calls <= 2);
  assert.strictEqual(res.parsed.claims.length, 2);
  assert.strictEqual(res.parsed.claims[0].id, 'c1');
  assert.strictEqual(res.parsed.claims[1].id, 'c2');
  assert.strictEqual(res.parsed.warnings.length, 2);
  assert.deepStrictEqual(res.recovery, { kind: 'coverage', recovered: 1, remaining: 0 });
});

test('coverage invalid text thrown by validator preserves initial', async () => {
  let calls = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => {
      calls++;
      if (calls === 1) return '{"claims":[{"id":"c1"}], "warnings":["w1"]}';
      return '{"claims":[{"id":"bad"}], "warnings":[]}';
    },
    parse: (raw) => JSON.parse(raw),
    findMissed: (parsed) => parsed.claims.length === 1 ? ['missed1'] : [],
    repairMessages: () => [],
    validateRepair: () => { throw new Error('invalid_repair'); }
  });
  assert.ok(calls <= 2);
  assert.strictEqual(res.parsed.claims.length, 1);
  assert.strictEqual(res.parsed.claims[0].id, 'c1');
  assert.strictEqual(res.recovery.kind, 'coverage');
  assert.strictEqual(res.recovery.recovered, 0);
  assert.strictEqual(res.recovery.reason, 'repair_failed');
  assert.equal(res.attempts.length, calls);
});

test('duplicate id throws safe duplicate_claim_id before merging', async () => {
  let calls = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => {
      calls++;
      if (calls === 1) return '{"claims":[{"id":"c1"}], "warnings":[]}';
      return '{"claims":[{"id":"c1"}], "warnings":["w_new"]}';
    },
    parse: (raw) => JSON.parse(raw),
    findMissed: (parsed) => parsed.claims.length === 1 ? ['missed1'] : [],
    repairMessages: () => [],
    validateRepair: () => {}
  });
  assert.ok(calls <= 2);
  assert.strictEqual(res.parsed.claims.length, 1);
  assert.strictEqual(res.parsed.claims[0].id, 'c1');
  assert.strictEqual(res.recovery.reason, 'duplicate_claim_id');
  assert.equal(res.attempts.length, calls);
});

test('recovery cannot remove original warning', async () => {
  let calls = 0;
  const res = await runVerificationPass({
    messages: [{ role: 'user', content: 'test' }],
    complete: async () => {
      calls++;
      if (calls === 1) return '{"claims":[{"id":"c1"}], "warnings":["original_warning"]}';
      return '{"claims":[{"id":"c2"}], "warnings":["repair_warning"]}';
    },
    parse: (raw) => JSON.parse(raw),
    findMissed: (parsed) => parsed.claims.length === 1 ? ['missed1'] : [],
    repairMessages: () => [],
    validateRepair: () => {}
  });
  assert.ok(calls <= 2);
  assert.deepStrictEqual(res.parsed.warnings, ['original_warning', 'repair_warning']);
});

test('missing failed yields reason without secret text', async () => {
  let callCount = 0;
  try {
    await runVerificationPass({
      messages: [{ role: 'user', content: 'test' }],
      complete: async () => {
        callCount++;
        throw { reason: 'SECRET_API_KEY_12345_parse_failed' };
      },
      parse: (raw) => JSON.parse(raw)
    });
    assert.fail('Expected a failure');
  } catch (err) {
    assert.ok(callCount <= 2);
    assert.strictEqual(err.verificationAttempts[0].reason, 'unknown');
  }
});


test('provider authentication and rate errors wrapped as 502 are not retried', async () => {
  for (const upstreamStatus of [400, 401, 403, 429]) {
    let calls = 0;
    await assert.rejects(runVerificationPass({ messages: [], parse: JSON.parse,
      complete: async () => { calls++; throw Object.assign(new Error('Provider rejected request'), { status: 502, upstreamStatus, retryable: false }); },
    }), { retryable: false });
    assert.equal(calls, 1);
  }
});
