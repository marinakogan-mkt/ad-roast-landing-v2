/* REPORT RETENTION (Marina, Guardar 27 Dec 2026, decisiones/adroast-1223-miercoles: "min efrom mi account keep it
   365, if its froma anotyher person account, 90 is fine").
   One rule for every key that lives and dies with a roast report (roast:report:<id>, roast:creative:<id>,
   shot:report:<id>): 365 days ONLY when the report's owner (record.email, set at creation from the roast account)
   is positively Marina's own roast account; anyone else, anonymous or unknown = 90 days.
   marina.kogan@brandswithpurpose.us is NOT on the list: it is the Apify Store Actor service account, so the roasts
   saved under it belong to Apify customers (other people). Underscore prefix: not its own Vercel function. */
export const DAY_S = 60 * 60 * 24;
export const REPORT_TTL_OWNER_S = 365 * DAY_S;
export const REPORT_TTL_DEFAULT_S = 90 * DAY_S;
const OWNER_EMAILS = new Set(['marina.kogan@adroast.in']);

export function isOwnerEmail(email) {
  return OWNER_EMAILS.has(String(email || '').trim().toLowerCase());
}

/* TTL in seconds for a report. Accepts the record ({ email }) or the email string. */
export function reportTtl(recOrEmail) {
  const em = (recOrEmail && typeof recOrEmail === 'object') ? recOrEmail.email : recOrEmail;
  return isOwnerEmail(em) ? REPORT_TTL_OWNER_S : REPORT_TTL_DEFAULT_S;
}

/* For a key that follows an existing report (lazy shot pin) when only its id is at hand: the report's remaining
   life, never less than the 90-day default and never more than 365. */
export function followReportTtl(reportTtlLeftS) {
  const t = Number(reportTtlLeftS);
  if (!Number.isFinite(t) || t <= REPORT_TTL_DEFAULT_S) return REPORT_TTL_DEFAULT_S;
  return Math.min(Math.floor(t), REPORT_TTL_OWNER_S);
}
