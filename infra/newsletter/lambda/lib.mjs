// Shared by api.mjs and worker.mjs: the subscriber table, signed links, and
// sending one email through SES. The AWS SDK ships with the Lambda runtime.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

const { TABLE_NAME, LINK_SECRET, FROM_ADDRESS, REPLY_TO, SITE_URL, CONFIG_SET } = process.env;

export const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
export const ses = new SESv2Client({});
export { TABLE_NAME, SITE_URL };

// ── addresses ──

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_EMAIL_LENGTH = 254;

export function normalizeEmail(value) {
  if (typeof value !== 'string') {
    return null;
  }
  const email = value.trim().toLowerCase();
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(email)) {
    return null;
  }
  return email;
}

// ── signed links ──
// A link carries the address and an HMAC of it, per purpose, so a confirm
// link can't be used to unsubscribe someone else and vice versa.

function signature(purpose, email) {
  return createHmac('sha256', LINK_SECRET).update(`${purpose}:${email}`).digest('base64url');
}

export function isValidSignature(purpose, email, token) {
  if (typeof token !== 'string') {
    return false;
  }
  const expected = Buffer.from(signature(purpose, email));
  const given = Buffer.from(token);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

function siteLink(page, purpose, email) {
  const params = new URLSearchParams({ e: email, t: signature(purpose, email) });
  return `${SITE_URL}/newsletter/${page}/?${params}`;
}

export const confirmLink = (email) => siteLink('confirm', 'confirm', email);
export const unsubscribeLink = (email) => siteLink('unsubscribe', 'unsubscribe', email);

export function oneClickUnsubscribeUrl(apiUrl, email) {
  const params = new URLSearchParams({ e: email, t: signature('unsubscribe', email) });
  return `${apiUrl}/unsubscribe?${params}`;
}

// ── table ──

export async function getSubscriber(email) {
  const { Item } = await db.send(new GetCommand({ TableName: TABLE_NAME, Key: { email } }));
  return Item ?? null;
}

export async function putSubscriber(subscriber) {
  await db.send(new PutCommand({ TableName: TABLE_NAME, Item: subscriber }));
}

// Moves an existing address to a new status; an unknown address is ignored.
export async function setStatus(email, status) {
  try {
    await db.send(new UpdateCommand({
      TableName: TABLE_NAME,
      Key: { email },
      UpdateExpression: 'SET #status = :status, updatedAt = :now',
      ConditionExpression: 'attribute_exists(email)',
      ExpressionAttributeNames: { '#status': 'status' },
      ExpressionAttributeValues: { ':status': status, ':now': new Date().toISOString() },
    }));
    return true;
  } catch (error) {
    if (error.name === 'ConditionalCheckFailedException') {
      return false;
    }
    throw error;
  }
}

// ── sending ──

export async function sendEmail({ to, subject, html, text, headers = [] }) {
  await ses.send(new SendEmailCommand({
    FromEmailAddress: FROM_ADDRESS,
    ReplyToAddresses: [REPLY_TO],
    Destination: { ToAddresses: [to] },
    ConfigurationSetName: CONFIG_SET,
    Content: {
      Simple: {
        Subject: { Data: subject, Charset: 'UTF-8' },
        Body: {
          Html: { Data: html, Charset: 'UTF-8' },
          Text: { Data: text, Charset: 'UTF-8' },
        },
        Headers: headers,
      },
    },
  }));
}

export function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// The frame every email shares: a plain column, black on white, and a
// footer line (unsubscribe for issues, an explanation for confirmations).
export function emailLayout({ bodyHtml, footerHtml }) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:0;background:#ffffff;">
  <div style="max-width:560px;margin:0 auto;padding:32px 20px;font:15px/1.6 'Helvetica Neue',Helvetica,Arial,sans-serif;color:#000000;">
    <p style="margin:0 0 28px;font-size:13px;letter-spacing:.04em;"><a href="${SITE_URL}" style="color:#000000;text-decoration:none;">hypnotize.works</a></p>
    ${bodyHtml}
    <p style="margin:40px 0 0;font-size:12px;color:#777777;">${footerHtml}</p>
  </div>
</body>
</html>`;
}
