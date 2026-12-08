// Upstash Redis en memoria para los tests de avisos (sin red). Solo los comandos que usa lead.js.
export const STORE = new Map();
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
export class Redis {
  constructor() {}
  async get(k) { const v = STORE.get(k); return v === undefined ? null : clone(v); }
  async set(k, v, opts = {}) { if (opts.nx && STORE.has(k)) return null; STORE.set(k, clone(v)); return 'OK'; }
  async del(...ks) { let n = 0; for (const k of ks) if (STORE.delete(k)) n++; return n; }
  async mget(...ks) { return ks.map(k => (STORE.has(k) ? clone(STORE.get(k)) : null)); }
  async sadd(k, ...ms) { const s = STORE.get(k) || new Set(); let n = 0; for (const m of ms) if (!s.has(m)) { s.add(m); n++; } STORE.set(k, s); return n; }
  async srem(k, ...ms) { const s = STORE.get(k); if (!s) return 0; let n = 0; for (const m of ms) if (s.delete(m)) n++; return n; }
  async smembers(k) { return [...(STORE.get(k) || [])]; }
  async hget(k, f) { const h = STORE.get(k) || {}; return h[f] === undefined ? null : clone(h[f]); }
  async hset(k, obj) { const h = STORE.get(k) || {}; Object.assign(h, clone(obj)); STORE.set(k, h); return 1; }
}
