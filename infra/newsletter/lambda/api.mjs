// Public API behind the Lambda function URL, called by the site's pages:
//
//   POST /subscribe    { email, website, turnstile }
//                                          website is a honeypot, left empty by people;
//                                          turnstile is the form's Turnstile token
//   POST /confirm      { e, t }            from /newsletter/confirm on the site
//   POST /unsubscribe  { e, t }            from /newsletter/unsubscribe on the site,
//                      or ?e=&t=           one-click from a mail client (RFC 8058)
//
// Every answer is JSON. Subscribe answers the same way whether or not the
// address is already on the list, so the form can't be used to probe it.
import {
  normalizeEmail, isValidSignature, getSubscriber, putSubscriber, setStatus,
  sendEmail, emailLayout, confirmLink, escapeHtml,
} from './lib.mjs';

// a pending address gets at most one confirmation email per window
const CONFIRM_RESEND_WINDOW_MS = 10 * 60 * 1000;
// addresses that must never be mailed again, whatever the form says
const BLOCKED_STATUSES = new Set(['bounced', 'complained']);
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const ROUTES = {
  'POST /subscribe': subscribe,
  'POST /confirm': confirm,
  'POST /unsubscribe': unsubscribe,
};

export async function handler(event) {
  const http = event.requestContext?.http;
  if (!http) {
    return respond(400, { error: 'function URL requests only' });
  }
  const route = ROUTES[`${http.method} ${http.path}`];
  if (!route) {
    return respond(404, { error: 'not found' });
  }
  try {
    return await route(readBody(event), event.queryStringParameters ?? {}, http);
  } catch (error) {
    console.error(error);
    return respond(500, { error: 'something went wrong' });
  }
}

async function subscribe(body, query, http) {
  if (body.website) {
    return respond(200, { ok: true });
  }
  const email = normalizeEmail(body.email);
  if (!email) {
    return respond(400, { error: 'that doesn’t look like an email address' });
  }
  if (!(await isHuman(body.turnstile, http.sourceIp))) {
    return respond(403, { error: 'couldn’t check you’re not a bot, try again' });
  }
  const existing = await getSubscriber(email);
  if (!shouldSendConfirmation(existing)) {
    return respond(200, { ok: true });
  }
  // saved only once the email is out: a failed send must leave a retry open
  await sendConfirmation(email);
  const now = new Date().toISOString();
  await putSubscriber({
    email,
    status: 'pending',
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    confirmSentAt: now,
  });
  return respond(200, { ok: true });
}

// Asks Cloudflare whether the form's Turnstile token is real, unused and
// fresh (tokens last 5 minutes, one use each). No token, no email.
async function isHuman(token, ip) {
  if (typeof token !== 'string' || !token) {
    return false;
  }
  const response = await fetch(TURNSTILE_VERIFY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ secret: process.env.TURNSTILE_SECRET, response: token, remoteip: ip }),
  });
  const result = await response.json();
  if (!result.success) {
    console.warn('turnstile rejected', result['error-codes']);
  }
  return result.success === true;
}

function shouldSendConfirmation(existing) {
  if (!existing) {
    return true;
  }
  if (existing.status === 'confirmed' || BLOCKED_STATUSES.has(existing.status)) {
    return false;
  }
  const sinceLastConfirmation = Date.now() - Date.parse(existing.confirmSentAt ?? 0);
  return sinceLastConfirmation > CONFIRM_RESEND_WINDOW_MS;
}

async function sendConfirmation(email) {
  const link = confirmLink(email);
  await sendEmail({
    to: email,
    subject: 'confirm your hypnotize.works subscription',
    html: emailLayout({
      bodyHtml: `<p style="margin:0 0 20px;">Someone (hopefully you) asked to get updates from hypnotize.works at ${escapeHtml(email)}.</p>
    <p style="margin:0 0 20px;"><a href="${link}" style="color:#000000;">Confirm your subscription</a></p>`,
      footerHtml: 'If this wasn’t you, ignore this email and nothing will be sent.',
    }),
    text: `Someone (hopefully you) asked to get updates from hypnotize.works at ${email}.\n\nConfirm your subscription:\n${link}\n\nIf this wasn't you, ignore this email and nothing will be sent.\n`,
  });
}

async function confirm(body) {
  const email = normalizeEmail(body.e);
  if (!email || !isValidSignature('confirm', email, body.t)) {
    return respond(400, { error: 'invalid link' });
  }
  const existing = await getSubscriber(email);
  if (!existing || BLOCKED_STATUSES.has(existing.status)) {
    return respond(400, { error: 'invalid link' });
  }
  if (existing.status !== 'confirmed') {
    await setStatus(email, 'confirmed');
  }
  return respond(200, { ok: true });
}

async function unsubscribe(body, query) {
  const params = query.e ? query : body;
  const email = normalizeEmail(params.e);
  if (!email || !isValidSignature('unsubscribe', email, params.t)) {
    return respond(400, { error: 'invalid link' });
  }
  const existing = await getSubscriber(email);
  if (existing && !BLOCKED_STATUSES.has(existing.status)) {
    await setStatus(email, 'unsubscribed');
  }
  return respond(200, { ok: true });
}

// JSON from the site; a one-click unsubscribe sends a form body, which the
// query string already covers, so anything unparseable reads as empty
function readBody(event) {
  if (!event.body) {
    return {};
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function respond(statusCode, body) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}
