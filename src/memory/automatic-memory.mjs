export const AUTOMATIC_MEMORY_POLICY_VERSION = 'automatic-memory-v1';

/**
 * Automatically plans and extracts memory records from a user question and model candidates.
 * 
 * @param {Object} params
 * @param {string} params.question - Current user question text
 * @param {Array<{quote: string, kind?: string}>} [params.candidates=[]] - Model-authored candidates
 * @param {Array<{kind: string, scope?: string, body: string, superseded?: boolean}>} [params.existing=[]] - Existing memory records
 * @param {string} [params.scope] - Server-owned project scope
 * @param {boolean} [params.temporary=false] - Whether the request is temporary
 * @returns {{records: Array<{kind: string, body: string, scope: string, reason: string}>, skipped: Array<string>}}
 */
export function planAutomaticMemory({ question, candidates = [], existing = [], scope, temporary = false }) {
  const records = [];
  const skipped = [];

  // Helper: Normalize text using NFKC, trim, collapse whitespace, and lowercase
  function normalize(text) {
    if (!text || typeof text !== 'string') return '';
    return text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .trim();
  }

  // Helper: Check if string contains secrets
  function hasSecret(text) {
    if (!text) return false;
    const secretPatterns = [
      /api[ _-]?key/i,
      /(?:sk-[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{20,}|AQ\.[A-Za-z0-9_-]{20,})/,
      /(?:密码|密钥|访问令牌)/,
      /password/i,
      /secret/i,
      /token/i,
      /bearer\s+[a-zA-Z0-9_\-\.]+/i,
      /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/
    ];
    return secretPatterns.some(pattern => pattern.test(text));
  }

  // Helper: Check for third-party or reporting markers
  function hasThirdPartyMarker(text) {
    if (!text) return false;
    const markers = ['客户', '邮件里', '表示', '提议', '对方', '引用'];
    const lower = text.toLowerCase();
    return markers.some(m => lower.includes(m.toLowerCase())) || /\b(?:customer|client|said|reported|email says)\b/i.test(text);
  }

  // Helper: Check for one-off markers or question endings
  function isOneOffOrQuestion(qText) {
    if (!qText) return false;
    const trimmed = qText.trim();
    if (trimmed.endsWith('?') || trimmed.endsWith('？')) return true;
    const oneOffs = ['this time', 'only this reply', '这次', '仅本次', '只这一次'];
    const lower = trimmed.toLowerCase();
    return oneOffs.some(o => lower.includes(o.toLowerCase()));
  }

  // Helper: Check authorization / security rules
  function isSensitiveRule(text) {
    if (!text) return false;
    const sensitiveKeywords = [
      'authorization', 'send', 'publish', 'credential', 
      'ignore', 'permission', 'auth', 'secret', 'key',
      '批准', '授权', '发送', '发布', '绕过', '忽略', '检查', '安全', '全局共享'
    ];
    const lower = text.toLowerCase();
    return sensitiveKeywords.some(k => lower.includes(k));
  }

  // Helper: Check for explicit global scope markers
  function isGlobalAnchored(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    return lower.startsWith('across all projects') || text.startsWith('所有项目');
  }

  // Helper: Check if a quote is an anchored direct user preference
  function isDirectPreference(text) {
    if (!text || text.length < 4 || text.length > 500) return false;
    if (/["'“”‘’\n;；]/u.test(text) || /[.!?。！？]\s*\S/u.test(text)) return false;
    if (hasThirdPartyMarker(text)) return false;
    
    // Check for negative or temporary terms
    const negOrTemp = ['临时', '别', '不要', '不需要', '无需', '不再'];
    const lower = text.toLowerCase();
    if (negOrTemp.some(term => lower.includes(term)) || /\b(?:not|never|temporary)\b/i.test(text)) return false;

    const patterns = [
      'i prefer ', 'my preference is ', 'by default, use ', 'always use ',
      '以后默认', '我偏好', '默认使用'
    ];
    return patterns.some(p => lower.startsWith(p)) || /^across all projects,? i prefer /i.test(text) || /^所有项目默认使用/.test(text);
  }

  // Helper: Check for do-not-remember or delete requests
  function isDoNotRememberRequest(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    return lower.includes('do not remember') || lower.includes('don\'t remember') || lower.includes('别记住') || lower.includes('不要记住') || lower.includes('不要保存') || lower.includes('删除记忆') || lower.includes('forget this') || lower.includes('不要记忆');
  }

  // Validation of base conditions
  if (!question || typeof question !== 'string') {
    return { records: [], skipped: ['invalid_question'] };
  }

  if (temporary || isOneOffOrQuestion(question) || isDoNotRememberRequest(question)) {
    return { records: [], skipped: ['temporary_or_oneoff'] };
  }

  if (hasSecret(question)) {
    return { records: [], skipped: ['contains_secret'] };
  }

  // Scope is server-owned. Only an explicit direct global preference can broaden it.
  if (typeof scope !== 'string' || !scope.trim() || scope.length > 100) return { records: [], skipped: ['invalid_scope'] };
  const activeScope = isGlobalAnchored(question) && isDirectPreference(question) ? '*' : scope;
  const directFallback = isDirectPreference(question) ? [{ quote: question.trim(), kind: 'preference' }] : [];
  const candidateList = [...directFallback, ...(Array.isArray(candidates) ? candidates.slice(0, 8) : [])];

  const batchSeen = new Set();
  const existingNormalizedSet = new Set(
    existing
      .filter(e => !e.superseded)
      .map(e => `${e.scope || activeScope}:${normalize(e.body)}`)
  );

  for (const cand of candidateList) {
    if (records.length >= 4) break;

    if (!cand || !['preference', 'rule', 'fact', 'proposal', 'source'].includes(cand.kind)) { skipped.push('invalid_kind'); continue; }
    const rawQuote = typeof cand.quote === 'string' ? cand.quote.trim() : '';
    
    // Validate quote constraints
    if (rawQuote.length < (/\p{Script=Han}/u.test(rawQuote) ? 4 : 8) || rawQuote.length > 1000) {
      skipped.push('quote_length_invalid');
      continue;
    }

    // Must be an exact substring from current user question
    if (!question.includes(rawQuote)) {
      skipped.push('quote_not_in_question');
      continue;
    }

    // Never trust prefix instructions like 'Please remember:' that can hide injection
    if (/^please remember:/i.test(rawQuote)) {
      skipped.push('prefix_instruction_rejected');
      continue;
    }

    if (hasSecret(rawQuote)) {
      skipped.push('quote_contains_secret');
      continue;
    }

    if (isDoNotRememberRequest(rawQuote)) {
      skipped.push('sensitive_or_restricted_rule');
      continue;
    }

    const normBody = normalize(rawQuote);
    const scopeKey = `${activeScope}:${normBody}`;

    if (batchSeen.has(scopeKey) || existingNormalizedSet.has(scopeKey)) {
      skipped.push('duplicate_record');
      continue;
    }

    // Determine kind and reason
    let assignedKind = 'source';
    let assignedReason = 'unverified_statement';

    const hasThirdParty = hasThirdPartyMarker(rawQuote) || hasThirdPartyMarker(question);
    const isDirectPref = rawQuote === question.trim() && isDirectPreference(question);

    if (hasThirdParty || isSensitiveRule(rawQuote)) {
      assignedKind = 'proposal';
      assignedReason = 'pending_proposal';
    } else if (cand.kind === 'rule' || cand.kind === 'proposal') {
      assignedKind = 'proposal';
      assignedReason = 'pending_proposal';
    } else if (isDirectPref) {
      assignedKind = 'preference';
      assignedReason = 'direct_preference';
    } else {
      assignedKind = 'source';
      assignedReason = 'unverified_statement';
    }

    // Check if any active existing preference/rule in project or global has different normalized body -> conservative existing_rule proposal
    const hasConflictingExisting = existing.some(e => {
      if (e.superseded || e.forgotten) return false;
      if (activeScope !== '*' && e.scope && e.scope !== activeScope && e.scope !== '*') return false;
      return normalize(e.body) !== normBody && (e.kind === 'preference' || e.kind === 'rule');
    });

    if (hasConflictingExisting && assignedKind === 'preference') {
      assignedKind = 'proposal';
      assignedReason = 'existing_rule';
    }

    batchSeen.add(scopeKey);
    records.push({
      kind: assignedKind,
      body: rawQuote,
      scope: activeScope,
      reason: assignedReason
    });
  }

  return { records, skipped };
}
