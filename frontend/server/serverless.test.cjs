const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createHmac, randomBytes, randomUUID } = require('node:crypto');
const dispatch = require('../api/dispatch.js');
const { database } = require('./core.cjs');
const { estimate } = require('./drills.cjs');
const { shortestRoute } = require('./maps.cjs');
const { verifyStep } = require('./platform-authenticator.cjs');

const fixtureAddress = `2001:db8::${randomUUID().slice(0, 4)}`;

async function request(route, { campus, authorization, method = 'GET', data, query = {} } = {}) {
  const args = new URLSearchParams({ route, ...(campus && { campus }), ...query });
  let status;
  const result = await dispatch({ method, url: '/api/dispatch?' + args, body: data,
    socket: { remoteAddress: fixtureAddress },
    headers: authorization ? { authorization: 'Bearer ' + authorization } : {} }, {
    setHeader() {}, status(code) { status = code; return this; }, json(value) { return value; }, send(value) { return value; },
  });
  return { ...result, status };
}

test('Wi-Fi estimation requires three non-collinear radio observations', () => {
  const nodes = [{ id: 'ROOM-101', name: 'Classroom', building: 'North', floor: 1, xMin: 0, xMax: 20, yMin: 0, yMax: 20 }];
  const anchors = [[2, 2], [10, 2], [4, 12]].map(([x, y], index) => ({ macAddress: String(index), building: 'North', floor: 1, x, y }));
  const readings = anchors.map(anchor => ({ macAddress: anchor.macAddress, rssi: -60 }));
  assert.equal(estimate(nodes, anchors, readings.slice(0, 2)), null);
  assert.equal(estimate(nodes, anchors, readings).roomId, 'ROOM-101');
});

test('authenticator codes match RFC 6238 and expire outside the allowed steps', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.equal(verifyStep(secret, '287082', 59_000), 1);
  assert.equal(verifyStep(secret, '081804', 1_111_111_109_000), 37_037_036);
  assert.equal(verifyStep(secret, '287082', 120_000), null);
});

