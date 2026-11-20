const { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { ok, reject } = require('./core.cjs');
const { takeAuthAttempt } = require('./auth-rate-limit.cjs');

const base32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const digest = value => createHash('sha256').update(value).digest('hex');

function encodeSetupKey(secret) {
  let text = '', bits = 0, value = 0;
  for (const byte of secret) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      text += base32[(value >>> bits) & 31];
    }
  }
  return bits ? text + base32[(value << (5 - bits)) & 31] : text;
}

function requireMfaKey() {
  const value = process.env.EVACSENSE_MFA_KEY || '';
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) reject(503, 'System Admin authentication is awaiting configuration.');
  return Buffer.from(value, 'base64url');
}

function encrypt(secret, email) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', requireMfaKey(), nonce);
  cipher.setAAD(Buffer.from(email));
  const data = Buffer.concat([cipher.update(secret), cipher.final()]);
  return [nonce, cipher.getAuthTag(), data].map(value => value.toString('base64url')).join('.');
}

function decrypt(secret, email) {
  const [nonce, tag, data] = secret.split('.').map(value => Buffer.from(value, 'base64url'));
  const cipher = createDecipheriv('aes-256-gcm', requireMfaKey(), nonce);
  cipher.setAAD(Buffer.from(email));
  cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(data), cipher.final()]);
}

function codeAtStep(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hash = createHmac('sha1', secret).update(counter).digest();
  return String((hash.readUInt32BE(hash[hash.length - 1] & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

function verifyStep(secret, code, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const current = Math.floor(now / 30_000);
  const input = Buffer.from(code);
  for (const step of [current, current - 1, current + 1]) {
    if (step >= 0 && timingSafeEqual(Buffer.from(codeAtStep(secret, step)), input)) return step;
  }
  return null;
}

function recoveryDigest(code) {
  const normalized = code.toUpperCase().replaceAll('-', '');
  return /^[0-9A-F]{32}$/.test(normalized) ? digest(normalized) : null;
}

async function startPlatformFactor(sql, account) {
  requireMfaKey();
  const [record] = await sql`select google_subject from evac.platform_authenticators where email = ${account.email}`;
  if (record && record.google_subject !== account.sub) reject(403, 'Use the Google account enrolled for System Admin access.');
  const secret = record ? null : randomBytes(20);
  const factor = { email: account.email, name: account.name, subject: account.sub, secret: secret && encrypt(secret, account.email) };
  const challenge = randomBytes(32).toString('base64url');
  await sql`insert into evac.login_challenges (digest, campus_id, expires_at, factor)
    values (${digest(challenge)}, '', now() + interval '5 minutes', ${sql.json(factor)})`;
  return ok({ mfaRequired: true, challenge, setupKey: secret ? encodeSetupKey(secret) : null });
}

async function verifyPlatformFactor({ sql, body }, allowedEmails) {
  const deny = () => reject(401, 'The code was invalid, already used, or expired. Try a new code or sign in with Google again.');
  if (typeof body.challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(body.challenge)
      || typeof body.code !== 'string' || body.code.length > 60) deny();
  const challenge = digest(body.challenge);
  const code = body.code.trim();
  const [pending] = await sql`select factor from evac.login_challenges
    where digest = ${challenge} and factor is not null and expires_at > now()`;
  if (!pending || !allowedEmails.includes(pending.factor.email)) deny();
  await takeAuthAttempt(sql, 'platform-authenticator', pending.factor.email, 8, 600);

  return sql.begin(async tx => {
    const [locked] = await tx`select factor from evac.login_challenges
      where digest = ${challenge} and factor is not null and expires_at > now() for update`;
    if (!locked) deny();
    const { email, name, subject, secret } = locked.factor;
    const [record] = await tx`select google_subject, secret, last_step, recovery_hashes
      from evac.platform_authenticators where email = ${email} for update`;
    let recoveryCodes;
    if (record) {
      if (secret || record.google_subject !== subject) deny();
      const recovery = recoveryDigest(code);
      if (recovery && record.recovery_hashes.includes(recovery)) {
        await tx`update evac.platform_authenticators set recovery_hashes = array_remove(recovery_hashes, ${recovery}) where email = ${email}`;
      } else {
        const step = verifyStep(decrypt(record.secret, email), code);
        if (step === null || step <= Number(record.last_step)) deny();
        await tx`update evac.platform_authenticators set last_step = ${step} where email = ${email}`;
      }
    } else {
      if (!secret) deny();
      const step = verifyStep(decrypt(secret, email), code);
      if (step === null) deny();
      recoveryCodes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex').toUpperCase().match(/.{4}/g).join('-'));
      const [created] = await tx`insert into evac.platform_authenticators (email, google_subject, secret, last_step, recovery_hashes)
        values (${email}, ${subject}, ${secret}, ${step}, ${recoveryCodes.map(recoveryDigest)})
        on conflict do nothing returning email`;
      if (!created) deny();
    }
    await tx`delete from evac.login_challenges where digest = ${challenge}`;
    return { email, name, subject, recoveryCodes };
  });
}

module.exports = { requireMfaKey, startPlatformFactor, verifyPlatformFactor, verifyStep };
