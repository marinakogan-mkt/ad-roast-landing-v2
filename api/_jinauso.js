// Cuanto gasta Jina en produccion (pedido de Costos, 6 dic 2026). Jina cobra por tokens de salida y
// el endpoint de saldo da 404 desde el 4 dic, asi que se anota el header `x-usage-tokens` de cada
// respuesta de r.jina.ai. No se guarda ningun cuerpo ni url: solo contadores por dia.
//   hash `jina:day:YYYY-MM-DD` (90 dias), campos `<fn>|<tipo>|<key|anon>|<n|tok|err>`
//     fn    adlibrary | icp | roast | vframes
//     tipo  busqueda (ad library search) | detalle (pagina de detalle de un ad) | landing (sitio o LP)
//     n     respuestas 200; tok suma de x-usage-tokens; err respuestas no 200 (no cobran)
// Se lee en /api/roast-view?action=visits&format=json, campo `jina` (solo admin).
// Underscore => no es su propia funcion de Vercel (tope de 12 en Hobby). Nunca tira error.
import { Redis } from '@upstash/redis';

let _r = null;
function rds() {
  if (_r) return _r;
  if (!process.env.UPSTASH_REDIS_REST_URL || !process.env.UPSTASH_REDIS_REST_TOKEN) return null;
  _r = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });
  return _r;
}

export async function anotarJina(resp, fn, tipo, keyed) {
  try {
    const redis = rds();
    if (!redis || !resp) return;
    const k = 'jina:day:' + new Date().toISOString().slice(0, 10);
    const base = String(fn) + '|' + String(tipo) + '|' + (keyed ? 'key' : 'anon') + '|';
    const p = redis.pipeline();
    if (resp.ok) {
      const tok = parseInt((resp.headers && resp.headers.get && resp.headers.get('x-usage-tokens')) || '0', 10) || 0;
      p.hincrby(k, base + 'n', 1);
      if (tok > 0) p.hincrby(k, base + 'tok', tok);
    } else if (resp.status === 422) {
      // 422 = la pagina no tiene lo que pide el selector (LinkedIn sin ads, 7 dic 2026): no se cobra y no es error.
      p.hincrby(k, base + 'vacio', 1);
    } else {
      p.hincrby(k, base + 'err', 1);
    }
    p.expire(k, 60 * 60 * 24 * 90);
    await p.exec();
  } catch (e) {}
}

/* Ultimos `dias` dias, uno por fila: { d, filas: [{fn,tipo,key,n,tok,err}], tok } */
export async function leerJina(redis, dias = 30) {
  try {
    const days = Array.from({ length: dias }, (_, i) => new Date(Date.now() - i * 864e5).toISOString().slice(0, 10));
    const pl = redis.pipeline();
    days.forEach(d => pl.hgetall('jina:day:' + d));
    const got = await pl.exec();
    return days.map((d, i) => {
      const h = got[i] || {};
      const by = {};
      for (const f of Object.keys(h)) {
        const [fn, tipo, key, m] = f.split('|');
        const id = fn + '|' + tipo + '|' + key;
        by[id] = by[id] || { fn, tipo, key, n: 0, tok: 0, err: 0 };
        by[id][m] = Number(h[f]) || 0;
      }
      const filas = Object.values(by);
      return { d, filas, tok: filas.reduce((s, x) => s + x.tok, 0) };
    }).filter(x => x.filas.length);
  } catch (e) { return []; }
}
