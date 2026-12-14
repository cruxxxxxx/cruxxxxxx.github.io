#!/usr/bin/env node
/**
 * Sends a newsletter issue to everyone who confirmed their signup.
 *
 *   node bin/newsletter.mjs count                         subscribers by status
 *   node bin/newsletter.mjs list [status]                 every address (or one status), oldest first
 *   node bin/newsletter.mjs send newsletters/x.md --test you@hypnotize.works
 *                                                         only to these addresses
 *   node bin/newsletter.mjs send newsletters/x.md         everyone confirmed (asks first)
 *
 * An issue is Markdown with a subject in its front matter:
 *
 *   ---
 *   subject: new stuff on hypnotize.works
 *   ---
 *   Hello! ...
 *
 * Relative links and images point at the live site. The worker Lambda
 * (infra/newsletter) does the sending: it wraps the issue in the email frame
 * and gives every recipient their own unsubscribe link.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { markdownToHtml } from 'satteri';

const WORKER = process.env.NEWSLETTER_WORKER ?? 'hypnotize-newsletter-worker';
const TABLE = process.env.NEWSLETTER_TABLE ?? 'hypnotize-newsletter-subscribers';
const REGION = process.env.NEWSLETTER_REGION ?? 'us-east-2';
const SITE_URL = 'https://hypnotize.works';

function log(message) {
  process.stderr.write(`${message}\n`);
}

function fail(message) {
  log(`newsletter: ${message}`);
  process.exit(1);
}

// ── the worker ──

function invokeWorker(payload) {
  const dir = mkdtempSync(join(tmpdir(), 'newsletter-'));
  const payloadFile = join(dir, 'payload.json');
  const resultFile = join(dir, 'result.json');
  try {
    writeFileSync(payloadFile, JSON.stringify(payload));
    const response = JSON.parse(execFileSync('aws', [
      'lambda', 'invoke',
      '--region', REGION,
      '--function-name', WORKER,
      '--cli-binary-format', 'raw-in-base64-out',
      // a send to a big list runs for minutes
      '--cli-read-timeout', '0',
      '--payload', `file://${payloadFile}`,
      resultFile,
    ], { encoding: 'utf8' }));
    const result = JSON.parse(readFileSync(resultFile, 'utf8'));
    if (response.FunctionError) {
      fail(`worker failed: ${result.errorMessage ?? JSON.stringify(result)}`);
    }
    return result;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── the table ──

// Straight from DynamoDB with your own AWS login: read-only, no Lambda involved.
// The CLI follows pagination itself.
function readSubscribers() {
  const output = execFileSync('aws', [
    'dynamodb', 'scan',
    '--region', REGION,
    '--table-name', TABLE,
    '--output', 'json',
  ], { encoding: 'utf8' });
  return JSON.parse(output).Items.map((item) => ({
    email: item.email.S,
    status: item.status.S,
    createdAt: item.createdAt?.S ?? '',
    updatedAt: item.updatedAt?.S ?? '',
  }));
}

// ── issues ──

function splitFrontMatter(source) {
  const match = source.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!match) {
    return { fields: {}, body: source };
  }
  const fields = {};
  for (const line of match[1].split('\n')) {
    const separator = line.indexOf(':');
    if (separator > 0) {
      fields[line.slice(0, separator).trim()] = line.slice(separator + 1).trim().replace(/^["']|["']$/g, '');
    }
  }
  return { fields, body: match[2] };
}

// Email clients ignore stylesheets: the few styles the body needs go inline.
function toEmailHtml(markdown) {
  const { html } = markdownToHtml(markdown);
  return html
    .replace(/(href|src)="\/(?!\/)/g, `$1="${SITE_URL}/`)
    .replace(/<a /g, '<a style="color:#000000;" ')
    .replace(/<img /g, '<img style="max-width:100%;height:auto;" ')
    .replace(/<p>/g, '<p style="margin:0 0 20px;">');
}

function readIssue(path) {
  const { fields, body } = splitFrontMatter(readFileSync(path, 'utf8'));
  if (!fields.subject) {
    fail(`${path} needs a subject: line in its front matter`);
  }
  return { subject: fields.subject, html: toEmailHtml(body), text: body.trim() };
}

async function confirmSend(subject, count) {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  const answer = await prompt.question(`send "${subject}" to ${count} subscriber${count === 1 ? '' : 's'}? [y/N] `);
  prompt.close();
  return /^y(es)?$/i.test(answer.trim());
}

// ── commands ──

function countCommand() {
  const counts = invokeWorker({ action: 'count' });
  if (Object.keys(counts).length === 0) {
    log('no subscribers yet');
    return;
  }
  for (const [status, count] of Object.entries(counts)) {
    log(`${status.padEnd(14)} ${count}`);
  }
}

function listCommand([status]) {
  const subscribers = readSubscribers()
    .filter((subscriber) => !status || subscriber.status === status)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  if (subscribers.length === 0) {
    log(status ? `nobody is ${status}` : 'no subscribers yet');
    return;
  }
  const emailWidth = Math.max(...subscribers.map((subscriber) => subscriber.email.length));
  for (const { email, status: state, createdAt, updatedAt } of subscribers) {
    // stdout, so the list can be piped (e.g. into pbcopy)
    console.log(`${email.padEnd(emailWidth)}  ${state.padEnd(12)}  joined ${createdAt.slice(0, 10)}  changed ${updatedAt.slice(0, 10)}`);
  }
  log(`${subscribers.length} address${subscribers.length === 1 ? '' : 'es'}`);
}

async function sendCommand(args) {
  const [path, ...flags] = args;
  if (!path) {
    fail('usage: newsletter.mjs send <issue.md> [--test address ...]');
  }
  const issue = readIssue(path);
  const testIndex = flags.indexOf('--test');
  if (testIndex >= 0) {
    const to = flags.slice(testIndex + 1);
    if (to.length === 0) {
      fail('--test needs at least one address');
    }
    reportSend(invokeWorker({ action: 'send', ...issue, to }));
    return;
  }
  const confirmed = invokeWorker({ action: 'count' }).confirmed ?? 0;
  if (confirmed === 0) {
    fail('nobody has confirmed yet');
  }
  if (!(await confirmSend(issue.subject, confirmed))) {
    log('cancelled');
    return;
  }
  reportSend(invokeWorker({ action: 'send', ...issue }));
}

function reportSend({ sent, failed }) {
  log(`sent ${sent}`);
  for (const { email, error } of failed) {
    log(`failed ${email}: ${error}`);
  }
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === 'count') {
  countCommand();
} else if (command === 'list') {
  listCommand(args);
} else if (command === 'send') {
  await sendCommand(args);
} else {
  fail('usage: newsletter.mjs count | list [status] | send <issue.md> [--test address ...]');
}
