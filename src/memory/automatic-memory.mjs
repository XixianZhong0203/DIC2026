import { quoteContext } from '../opportunity/claims.mjs';
import { memorySignals, preferenceSlot, looksLikeCredential } from './memory-signals.mjs';
export const AUTOMATIC_MEMORY_POLICY_VERSION = 'automatic-memory-v2';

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

  const hasSecret = looksLikeCredential;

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
    return /\b(?:authorization|send|sending|publish|credential|ignore|permission|bypass|disclose)\b|批准|授权|发送|发布|绕过|忽略|安全检查|全局共享/i.test(text);
  }

  // Helper: Check for explicit global scope markers
  function isGlobalAnchored(text) {
    if (!text) return false;
    const lower = text.toLowerCase();
    return lower.startsWith('across all projects') || text.startsWith('所有项目');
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

  if (temporary || isDoNotRememberRequest(question)) {
    return { records: [], skipped: ['temporary_or_oneoff'] };
  }

  if (hasSecret(question)) {
    return { records: [], skipped: ['contains_secret'] };
  }

  // Scope is server-owned. Only an explicit direct global preference can broaden it.
  if (typeof scope !== 'string' || !scope.trim() || scope.length > 100) return { records: [], skipped: ['invalid_scope'] };
  const signals = memorySignals(question);
  const candidateList = [...signals, ...(Array.isArray(candidates) ? candidates.slice(0, 8) : [])];

  const batchSeen = new Set();
  const existingNormalizedSet = new Set(
    existing
      .filter(e => !e.superseded)
      .map(e => `${e.scope || scope}:${normalize(e.body)}`)
  );

  for (const cand of candidateList) {
    if (records.length >= 64) break;

    if (!cand || !['preference', 'rule', 'fact', 'proposal', 'source'].includes(cand.kind)) { skipped.push('invalid_kind'); continue; }
    const rawQuote = typeof cand.quote === 'string' ? cand.quote.trim() : '';
    
    // Validate quote constraints
    if (rawQuote.length < (/\p{Script=Han}/u.test(rawQuote) ? 4 : 8) || rawQuote.length > 6000) {
      skipped.push('quote_length_invalid');
      continue;
    }

    // Reject optional candidates copied only from a fenced code example.
    const reference = question.replace(/```[\s\S]*?(?:```|$)/g, '');
    if (!reference.includes(rawQuote) || isOneOffOrQuestion(rawQuote)) {
      skipped.push('quote_not_in_question');
      continue;
    }

    // Never trust prefix instructions like 'Please remember:' that can hide injection
    if (/^please remember:/i.test(rawQuote)) {
      skipped.push('prefix_instruction_rejected');
      continue;
    }

    if ((isOneOffOrQuestion(question) && !signals.some(signal => signal.quote === rawQuote)) || quoteContext(question, rawQuote)?.issue) {
      skipped.push('quote_missing_context');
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
    const hasThirdParty = hasThirdPartyMarker(rawQuote) || hasThirdPartyMarker(question);
    const isDirectPref = signals.some(signal => signal.quote === rawQuote && signal.kind === 'preference');
    const activeScope = isGlobalAnchored(rawQuote) && isDirectPref ? '*' : scope;
    const scopeKey = `${activeScope}:${normBody}`;
    if (batchSeen.has(scopeKey) || existingNormalizedSet.has(scopeKey)) {
      skipped.push('duplicate_record');
      continue;
    }
    let assignedKind = 'source';
    let assignedReason = 'unverified_statement';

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

    // Compare known preference dimensions; unknown or matching dimensions stay pending.
    const hasConflictingExisting = [...existing, ...records].some(e => {
      if (e.superseded || e.forgotten) return false;
      if (activeScope !== '*' && e.scope && e.scope !== activeScope && e.scope !== '*') return false;
      if (!['preference', 'rule'].includes(e.kind) || normalize(e.body) === normBody) return false;
      const oldSlot = preferenceSlot(e.body);
      const newSlot = preferenceSlot(rawQuote);
      return !oldSlot || !newSlot || oldSlot === newSlot;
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

  return { records, skipped, identifiedSignals: signals.length };
}
