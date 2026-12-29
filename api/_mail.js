import crypto from 'node:crypto';
/* THE way AdRoast sends email. Marina's rule (29 Dec 2026): "whenever you add a link on any email ... the link
   shouldn't be visible but should be attached to a phrase. And then when you put Marina as a sign for the email, my
   LinkedIn should be on that Marina line". So: write links with link('phrase', url) and sign with SIGNATURE.
   Underscore file = not a Vercel function.

   The shared EmailJS template prints {{message}} HTML-escaped, so it can only show plain text. The real links need a
   second EmailJS template whose body is {{{message_html}}}, its id in the EMAILJS_HTML_TEMPLATE_ID env var. Keep that
   id on the server: with the public key, a known raw-HTML template would let anyone send formatted mail from Marina's
   address. While it is not set, or if that send fails, the plain version goes out ("phrase: url", "Marina"). */
const SERVICE_ID = 'service_ywioabe';
const TEXT_TEMPLATE_ID = 'template_gtqow85';
const PUBLIC_KEY = '964Wa83HevoEa5KnS';
export const NOTIFY_EMAIL = 'marina.kogan@adroast.in';
export const MARINA_LINKEDIN = 'https://www.linkedin.com/in/koganmarinamkt/';

// Links travel inside the text as marks with a per-process secret, so nothing a visitor types can become a link.
const K = crypto.randomBytes(9).toString('hex');
const MARK = new RegExp(`<${K}\\|([^|]*)\\|([^|]*)\\|([^>]*)>`, 'g');
const mark = (words, url, plain) => `<${K}|${encodeURIComponent(words)}|${encodeURIComponent(url)}|${encodeURIComponent(plain)}>`;
export const link = (words, url) => mark(words, url, `${words}: ${url}`);
export const SIGNATURE = mark('Marina', MARINA_LINKEDIN, 'Marina');

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const anchor = (words, url) => `<a href="${esc(url)}" style="color:#0a66c2;font-weight:600">${esc(words)}</a>`;
const wrap = (html) => '<div style="font-family:system-ui,-apple-system,Arial,sans-serif;font-size:15px;line-height:1.55;color:#111827">' + html.replace(/\r?\n/g, '<br>') + '</div>';

export const toPlain = (text) => String(text).replace(MARK, (m, w, u, p) => decodeURIComponent(p));
export function toHtml(text) {
  let out = '', at = 0;
  for (const m of String(text).matchAll(MARK)) {
    out += esc(text.slice(at, m.index)) + anchor(decodeURIComponent(m[1]), decodeURIComponent(m[2]));
    at = m.index + m[0].length;
  }
  return wrap(out + esc(String(text).slice(at)));
}

/* Alerts to Marina carry whatever a visitor typed, so the phrase always names where the link goes. */
function phraseFor(url) {
  let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  if (h === 'adroast.in' && /\/report\//.test(url)) return 'Open the report';
  if (/(^|\.)linkedin\.com$/.test(h) && /linkedin\.com\/in\//.test(url)) return 'Open the LinkedIn profile';
  return `Open the page on ${h}`;
}
export function alertHtml(message) {
  let out = '', at = 0; const s = String(message);
  for (const m of s.matchAll(/https?:\/\/[^\s<>"']+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, ''), words = phraseFor(url);
    if (!words) continue;
    out += esc(s.slice(at, m.index)) + anchor(words, url);
    at = m.index + url.length;
  }
  return wrap(out + esc(s.slice(at)));
}

async function post(templateId, params) {
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const body = { service_id: SERVICE_ID, template_id: templateId, user_id: PUBLIC_KEY, template_params: params };
    // EmailJS blocks server-side calls unless the private key is passed as accessToken.
    if (process.env.EMAILJS_PRIVATE_KEY) body.accessToken = process.env.EMAILJS_PRIVATE_KEY;
    const r = await fetch('https://api.emailjs.com/api/v1.0/email/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: ctl.signal });
    if (!r.ok) console.error('[mail] EmailJS send failed:', r.status, await r.text().catch(() => ''));
    return { ok: !!r.ok, refused: !r.ok };
  } catch (e) { console.error('[mail] EmailJS error:', e.message); return { ok: false, refused: false }; }
  finally { clearTimeout(timer); }
}
async function send(to, subject, message, html) {
  const htmlTemplate = process.env.EMAILJS_HTML_TEMPLATE_ID;
  if (htmlTemplate) {
    const r = await post(htmlTemplate, { to_email: to, subject, message, message_html: html });
    if (r.ok || !r.refused) return r.ok; // no answer = it may have gone out: never send twice
  }
  return (await post(TEXT_TEMPLATE_ID, { to_email: to, subject, message })).ok;
}

// To a person. Returns true when EmailJS accepted it. Never throws.
export const sendMail = (to, subject, text) => send(to, subject, toPlain(text), toHtml(text));
// To Marina only.
export const sendAlert = (subject, message) => send(NOTIFY_EMAIL, subject, String(message), alertHtml(message));
