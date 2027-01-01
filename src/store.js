'use strict';
// Persistence: Firestore in production (Cloud Run), local JSON files for development.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CHUNK = 700 * 1024; // keep well under the 1 MiB document limit

class FirestoreStore {
  constructor(cfg) {
    const { initializeApp, getApps } = require('firebase-admin/app');
    const { getFirestore } = require('firebase-admin/firestore');
    const { getAuth } = require('firebase-admin/auth');
    const app = getApps()[0] || initializeApp({ projectId: cfg.projectId });
    this.db = getFirestore(app, cfg.firestoreDatabaseId);
    this.auth = getAuth(app);
    this.kind = 'firestore';
  }
  async verifyToken(token) { return this.auth.verifyIdToken(token); }

  async loadWorld() {
    const meta = await this.db.collection('worldState').doc('main').get();
    if (!meta.exists) return null;
    const m = meta.data();
    const parts = [];
    for (let i = 0; i < m.chunks; i++) {
      const d = await this.db.collection('worldChunks').doc(`main_${i}`).get();
      if (!d.exists) throw new Error('missing world chunk ' + i);
      parts.push(Buffer.from(d.data().data));
    }
    return JSON.parse(zlib.gunzipSync(Buffer.concat(parts)).toString('utf8'));
  }
  async saveWorld(state) {
    const buf = zlib.gzipSync(Buffer.from(JSON.stringify(state), 'utf8'));
    const n = Math.ceil(buf.length / CHUNK);
    const batch = this.db.batch();
    for (let i = 0; i < n; i++) batch.set(this.db.collection('worldChunks').doc(`main_${i}`), { data: buf.subarray(i * CHUNK, (i + 1) * CHUNK) });
    batch.set(this.db.collection('worldState').doc('main'), { chunks: n, bytes: buf.length, savedAt: Date.now(), version: state.version, worldgen: state.worldgen, seed: state.seed });
    await batch.commit();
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
    this.dir = dir; this.kind = 'local';
    fs.mkdirSync(path.join(dir, 'players'), { recursive: true });
  }
  async verifyToken(token) {
    // Development only: "dev:<uid>" tokens. Real Google tokens require the production store.
    if (typeof token === 'string' && token.startsWith('dev:')) return { uid: token.slice(4).replace(/[^\w-]/g, '').slice(0, 40) || 'dev' };
    throw new Error('invalid token');
  }
  f(...p) { return path.join(this.dir, ...p); }
  readJSON(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
  writeJSON(file, obj) { const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, file); }
  async loadWorld() {
    try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(this.f('world.json.gz'))).toString('utf8')); } catch { return null; }
  }
  async saveWorld(state) {
    const buf = zlib.gzipSync(Buffer.from(JSON.stringify(state), 'utf8'));
    fs.writeFileSync(this.f('world.json.gz.tmp'), buf); fs.renameSync(this.f('world.json.gz.tmp'), this.f('world.json.gz'));
    return buf.length;
  }
  async loadPlayer(uid) { return this.readJSON(this.f('players', uid + '.json')); }
  async savePlayer(uid, obj) { this.writeJSON(this.f('players', uid + '.json'), obj); }
  async claimName(name, uid) {
    const file = this.f('names.json'); const m = this.readJSON(file) || {};
    if (m[name] && m[name] !== uid) return false;
    m[name] = uid; this.writeJSON(file, m); return true;
  }
  async getConfig() { return this.readJSON(this.f('config.json')); }
}

module.exports = { FirestoreStore, LocalStore };
