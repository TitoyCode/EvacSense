const { database, ok, reject, requiredString } = require('./core.cjs');
const { sourceAddress, takeAuthAttempt } = require('./auth-rate-limit.cjs');

const recipient = 'evacsense@gmail.com';
const unavailable = `Online sending is unavailable. Email your registration request to ${recipient}.`;
const emailPattern = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

async function universityRegistration(request) {
  if (request.method !== 'POST') reject(405, 'Use the university registration form to send a request.');
  const contentType = request.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'application/json') reject(415, 'Send registration data in JSON format.');

  const body = typeof request.body === 'string' ? JSON.parse(request.body) : request.body;
  const university = requiredString(body?.university, 'university name', 160);
  const contactName = requiredString(body?.contactName, 'contact name', 120);
  const email = requiredString(body?.email, 'contact email', 254);
  const details = body.details ?? '';
  if (typeof details !== 'string' || details.length > 1000) reject(400, 'Limit setup details to 1,000 characters.');
  if (!emailPattern.test(email)) reject(400, 'Enter a valid contact email.');
  if (/[\r\n]/.test(university + contactName)) reject(400, 'Enter the university and contact names on one line.');

  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) reject(503, unavailable);
  const sql = database();
  const retry = `Too many registration requests. Try again later or email ${recipient}.`;
  await takeAuthAttempt(sql, 'registration-source', sourceAddress(request), 5, 600, retry);
  await takeAuthAttempt(sql, 'registration-total', 'university', 90, 86400, retry);

  const lines = [`University: ${university}`, `Contact: ${contactName}`, `Email: ${email}`];
  if (details.trim()) lines.push('', 'Setup details', details.trim());
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: process.env.EVACSENSE_REGISTRATION_FROM || 'EvacSense <registration@evacsense.com>',
      to: [recipient],
      reply_to: email,
      subject: 'EvacSense university registration request',
      text: lines.join('\n'),
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) {
    console.error('EvacSense registration email rejected', response.status);
    reject(503, unavailable);
  }
  const receipt = await response.json();
  if (!receipt?.id) reject(503, unavailable);
  return ok({}, 201);
}

module.exports = { universityRegistration };
