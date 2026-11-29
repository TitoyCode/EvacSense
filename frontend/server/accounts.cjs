const { createHash, randomBytes } = require('node:crypto');
const { campusRoles, requestRoles, participantRoles, reject, ok, requiredString, validId, emailDomain, displayUser } = require('./core.cjs');
const { issuePassword, hashCampusPassword, authenticateCampusPassword, campusForLogin } = require('./campus-passwords.cjs');
const { limitAuthSource, sourceAddress, takeAuthAttempt } = require('./auth-rate-limit.cjs');
const { requireMfaKey, startPlatformFactor, verifyPlatformFactor } = require('./platform-authenticator.cjs');
const { faceEnabled, faceRequired } = require('./face-verification.cjs');
const { registerCampus, authorizeId, changeAccess } = require('./campus-registration.cjs');

const platform = 'System Admin';
const issuer = 'evacsense';
const audience = 'evacsense-api';
const providerIssuers = ['accounts.google.com', 'https://accounts.google.com'];
const loadJose = () => import('jose');
let googleKeys;
const clientId = () => process.env.EVACSENSE_GOOGLE_CLIENT_ID?.trim();
const setupEmails = () => [process.env.EVACSENSE_SETUP_ADMINS, process.env.EVACSENSE_ADDITIONAL_SETUP_ADMINS]
  .flatMap(value => (value || '').split(','))
  .map(email => email.trim().toLowerCase())
  .filter(Boolean);
const digest = nonce => createHash('sha256').update(nonce).digest('hex');
const rosterUser = person => ({ ...displayUser(person), passwordReady: person.passwordReady });

function sessionKey() {
  const key = Buffer.from(process.env.EVACSENSE_SESSION_KEY || '', 'utf8');
  if (key.length < 32) reject(503, 'The EvacSense session signing key is awaiting configuration.');
  return key;
}

async function issue(user, scope, { subject, recoveryCodes, campusId } = {}) {
  const { SignJWT } = await loadJose();
  const token = await new SignJWT({ scope, role: user.role, email: user.email, name: user.name, version: user.session_version, authSubject: subject })
    .setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuer(issuer).setAudience(audience)
    .setIssuedAt().setExpirationTime('1h').sign(sessionKey());
  return ok({ user: displayUser(user), session: { token, isValid: true, expiresIn: '1 hour' },
    ...(recoveryCodes && { recoveryCodes }), ...(campusId && { campusId }) });
}

async function requireUser(context, roles) {
  const header = context.request.headers.authorization;
  if (typeof header !== 'string' || !header.startsWith('Bearer ')) reject(401, 'Sign in to continue.');
  const key = sessionKey();
  let data;
  try {
    const { jwtVerify } = await loadJose();
    ({ payload: data } = await jwtVerify(header.slice(7), key, {
      issuer, audience, algorithms: ['HS256'], requiredClaims: ['sub', 'exp', 'iat'],
    }));
  } catch {
    reject(401, 'Your session is invalid or has expired. Sign in again.');
  }

  if (data.scope === 'platform' && data.role === platform && setupEmails().includes(data.email)) {
    if (!roles.includes(platform)) reject(403, 'An enrolled campus role is required.');
    if (typeof data.authSubject !== 'string') reject(401, 'Sign in again to complete two-factor authentication.');
    const [authenticator] = await context.sql`select email from evac.platform_authenticators
      where email = ${data.email} and google_subject = ${data.authSubject}`;
    if (!authenticator) reject(401, 'Sign in again to complete two-factor authentication.');
    return { id: data.sub, email: data.email, name: data.name, role: platform, status: 'active' };
  }
  if (!context.campus || data.scope !== context.campus.id) reject(403, 'This session belongs to another workspace.');
  const [person] = await context.sql`
    select id, email, name, role, status, session_version from evac.people
    where campus_id = ${context.campus.id} and id = ${data.sub} and password_hash is not null
  `;
  if (!person || person.status !== 'active' || person.email !== data.email || person.session_version !== data.version
      || !roles.includes(person.role)) reject(403, 'This account does not have access.');
  return person;
}

