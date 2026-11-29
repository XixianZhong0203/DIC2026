/**
 * Checks if a record represents an unverified statement based strictly on server-provided fields.
 * @param {Object} [record]
 * @returns {boolean}
 */
export function isUnverifiedStatement(record) {
  if (!record || typeof record !== 'object') return false;
  const status = record.evidence_status;
  const origin = record.evidence_origin;
  const autoOrigin = record.automatic_origin;
  if (status === 'user_report' || status === 'assistant_report') return true;
  if (origin === 'user_report' || origin === 'assistant_report') return true;
  if (Boolean(autoOrigin)) return true;
  return false;
}

/**
 * Determines the saved statement origin preserving tainted parent origins.
 * @param {Object} [options]
 * @param {string|null} [options.messageRole=null]
 * @param {Object|null} [options.parent=null]
 * @returns {null|'user_report'|'assistant_report'}
 */
export function savedStatementOrigin({ messageRole = null, parent = null } = {}) {
  if (parent && typeof parent === 'object') {
    const pStatus = parent.evidence_status;
    const pOrigin = parent.evidence_origin;
    if (pStatus === 'assistant_report' || pOrigin === 'assistant_report') return 'assistant_report';
    if (pStatus === 'user_report' || pOrigin === 'user_report') return 'user_report';
    if (Boolean(parent.automatic_origin)) return 'user_report';
  }
  if (messageRole === 'assistant') return 'assistant_report';
  if (messageRole === 'user') return 'user_report';
  return null;
}
