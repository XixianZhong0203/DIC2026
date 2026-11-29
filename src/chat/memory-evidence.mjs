import { isUnverifiedStatement } from '../memory/statement-origin.mjs';
import { coverageScan } from '../opportunity/coverage.mjs';
export const MEMORY_EVIDENCE_POLICY_VERSION = 'memory-evidence-v1';

export function applyMemoryEvidencePolicy(check, records, { language = 'en', answer = '', contextRecordIds = [] } = {}) {
  if (!check || typeof check !== 'object' || !Array.isArray(check.claims)) return check;
  const dbMap = new Map(Array.isArray(records) ? records.map(r => [String(r?.id), r]) : []);
  let staleClaims = 0, independentEvidenceClaims = 0;
  const newClaims = check.claims.map(claim => {
    if (!claim || typeof claim !== 'object' || !Array.isArray(claim.items)) return claim;
    let mutated = false;
    let evidenceChanged = claim.evidenceChanged;
    let originalStatus = claim.originalStatus ?? claim.status;
    let newStatus = claim.status;
    let independentEvidenceRequired = claim.independentEvidenceRequired;
    const failedChecks = Array.isArray(claim.failedChecks) ? [...claim.failedChecks] : [];
    const items = claim.items.map(item => {
      if (!item || item.valid !== true || typeof item.quote !== 'string' || !item.quote.trim() || item.source?.id == null || typeof item.source.text !== 'string') return item;
      const rec = dbMap.get(String(item.source.id));
      const savedText = item.source.text;
      const isStale = !rec || rec.superseded || (savedText !== undefined && rec.body !== savedText) || (item.source.kind && rec.kind && item.source.kind !== rec.kind);
      if (isStale) {
        mutated = true;
        evidenceChanged = true;
        if (newStatus !== 'incomplete') {
          newStatus = 'incomplete';
        }
        if (!failedChecks.some(f => f && f.reason === 'memory_evidence_changed' && f.evidenceId === item.source.id)) {
          failedChecks.push({ reason: 'memory_evidence_changed', evidenceId: item.source.id });
        }
      }
      return item;
    });

    const currentFreshnessApplied = mutated || newStatus === 'incomplete';
    const validItems = items.filter(i => i?.valid === true && i.stance === 'supports' && typeof i.quote === 'string' && i.quote.trim() && i.source?.id != null && i.source?.text?.includes(i.quote));
    const hasValidSupport = validItems.length > 0;

    if (!currentFreshnessApplied && (newStatus === 'supported' || claim.status === 'supported') && hasValidSupport) {
      const allUserReport = validItems.every(i => {
        const rec = dbMap.get(String(i.source.id));
        const oldEvStatus = i.source.evidenceStatus;
        const recEvStatus = rec?.evidence_status;
        return isUnverifiedStatement(rec) || (!recEvStatus && ['user_report', 'assistant_report'].includes(oldEvStatus));
      });
      if (allUserReport) {
        mutated = true;
        independentEvidenceRequired = true;
        newStatus = 'unknown';
        independentEvidenceClaims++;
        if (!failedChecks.some(f => f && f.reason === 'memory_self_report')) {
          const firstQuote = (validItems[0].quote || '').slice(0, 300);
          const detail = language === 'zh-CN'
            ? `此主张的独立来源缺失。已保存的陈述提到：${firstQuote}；独立证实仍然缺失。`
            : `Independent source for this claim is missing. The saved statement reports: ${firstQuote}; independent confirmation is still missing.`;
          failedChecks.push({ reason: 'memory_self_report', detail });
        }
      }
    }
    if (evidenceChanged) staleClaims++;
    if (independentEvidenceRequired && !mutated) independentEvidenceClaims++;
    if (!mutated) return claim;
    const extra = independentEvidenceRequired && !evidenceChanged ? {
      missing: language === 'zh-CN' ? '缺少支持这条声明的独立来源。' : 'Independent evidence for this claim is missing.',
      rewrite: language === 'zh-CN' ? '已保存的陈述提到：' + (validItems[0]?.quote ?? '').slice(0, 300) + '；仍待独立核实。'
        : 'The saved statement reports: ' + (validItems[0]?.quote ?? '').slice(0, 300) + '; independent confirmation is still missing.'
    } : {};
    return { ...claim, ...extra, status: newStatus, originalStatus, evidenceChanged, independentEvidenceRequired, failedChecks, items };
  });
  const memorySourceIds = Array.isArray(check.memorySourceIds) ? check.memorySourceIds : contextRecordIds.filter(id => {
    const record = dbMap.get(String(id));
    return isUnverifiedStatement(record);
  }).map(String);
  // A model that omits extraction cannot silently clear memory-based completed facts or promises.
  if (!check.error && typeof answer === 'string' && memorySourceIds.length > 0) {
    const scan = coverageScan(answer, newClaims.map(c => c?.text).filter(Boolean));
    const ids = new Set(newClaims.map(c => c?.id));
    for (const entry of scan.missed.slice(0, 8)) {
      if (!entry.categories.some(c => ['fact', 'commitment', 'date', 'conditional'].includes(c))) continue;
      if (!/\b(?:contract|customer|client|signed|signing|deliver\w*|payment|invoice|price|quote|budget)\b|合同|客户|签约|签署|交付|付款|报价|预算/i.test(entry.text)) continue;
      let id = 'memory-unchecked-' + newClaims.length;
      while (ids.has(id)) id += '-next';
      ids.add(id);
      newClaims.push({ id, dimension: '关键声明', text: entry.text, status: 'incomplete', items: [],
        failedChecks: [{ reason: 'memory_claim_unchecked' }],
        missing: language === 'zh-CN' ? '这条记忆相关断言未进入模型核查，不能视为已确认。' : 'This memory-related assertion was not checked and cannot be treated as confirmed.' });
    }
  }
  const uncheckedClaims = newClaims.filter(c => c?.failedChecks?.some(f => f.reason === 'memory_claim_unchecked')).length;
  return { ...check, memorySourceIds, memoryEvidencePolicy: MEMORY_EVIDENCE_POLICY_VERSION, claims: newClaims, freshness: { staleClaims, independentEvidenceClaims, uncheckedClaims } };
}
