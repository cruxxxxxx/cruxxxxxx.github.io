// Private worker (no URL). Invoked two ways:
//
//   bin/newsletter.mjs  { action: 'count' }
//                       { action: 'send', subject, html, text, to? }
//                       html/text are the issue's body; each recipient gets
//                       it inside the email frame with their own unsubscribe
//                       link. `to` sends a test to those addresses only.
//   SNS                 SES bounce and complaint notifications
import { ScanCommand } from '@aws-sdk/lib-dynamodb';
import { GetAccountCommand } from '@aws-sdk/client-sesv2';
import {
  db, ses, TABLE_NAME, normalizeEmail, setStatus, sendEmail, emailLayout,
  unsubscribeLink, oneClickUnsubscribeUrl,
} from './lib.mjs';

const { API_URL } = process.env;

export async function handler(event) {
  if (Array.isArray(event.Records)) {
    return handleFeedback(event.Records);
  }
  if (event.action === 'count') {
    return countByStatus();
  }
  if (event.action === 'send') {
    return sendIssue(event);
  }
  throw new Error(`unknown action: ${event.action}`);
}

// ── counting ──

async function scanAll() {
  const items = [];
  let startKey;
  do {
    const page = await db.send(new ScanCommand({ TableName: TABLE_NAME, ExclusiveStartKey: startKey }));
    items.push(...page.Items);
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return items;
}

async function countByStatus() {
  const counts = {};
  for (const { status } of await scanAll()) {
    counts[status] = (counts[status] ?? 0) + 1;
  }
  return counts;
}

// ── sending an issue ──

async function sendIssue({ subject, html, text, to }) {
  if (!subject || !html || !text) {
    throw new Error('send needs subject, html and text');
  }
  const recipients = to ? to.map(normalizeEmail).filter(Boolean) : await confirmedAddresses();
  const pause = await pauseBetweenSends();
  const failed = [];
  let sent = 0;
  for (const email of recipients) {
    try {
      await sendEmail({ to: email, subject, ...personalize(email, html, text) });
      sent += 1;
    } catch (error) {
      console.error(`send to ${email} failed`, error);
      failed.push({ email, error: error.message });
    }
    await sleep(pause);
  }
  return { sent, failed };
}

async function confirmedAddresses() {
  const subscribers = await scanAll();
  return subscribers.filter((subscriber) => subscriber.status === 'confirmed').map((subscriber) => subscriber.email);
}

function personalize(email, html, text) {
  const link = unsubscribeLink(email);
  return {
    html: emailLayout({
      bodyHtml: html,
      footerHtml: `You’re getting this because you signed up at hypnotize.works. <a href="${link}" style="color:#777777;">Unsubscribe</a>`,
    }),
    text: `${text}\n\n--\nYou're getting this because you signed up at hypnotize.works.\nUnsubscribe: ${link}\n`,
    headers: [
      { Name: 'List-Unsubscribe', Value: `<${oneClickUnsubscribeUrl(API_URL, email)}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ],
  };
}

// stays just under the account's per-second limit (1 in the sandbox)
async function pauseBetweenSends() {
  const { SendQuota } = await ses.send(new GetAccountCommand({}));
  const ratePerSecond = Math.max(1, SendQuota?.MaxSendRate ?? 1);
  return Math.ceil(1000 / ratePerSecond) + 20;
}

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

// ── bounces and complaints ──

async function handleFeedback(records) {
  for (const record of records) {
    const notification = JSON.parse(record.Sns.Message);
    for (const [email, status] of feedbackStatuses(notification)) {
      if (!email) {
        continue;
      }
      console.log(`${email} → ${status}`);
      await setStatus(email, status);
    }
  }
}

// Only permanent bounces count; a full mailbox or a blip shouldn't drop anyone.
function feedbackStatuses(notification) {
  const type = notification.eventType ?? notification.notificationType;
  if (type === 'Bounce' && notification.bounce.bounceType === 'Permanent') {
    return notification.bounce.bouncedRecipients.map(({ emailAddress }) => [normalizeEmail(emailAddress), 'bounced']);
  }
  if (type === 'Complaint') {
    return notification.complaint.complainedRecipients.map(({ emailAddress }) => [normalizeEmail(emailAddress), 'complained']);
  }
  return [];
}
