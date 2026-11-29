import { createHash } from 'node:crypto';
import { planAutomaticMemory, AUTOMATIC_MEMORY_POLICY_VERSION } from './automatic-memory.mjs';

export function initializeAutomaticMemory(db) {
  const columns = db.prepare('PRAGMA table_info(memory)').all();
  if (!columns.some(column => column.name === 'forgotten')) db.exec('ALTER TABLE memory ADD COLUMN forgotten INTEGER NOT NULL DEFAULT 0');
  if (!columns.some(column => column.name === 'provenance_root')) db.exec('ALTER TABLE memory ADD COLUMN provenance_root INTEGER');
  if (!columns.some(column => column.name === 'evidence_origin')) db.exec('ALTER TABLE memory ADD COLUMN evidence_origin TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS memory_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS automatic_memories (
      id INTEGER PRIMARY KEY, record_id INTEGER NOT NULL, conversation_id INTEGER NOT NULL,
      message_id INTEGER NOT NULL, reason TEXT NOT NULL, fingerprint TEXT NOT NULL UNIQUE, created TEXT NOT NULL
    );`);
  // Preserve origin across revisions; a new label cannot turn a self-report into independent evidence.
  db.exec('UPDATE memory SET provenance_root = id WHERE provenance_root IS NULL AND id IN (SELECT record_id FROM automatic_memories)');
  db.exec("UPDATE memory SET evidence_origin = 'user_report' WHERE evidence_origin IS NULL AND id IN (SELECT record_id FROM automatic_memories)");
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='messages'").get()) {
    db.exec(`UPDATE memory SET evidence_origin = (SELECT CASE role WHEN 'assistant' THEN 'assistant_report' WHEN 'user' THEN 'user_report' END
      FROM messages WHERE messages.id = memory.message_id)
      WHERE evidence_origin IS NULL AND message_id IN (SELECT id FROM messages WHERE role IN ('user','assistant'))`);
  }
  db.exec("UPDATE memory SET provenance_root = id WHERE provenance_root IS NULL AND evidence_origin IN ('user_report','assistant_report')");
  let changed;
  do {
    changed = db.prepare(`UPDATE memory SET provenance_root = (SELECT old.provenance_root FROM memory old WHERE old.id = memory.replaces)
      WHERE provenance_root IS NULL AND replaces IS NOT NULL
      AND EXISTS(SELECT 1 FROM memory old WHERE old.id = memory.replaces AND old.provenance_root IS NOT NULL)`).run().changes;
  } while (changed);
  db.exec(`UPDATE memory SET evidence_origin = (SELECT origin.evidence_origin FROM memory origin WHERE origin.id = memory.provenance_root)
    WHERE evidence_origin IS NULL AND provenance_root IS NOT NULL`);
}

export function automaticMemoryEnabled(db) {
  return db.prepare("SELECT value FROM memory_settings WHERE key = 'automatic'").get()?.value !== 'off';
}
export function automaticMemoryState(db) {
  return { enabled: automaticMemoryEnabled(db), records: db.prepare(`
    SELECT a.*, m.kind, m.scope, m.body, m.forgotten,
      EXISTS(SELECT 1 FROM memory n WHERE n.replaces = m.id AND n.forgotten = 0) AS superseded
    FROM automatic_memories a JOIN memory m ON m.id = a.record_id ORDER BY a.id DESC
  `).all() };
}

// Called inside the chat transaction: evidence, chat messages and saved notes commit together.
export function saveAutomaticMemory(db, { question, candidates, scope, temporary, conversationId, messageId }) {
  if (!automaticMemoryEnabled(db)) return { status: 'disabled', records: [] };
  if (temporary) return { status: 'temporary', records: [] };
  const existing = db.prepare(`SELECT m.*, EXISTS(SELECT 1 FROM memory n WHERE n.replaces = m.id AND n.forgotten = 0) AS superseded
    FROM memory m`).all();
  const plan = planAutomaticMemory({ question, candidates, existing, scope, temporary });
  const saved = [];
  for (const record of plan.records) {
    const fingerprint = createHash('sha256').update(JSON.stringify([record.scope,
      record.body.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase()])).digest('hex');
    // Tombstones retain this fingerprint, so a forgotten note is not silently recreated.
    if (db.prepare('SELECT 1 FROM automatic_memories WHERE fingerprint = ?').get(fingerprint)) continue;
    const source = `Automatically saved user statement · conversation #${conversationId} · message #${messageId}`;
    const result = db.prepare('INSERT INTO memory(kind,scope,body,source,message_id,applies_to,origin_scope) VALUES (?,?,?,?,?,?,?)')
      .run(record.kind, record.scope, record.body, source, messageId, record.scope, scope);
    const recordId = Number(result.lastInsertRowid);
    db.prepare('UPDATE memory SET provenance_root = ?, evidence_origin = ? WHERE id = ?').run(recordId, 'user_report', recordId);
    const time = new Date().toISOString();
    db.prepare('INSERT INTO automatic_memories(record_id,conversation_id,message_id,reason,fingerprint,created) VALUES (?,?,?,?,?,?)')
      .run(recordId, conversationId, messageId, record.reason, fingerprint, time);
    db.prepare('INSERT INTO memory_decisions(record,detail,time) VALUES (?,?,?)').run(recordId,
      JSON.stringify({ action: 'auto_save', scope: record.scope, candidates: [], reason: record.reason, messageId, policy: AUTOMATIC_MEMORY_POLICY_VERSION }), time);
    saved.push({ id: recordId, kind: record.kind, reason: record.reason, scope: record.scope });
  }
  return { status: saved.length ? 'saved' : 'none', policy: AUTOMATIC_MEMORY_POLICY_VERSION, records: saved };
}
