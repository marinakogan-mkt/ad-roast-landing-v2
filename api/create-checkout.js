import { Redis } from '@upstash/redis';
import { funnelEv } from './_funnel.js';
import { marcarLead } from './_firsttouch.js';
const kv = new Redis({ url: process.env.UPSTASH_REDIS_REST_URL, token: process.env.UPSTASH_REDIS_REST_TOKEN });

/* Plan catalog (monetization #3). Uses stable Stripe Price IDs (created once in
   the live account) so the dashboard stays clean and reporting groups correctly.
   `grant` is the entitlement plan actually stored on the account (so starter_monthly
   and starter_yearly both grant "starter"); when absent the key IS the grant.
     starter -> 1 company, 25 roasts/cycle  ($29/mo or $290/yr)
     pro     -> up to 5 companies, 100 roasts/cycle ($79/mo or $790/yr)
     lifetime-> $482 one-time, 20 roasts/cycle for life (kept as-is)
     monthly -> legacy $24/mo (kept so existing subscribers keep renewing)
   Starter/Pro Price IDs are the real live ones, created 6 sep 2026. */
const PLANS = {
  starter_monthly: { mode: 'subscription', price: 'price_1UCdppCiAk9fSDtoKEftOL59', grant: 'starter' },
  starter_yearly:  { mode: 'subscription', price: 'price_1UCdppCiAk9fSDtollHlpP0f', grant: 'starter' },
  pro_monthly:     { mode: 'subscription', price: 'price_1UCdppCiAk9fSDtohx45vP1l', grant: 'pro' },
  pro_yearly:      { mode: 'subscription', price: 'price_1UCdppCiAk9fSDtoOb3YZ3fs', grant: 'pro' },
  lifetime: { mode: 'payment',      price: 'price_1TyoueCiAk9fSDtoRbM2FRfs' },
  monthly:  { mode: 'subscription', price: 'price_1TyoueCiAk9fSDtodYc7pflP' }
};

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  let body = req.body;
  if (typeof body === 'string') try { body = JSON.parse(body); } catch(e) { body = {}; }

  const { email } = body;
  const plan = PLANS[body.plan] ? body.plan : 'starter_monthly';
  if (!email) return res.status(400).json({ error: 'Email required' });

  const siteUrl = process.env.SITE_URL || 'https://adroast.in';
  const p = PLANS[plan];
  // Entitlement plan stored on the account (starter/pro/lifetime/monthly) — strips the billing cycle.
  const grantKey = p.grant || plan;

  const params = {
    'mode': p.mode,
    'line_items[0][price]': p.price,
    'line_items[0][quantity]': '1',
    'customer_email': email,
    // Founding-agency offer (27 oct 2026): lets a buyer type a Stripe promotion code (FOUNDING39).
    'allow_promotion_codes': 'true',
    'success_url': `${siteUrl}?payment=success&plan=${grantKey}&session_id={CHECKOUT_SESSION_ID}`,
    'cancel_url': `${siteUrl}?payment=cancelled`,
    'metadata[email]': email,
    'metadata[plan]': grantKey,
    'metadata[priced_plan]': plan
  };
  // A 100% promotion code makes the first invoice 0: don't ask for a card then (subscription mode only).
  if (p.mode === 'subscription') params['payment_method_collection'] = 'if_required';

  try {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.STRIPE_SECRET_KEY}`,
        'Content-Type': 'application/x-www-form-urlencoded'
      },
      body: new URLSearchParams(params).toString()
    });

    const session = await response.json();
    if (session.error) return res.status(400).json({ error: session.error.message });

    if (session.url) { await funnelEv(kv, 'checkout_start', { email }); await marcarLead(kv, email, 'checkout', req); }
    return res.status(200).json({ ok: true, url: session.url });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to create checkout' });
  }
}