async function getVerifiedIdentity(context, credential) {
  const id = clientId();
  if (!id) reject(503, 'Google sign-in is awaiting configuration.');
  if (typeof credential !== 'string' || credential.length > 12000) reject(401, 'Verify your Google account and try again.');
  let account;
  try {
    const { createRemoteJWKSet, jwtVerify } = await loadJose();
    googleKeys ||= createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
    ({ payload: account } = await jwtVerify(credential, googleKeys, {
      issuer: providerIssuers, audience: id, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'nonce', 'iat'],
    }));
  } catch {
    reject(401, 'Google could not verify this sign-in. Try again.');
  }
  const email = typeof account.email === 'string' ? account.email.toLowerCase() : '';
  const domain = emailDomain(email);
  if (!domain || email.length > 150 || account.email_verified !== true || typeof account.nonce !== 'string'
      || typeof account.sub !== 'string' || !account.sub || account.sub.length > 256) reject(403, 'Use a verified Google account.');
  const [nonce] = await context.sql`
    delete from evac.login_challenges where digest = ${digest(account.nonce)}
      and campus_id = '' and factor is null and expires_at > now() returning digest
  `;
  if (!nonce) reject(401, 'The sign-in request expired. Continue with Google again.');
  return { ...account, email, domain, name: (typeof account.name === 'string' && account.name.trim().slice(0, 150)) || email };
}

