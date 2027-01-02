'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { LocalStore } = require('../src/store');

test('a failed write reports its error once, releases its lock and permits subsequent saves', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'realm-store-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new LocalStore(dir);
  const file = path.join(dir, 'missing', 'player.json');
  await assert.rejects(store.writeJSON(file, { turn: 1 }), { code: 'ENOENT' });
  // Give an accidentally rejected queue tail time to surface before the next write.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(store._queues.size, 0);
  await fs.mkdir(path.dirname(file));
  await Promise.all([store.writeJSON(file, { turn: 2 }), store.writeJSON(file, { turn: 3 })]);
  assert.deepEqual(await store.readJSON(file), { turn: 3 });
  assert.equal(store._queues.size, 0);
});
