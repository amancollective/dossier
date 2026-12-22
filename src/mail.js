// The email that tells a client their report is ready: a short note, the summary, and the
// link. Sent through your own mail server (SMTP).
import { sendMail } from './smtp.js';

const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const b64 = (s) => Buffer.from(s).toString('base64').replace(/.{76}/g, '$&\r\n');

export function compose({ from, to, replyTo, subject, text, html, date = new Date(), id }) {
  const boundary = `dossier-${id}`;
  return [
    `From: ${from}`, `To: ${to.join(', ')}`, replyTo ? `Reply-To: ${replyTo}` : null, `Subject: ${enc(subject)}`, `Date: ${date.toUTCString()}`,
    `Message-ID: <${id}@dossier.localhost>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(text),
    `--${boundary}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '', b64(html),
    `--${boundary}--`, '',
  ].filter((l) => l !== null).join('\r\n');
}

/** The words of the email, from the report. */
export function words({ agency, clientName, monthText, summary, note, link }) {
  const subject = `${clientName}: your ${monthText} marketing report`;
  const text = `Hi,\n\nYour ${monthText} report is ready:\n${link}\n\n${summary}${note ? `\n\n${note}` : ''}\n\n${agency}`;
  const html = `<p>Hi,</p><p>Your ${esc(monthText)} report is ready: <a href="${esc(link)}">open the report</a>.</p><p>${esc(summary)}</p>${note ? `<p>${esc(note)}</p>` : ''}<p>${esc(agency)}</p>`;
  return { subject, text, html };
}

export async function send(server, msg) {
  const addr = (s) => (/<([^>]+)>/.exec(s)?.[1] ?? s).trim();
  return sendMail(server, { from: addr(msg.from), recipients: msg.to.map(addr), raw: compose(msg) });
}
