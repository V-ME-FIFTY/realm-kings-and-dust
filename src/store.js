'use strict';
// Persistence: Firestore in production (Cloud Run), local JSON files for development.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');

const gzipAsync = promisify(zlib.gzip);
const gunzipAsync = promisify(zlib.gunzip);

const CHUNK = 700 * 1024; // keep well under the 1 MiB document limit
const MAX_BATCH_OPS = 400; // stay below Firestore 500-op batch limit

class FirestoreStore {
  constructor(cfg) {
    const { initializeApp, getApps } = require('firebase-admin/app');
    const { getFirestore } = require('firebase-admin/firestore');
    const { getAuth } = require('firebase-admin/auth');
    const app = getApps()[0] || initializeApp({ projectId: cfg.projectId });
    this.db = getFirestore(app, cfg.firestoreDatabaseId);
    this.auth = getAuth(app);
    this.kind = 'firestore';
    this._lastChunks = null;
  }
  async verifyToken(token) { return this.auth.verifyIdToken(token); }

  async loadWorld() {
    const meta = await this.db.collection('worldState').doc('main').get();
    if (!meta.exists) {
      this._lastChunks = 0;
      return null;
    }
    const m = meta.data();
    this._lastChunks = m.chunks || 0;
    const parts = await Promise.all(
      Array.from({ length: this._lastChunks }, async (_, i) => {
        const d = await this.db.collection('worldChunks').doc(`main_${i}`).get();
        if (!d.exists) throw new Error('missing world chunk ' + i);
        return Buffer.from(d.data().data);
      }),
    );
    const raw = await gunzipAsync(Buffer.concat(parts));
    return JSON.parse(raw.toString('utf8'));
  }

  async saveWorld(state) {
    const buf = await gzipAsync(Buffer.from(JSON.stringify(state), 'utf8'));
    const n = Math.ceil(buf.length / CHUNK);

    let prevChunks = this._lastChunks;
    if (prevChunks == null) {
      const meta = await this.db.collection('worldState').doc('main').get();
      prevChunks = meta.exists ? (meta.data().chunks || 0) : 0;
    }

    const ops = [];
    for (let i = 0; i < n; i++) {
      ops.push((b) => b.set(this.db.collection('worldChunks').doc(`main_${i}`), {
        data: buf.subarray(i * CHUNK, (i + 1) * CHUNK),
      }));
    }
    ops.push((b) => b.set(this.db.collection('worldState').doc('main'), {
      chunks: n,
      bytes: buf.length,
      savedAt: Date.now(),
      version: state.version,
      worldgen: state.worldgen,
      seed: state.seed,
    }));
    for (let i = n; i < prevChunks; i++) {
      ops.push((b) => b.delete(this.db.collection('worldChunks').doc(`main_${i}`)));
    }

    for (let offset = 0; offset < ops.length; offset += MAX_BATCH_OPS) {
      const batch = this.db.batch();
      for (const op of ops.slice(offset, offset + MAX_BATCH_OPS)) op(batch);
      await batch.commit();
    }
    this._lastChunks = n;
    return buf.length;
  }

  async loadPlayer(uid) { const d = await this.db.collection('players').doc(uid).get(); return d.exists ? d.data() : null; }
  async savePlayer(uid, obj) { await this.db.collection('players').doc(uid).set(JSON.parse(JSON.stringify(obj))); }
  async claimName(name, uid) {
    const ref = this.db.collection('playerNames').doc(name);
    return this.db.runTransaction(async (tx) => {
      const d = await tx.get(ref);
      if (d.exists && d.data().uid !== uid) return false;
      tx.set(ref, { uid, at: Date.now() });
      return true;
    });
  }
  async getConfig() { const d = await this.db.collection('serverConfig').doc('ai').get(); return d.exists ? d.data() : null; }
}

class LocalStore {
  constructor(dir) {
    this.dir = dir;
    this.kind = 'local';
    this._queues = new Map();
    this._seq = 0;
    fs.mkdirSync(path.join(dir, 'players'), { recursive: true });
  }
  async verifyToken(token) {
    // Development only: "dev:<uid>" tokens. Real Google tokens require the production store.
    if (typeof token === 'string' && token.startsWith('dev:')) {
      return { uid: token.slice(4).replace(/[^\w-]/g, '').slice(0, 40) || 'dev' };
    }
    throw new Error('invalid token');
  }
  f(...p) { return path.join(this.dir, ...p); }

  _withLock(file, fn) {
    const prev = this._queues.get(file) || Promise.resolve();
    const run = prev.then(fn);
    const release = () => {
      if (this._queues.get(file) === tracked) this._queues.delete(file);
    };
    // The caller receives the write error. The queue tail itself must always resolve.
    const tracked = run.then(release, release);
    this._queues.set(file, tracked);
    return run;
  }

  async _readJSONUnlocked(file) {
    try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch { return null; }
  }

  async _atomicWriteUnlocked(file, data) {
    const tmp = `${file}.${process.pid}.${++this._seq}.tmp`;
    await fsp.writeFile(tmp, data);
    await fsp.rename(tmp, file);
  }

  async readJSON(file) {
    await this._queues.get(file);
    return this._readJSONUnlocked(file);
  }

  writeJSON(file, obj) {
    const payload = JSON.stringify(obj);
    return this._withLock(file, () => this._atomicWriteUnlocked(file, payload));
  }

  async loadWorld() {
    const file = this.f('world.json.gz');
    await this._queues.get(file);
    try {
      const gz = await fsp.readFile(file);
      const raw = await gunzipAsync(gz);
      return JSON.parse(raw.toString('utf8'));
    } catch {
      return null;
    }
  }

  async saveWorld(state) {
    const file = this.f('world.json.gz');
    const payload = JSON.stringify(state);
    return this._withLock(file, async () => {
      const buf = await gzipAsync(Buffer.from(payload, 'utf8'));
      await this._atomicWriteUnlocked(file, buf);
      return buf.length;
    });
  }

  async loadPlayer(uid) { return this.readJSON(this.f('players', uid + '.json')); }
  async savePlayer(uid, obj) { await this.writeJSON(this.f('players', uid + '.json'), obj); }
  async claimName(name, uid) {
    const file = this.f('names.json');
    return this._withLock(file, async () => {
      const m = (await this._readJSONUnlocked(file)) || {};
      if (m[name] && m[name] !== uid) return false;
      m[name] = uid;
      await this._atomicWriteUnlocked(file, JSON.stringify(m));
      return true;
    });
  }
  async getConfig() { return this.readJSON(this.f('config.json')); }
}

module.exports = { FirestoreStore, LocalStore };
