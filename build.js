// Deploy-time precompile: turn the in-browser Babel + JSX into plain JS so the
// 500KB+ @babel/standalone runtime and the per-load JSX compile never ship to users.
// Runs on Vercel (buildCommand). Edits index.html IN PLACE, then Vercel serves it.
// Marina keeps editing the source index.html (with <script type="text/babel">) and
// pushing exactly as before; this step transforms it at deploy time only.
//
// 20 nov 2026: ademas el JS compilado ya NO se pega adentro del HTML, se escribe en
// /app.<hash>.js y el HTML queda con un <script src>. El motivo es el Fast Origin
// Transfer del plan: /b/<slug> y /board/<slug> NO son estaticos, los sirve una
// funcion (ver el rewrite en vercel.json), y cada respuesta de una funcion se cobra
// como trafico CDN<->Compute. Medido el 19 nov: de los 805 KB crudos de esa pagina,
// 784 KB eran este bloque inline, o sea 174 KB gzipped por pedido. Con el bundle
// afuera la funcion manda ~5 KB y el navegador baja el JS del CDN, que no cuenta
// para esa metrica.
//
// Para una persona ademas es mas rapido: el HTML pinta sin esperar los 784 KB, y el
// archivo queda cacheado en el navegador, asi que la segunda visita no lo baja. El
// nombre lleva el hash del contenido, asi que un deploy nuevo invalida solo y nunca
// se sirve una version vieja.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { transformSync } from '@babel/core';
import presetReact from '@babel/preset-react';

// RB2B visitor ID (public script ID, her account, 30 Dec 2026). Env var RB2B_ID overrides it.
writeFileSync('rb2b-gate.js', readFileSync('rb2b-gate.js', 'utf8').replace("'__RB2B_ID__'", JSON.stringify((process.env.RB2B_ID || 'E63P0HY3P7OW').trim()).replace(/"/g, "'")));

const FILE = 'index.html';
let html = readFileSync(FILE, 'utf8');

const START = '<script type="text/babel">';
const start = html.indexOf(START);
if (start === -1) {
  console.log('[build] No text/babel block found (already compiled?). Nothing to do.');
  process.exit(0);
}
const codeStart = start + START.length;
const codeEnd = html.indexOf('</script>', codeStart);
if (codeEnd === -1) {
  console.error('[build] Unterminated text/babel script.');
  process.exit(1);
}

const jsx = html.slice(codeStart, codeEnd);
console.log('[build] JSX source bytes:', jsx.length);

let compiled;
try {
  const res = transformSync(jsx, {
    filename: 'app.jsx',
    babelrc: false,
    configFile: false,
    compact: false,
    comments: false, // also drops the code comments -> smaller payload
    presets: [[presetReact, { runtime: 'classic' }]],
  });
  compiled = res.code;
} catch (e) {
  console.error('[build] Babel compile failed:', e.message);
  process.exit(1);
}
if (!compiled || !compiled.trim()) {
  console.error('[build] Empty compile output; aborting.');
  process.exit(1);
}

// El JS compilado va a su propio archivo, con el hash del contenido en el nombre.
const hash = createHash('sha256').update(compiled).digest('hex').slice(0, 12);
const ASSET = `app.${hash}.js`;
writeFileSync(ASSET, compiled, 'utf8');
console.log('[build] Bundle escrito en', ASSET, '-', compiled.length, 'bytes');

// El <script> queda sin defer ni async a proposito: un <script src> normal se
// ejecuta en el mismo punto del parseo que el inline que reemplaza, asi que
// cualquier script que venga despues en el HTML sigue corriendo despues que este.
// Con defer eso se rompe.
let out = html.slice(0, start) + `<script src="/${ASSET}"></script>` + html.slice(codeEnd + '</script>'.length);

// Drop the @babel/standalone CDN tag (any host) - no longer needed.
out = out.replace(/[ \t]*<script[^>]*@babel\/standalone[^>]*><\/script>\n?/g, '');

// Red de seguridad: si por lo que sea el HTML quedara sin la etiqueta del bundle,
// se cae el build en vez de publicar una pagina que no arranca para nadie.
if (out.indexOf(`<script src="/${ASSET}"></script>`) === -1) {
  console.error('[build] El HTML quedo sin la etiqueta del bundle; abortando.');
  process.exit(1);
}
if (out.indexOf('<div id="root"></div>') === -1) {
  console.error('[build] El HTML quedo sin <div id="root"></div>, que es donde monta React y donde el OG inyecta el texto del crawler; abortando.');
  process.exit(1);
}

// Marca corta de invitaciones (Marina, 6 dic 2026): las notas de invitacion de LinkedIn tienen pocos
// caracteres y "?utm_source=li-dm&utm_campaign=nombre-apellido" se comia ~50. El link lleva "?i=<codigo>"
// (iniciales, tw / tw2) y, antes de que corra nada, la barra pasa a utm_source=li-invite&utm_campaign=<codigo>
// para que el beacon de visitas y el primer origen (ar_ft) lo anoten como siempre. El mapa codigo -> persona
// lo guarda el motor (~/outreach-engine/data/codigos-invite.json) y visitas.py lo traduce.
{
  const corta = '<script>(function(){try{var q=new URLSearchParams(location.search),i=q.get("i");if(i&&!q.get("utm_source")&&/^[a-z0-9-]{1,40}$/i.test(i)){q.delete("i");q.set("utm_source","li-invite");q.set("utm_campaign",i.toLowerCase());history.replaceState(null,"",location.pathname+"?"+q.toString()+(location.hash||""));}}catch(e){}})();</script>';
  if (out.indexOf('<head>') === -1) { console.error('[build] sin <head>: no pude poner la marca corta ?i='); process.exit(1); }
  out = out.replace('<head>', '<head>\n  ' + corta);
}

writeFileSync(FILE, out, 'utf8');

// /featured (Marina, adroast-1204-bio-link, 6 dic 2026): la home tal cual para el item Featured del perfil
// de LinkedIn. LinkedIn guarda el link que la pagina declara (canonical / og:url), no el que le pegas, y asi
// se perdia el ?utm. Esta copia declara su propia direccion, lleva noindex para no duplicar la home en
// Google, y antes de que corra nada cambia la barra a /?utm_source=li-featured para que el beacon de visitas
// y el primer origen (ar_ft) la anoten. Es un archivo estatico: no gasta procesamiento de Vercel.
try {
  let feat = out
    .replace('<link rel="canonical" href="https://www.adroast.in/">', '<link rel="canonical" href="https://www.adroast.in/featured">')
    .replace('<meta property="og:url" content="https://www.adroast.in/">', '<meta property="og:url" content="https://www.adroast.in/featured">');
  const marca = '<meta name="robots" content="noindex, follow">\n  <script>(function(){try{if(!/[?&]utm_source=/.test(location.search)){history.replaceState(null,"","/?utm_source=li-featured&utm_campaign=featured"+(location.hash||""));}}catch(e){}})();</script>';
  if (feat.indexOf('https://www.adroast.in/featured">') === -1 || feat.indexOf('<head>') === -1) throw new Error('no encontre canonical u og:url');
  feat = feat.replace('<head>', '<head>\n  ' + marca);
  writeFileSync('featured.html', feat, 'utf8');
  console.log('[build] featured.html escrito');
} catch (e) { console.error('[build] featured.html no se armo (la home sigue igual):', e.message); }

console.log('[build] Listo. HTML:', html.length, '->', out.length, 'bytes (', Math.round(100 - out.length / html.length * 100), '% menos ). Bundle aparte:', compiled.length);
