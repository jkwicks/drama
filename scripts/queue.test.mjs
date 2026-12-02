import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import Database from 'better-sqlite3';

const exports = {};
vm.runInNewContext(ts.transpileModule(readFileSync('src/lib/queue.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, { exports });

test('Moving titles to zero preserves relative order, excludes other statuses and removed titles, and rolls back failures', async () => {
  const db = new Database(':memory:');
  try {
    db.exec(`CREATE TABLE Drama (id TEXT PRIMARY KEY, title TEXT, status TEXT, removedAt TEXT, sortOrder INTEGER);
      INSERT INTO Drama VALUES ('a','Alpha','PLAN_TO_WATCH',NULL,0), ('b','Beta','PLAN_TO_WATCH',NULL,0),
      ('c','Charlie','PLAN_TO_WATCH',NULL,5), ('done','Done','COMPLETED',NULL,0),
      ('removed','Removed','PLAN_TO_WATCH','2026-10-06',0);`);
    // Map the helper's Prisma operations to real SQLite writes.
    const tx = { drama: { async updateMany({ where, data }) {
      const exclude = typeof where.id === 'object';
      const value = exclude ? where.id.not : where.id;
      const assignment = typeof data.sortOrder === 'object' ? 'sortOrder + ?' : '?';
      const amount = typeof data.sortOrder === 'object' ? data.sortOrder.increment : data.sortOrder;
      return { count: db.prepare(`UPDATE Drama SET sortOrder = ${assignment} WHERE status = ? AND removedAt IS NULL AND id ${exclude ? '!=' : '='} ?`).run(amount, where.status, value).changes };
    } } };
    async function move(id, fail = false) {
      db.exec('BEGIN');
      try {
        await exports.moveToTopOfQueue(tx, id);
        if (fail) throw new Error('Simulated failure');
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
    const queue = () => db.prepare("SELECT id FROM Drama WHERE status = 'PLAN_TO_WATCH' AND removedAt IS NULL ORDER BY sortOrder, title").all().map(row => row.id);
    await move('c');
    assert.deepEqual(queue(), ['c', 'a', 'b']);
    assert.equal(db.prepare("SELECT sortOrder FROM Drama WHERE id = 'c'").get().sortOrder, 0);
    await move('b');
    assert.deepEqual(queue(), ['b', 'c', 'a']);
    await move('b');
    assert.deepEqual(queue(), ['b', 'c', 'a']);
    const before = db.prepare('SELECT * FROM Drama ORDER BY id').all();
    for (const id of ['done', 'removed', 'missing']) await assert.rejects(move(id));
    await assert.rejects(move('a', true));
    assert.deepEqual(db.prepare('SELECT * FROM Drama ORDER BY id').all(), before);
    assert.equal(before.find(row => row.id === 'done').sortOrder, 0);
    assert.equal(before.find(row => row.id === 'removed').sortOrder, 0);
  } finally { db.close(); }
});
