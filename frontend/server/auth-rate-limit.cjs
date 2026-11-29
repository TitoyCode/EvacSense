const { createHmac, randomInt } = require('node:crypto');
const { isIP } = require('node:net');
const { reject } = require('./core.cjs');

async function takeAuthAttempt(sql, scope, identifier, maxAttempts, seconds,
    message = 'Too many sign-in attempts. Wait a few minutes and try again.') {
  const bucket = createHmac('sha256', process.env.EVACSENSE_SESSION_KEY || '')
    .update(JSON.stringify([scope, identifier])).digest('hex');
  const [charged] = await sql`insert into evac.auth_limits (bucket, attempts, expires_at)
    values (${bucket}, 1, now() + ${seconds}::int * interval '1 second')
    on conflict (bucket) do update set
      attempts = case when auth_limits.expires_at <= now() then 1 else auth_limits.attempts + 1 end,
      expires_at = case when auth_limits.expires_at <= now() then excluded.expires_at else auth_limits.expires_at end
    where auth_limits.expires_at <= now() or auth_limits.attempts < ${maxAttempts}
    returning attempts`;
  if (!charged) reject(429, message);
  if (randomInt(64) === 0) await sql`delete from evac.auth_limits where expires_at < now() - interval '10 minutes'`;
}

function sourceAddress(request) {
  const forwarded = request.headers['x-vercel-forwarded-for'];
  const address = process.env.VERCEL === '1' ? forwarded : request.socket?.remoteAddress;
  return typeof address === 'string' && isIP(address) ? address.toLowerCase() : 'unknown';
}

function limitAuthSource({ request, sql, campus }) {
  return takeAuthAttempt(sql, `auth-source:${campus?.id || 'platform'}`, sourceAddress(request), campus ? 60 : 30, 60);
}

module.exports = { limitAuthSource, takeAuthAttempt, sourceAddress };
