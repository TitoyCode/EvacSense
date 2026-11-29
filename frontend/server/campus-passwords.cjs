const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { emailDomain, reject } = require('./core.cjs');

const deriveKey = promisify(scrypt);
const cost = { N: 2 ** 15, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };
const loginEmail = body => typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
const deny = () => reject(401, 'Enter your campus email and password. Contact a campus administrator if you need access.');

function passwordHash(password, salt) {
  return deriveKey(password, salt, 32, cost);
}

async function issuePassword() {
  const password = randomBytes(18).toString('base64url');
  return { password, hash: await hashCampusPassword(password) };
}

async function hashCampusPassword(password) {
  const salt = randomBytes(16);
  const key = await passwordHash(password, salt);
  return `${salt.toString('base64url')}.${key.toString('base64url')}`;
}

async function campusForLogin({ sql, body }) {
  const email = loginEmail(body);
  const domain = emailDomain(email);
  if (!domain || email.length > 150) deny();

  const campuses = await sql`select c.id, c.domains from evac.campuses c
    join evac.people p on p.campus_id = c.id and p.email = ${email}
    where ${domain} = any(c.domains) and p.status = 'active' and p.password_hash is not null
    limit 2`;
  if (campuses.length !== 1) deny();
  return campuses[0];
}

async function authenticateCampusPassword({ sql, campus, body }) {
  const email = loginEmail(body);
  if (email.length > 150 || !campus.domains.includes(emailDomain(email))
      || typeof body.password !== 'string' || body.password.length < 1 || body.password.length > 256) deny();

  const [person] = await sql`update evac.people set
      login_attempts = case when login_window_ends > now() then login_attempts + 1 else 1 end,
      login_window_ends = case when login_window_ends > now() then login_window_ends else now() + interval '10 minutes' end
    where campus_id = ${campus.id} and email = ${email} and status = 'active' and password_hash is not null
      and (login_attempts < 10 or login_window_ends <= now())
    returning id, password_hash, session_version`;
  if (!person) deny();
  const [salt, key] = person.password_hash.split('.').map(value => Buffer.from(value, 'base64url'));
  if (salt?.length !== 16 || key?.length !== 32 || !timingSafeEqual(await passwordHash(body.password, salt), key)) deny();

  const [current] = await sql`update evac.people set login_attempts = 0, login_window_ends = null
    where campus_id = ${campus.id} and id = ${person.id} and status = 'active' and session_version = ${person.session_version}
    returning id, email, name, role, status, session_version`;
  if (!current) deny();
  return current;
}

module.exports = { issuePassword, hashCampusPassword, authenticateCampusPassword, campusForLogin };
