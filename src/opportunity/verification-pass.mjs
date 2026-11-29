// Bounded verifier recovery pipeline implementation
export async function runVerificationPass({
  messages,
  complete,
  parse,
  findMissed = () => [],
  repairMessages,
  validateRepair,
  language = 'en'
}) {
  const attempts = [];
  let rawOutput;
  let parsed;

  // Localization for format retry instructions (only en and zh-CN supported)
  const retryInstructions = {
    en: 'return the requested JSON only, preserve original evidence, do not add evidence, do not change truth to make it pass',
    'zh-CN': '仅返回请求的 JSON，保留原始证据，不要添加证据，不要为了通过而改变事实'
  };
  const instructionText = retryInstructions[language] || retryInstructions['en'];

  // Helper to sanitize error codes strictly to /^[a-z_]+$/ or 'unknown'
  function sanitizeCode(code) {
    if (typeof code === 'string' && /^[a-z_]+$/.test(code)) {
      return code;
    }
    return 'unknown';
  }

  // Helper to determine if an error is a retryable transport/status error (502, 503, 504)
  function isRetryableStatus(err) {
    const status = err?.status || err?.statusCode;
    return status === 502 || status === 503 || status === 504;
  }

  // Helper to check if error is non-retryable client error
  function isNonRetryableStatus(err) {
    const status = err?.status || err?.statusCode;
    return status === 400 || status === 401 || status === 403 || status === 409 || status === 429;
  }

  // Safe wrapper for parse that tags actual JSON.parse SyntaxError as {reason:'parse_failed'}
  function safeParse(raw) {
    try {
      return parse(raw);
    } catch (err) {
      if (err instanceof SyntaxError) {
        const parseErr = new Error(err.message);
        parseErr.reason = 'parse_failed';
        throw parseErr;
      }
      throw err;
    }
  }

  // Initial execution attempt
  let initialError = null;
  try {
    rawOutput = await complete(messages);
    parsed = safeParse(rawOutput);
    attempts.push({ phase: 'initial', ok: true });
  } catch (err) {
    initialError = err;
  }

  // Handle initial failure
  if (initialError) {
    let reason = 'parse_failed';
    if (initialError.status || initialError.statusCode) {
      reason = 'request_failed';
    } else if (initialError.reason && /^[a-z_]+$/.test(initialError.reason)) {
      reason = initialError.reason;
    } else if (initialError.code && /^[a-z_]+$/.test(initialError.code)) {
      reason = initialError.code;
    } else {
      reason = 'unknown';
    }

    const isClientNonRetryable = isNonRetryableStatus(initialError);
    const hasNoStatus = !initialError?.status && !initialError?.statusCode;
    
    // canRetry iff 502/503/504 unless err.retryable === false OR reason parse_failed/field_conflict with no status
    let canRetry = false;
    if (initialError.retryable === false) {
      canRetry = false;
    } else if (isRetryableStatus(initialError)) {
      canRetry = true;
    } else if (hasNoStatus && !isClientNonRetryable) {
      if (reason === 'parse_failed' || reason === 'field_conflict') {
        canRetry = true;
      }
    }

    if (!canRetry) {
      attempts.push({ phase: 'initial', ok: false, reason: sanitizeCode(reason) });
      initialError.verificationAttempts = attempts;
      throw initialError;
    }

    // Format retry attempt (exactly ONE retry permitted)
    const retryMessages = [
      ...messages.slice(0, -1),
      { role: 'user', content: instructionText },
      ...messages.slice(-1)
    ];

    try {
      rawOutput = await complete(retryMessages);
      parsed = safeParse(rawOutput);
      attempts.push({ phase: 'initial', ok: false, reason: sanitizeCode(reason) });
      attempts.push({ phase: 'format_retry', ok: true });
      
      return {
        parsed,
        attempts,
        recovery: { kind: 'format', recovered: true }
      };
    } catch (retryErr) {
      attempts.push({ phase: 'initial', ok: false, reason: sanitizeCode(reason) });
      const retryReason = retryErr.status || retryErr.statusCode ? 'request_failed' : sanitizeCode(retryErr.reason || retryErr.code);
      attempts.push({ phase: 'format_retry', ok: false, reason: retryReason });
      retryErr.verificationAttempts = attempts;
      throw retryErr;
    }
  }

  // Initial parse succeeded without format retry. Check for coverage misses.
  let recovery = null;
  const missed = findMissed(parsed);

  if (missed.length > 0 && repairMessages && validateRepair) {
    try {
      const repairPromptMessages = repairMessages(missed);
      const repairRaw = await complete(repairPromptMessages);
      const repairParsed = safeParse(repairRaw);
      
      validateRepair(repairParsed, missed);

      // Check for duplicate recovery IDs before merging; throw safe {reason:'duplicate_claim_id'}
      const existingIds = new Set((parsed.claims || []).map(c => c.id));
      const repairClaims = repairParsed.claims || [];
      for (const c of repairClaims) {
        if (existingIds.has(c.id)) {
          const dupErr = new Error('Duplicate claim id');
          dupErr.reason = 'duplicate_claim_id';
          throw dupErr;
        }
      }

      const newClaims = repairClaims;
      const newWarnings = repairParsed.warnings || [];

      const mergedClaims = [...(parsed.claims || []), ...newClaims];
      const mergedWarnings = [...(parsed.warnings || []), ...newWarnings];
      const mergedParsed = { ...parsed, claims: mergedClaims, warnings: mergedWarnings };

      const remainingMissed = findMissed(mergedParsed);
      const recoveredCount = missed.length - remainingMissed.length;

      attempts.push({ phase: 'coverage_repair', ok: true });

      recovery = {
        kind: 'coverage',
        recovered: recoveredCount > 0 ? recoveredCount : 0,
        remaining: remainingMissed.length
      };

      return {
        parsed: mergedParsed,
        attempts,
        recovery
      };
    } catch (repairErr) {
      let rawRepairReason = repairErr.reason || repairErr.code;
      let repairReason = 'repair_failed';
      if (repairErr.status || repairErr.statusCode) repairReason = 'request_failed';
      else if (typeof rawRepairReason === 'string' && /^[a-z_]+$/.test(rawRepairReason)) {
        repairReason = rawRepairReason;
      }
      attempts.push({ phase: 'coverage_repair', ok: false, reason: repairReason });

      recovery = {
        kind: 'coverage',
        recovered: 0,
        remaining: missed.length,
        reason: repairReason
      };

      return {
        parsed,
        attempts,
        recovery
      };
    }
  }

  return {
    parsed,
    attempts,
    recovery: null
  };
}
