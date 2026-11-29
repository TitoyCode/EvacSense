const { emailDomain, ok, reject, requiredString } = require('./core.cjs');
const { hashCampusPassword } = require('./campus-passwords.cjs');
const { sourceAddress, takeAuthAttempt } = require('./auth-rate-limit.cjs');

const selfRegistrationRoles = ['Student', 'Teacher'];
function reference(body) {
  if (typeof body.id !== 'string' || body.id.length !== 11 || !/^[0-9]{2}-[0-9]{4}-[0-9]{3}$/.test(body.id)) {
    reject(400, 'Enter the campus ID in ##-####-### format.');
  }
  return { id: body.id, email: requiredString(body.email, 'institutional email', 150).toLowerCase(), role: body.role };
}

async function registerCampus({ request, sql, campus, body }, reservedEmails) {
  const { id, email, role } = reference(body);
  const name = requiredString(body.name, 'full name', 120);
  const domain = emailDomain(email);
  const password = body.password;
  if (!domain || !selfRegistrationRoles.includes(role) || reservedEmails.includes(email) ||
      typeof password !== 'string' || password.trim().length < 12 || password.length > 128) {
    reject(400, 'Enter your full name, institutional email, campus ID and role, and a password of 12 to 128 characters.');
  }
  await takeAuthAttempt(sql, 'campus-registration', sourceAddress(request), 12, 600, 'Wait a few minutes before trying again.');
  const candidates = await sql`select p.campus_id from evac.people p join evac.campuses c on c.id = p.campus_id
    where p.id = ${id} and p.email = ${email} and p.role = ${role} and ${domain} = any(c.domains)
    and (${campus?.id ?? null}::text is null or p.campus_id = ${campus?.id ?? null}) and p.registration_verified
    and p.status = 'Pending Approval' and p.password_hash is null limit 2`;
  if (candidates.length !== 1) reject(409, 'Registration could not be matched to an authorized campus ID. Contact your campus administrator.');
  const hash = await hashCampusPassword(password);
  const [saved] = await sql`update evac.people set name = ${name}, password_hash = ${hash}
    where campus_id = ${candidates[0].campus_id} and id = ${id} and email = ${email} and role = ${role}
    and registration_verified and status = 'Pending Approval' and password_hash is null returning id`;
  if (!saved) reject(409, 'Registration changed. Contact your campus administrator.');
  return ok({ message: 'Registration submitted. Your campus administrator must approve it before you can sign in.' }, 201);
}

async function authorizeId({ sql, campus, body }, reservedEmails) {
  const { id, email, role } = reference(body);
  if (!selfRegistrationRoles.includes(role) || !campus.domains.includes(emailDomain(email)) || reservedEmails.includes(email)) {
    reject(400, 'Use a campus-issued ID, institutional email and a Student or Teacher role.');
  }
  const [user] = await sql`insert into evac.people (campus_id, id, name, email, role, status, registration_verified)
    values (${campus.id}, ${id}, ${id}, ${email}, ${role}, 'Pending Approval', true)
    on conflict (campus_id, id) do update set name = excluded.name, role = excluded.role, status = 'Pending Approval',
      registration_verified = true, password_hash = null, face_photo = null, session_version = people.session_version + 1
    where people.email = excluded.email and people.role in ('Student','Teacher')
      and (people.status = 'Rejected' or people.status = 'locked' and people.password_hash is null)
    returning id, name, email, role, status, true as "registrationVerified", false as "passwordReady"`;
  if (!user) reject(409, 'That campus ID or email already has an account or authorization.');
  return ok({ user, message: 'Campus ID authorized for registration.' }, 201);
}

async function changeAccess({ sql, campus, body }, actor, id) {
  const transitions = {
    approve: ['Pending Approval', 'active'], reject: ['Pending Approval', 'Rejected'],
    activate: ['locked', 'active'], deactivate: ['active', 'locked'],
  };
  if (!Object.hasOwn(transitions, body.action) || actor.id === id) reject(400, 'Choose a valid action for another campus account.');
  const [from, to] = transitions[body.action];
  const [user] = await sql`update evac.people set status = ${to}, session_version = session_version + 1,
    login_attempts = 0, login_window_ends = null
    where campus_id = ${campus.id} and id = ${id} and status = ${from}
      and (password_hash is not null or ${body.action === 'reject'})
      and (${body.action !== 'approve'} or registration_verified)
      and (${actor.role === 'System Admin'} or role <> 'Admin')
    returning id,name,email,role,status,registration_verified as "registrationVerified", (password_hash is not null) as "passwordReady"`;
  if (!user) reject(409, 'That access action is unavailable for this account. Refresh the roster.');
  return ok({ user, message: 'Campus access updated.' });
}

module.exports = { registerCampus, authorizeId, changeAccess };
