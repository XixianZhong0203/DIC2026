import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { initializeAutomaticMemory, automaticMemoryState, saveAutomaticMemory } from './automatic-store.mjs';
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE memory(id INTEGER PRIMARY KEY,kind TEXT,scope TEXT,body TEXT,source TEXT,replaces INTEGER,message_id INTEGER,applies_to TEXT,origin_scope TEXT);
    CREATE TABLE memory_decisions(id INTEGER PRIMARY KEY,record INTEGER,detail TEXT,time TEXT);`);
  initializeAutomaticMemory(db);
  return db;
}
const save = (db, question, extra = {}) => saveAutomaticMemory(db, { question, scope: 'Alpha', conversationId: 1, messageId: 10, ...extra });

test('automatic notes bind scope and source, deduplicate, and remain retrievable in new chats', () => {
  const db = fixture();
  const first = save(db, 'I prefer English.');
  assert.equal(first.status, 'saved');
  const memory = db.prepare('SELECT * FROM memory').get();
  assert.equal(memory.kind, 'preference'); assert.equal(memory.scope, 'Alpha');
  assert.equal(memory.message_id, 10); assert.equal(memory.origin_scope, 'Alpha');
  assert.match(memory.source, /Automatically saved user statement/);
  assert.equal(save(db, 'I prefer English.', { conversationId: 2, messageId: 12 }).status, 'none');
  const data = automaticMemoryState(db); assert.equal(data.records.length, 1);
  assert.equal(data.records[0].conversation_id, 1);
  assert.equal(JSON.parse(db.prepare('SELECT detail FROM memory_decisions').get().detail).action, 'auto_save');
  db.close();
});

test('disabled and temporary saves do not write records; tombstones suppress recreation', () => {
  const db = fixture();
  assert.equal(save(db, 'I prefer English.', { temporary: true }).status, 'temporary');
  db.prepare("INSERT INTO memory_settings(key,value) VALUES ('automatic','off')").run();
  assert.equal(save(db, 'I prefer English.').status, 'disabled');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory').get().n, 0);
  db.prepare("UPDATE memory_settings SET value='on'").run();
  save(db, 'I prefer English.');
  db.prepare('UPDATE memory SET forgotten = 1').run();
  assert.equal(save(db, 'I prefer English.', { conversationId: 2, messageId: 12 }).status, 'none');
  assert.equal(automaticMemoryState(db).records[0].forgotten, 1);
  db.close();
});

test('conflicting memory is pending and never replaces an effective rule', () => {
  const db = fixture(); save(db, 'I prefer English.');
  const result = save(db, 'I prefer Chinese.', { messageId: 12 });
  assert.equal(result.records[0].kind, 'proposal');
  assert.equal(result.records[0].reason, 'existing_rule');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory WHERE replaces IS NOT NULL').get().n, 0);
  assert.equal(db.prepare("SELECT body FROM memory WHERE kind='preference'").get().body, 'I prefer English.');
  db.close();
});

test('legacy chat-linked notes acquire role provenance and existing derived records retain it', () => {
  const db = fixture();
  db.exec('CREATE TABLE messages(id INTEGER PRIMARY KEY,role TEXT)');
  db.prepare('INSERT INTO messages(id,role) VALUES (?,?)').run(12, 'assistant');
  const old = Number(db.prepare('INSERT INTO memory(kind,scope,body,source,message_id) VALUES (?,?,?,?,?)')
    .run('source', 'Alpha', 'The contract is signed.', 'Saved AI reply', 12).lastInsertRowid);
  const derived = Number(db.prepare('INSERT INTO memory(kind,scope,body,source,replaces) VALUES (?,?,?,?,?)')
    .run('fact', 'Alpha', 'The contract is signed.', 'Renamed note', old).lastInsertRowid);
  initializeAutomaticMemory(db);
  const records = db.prepare('SELECT * FROM memory ORDER BY id').all();
  assert.equal(records[0].evidence_origin, 'assistant_report');
  assert.equal(records.find(r => r.id === derived).provenance_root, old);
  assert.equal(records.find(r => r.id === derived).evidence_origin, 'assistant_report');
  db.close();
});
