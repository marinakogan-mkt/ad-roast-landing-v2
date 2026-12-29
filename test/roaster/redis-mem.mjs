// The watch tests' in-memory Redis plus the list/expire commands api/roast.js and api/auth.js use.
import { Redis as Base, STORE } from '../watch/redis-mem.mjs';
export { STORE };
export const ctl = { down: false };
class Mem extends Base {
  async expire() { return 1; }
  async incr(k) { const n = Number(STORE.get(k) || 0) + 1; STORE.set(k, n); return n; }
  async lpush(k, v) { const l = STORE.get(k) || []; l.unshift(v); STORE.set(k, l); return l.length; }
  async ltrim() { return 'OK'; }
  async lrange(k) { return STORE.get(k) || []; }
  async hgetall(k) { return STORE.get(k) || null; }
}
export class Redis {
  constructor() {
    const mem = new Mem();
    return new Proxy(mem, { get: (o, p) => (typeof o[p] === 'function' ? async (...a) => { if (ctl.down) throw new Error('redis down'); return o[p](...a); } : (p === 'then' ? undefined : async () => null)) });
  }
}