async function accounts(context) {
  const { method, route, sql, campus, body } = context;
  if (route === 'campus' && method === 'GET') return ok({
    name: campus?.name || 'EvacSense',
    domains: campus?.domains || [], managed: Boolean(campus), citDirectory: false,
    google: !campus && Boolean(clientId()), manualAccounts: Boolean(campus), registration: false,
    demoAuth: false, faceVerification: faceEnabled(campus), faceVerificationRequired: Boolean(campus?.hasCampusOverview && faceRequired(campus)), liveEvents: false,
    staffCheckpointCheckIn: campus?.hasCampusOverview === true,
    campusRegistration: Boolean(campus),
  });
  if (route === 'auth/google-challenge' && method === 'GET') {
    if (campus) reject(403, 'Use the campus account issued by your administrator.');
    if (!clientId()) reject(503, 'Google sign-in is awaiting configuration.');
    sessionKey();
    requireMfaKey();
    await limitAuthSource(context);
    const nonce = randomBytes(32).toString('base64url');
    await sql`delete from evac.login_challenges where expires_at < now()`;
    await sql`insert into evac.login_challenges (digest, campus_id, expires_at)
      values (${digest(nonce)}, ${campus?.id || ''}, now() + interval '5 minutes')`;
    return ok({ clientId: clientId(), nonce });
  }
  if (route === 'auth/google' && method === 'POST') {
    if (campus) reject(403, 'Use the campus account issued by your administrator.');
    await limitAuthSource(context);
    const account = await getVerifiedIdentity(context, body.credential);
    if (!setupEmails().includes(account.email) || (account.domain !== 'gmail.com' && !account.hd)) {
      reject(403, 'Use an approved System Admin Google account.');
    }
    return startPlatformFactor(sql, account);
  }
  if (route === 'auth/platform-mfa' && method === 'POST') {
    if (campus) reject(403, 'Sign in from the System Admin portal.');
    await limitAuthSource(context);
    const { email, name, subject, recoveryCodes } = await verifyPlatformFactor(context, setupEmails());
    return issue({ id: 'setup:' + email, email, name, role: platform, status: 'active' }, 'platform', { subject, recoveryCodes });
  }
  if (route === 'auth/login' && method === 'POST') {
    if (!campus) reject(403, 'Use your approved System Admin Google account.');
    await limitAuthSource(context);
    return issue(await authenticateCampusPassword(context), campus.id);
  }
  if (route === 'auth/mobile-login' && method === 'POST' && !campus) {
    await takeAuthAttempt(sql, 'mobile-login-source', sourceAddress(context.request), 60, 60);
    const selectedCampus = await campusForLogin(context);
    const scoped = { ...context, campus: selectedCampus };
    await limitAuthSource(scoped);
    const user = await authenticateCampusPassword(scoped);
    if (!participantRoles.includes(user.role)) reject(403, 'Sign in to your university’s web portal with this account.');
    return issue(user, selectedCampus.id, { campusId: selectedCampus.id });
  }
  if (route === 'auth/register-campus' && method === 'POST') return registerCampus(context, setupEmails());
  if (route === 'auth/validate-token' && method === 'GET') return ok({ user: displayUser(await requireUser(context, campusRoles)) });
  if (route === 'auth/password' && method === 'PUT' && campus) {
    const user = await requireUser(context, campusRoles);
    const { currentPassword, newPassword } = body;
    if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 256) reject(400, 'Enter your current campus password.');
    if (typeof newPassword !== 'string' || newPassword.trim().length < 12 || newPassword.length > 128 || newPassword === currentPassword) {
      reject(400, 'Choose a different password with 12 to 128 characters.');
    }
    await limitAuthSource(context);
    const authenticated = await authenticateCampusPassword({ ...context, body: { email: user.email, password: currentPassword } });
    if (authenticated.session_version !== user.session_version) reject(409, 'Your account changed. Sign in again.');
    const hash = await hashCampusPassword(newPassword);
    const [changed] = await sql`update evac.people set password_hash = ${hash}, session_version = session_version + 1,
      login_attempts = 0, login_window_ends = null where campus_id = ${campus.id} and id = ${user.id}
      and status = 'active' and session_version = ${user.session_version}
      returning id,email,name,role,status,session_version`;
    if (!changed) reject(409, 'Your account changed. Sign in again.');
    return issue(changed, campus.id);
  }
  if (route === 'setup/session' && method === 'GET') return ok({ user: displayUser(await requireUser(context, [platform])) });
  if (route === 'auth/logout' && method === 'POST') {
    await requireUser(context, campusRoles);
    return ok();
  }
  if (route === 'auth/google-registration' || route.startsWith('auth/register/')) {
    reject(403, 'A campus administrator must create your account.');
  }

  if (route === 'platform/campuses') {
    await requireUser(context, [platform]);
    if (method === 'GET') {
      const rows = await sql`select c.id, c.name, c.domains, count(p.id)::int as "pendingPlans"
        from evac.campuses c left join evac.map_records p on p.campus_id = c.id and p.kind = 'plan' and p.data->>'mappedAt' is null
        group by c.id order by c.name`;
      return ok({ campuses: rows.map(row => ({ ...row, running: true, url: '/campus/' + row.id + '/' })) });
    }
    if (method === 'POST') {
      const id = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
      if (id === 'main' || id.length > 40 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) reject(400, 'Enter a unique campus workspace address.');
      const name = requiredString(body.name, 'campus name');
      const domains = [...new Set(requiredString(body.domains, 'domain list', 810).split(',').map(item => item.trim().toLowerCase()))];
      if (domains.length > 8 || domains.some(domain => !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(domain))) reject(400, 'Enter the approved institutional email domains.');
      const email = requiredString(body.email, 'administrator email', 150).toLowerCase();
      const adminName = requiredString(body.adminName, 'administrator name');
      if (!domains.includes(emailDomain(email)) || setupEmails().includes(email)) reject(400, 'Use the institutional email of a campus administrator.');
      const { password, hash } = await issuePassword();
      await sql.begin(async tx => {
        const [created] = await tx`insert into evac.campuses (id,name,domains) values (${id},${name},${domains})
          on conflict do nothing returning id`;
        if (!created) reject(409, 'This workspace address is already in use.');
        await tx`insert into evac.people (campus_id,id,name,email,role,status,password_hash)
          values (${id},'CAMPUS-ADMIN',${adminName},${email},'Admin','active',${hash})`;
      });
      return ok({ campus: { id, name, domains, pendingPlans: 0, running: true, url: '/campus/' + id + '/' }, password, email }, 201);
    }
  }

  if (!campus) return null;
  if (route === 'users/authorize-id' && method === 'POST') {
    await requireUser(context, [platform, 'Admin']);
    return authorizeId(context, setupEmails());
  }
  if ((route === 'users' || route === 'setup/enrollments') && method === 'POST') {
    const actor = await requireUser(context, route === 'setup/enrollments' ? [platform] : [platform, 'Admin']);
    const assignableRoles = actor.role === platform ? campusRoles : requestRoles;
    const email = requiredString(body.email, 'institutional email', 150).toLowerCase();
    const name = requiredString(body.name, 'account name', 120);
    if (!validId(body.id) || !assignableRoles.includes(body.role) || !campus.domains.includes(emailDomain(email))
        || setupEmails().includes(email)) reject(400, 'Enter an approved institutional email, campus ID, and role.');
    const { password, hash } = await issuePassword();
    const [person] = await sql`insert into evac.people (campus_id,id,name,email,role,status,password_hash)
      values (${campus.id},${body.id},${name},${email},${body.role},'active',${hash})
      on conflict (campus_id, id) do update set name = excluded.name, role = excluded.role,
        status = 'active', password_hash = excluded.password_hash, rejection_reason = null,
        session_version = people.session_version + 1, login_attempts = 0, login_window_ends = null
      where people.status = 'locked' and people.email = excluded.email
        and (${actor.role === platform} or people.role <> 'Admin')
      returning id,email,name,role,status,true as "passwordReady"`;
    if (!person) reject(409, 'This campus ID or email is already enrolled.');
    return ok({ user: rosterUser(person), password }, 201);
  }
  if (route === 'users' && method === 'GET') {
    await requireUser(context, [platform, 'Admin']);
    const users = await sql`select id,email,name,role,status,created_at as "createdAt",
        (password_hash is not null) as "passwordReady", registration_verified as "registrationVerified" from evac.people
      where campus_id = ${campus.id} and (status <> 'locked' or password_hash is not null) order by name, id`;
    return ok({ users });
  }

  const personRoute = /^users\/([a-zA-Z0-9_-]{1,64})(?:\/(role|password|access))?$/.exec(route);
  if (!personRoute) return null;
  const [, id, field] = personRoute;
  const actor = await requireUser(context, [platform, 'Admin']);
  if (method === 'PUT' && field === 'access') return changeAccess(context, actor, id);
  const scope = sql`campus_id = ${campus.id} and id = ${id} and (${actor.role === platform} or role <> 'Admin')`;
  if (method === 'PUT' && field === 'role') {
    if (!(actor.role === platform ? campusRoles : requestRoles).includes(body.role)) reject(400, 'Choose an assignable campus role.');
    const [person] = await sql`update evac.people set role = ${body.role},
        face_photo = case when ${body.role} = 'Student' then face_photo else null end,
        session_version = session_version + (role <> ${body.role})::int
      where ${scope} and status = 'active'
      returning id,email,name,role,status,(password_hash is not null) as "passwordReady"`;
    if (!person) reject(404, 'This campus account cannot be changed.');
    return ok({ user: rosterUser(person), message: 'Campus role updated.' });
  }
  if (method === 'PUT' && field === 'password') {
    const { password, hash } = await issuePassword();
    const [person] = await sql`update evac.people set password_hash = ${hash}, status = 'active', rejection_reason = null,
        session_version = session_version + 1, login_attempts = 0, login_window_ends = null
      where ${scope} and status = 'active' returning id,email,name,role,status,true as "passwordReady"`;
    if (!person) reject(404, 'This campus account cannot be changed.');
    return ok({ user: rosterUser(person), password });
  }
  if (method === 'DELETE' && !field) {
    const [person] = await sql`update evac.people set password_hash = null, face_photo = null,
        status = 'locked', registration_verified = false, session_version = session_version + 1
      where ${scope} and (status <> 'locked' or password_hash is not null) returning id`;
    if (!person) reject(404, 'This campus account cannot be removed.');
    return ok({ removedId: person.id, message: 'Person removed from the campus roster.' });
  }
  return null;
}

module.exports = { accounts, requireUser };