function currentAuthenticatorCode(setupKey) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...setupKey].map(letter => alphabet.indexOf(letter).toString(2).padStart(5, '0')).join('');
  const secret = Buffer.from(bits.match(/.{8}/g).map(value => parseInt(value, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', secret).update(counter).digest();
  return String((mac.readUInt32BE(mac.at(-1) & 15) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

test('routing ignores a blocked walkway and follows the remaining connected spaces', () => {
  const nodes = ['ROOM-A', 'CORRIDOR-A', 'EXIT-A'].map(id => ({ id, name: id, floor: 1 }));
  const edges = [
    { fromNodeId: 'ROOM-A', toNodeId: 'EXIT-A', weight: 1, isBlocked: true },
    { fromNodeId: 'ROOM-A', toNodeId: 'CORRIDOR-A', weight: 2 },
    { fromNodeId: 'CORRIDOR-A', toNodeId: 'EXIT-A', weight: 3 },
  ];
  assert.deepEqual(shortestRoute(nodes, edges, 'ROOM-A').path.map(node => node.id), nodes.map(node => node.id));
});

test('manual enrollment, scoped maps and drill check-in use the deployed API contract',
  { skip: !process.env.EVACSENSE_TEST_DATABASE_URL }, async () => {
    process.env.EVACSENSE_DATABASE_URL = process.env.EVACSENSE_TEST_DATABASE_URL;
    process.env.EVACSENSE_GOOGLE_CLIENT_ID = 'integration-fixture.apps.googleusercontent.com';
    const platformEmail = `evac.${randomUUID()}@gmail.com`;
    const firstAdmin = `evac-owner.${randomUUID()}@gmail.com`;
    process.env.EVACSENSE_SETUP_ADMINS = firstAdmin;
    process.env.EVACSENSE_ADDITIONAL_SETUP_ADMINS = platformEmail;
    process.env.EVACSENSE_SESSION_KEY = 'only-a-fixture-secret-for-disposable-database-tests';
    process.env.EVACSENSE_MFA_KEY = randomBytes(32).toString('base64url');
    process.env.EVACSENSE_FACE_PHOTO_KEY = randomBytes(32).toString('base64url');
    process.env.MXFACE_API_KEY = 'disposable-face-test-key';
    const jose = await import('jose');
    const keys = await jose.generateKeyPair('RS256', { extractable: true });
    const jwk = { ...await jose.exportJWK(keys.publicKey), kid: 'test-issuer-key', alg: 'RS256' };
    const campus = 'qa-' + randomUUID().slice(0, 8);
    const campusTwo = campus + '-b';
    process.env.EVACSENSE_FACE_CAMPUSES = campus;
    const baseline = Buffer.from([255, 216, 255, 55, 255, 217]).toString('base64');
    const selfie = Buffer.from([255, 216, 255, 56, 255, 217]).toString('base64');
    const mismatch = Buffer.from([255, 216, 255, 57, 255, 217]).toString('base64');
    const fetch = global.fetch;
    global.fetch = async (url, options) => {
      const target = new URL(url);
      if (target.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] });
      if (target.hostname !== 'faceapi.mxface.ai') return fetch(url, options);
      assert.equal(options.headers.Subscriptionkey, process.env.MXFACE_API_KEY);
      const images = JSON.parse(options.body);
      if (target.pathname.endsWith('/detect')) {
        return Response.json([{ faces: images.encoded_image === baseline ? [{}] : [] }]);
      }
      assert.equal(images.encoded_image1, baseline);
      return Response.json({ matchedFaces: [{ matchResult: Number(images.encoded_image2 === selfie) }] });
    };
    const sql = database();
    const makeGoogle = async (email, subject) => {
      const challenge = await request('auth/google-challenge');
      assert.equal(challenge.status, 200);
      return new jose.SignJWT({ email, email_verified: true, nonce: challenge.nonce, name: email.split('@')[0] })
        .setProtectedHeader({ alg: 'RS256', kid: jwk.kid }).setSubject(subject).setIssuedAt()
        .setIssuer('https://accounts.google.com').setAudience(challenge.clientId).setExpirationTime('3m').sign(keys.privateKey);
    };
    const run = (route, authorization, options = {}) => request(route, { campus, authorization, ...options });
    const campusSignIn = (email, password) => run('auth/login', null, { method: 'POST', data: { email, password } });
    try {
      const schema = readFileSync(resolve(__dirname, '../../database/evacsense.sql'), 'utf8')
        .trim().replace(/^begin;\s*|\s*commit;$/g, '');
      await sql.begin(tx => tx.unsafe(schema).simple());
      assert.equal((await request('health')).status, 200);
      const subject = randomUUID();
      const firstAdminCredential = await makeGoogle(firstAdmin, randomUUID());
      const firstAdminPending = await request('auth/google', { method: 'POST', data: { credential: firstAdminCredential } });
      assert.equal(firstAdminPending.mfaRequired, true);
      assert.equal(firstAdminPending.session, undefined);
      const credential = await makeGoogle(platformEmail, subject);
      const factor = (challenge, code) => request('auth/platform-mfa', { method: 'POST', data: { challenge, code } });
      const pending = await request('auth/google', { method: 'POST', data: { credential } });
      assert.equal(pending.mfaRequired, true);
      assert.match(pending.setupKey, /^[A-Z2-7]{32}$/);
      assert.equal(pending.session, undefined);
      const legacy = await new jose.SignJWT({ scope: 'platform', role: 'System Admin', email: platformEmail })
        .setProtectedHeader({ alg: 'HS256' }).setSubject(`setup:${platformEmail}`).setIssuer('evacsense')
        .setAudience('evacsense-api').setIssuedAt().setExpirationTime('1m').sign(Buffer.from(process.env.EVACSENSE_SESSION_KEY));
      assert.equal((await request('platform/campuses', { authorization: legacy })).status, 401);
      assert.equal((await factor(pending.challenge, 'invalid')).status, 401);
      const code = currentAuthenticatorCode(pending.setupKey);
      const enrolledFactor = await factor(pending.challenge, code);
      const platform = enrolledFactor.session.token;
      assert.equal(enrolledFactor.recoveryCodes.length, 8);
      assert.equal((await factor(pending.challenge, code)).status, 401);
      const begin = async () => request('auth/google', { method: 'POST', data: { credential: await makeGoogle(platformEmail, subject) } });
      const returning = await begin();
      assert.equal(returning.setupKey, null);
      assert.equal((await factor(returning.challenge, code)).status, 401);
      const recovery = enrolledFactor.recoveryCodes[0];
      assert.equal((await factor(returning.challenge, recovery)).status, 200);
      const retry = await begin();
      assert.equal((await factor(retry.challenge, recovery)).status, 401);
      for (let attempt = 0; attempt < 3; attempt++) assert.equal((await factor(retry.challenge, 'invalid')).status, 401);
      assert.equal((await factor(retry.challenge, 'invalid')).status, 429);
      let adminPassword;
      for (const id of [campus, campusTwo]) {
        const provisioned = await request('platform/campuses', { authorization: platform, method: 'POST',
          data: { id, name: id, domains: 'campus.test', adminName: 'Campus Admin', email: 'admin@campus.test' } });
        assert.equal(provisioned.status, 201);
        if (id === campus) adminPassword = provisioned.password;
      }
      const admin = (await campusSignIn('admin@campus.test', adminPassword)).session.token;
      assert.equal((await run('campus')).faceVerification, true);
      assert.equal((await request('campus', { campus: campusTwo })).faceVerification, false);
      assert.equal((await run('setup/session', admin)).status, 403);
      assert.equal((await request('users', { campus: campusTwo, authorization: admin })).status, 403);
      assert.equal((await run('auth/google-challenge')).status, 403);
      assert.equal((await run('auth/google', '', { method: 'POST', data: { credential } })).status, 403);
      assert.equal((await run('auth/google-registration', '', { method: 'POST' })).status, 403);
      const enrollment = { id: 'STU-1', name: 'Student', email: 'student@campus.test', role: 'Student' };
      assert.equal((await run('users', '', { method: 'POST', data: enrollment })).status, 401);
      assert.equal((await run('users', admin, { method: 'POST', data: { ...enrollment, role: 'Admin' } })).status, 400);
      const enrolled = await run('users', admin, { method: 'POST', data: enrollment });
      assert.equal(enrolled.status, 201);
      assert.match(enrolled.password, /^[A-Za-z0-9_-]{24}$/);
      const roster = (await run('users', platform)).users;
      assert.equal(roster.find(user => user.id === enrollment.id).passwordReady, true);
      assert.ok(!JSON.stringify(roster).includes(enrolled.password));
      const temporary = { id: 'PLATFORM-QA', name: 'Temporary teacher', email: 'temporary@campus.test', role: 'Teacher' };
      assert.equal((await run('users', platform, { method: 'POST', data: temporary })).status, 201);
      assert.ok((await run('users', admin)).users.some(user => user.id === temporary.id));
      assert.equal((await run('users/PLATFORM-QA', platform, { method: 'DELETE' })).removedId, temporary.id);
      assert.ok(!(await run('users', admin)).users.some(user => user.id === temporary.id));
      assert.equal((await run('users/CAMPUS-ADMIN', admin, { method: 'DELETE' })).status, 404);
      const oldSession = (await campusSignIn(enrollment.email, enrolled.password)).session.token;
      assert.equal((await run('users/STU-1/role', admin, { method: 'PUT', data: { role: 'Teacher' } })).status, 200);
      assert.equal((await run('auth/validate-token', oldSession)).status, 403);
      assert.equal((await campusSignIn(enrollment.email, enrolled.password)).user.role, 'Teacher');
      assert.equal((await run('users/STU-1/role', platform, { method: 'PUT', data: { role: 'Student' } })).status, 200);
      const { password: replacement } = await run('users/STU-1/password', platform, { method: 'PUT' });
      assert.equal((await campusSignIn(enrollment.email, enrolled.password)).status, 401);
      const student = (await campusSignIn(enrollment.email, replacement)).session.token;
      assert.equal((await run('users', student)).status, 403);
      const photoRoute = 'auth/register-photo';
      const register = (photoBase64, consent) => run(photoRoute, student, { method: 'POST', data: { photoBase64, consent } });
      assert.equal((await run('auth/photo-status', student)).hasPhoto, false);
      assert.equal((await register(baseline, false)).status, 400);
      assert.equal((await register(mismatch, true)).status, 422);
      assert.equal((await register(baseline, true)).status, 200);
      const registeredPhoto = await run('auth/photo-status', student);
      assert.equal(registeredPhoto.hasPhoto, true);
      assert.equal(registeredPhoto.photoBase64, undefined);
      const [savedPhoto] = await sql`select face_photo from evac.people where campus_id = ${campus} and id = ${enrollment.id}`;
      assert.ok(savedPhoto.face_photo && savedPhoto.face_photo !== baseline);
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const assetId = randomUUID();
      assert.equal((await run('plan-assets', platform, { method: 'POST', data: { assetId, chunk: 0, content: png } })).status, 200);
      const geometry = { floor: 1, yMin: 0, yMax: 20 };
      const data = { building: 'Library', floors: [{ floor: 1, assetId }], spaces: [
        { ...geometry, id: 'ROOM-LIBRARY', name: 'Library reading room', xMin: 0, xMax: 20, doorX: 20, doorY: 5 },
        { ...geometry, id: 'EXIT-LAWN', name: 'Assembly lawn', xMin: 20, xMax: 40 },
        { ...geometry, id: 'ROOM-ANNEX', name: 'Library annex', xMin: 40, xMax: 60, doorX: 40, doorY: 5 },
      ], links: [
        { fromNodeId: 'ROOM-LIBRARY', toNodeId: 'EXIT-LAWN', weight: 20 },
        { fromNodeId: 'ROOM-ANNEX', toNodeId: 'EXIT-LAWN', weight: 20 },
      ] };
      assert.equal((await run('nav/building-setup', admin, { method: 'POST', data })).status, 403);
      assert.equal((await run('nav/building-setup', platform, { method: 'POST', data })).status, 201);
      assert.equal((await run('nav/route', student, { query: { origin: 'ROOM-LIBRARY' } })).route.destination, 'EXIT-LAWN');
      assert.equal((await run('nav/floor-plan', student, { query: { building: 'Library', floor: '1' } })).assetId, assetId);
      assert.equal((await run('plan-assets/' + assetId + '/0', student)).content, png);
      const demoA = { macAddress: '02:00:00:00:00:01', ssid: 'Demo A', demoRoomId: 'ROOM-LIBRARY' };
      const demoB = { macAddress: '02:00:00:00:00:02', ssid: 'Demo B', demoRoomId: 'ROOM-ANNEX' };
      const saveRadio = (id, point, actor = platform) => run('nav/access-points/' + id, actor, { method: 'PUT', data: point });
      assert.equal((await saveRadio('DEMO-A', demoA, admin)).status, 403);
      assert.equal((await saveRadio('DEMO-A', demoA)).accessPoint.demoRoomId, 'ROOM-LIBRARY');
      assert.equal((await saveRadio('DEMO-B', { ...demoB, demoRoomId: 'EXIT-LAWN' })).status, 400);
      assert.equal((await saveRadio('DEMO-B', { ...demoB, demoRoomId: demoA.demoRoomId })).status, 409);
      assert.equal((await saveRadio('DEMO-B', demoB)).accessPoint.demoRoomId, 'ROOM-ANNEX');
      assert.equal((await run('drill/start', admin, { method: 'POST', data: { name: 'Integration drill' } })).status, 201);
      const locate = (a, b) => run('nav/locate', student, { method: 'POST', data: { scans: [
        { macAddress: demoA.macAddress, rssi: a }, { macAddress: demoB.macAddress, rssi: b },
      ] } });
      const atA = await locate(-52, -69);
      assert.equal(atA.location.method, 'wifi-room-demo');
      assert.equal(atA.route.origin, demoA.demoRoomId);
      assert.equal(atA.location.x, 10);
      assert.equal((await locate(-55, -57)).location, null);
      const atB = await locate(-74, -54);
      assert.equal(atB.route.origin, demoB.demoRoomId);
      assert.equal(atB.location.matchedAccessPoints, 2);
      const liveRoom = (await run('presence/occupancy', admin)).rooms.find(room => room.roomId === demoB.demoRoomId);
      assert.equal(liveRoom.demoCount, 1);
      assert.equal(liveRoom.autoRSSI, 0);
      assert.equal((await run('nav/access-points/DEMO-B', admin, { method: 'DELETE' })).status, 403);
      assert.equal((await run('nav/access-points/DEMO-B', platform, { method: 'DELETE' })).removedId, 'DEMO-B');
      assert.equal((await locate(-52, -69)).location, null);
      assert.equal((await run('checkin/detect', student, { method: 'POST' })).status, 409);
      const verify = (photo, studentId = enrollment.id) => run('checkin/face', student, { method: 'POST', data: { studentId, photo } });
      assert.equal((await verify(selfie)).status, 409);
      assert.equal((await verify(selfie, temporary.id)).status, 403);
      await sql`update evac.roll_call set room_id = 'EXIT-LAWN', detection_method = 'auto', observed_at = now()
        where campus_id = ${campus} and person_id = ${enrollment.id}`;
      assert.equal((await run('checkin/detect', student, { method: 'POST' })).status, 200);
      assert.equal((await verify(mismatch)).status, 422);
      assert.equal((await verify(selfie)).status, 200);
      const occupancy = await run('presence/occupancy', admin);
      assert.equal(occupancy.arrivedCount, 0);
      assert.equal(occupancy.missingList.find(person => person.userId === enrollment.id).faceVerified, true);
      assert.equal((await run('checkin/distress', student, { method: 'POST' })).status, 200);
      assert.equal((await run('presence/occupancy', admin)).distressCount, 1);
      assert.equal((await run('checkin/clear/STU-1', admin, { method: 'PUT' })).status, 200);
      assert.equal((await run('presence/occupancy', admin)).arrivedCount, 1);
      assert.equal((await run('users/STU-1', admin, { method: 'DELETE' })).status, 200);
      assert.ok(!(await run('users', platform)).users.some(user => user.id === enrollment.id));
      assert.equal((await sql`select face_photo from evac.people where campus_id = ${campus} and id = ${enrollment.id}`)[0].face_photo, null);
      assert.equal((await run('auth/validate-token', student)).status, 403);
      assert.equal((await campusSignIn(enrollment.email, replacement)).status, 401);
      assert.equal((await run('presence/occupancy', admin)).arrivedCount, 1);
      assert.equal((await run('users', platform, { method: 'POST', data: { ...enrollment, email: 'someone-else@campus.test' } })).status, 409);
      const readded = await run('users', platform, { method: 'POST', data: enrollment });
      assert.equal(readded.status, 201);
      assert.ok((await run('users', admin)).users.some(user => user.id === enrollment.id));
      assert.ok((await campusSignIn(enrollment.email, readded.password)).session.isValid);
      assert.equal((await run('auth/validate-token', student)).status, 403);
    } finally {
      global.fetch = fetch;
      await sql.end();
    }
  });
