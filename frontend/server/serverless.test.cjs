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

async function request(route, { campus, authorization, method = 'GET', data, query = {}, headers = {} } = {}) {
  const args = new URLSearchParams({ route, ...(campus && { campus }), ...query });
  let status;
  const result = await dispatch({ method, url: '/api/dispatch?' + args, body: data,
    socket: { remoteAddress: fixtureAddress },
    headers: { ...headers, ...(authorization && { authorization: 'Bearer ' + authorization }) } }, {
    setHeader() {}, status(code) { status = code; return this; }, json(value) { return value; }, send(value) { return value; },
  });
  return { ...result, status };
}

test('three non-collinear radios refine the estimate on the detected floor', () => {
  const nodes = [{ id: 'ROOM-101', name: 'Classroom', building: 'North', floor: 1, xMin: 0, xMax: 20, yMin: 0, yMax: 20 }];
  const anchors = [[2, 2], [10, 2], [4, 12]].map(([x, y], index) => ({ macAddress: String(index), building: 'North', floor: 1, x, y }));
  const readings = anchors.map(anchor => ({ macAddress: anchor.macAddress, rssi: -60 }));
  assert.equal(estimate(nodes, anchors, readings.slice(0, 2)).method, 'wifi-floor-anchor');
  const located = estimate(nodes, anchors, readings);
  assert.equal(located.method, 'wifi-weighted-centroid');
  assert.equal(located.roomId, 'ROOM-101');
  assert.ok(Math.abs(located.x - 16 / 3) < 1e-9);
});

test('one router per floor picks the strongest registered floor and nearest room by X/Y', () => {
  const space = (id, floor, xMin, xMax) => ({ id, name: id, building: 'North', floor, xMin, xMax, yMin: 0, yMax: 10 });
  const nodes = [space('ROOM-101', 1, 0, 10), space('ROOM-102', 1, 20, 30),
    space('CORRIDOR-A', 1, 10, 20), space('ROOM-201', 2, 0, 30), space('EXIT-LAWN', 1, 10, 20)];
  const ground = { macAddress: '02:00:00:00:00:01', building: 'North', floor: 1, x: 18, y: 7 };
  const second = { macAddress: '02:00:00:00:00:02', building: 'North', floor: 2, x: 8, y: 6 };
  const find = (groundRssi, secondRssi) => estimate(nodes, [ground, second], [
    { macAddress: ground.macAddress, rssi: groundRssi }, { macAddress: second.macAddress, rssi: secondRssi },
    { macAddress: '02:00:00:00:00:03', rssi: -30 },
  ]);
  const lower = find(-55, -71);
  assert.equal(lower.roomId, 'ROOM-102');
  assert.equal(lower.floor, 1);
  assert.deepEqual([lower.x, lower.y, lower.matchedAccessPoints], [20, 7, 1]);
  const upper = find(-69, -53);
  assert.equal(upper.floor, 2);
  assert.equal(upper.roomId, 'ROOM-201');
  assert.deepEqual([upper.x, upper.y], [8, 6]);
  assert.equal(find(-65, -65), null);
  assert.equal(find(-91, -87), null);
  const connected = estimate(nodes, [ground, second], [{ macAddress: ground.macAddress, rssi: -45 }],
    { macAddress: second.macAddress, rssi: -65 });
  assert.equal(connected.floor, 2);
  assert.equal(connected.method, 'wifi-connected-floor');
  assert.equal(estimate(nodes, [ground, second], [], { macAddress: '02:00:00:00:00:00', rssi: -50 }), null);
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
    process.env.COMPREFACE_API_URL = 'https://face-test.example/campus';
    process.env.COMPREFACE_API_KEY = 'disposable-face-test-key';
    process.env.RESEND_API_KEY = 'disposable-registration-test-key';
    const jose = await import('jose');
    const keys = await jose.generateKeyPair('RS256', { extractable: true });
    const jwk = { ...await jose.exportJWK(keys.publicKey), kid: 'test-issuer-key', alg: 'RS256' };
    const campus = 'qa-' + randomUUID().slice(0, 8);
    const campusTwo = campus + '-b';
    process.env.EVACSENSE_FACE_CAMPUSES = campus;
    const baseline = Buffer.from([255, 216, 255, 55, 255, 217]).toString('base64');
    const selfie = Buffer.from([255, 216, 255, 56, 255, 217]).toString('base64');
    const mismatch = Buffer.from([255, 216, 255, 57, 255, 217]).toString('base64');
    const groupPhoto = Buffer.from([255, 216, 255, 58, 255, 217]).toString('base64');
    const registrationEmails = [];
    const fetch = global.fetch;
    global.fetch = async (url, options) => {
      const target = new URL(url);
      if (target.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] });
      if (target.href === 'https://api.resend.com/emails') {
        assert.equal(options.headers.Authorization, `Bearer ${process.env.RESEND_API_KEY}`);
        registrationEmails.push(JSON.parse(options.body));
        return Response.json({ id: 'test-registration-receipt' });
      }
      if (target.hostname !== 'face-test.example') return fetch(url, options);
      assert.equal(target.pathname, '/campus/api/v1/verification/verify');
      assert.equal(target.searchParams.get('limit'), '0');
      assert.equal(options.headers['x-api-key'], process.env.COMPREFACE_API_KEY);
      const images = JSON.parse(options.body);
      if (images.target_image === groupPhoto) return Response.json({ result: [{ face_matches: [{ similarity: 0.98 }, { similarity: 0.2 }] }] });
      if (images.source_image === mismatch) return Response.json({ result: [] });
      assert.equal(images.source_image, baseline);
      const similarity = [baseline, selfie].includes(images.target_image) ? 0.97 : 0.42;
      return Response.json({ result: [{ face_matches: [{ similarity }] }] });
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
      const checkpointMigration = readFileSync(resolve(__dirname, '../../supabase/migrations/20261120114013_campus_drill_checkpoint_verification.sql'), 'utf8')
        .trim().replace(/^begin;\s*|\s*commit;$/g, '');
      await sql.begin(tx => tx.unsafe(checkpointMigration).simple());
      const registrationMigration = readFileSync(resolve(__dirname, '../../supabase/migrations/20261120194115_campus_registration_sections_and_peer_reports.sql'), 'utf8')
        .trim().replace(/^begin;\s*|\s*commit;$/g, '');
      await sql.begin(tx => tx.unsafe(registrationMigration).simple());
      assert.equal((await request('health')).status, 200);
      const requestUniversityRegistration = data => request('university-registrations', { method: 'POST', data,
        headers: { 'content-type': 'application/json; charset=utf-8' } });
      const registration = { university: 'Sample University', contactName: 'Campus Contact',
        email: 'registrar@campus.test', details: 'Map and drill setup', to: 'ignored@campus.test' };
      assert.equal((await request('university-registrations')).status, 405);
      assert.equal((await requestUniversityRegistration({ ...registration, email: 'invalid\r\nBcc: test@campus.test' })).status, 400);
      assert.equal(registrationEmails.length, 0);
      assert.equal((await requestUniversityRegistration(registration)).status, 201);
      assert.equal(registrationEmails.length, 1);
      assert.deepEqual(registrationEmails[0].to, ['evacsense@gmail.com']);
      assert.equal(registrationEmails[0].reply_to, registration.email);
      assert.match(registrationEmails[0].text, /University: Sample University[\s\S]*Map and drill setup/);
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
      const secondDomain = `${campusTwo}.test`;
      for (const id of [campus, campusTwo]) {
        const provisioned = await request('platform/campuses', { authorization: platform, method: 'POST',
          data: { id, name: id, domains: id === campus ? 'campus.test' : `campus.test, ${secondDomain}`,
            adminName: 'Campus Admin', email: 'admin@campus.test' } });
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
      const enrollment = { id: 'STU-1', name: 'Student', email: `student-${campus}@campus.test`, role: 'Student' };
      assert.equal((await run('users', '', { method: 'POST', data: enrollment })).status, 401);
      assert.equal((await run('users', admin, { method: 'POST', data: { ...enrollment, role: 'Admin' } })).status, 400);
      const enrolled = await run('users', admin, { method: 'POST', data: enrollment });
      assert.equal(enrolled.status, 201);
      assert.match(enrolled.password, /^[A-Za-z0-9_-]{24}$/);
      const mobileLogin = (email, password) => request('auth/mobile-login', { method: 'POST', data: { email, password } });
      const mobile = await mobileLogin(` ${enrollment.email.toUpperCase()} `, enrolled.password);
      assert.equal(mobile.status, 200);
      assert.equal(mobile.campusId, campus);
      assert.equal((await run('auth/validate-token', mobile.session.token)).status, 200);
      assert.equal((await request('auth/validate-token', { campus: campusTwo, authorization: mobile.session.token })).status, 403);
      const secondEnrolled = await request('users', { campus: campusTwo, authorization: platform, method: 'POST',
        data: { ...enrollment, email: `teacher@${secondDomain}`, role: 'Teacher' } });
      assert.equal(secondEnrolled.status, 201);
      const secondMobile = await mobileLogin(`teacher@${secondDomain}`, secondEnrolled.password);
      assert.equal(secondMobile.status, 200);
      assert.equal(secondMobile.campusId, campusTwo);
      assert.equal((await run('auth/validate-token', secondMobile.session.token)).status, 403);
      assert.equal((await mobileLogin(enrollment.email, 'wrong-password')).status, 401);
      assert.equal((await mobileLogin(`teacher@unregistered-${campus}.test`, secondEnrolled.password)).status, 401);
      const duplicate = await request('users', { campus: campusTwo, authorization: platform, method: 'POST',
        data: { ...enrollment, id: 'STU-2' } });
      assert.equal(duplicate.status, 201);
      assert.equal((await mobileLogin(enrollment.email, enrolled.password)).status, 401);
      assert.equal((await campusSignIn(enrollment.email, enrolled.password)).status, 200);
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
      assert.equal((await register(mismatch, true)).status, 422);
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
      const scannedAlert = await run('checkin/distress', student, { method: 'POST', data: {
        location: 'Client-provided place', scans: [{ macAddress: demoA.macAddress, rssi: -74 }, { macAddress: demoB.macAddress, rssi: -54 }],
      } });
      assert.equal(scannedAlert.location, 'Library annex · Library · Floor 1 (two-router demo estimate)');
      const liveRoom = (await run('presence/occupancy', admin)).rooms.find(room => room.roomId === demoB.demoRoomId);
      assert.equal(liveRoom.demoCount, 1);
      assert.equal(liveRoom.autoRSSI, 0);
      assert.equal((await run('nav/access-points/DEMO-B', admin, { method: 'DELETE' })).status, 403);
      assert.equal((await run('nav/access-points/DEMO-B', platform, { method: 'DELETE' })).removedId, 'DEMO-B');
      assert.equal((await locate(-52, -69)).location, null);
      const floorRadio = { macAddress: '02:00:00:00:00:03', ssid: 'Library floor 1', building: 'Library', floor: 1, x: 44, y: 6 };
      assert.equal((await saveRadio('FLOOR-LIBRARY', floorRadio)).status, 200);
      const floorScan = { scans: [{ macAddress: floorRadio.macAddress, rssi: -59 }] };
      const locateFloor = endpoint => run(endpoint, student, { method: 'POST', data: floorScan });
      const floorPosition = await locateFloor('nav/locate');
      assert.equal(floorPosition.location.method, 'wifi-floor-anchor');
      assert.equal(floorPosition.location.roomId, 'ROOM-ANNEX');
      assert.equal(floorPosition.route.origin, 'ROOM-ANNEX');
      assert.equal((await locateFloor('presence/scan')).location.status, 'estimated');
      assert.equal((await locateFloor('checkin/distress')).location, 'Library annex · Library · Floor 1 (Wi-Fi estimate)');
      assert.equal((await run('nav/access-points/FLOOR-LIBRARY', admin, { method: 'DELETE' })).status, 403);
      assert.equal((await run('nav/access-points/FLOOR-LIBRARY', platform, { method: 'DELETE' })).removedId, 'FLOOR-LIBRARY');
      assert.equal((await locateFloor('nav/locate')).location, null);
      const assignFloor = (actor, data = floorRadio, method = 'PUT', campusId = campus) =>
        run('nav/floor-wifi', actor, { method, data, campus: campusId });
      assert.equal((await assignFloor(student)).status, 403);
      assert.equal((await assignFloor(admin, floorRadio, 'PUT', campusTwo)).status, 403);
      assert.equal((await assignFloor(admin, { ...floorRadio, x: 1000 })).status, 400);
      const assigned = await assignFloor(admin, { ...floorRadio, macAddress: floorRadio.macAddress.replaceAll(':', '-') });
      assert.equal(assigned.status, 200);
      assert.equal(assigned.accessPoint.floorWifi, true);
      assert.equal((await run('nav/floor-wifi', admin)).accessPoints[0].macAddress, floorRadio.macAddress);
      assert.equal((await assignFloor(admin, { ...floorRadio, macAddress: demoA.macAddress })).status, 409);
      const useConnected = endpoint => run(endpoint, student, { method: 'POST',
        data: { scans: [], connectedWifi: { macAddress: floorRadio.macAddress, rssi: -57 } },
      });
      const activeConnection = await useConnected('nav/locate');
      assert.equal(activeConnection.location.method, 'wifi-connected-floor');
      assert.equal(activeConnection.route.origin, 'ROOM-ANNEX');
      assert.equal((await useConnected('checkin/distress')).location, 'Library annex · Library · Floor 1 (Wi-Fi estimate)');
      assert.equal((await run('nav/nodes', platform, { method: 'POST', data: {
        ...geometry, floor: 2, id: 'ROOM-UPSTAIRS', name: 'Upper classroom', building: 'Library', xMin: 40, xMax: 60,
      } })).status, 201);
      const upstairs = { ...floorRadio, floor: 2 };
      const oldUpstairsBssid = '02:00:00:00:00:04';
      const existingUpstairs = (await assignFloor(admin, { ...upstairs, macAddress: oldUpstairsBssid })).accessPoint;
      assert.equal((await assignFloor(admin, upstairs)).status, 409);
      const transfer = { ...upstairs, moveFromId: assigned.accessPoint.id, expectedBssid: oldUpstairsBssid };
      assert.equal((await assignFloor(admin, { ...transfer, x: 1000 })).status, 400);
      assert.equal((await useConnected('nav/locate')).location.floor, 1);
      const movedRouter = await assignFloor(admin, transfer);
      assert.equal(movedRouter.accessPoint.id, existingUpstairs.id);
      assert.deepEqual(movedRouter.accessPoints.map(radio => [radio.floor, radio.macAddress]), [[2, floorRadio.macAddress]]);
      assert.equal((await useConnected('nav/locate')).location.roomId, 'ROOM-UPSTAIRS');
      assert.equal((await assignFloor(admin, { ...upstairs, expectedBssid: oldUpstairsBssid }, 'DELETE')).status, 409);
      const removedRouter = await assignFloor(admin, { ...upstairs, expectedBssid: floorRadio.macAddress }, 'DELETE');
      assert.equal(removedRouter.removedId, movedRouter.accessPoint.id);
      assert.deepEqual(removedRouter.accessPoints, []);
      assert.equal((await useConnected('nav/locate')).location, null);
      const demoTransfer = await assignFloor(admin, { ...floorRadio, macAddress: demoA.macAddress, moveFromId: 'DEMO-A' });
      assert.equal(demoTransfer.accessPoint.macAddress, demoA.macAddress);
      assert.deepEqual(demoTransfer.demoRadios, []);
      assert.equal((await assignFloor(admin, floorRadio, 'DELETE')).status, 200);
      assert.equal((await run('checkin/detect', student, { method: 'POST' })).status, 409);
      const verify = (photo, studentId = enrollment.id) => run('checkin/face', student, { method: 'POST', data: { studentId, photo } });
      assert.equal((await verify(selfie)).status, 409);
      assert.equal((await verify(selfie, temporary.id)).status, 403);
      await sql`update evac.roll_call set room_id = 'EXIT-LAWN', detection_method = 'auto', observed_at = now()
        where campus_id = ${campus} and person_id = ${enrollment.id}`;
      assert.equal((await run('checkin/detect', student, { method: 'POST' })).status, 200);
      assert.equal((await verify(mismatch)).status, 422);
      assert.equal((await verify(selfie)).checkedIn, true);
      const occupancy = await run('presence/occupancy', admin);
      assert.equal(occupancy.arrivedCount, 1);
      assert.equal(occupancy.timeline.find(person => person.userId === enrollment.id).method, 'Self check-in · Face matched');
      assert.equal((await run('checkin/distress', student, { method: 'POST' })).location, 'Assembly lawn · Library · Floor 1 (Wi-Fi estimate)');
      assert.equal((await run('presence/occupancy', admin)).distressCount, 1);
      assert.equal((await run('checkin/clear/STU-1', admin, { method: 'PUT' })).status, 409);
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

      assert.equal((await run('drill/conclude', admin, { method: 'POST' })).status, 200);
      const addPerson = (id, role) => run('users', platform, { method: 'POST',
        data: { id, role, name: id, email: `${id.toLowerCase()}@campus.test` } });
      const [owner, visitor, coordinator] = await Promise.all([addPerson('CLASS-TEACHER', 'Teacher'),
        addPerson('POINT-TEACHER', 'Teacher'), addPerson('CHECKPOINT-COORD', 'Drill Coordinator')]);
      assert.ok([owner, visitor, coordinator].every(result => result.status === 201));
      const ownerToken = (await campusSignIn(owner.user.email, owner.password)).session.token;
      const visitorToken = (await campusSignIn(visitor.user.email, visitor.password)).session.token;
      const participantToken = (await campusSignIn(enrollment.email, readded.password)).session.token;
      const uploadClass = (actor, studentIds) => run('teacher/class-list', actor, { method: 'PUT', data: { studentIds } });
      assert.equal((await uploadClass(participantToken, [enrollment.id])).status, 403);
      assert.equal((await uploadClass(ownerToken, ['NOT-ENROLLED'])).status, 400);
      assert.deepEqual((await uploadClass(ownerToken, [enrollment.id])).studentIds, [enrollment.id]);
      const link = (fromNodeId, toNodeId, weight) => run('nav/edges', platform, { method: 'POST', data: { fromNodeId, toNodeId, weight } });
      assert.equal((await run('nav/nodes', platform, { method: 'POST', data: { ...geometry, id: 'EXIT-COURTYARD', name: 'Courtyard', building: 'Library', xMin: 61, xMax: 70 } })).status, 201);
      assert.equal((await run('nav/nodes', platform, { method: 'POST', data: { ...geometry, id: 'ROOM-ENGINEERING', name: 'Engineering room', building: 'Engineering', xMin: 1, xMax: 20 } })).status, 201);
      assert.equal((await link('ROOM-LIBRARY', 'ROOM-ANNEX', 10)).status, 201);
      assert.equal((await link('ROOM-LIBRARY', 'ROOM-ENGINEERING', 10)).status, 201);
      assert.equal((await link('ROOM-LIBRARY', 'EXIT-COURTYARD', 1)).status, 201);
      const pointChange = { assignedBuildings: ['Library', 'Engineering'], position: { anchorId: 'ROOM-ANNEX', x: 73, y: 16 } };
      const changePoint = (actor, data) => run('nav/assembly/EXIT-LAWN', actor, { method: 'PUT', data });
      assert.equal((await changePoint(ownerToken, pointChange)).status, 403);
      assert.equal((await changePoint(admin, { ...pointChange, assignedBuildings: ['Unknown'] })).status, 400);
      const moved = await changePoint(admin, pointChange);
      assert.equal(moved.status, 200);
      assert.equal((moved.node.xMin + moved.node.xMax) / 2, 73);
      for (const origin of ['ROOM-LIBRARY', 'ROOM-ENGINEERING']) {
        assert.equal((await run('nav/route', participantToken, { query: { origin } })).route.destination, 'EXIT-LAWN');
      }
      await sql`update evac.campuses set map_directory = ${sql.json({ name: 'Fixture campus', buildings: [{
        id: 'B1', name: 'Library', xMin: 0, xMax: 25, yMin: 0, yMax: 25,
      }, { id: 'B2', name: 'Engineering', xMin: 45, xMax: 70, yMin: 25, yMax: 50 },
      { id: 'B3', name: 'Workshop', xMin: 75, xMax: 95, yMin: 30, yMax: 50 }] })} where id = ${campus}`;
      assert.equal((await run('nav/route', participantToken, { query: { origin: 'ROOM-LIBRARY' } })).route.campusHandoff.checkpointId, null);
      const draftCheckpoint = { name: 'Campus gate checkpoint', campusPosition: { x: 34, y: 19 }, campusBuildings: ['Library'] };
      const createCheckpoint = (actor, data) => run('nav/assembly', actor, { method: 'POST', data });
      assert.equal((await createCheckpoint(ownerToken, draftCheckpoint)).status, 403);
      assert.equal((await createCheckpoint(admin, { ...draftCheckpoint, campusPosition: { x: 12, y: 12 } })).status, 400);
      assert.equal((await createCheckpoint(admin, { ...draftCheckpoint, campusPosition: { x: 900, y: 100 } })).status, 400);
      assert.equal((await createCheckpoint(admin, { ...draftCheckpoint, campusBuildings: ['Not Workspaces'] })).status, 400);
      const createdCheckpoint = await createCheckpoint(admin, draftCheckpoint);
      assert.equal(createdCheckpoint.status, 201);
      const outdoorPointId = createdCheckpoint.node.id;
      const relocatedPosition = { x: 38, y: 35 };
      const checkpointEdit = await run(`nav/assembly/${outdoorPointId}`, admin, { method: 'PUT', data: {
        ...draftCheckpoint, name: 'Outdoor checkpoint', campusPosition: relocatedPosition, campusBuildings: ['Library', 'Engineering'],
        campusGuides: { Engineering: [[34, 32], [36, 33]] },
        checkpointWifi: { bssid: '02:12:34:56:78:90', minimumRssi: -60 },
      } });
      assert.equal(checkpointEdit.status, 200);
      const outdoorPoint = (await run('nav/nodes', participantToken)).nodes.find(node => node.id === outdoorPointId);
      assert.equal(outdoorPoint.name, 'Outdoor checkpoint');
      assert.deepEqual(outdoorPoint.campusPosition, relocatedPosition);
      assert.deepEqual(outdoorPoint.campusBuildings, ['Library', 'Engineering']);
      assert.deepEqual(outdoorPoint.campusGuides.Engineering, [[34, 32], [36, 33]]);
      assert.equal(outdoorPoint.checkpointWifi, undefined);
      assert.equal(outdoorPoint.checkpointWifiConfigured, true);
      const checkinRadio = '02:12:34:56:78:90';
      const workshop = { building: 'Workshop', floor: 3, x: null, y: null, macAddress: checkinRadio };
      assert.equal((await assignFloor(admin, workshop)).status, 409);
      assert.equal((await assignFloor(admin, { ...workshop, building: 'Another campus', moveFromId: outdoorPointId })).status, 400);
      const workshopRouter = await assignFloor(admin, { ...workshop, moveFromId: outdoorPointId });
      assert.equal(workshopRouter.accessPoint.positionMode, 'floor');
      assert.equal(workshopRouter.checkpoints.find(point => point.id === outdoorPointId).checkpointWifi, undefined);
      const locateWorkshop = await run('nav/locate', participantToken, { method: 'POST',
        data: { scans: [], connectedWifi: { macAddress: checkinRadio, rssi: -55 } } });
      assert.equal(locateWorkshop.location.method, 'wifi-building-floor');
      assert.equal(locateWorkshop.location.building, 'Workshop');
      assert.equal(locateWorkshop.location.floor, 3);
      assert.equal(locateWorkshop.route, null);
      const checkinSetup = { checkpointId: outdoorPointId, minimumRssi: -60, macAddress: checkinRadio,
        moveFromId: workshopRouter.accessPoint.id, expectedBssid: null };
      assert.equal((await assignFloor(ownerToken, checkinSetup)).status, 403);
      const checkinSaved = await assignFloor(admin, checkinSetup);
      assert.deepEqual(checkinSaved.checkpoints.find(point => point.id === outdoorPointId).checkpointWifi,
        { bssid: checkinRadio, minimumRssi: -60 });
      assert.deepEqual(checkinSaved.checkpoints.find(point => point.id === outdoorPointId).campusBuildings, ['Library', 'Engineering']);
      assert.deepEqual(checkinSaved.checkpoints.find(point => point.id === outdoorPointId).campusGuides, outdoorPoint.campusGuides);
      assert.ok(!checkinSaved.accessPoints.some(anchor => anchor.building === 'Workshop'));
      const removedCheckin = await assignFloor(admin, { checkpointId: outdoorPointId, expectedBssid: checkinRadio }, 'DELETE');
      assert.equal(removedCheckin.checkpoints.find(point => point.id === outdoorPointId).checkpointWifi, undefined);
      assert.deepEqual(removedCheckin.checkpoints.find(point => point.id === outdoorPointId).campusPosition, relocatedPosition);
      assert.equal((await assignFloor(admin, { checkpointId: outdoorPointId, minimumRssi: -60, macAddress: checkinRadio })).status, 200);
      const placedIndoor = await changePoint(admin, { ...draftCheckpoint, name: moved.node.name });
      assert.equal(placedIndoor.node.xMin, moved.node.xMin);
      assert.deepEqual(placedIndoor.node.assignedBuildings, moved.node.assignedBuildings);
      const libraryRoute = (await run('nav/route', participantToken, { query: { origin: 'ROOM-LIBRARY' } })).route;
      assert.equal(libraryRoute.destination, 'EXIT-LAWN');
      assert.equal(libraryRoute.campusHandoff.checkpointId, 'EXIT-LAWN');
      assert.equal(libraryRoute.campusHandoff.exitConnection, 'EXIT-LAWN');
      assert.ok(libraryRoute.path.every(node => !node.id.startsWith('EXIT-')));
      const engineeringRoute = (await run('nav/route', participantToken, { query: { origin: 'ROOM-ENGINEERING' } })).route;
      assert.equal(engineeringRoute.campusHandoff.checkpointId, outdoorPointId);
      assert.equal(engineeringRoute.campusHandoff.exitConnection, 'EXIT-LAWN');
      assert.ok(engineeringRoute.path.every(node => !node.id.startsWith('EXIT-')));
      const blockExit = isBlocked => run('nav/block', admin, { method: 'POST', data: { edgeId: 'EXIT-LAWN:ROOM-ANNEX', isBlocked } });
      assert.equal((await blockExit(true)).status, 200);
      assert.equal((await run('nav/route', participantToken, { query: { origin: 'ROOM-LIBRARY' } })).status, 404);
      assert.equal((await blockExit(false)).status, 200);
      const checkpointDrill = await run('drill/start', admin, { method: 'POST', data: { name: 'Checkpoint integration drill' } });
      assert.equal(checkpointDrill.status, 201);
      assert.equal((await run('checkin/detect', participantToken, { method: 'POST' })).status, 409);
      const scanAtCheckpoint = rssi => run('nav/locate', participantToken, { method: 'POST',
        data: { scans: [], connectedWifi: { macAddress: checkinRadio, rssi } } });
      assert.equal((await scanAtCheckpoint(-75)).checkpointArrival, undefined);
      const detected = (await scanAtCheckpoint(-51)).checkpointArrival;
      assert.equal(detected.id, outdoorPointId);
      assert.equal(detected.connected, true);
      assert.equal(detected.requested, false);
      assert.equal((await run('checkin/detect', participantToken, { method: 'POST', data: { checkpointId: 'EXIT-WRONG' } })).status, 409);
      const checkpointAlert = await run('checkin/distress', participantToken, { method: 'POST', data: {
        scans: [{ macAddress: '02:12:34:56:78:90', rssi: -52 }],
      } });
      const checkpointCoordinator = (await campusSignIn(coordinator.user.email, coordinator.password)).session.token;
      assert.equal(checkpointAlert.location, `${outdoorPoint.name} · Campus checkpoint (checkpoint Wi-Fi estimate)`);
      assert.equal((await run('presence/occupancy', checkpointCoordinator)).distressList[0].location, checkpointAlert.location);
      await sql`update evac.roll_call set observed_at = now() - interval '2 minutes'
        where campus_id = ${campus} and drill_id = ${checkpointDrill.activeDrill.id} and person_id = ${enrollment.id}`;
      assert.match((await run('checkin/distress', participantToken, { method: 'POST' })).location, /^Last known · /);
      const faceOptions = await run('campus');
      assert.equal(faceOptions.faceVerification, true);
      assert.equal(faceOptions.faceVerificationRequired, true);
      const verifyAtCheckpoint = (photo, checkpointId = outdoorPointId) => run('checkin/face', participantToken, {
        method: 'POST', data: { studentId: enrollment.id, photo, checkpointId },
      });
      assert.equal((await run(photoRoute, participantToken, { method: 'POST', data: { photoBase64: baseline, consent: true } })).status, 200);
      assert.equal((await verifyAtCheckpoint(selfie)).status, 409);
      await scanAtCheckpoint(-51);
      assert.equal((await verifyAtCheckpoint(selfie, 'EXIT-WRONG')).status, 409);
      const providerEndpoint = process.env.COMPREFACE_API_URL;
      delete process.env.COMPREFACE_API_URL;
      try {
        const unavailable = await run('campus');
        assert.equal(unavailable.faceVerification, false);
        assert.equal(unavailable.faceVerificationRequired, true);
        assert.equal((await verifyAtCheckpoint(selfie)).status, 503);
        assert.equal((await run('checkin/detect', participantToken, { method: 'POST' })).status, 409);
      } finally { process.env.COMPREFACE_API_URL = providerEndpoint; }
      assert.equal((await verifyAtCheckpoint(groupPhoto)).status, 422);
      assert.equal((await verifyAtCheckpoint(mismatch)).status, 422);
      assert.equal((await scanAtCheckpoint(-51)).checkpointArrival.requested, false);
      assert.equal((await verifyAtCheckpoint(selfie)).checkedIn, true);
      assert.equal((await run('checkin/detect', participantToken, { method: 'POST' })).status, 409);
      assert.equal((await scanAtCheckpoint(-51)).checkpointArrival.confirmed, true);
      const arrived = await run('presence/occupancy', admin);
      assert.equal(arrived.arrivedCount, 1);
      assert.ok(!arrived.missingList.some(person => person.userId === enrollment.id));
      assert.equal((await run('drill/conclude', admin, { method: 'POST' })).status, 200);
      const staffDrill = await run('drill/start', admin, { method: 'POST', data: { name: 'Staff checkpoint drill' } });
      const checkpointAction = (actor, action, pointId = 'EXIT-COURTYARD') => run(`teacher/checkpoint/${action}`, actor,
        { method: 'POST', data: { studentId: enrollment.id, pointId, drillId: staffDrill.activeDrill.id } });
      assert.equal((await checkpointAction(ownerToken, 'safe')).status, 409);
      assert.equal((await checkpointAction(visitorToken, 'verify', 'EXIT-UNKNOWN')).status, 404);
      const external = await run('teacher/checkpoint', visitorToken, { query: { point: 'EXIT-COURTYARD', student: enrollment.id } });
      assert.equal(external.students.find(row => row.id === enrollment.id).inClass, false);
      assert.equal((await checkpointAction(visitorToken, 'verify')).status, 200);
      assert.equal((await checkpointAction(visitorToken, 'verify')).status, 200);
      assert.equal((await checkpointAction(visitorToken, 'safe')).status, 409);
      const notified = (await run('teacher/checkpoint', ownerToken, { query: { point: 'EXIT-LAWN' } })).students[0];
      assert.equal(notified.inClass, true);
      assert.equal(notified.checkpointName, 'Courtyard');
      assert.equal(notified.verifiedBy, 'POINT-TEACHER');
      assert.equal(notified.safeAt, null);
      assert.equal((await checkpointAction(ownerToken, 'safe')).status, 200);
      assert.equal((await run('presence/occupancy', admin)).arrivedCount, 1);
      assert.ok((await run('teacher/checkpoint', visitorToken, { query: { point: 'EXIT-COURTYARD' } })).students[0].safeAt);

      const authorizedStudent = { id: '26-8123-001', email: `peer-${campus}@campus.test`, role: 'Student' };
      const authorizedTeacher = { id: '00-0026-123', email: `teacher-${campus}@campus.test`, role: 'Teacher' };
      const signup = { ...authorizedStudent, name: 'Peer Student', password: `personal-${randomUUID()}` };
      const authorize = (token, data) => run('users/authorize-id', token, { method: 'POST', data });
      const registerCampus = (data, campusId) => request('auth/register-campus', { campus: campusId, method: 'POST', data });
      const access = (id, action) => run(`users/${id}/access`, admin, { method: 'PUT', data: { action } });
      assert.equal((await run('campus')).campusRegistration, true);
      for (const id of ['PEER-1', '26-8123-01', '２６-8123-001', '26-8123-001\n']) {
        assert.equal((await registerCampus({ ...signup, id })).status, 400);
        assert.equal((await authorize(admin, { ...authorizedStudent, id })).status, 400);
      }
      assert.equal((await authorize(ownerToken, authorizedStudent)).status, 403);
      assert.equal((await registerCampus(signup)).status, 409);
      assert.equal((await authorize(admin, authorizedStudent)).status, 201);
      assert.equal((await access(authorizedStudent.id, 'approve')).status, 409);
      assert.equal((await registerCampus(signup, campusTwo)).status, 409);
      assert.equal((await registerCampus({ ...signup, role: 'Teacher' })).status, 409);
      assert.equal((await registerCampus({ ...signup, email: `fake-${campus}@campus.test` })).status, 409);
      const applied = await registerCampus(signup);
      assert.equal(applied.status, 201);
      assert.equal(applied.session, undefined);
      assert.equal((await campusSignIn(signup.email, signup.password)).status, 401);
      assert.equal((await access(signup.id, 'approve')).user.status, 'active');
      const beforeDeactivation = await campusSignIn(signup.email, signup.password);
      assert.equal(beforeDeactivation.status, 200);
      assert.equal((await access(signup.id, 'deactivate')).user.status, 'locked');
      assert.equal((await run('auth/validate-token', beforeDeactivation.session.token)).status, 403);
      assert.equal((await campusSignIn(signup.email, signup.password)).status, 401);
      assert.equal((await access(signup.id, 'activate')).user.status, 'active');
      const peerToken = (await campusSignIn(signup.email, signup.password)).session.token;
      assert.equal((await authorize(admin, authorizedTeacher)).status, 201);
      assert.equal((await registerCampus({ ...signup, ...authorizedTeacher, name: 'New Teacher' }, campus)).status, 201);
      assert.equal((await access(authorizedTeacher.id, 'reject')).user.status, 'Rejected');
      assert.equal((await campusSignIn(authorizedTeacher.email, signup.password)).status, 401);

      const section = { id: 'BSCS-1A', name: 'Computer Science A', level: 'Year 1', studentIds: [enrollment.id, signup.id] };
      const sectionSave = (data, method = 'PUT') => run('teacher/sections', ownerToken, { method, data });
      assert.equal((await sectionSave({ ...section, studentIds: ['OTHER-CAMPUS'] })).status, 400);
      assert.equal((await sectionSave(section)).status, 200);
      assert.equal((await run('teacher/sections', peerToken)).status, 403);
      assert.equal((await run('drill/conclude', admin, { method: 'POST' })).status, 200);
      assert.deepEqual((await run('student/peers', peerToken)).students.map(row => row.id), [enrollment.id]);
      const sectionDrill = await run('drill/start', admin, { method: 'POST', data: { name: 'Section integration drill' } });
      assert.equal(sectionDrill.status, 201);
      const sectionDrillId = sectionDrill.activeDrill.id;
      const peerReport = (actor, studentId, pointId = outdoorPointId, photo = selfie, consent = true) => run('student/peers', actor,
        { method: 'POST', data: { studentId, pointId, drillId: sectionDrillId, photo, consent } });
      assert.equal((await run('student/peers', ownerToken)).status, 403);
      assert.equal((await peerReport(peerToken, 'OTHER-SECTION')).status, 403);
      assert.equal((await peerReport(peerToken, enrollment.id, 'EXIT-UNKNOWN')).status, 404);
      assert.equal((await peerReport(peerToken, enrollment.id, outdoorPointId, selfie, false)).status, 400);
      assert.equal((await peerReport(peerToken, enrollment.id, outdoorPointId, '')).status, 400);
      assert.equal((await peerReport(peerToken, enrollment.id, outdoorPointId, mismatch)).status, 422);
      assert.equal((await run('student/peers', peerToken)).students[0].status, 'Unaccounted for');
      assert.equal((await peerReport(peerToken, enrollment.id)).status, 200);
      assert.equal((await run('student/peers', peerToken)).students[0].status, 'Pending');
      assert.equal((await run('teacher/checkpoint', visitorToken, { query: { point: outdoorPointId } })).students[0].reportedPoint, outdoorPoint.name);
      const sectionCheckpoint = (actor, action) => run(`teacher/checkpoint/${action}`, actor,
        { method: 'POST', data: { studentId: enrollment.id, pointId: outdoorPointId, drillId: sectionDrillId } });
      assert.equal((await sectionCheckpoint(ownerToken, 'safe')).status, 409);
      assert.equal((await sectionCheckpoint(visitorToken, 'verify')).status, 200);
      assert.equal((await sectionCheckpoint(ownerToken, 'safe')).status, 409);
      const marshalConfirm = (actor, data) => run(`checkin/clear/${enrollment.id}`, actor, { method: 'PUT', data });
      const currentReport = { drillId: sectionDrillId, peerReportPointId: outdoorPointId };
      assert.equal((await marshalConfirm(ownerToken, currentReport)).status, 403);
      assert.equal((await marshalConfirm(checkpointCoordinator, { ...currentReport, drillId: staffDrill.activeDrill.id })).status, 409);
      assert.equal((await marshalConfirm(checkpointCoordinator, { ...currentReport, peerReportPointId: 'EXIT-WRONG' })).status, 409);
      assert.equal((await marshalConfirm(checkpointCoordinator, currentReport)).status, 200);
      assert.equal((await run('student/peers', peerToken)).students[0].status, 'Verified safe');
      assert.equal((await sectionSave({ id: section.id }, 'DELETE')).status, 200);
      assert.equal((await run('drill/conclude', admin, { method: 'POST' })).status, 200);
      const historical = await run('teacher/sections', ownerToken, { query: { drill: sectionDrillId } });
      assert.equal(historical.sections.length, 0);
      assert.equal(historical.monitoring[0].students.find(row => row.id === enrollment.id).status, 'Verified safe');

      const removeCheckpoint = (actor, pointId, campusId = campus) =>
        run(`nav/assembly/${pointId}`, actor, { method: 'DELETE', campus: campusId });
      assert.equal((await removeCheckpoint(ownerToken, outdoorPointId)).status, 403);
      assert.equal((await removeCheckpoint(admin, outdoorPointId, campusTwo)).status, 403);
      const removalDrill = await run('drill/start', admin, { method: 'POST', data: { name: 'Checkpoint removal test' } });
      const removalDrillId = removalDrill.activeDrill.id;
      assert.equal((await scanAtCheckpoint(-51)).checkpointArrival.id, outdoorPointId);
      await sql`update evac.roll_call set checkpoint_id = ${outdoorPointId}, checkpoint_name = ${outdoorPoint.name},
        clearance_requested_by = ${enrollment.id}, peer_report_point_id = ${outdoorPointId}, peer_report_point = ${outdoorPoint.name}, peer_reported_at = now()
        where campus_id = ${campus} and drill_id = ${removalDrillId} and person_id = ${enrollment.id}`;
      assert.equal((await removeCheckpoint(admin, outdoorPointId)).removedId, outdoorPointId);
      assert.equal((await removeCheckpoint(admin, outdoorPointId)).status, 404);
      assert.equal((await scanAtCheckpoint(-51)).checkpointArrival, undefined);
      const registry = await run('nav/floor-wifi', admin);
      assert.ok(!registry.checkpoints.some(point => point.id === outdoorPointId));
      assert.equal(registry.campusDirectory.buildings.length, 3);
      const [pendingAfterDelete] = await sql`select room_id, checkpoint_id, peer_report_point_id from evac.roll_call
        where campus_id = ${campus} and drill_id = ${removalDrillId} and person_id = ${enrollment.id}`;
      assert.deepEqual(Object.values(pendingAfterDelete), [null, null, null]);
      const [completed] = await sql`select checkpoint_id, checkpoint_name, checked_in_at from evac.roll_call
        where campus_id = ${campus} and drill_id = ${sectionDrillId} and person_id = ${enrollment.id}`;
      assert.equal(completed.checkpoint_id, outdoorPointId);
      assert.equal(completed.checkpoint_name, outdoorPoint.name);
      assert.ok(completed.checked_in_at);
      assert.equal((await assignFloor(admin, workshop)).status, 200);
      assert.equal((await removeCheckpoint(admin, 'EXIT-LAWN')).removedId, 'EXIT-LAWN');
      const indoor = (await run('nav/nodes', admin)).nodes.find(node => node.id === 'EXIT-LAWN');
      assert.equal(indoor.campusPosition, undefined);
      assert.equal(indoor.xMin, moved.node.xMin);
      assert.equal((await run('nav/route', participantToken, { query: { origin: 'ROOM-LIBRARY' } })).route.campusHandoff.exitConnection, 'EXIT-LAWN');
      assert.equal((await run('drill/conclude', admin, { method: 'POST' })).status, 200);

      for (const [accountEmail, currentPassword] of [[enrollment.email, readded.password], [owner.user.email, owner.password],
        [coordinator.user.email, coordinator.password], ['admin@campus.test', adminPassword]]) {
        const before = await campusSignIn(accountEmail, currentPassword);
        const newPassword = `personal-${randomUUID()}`;
        const change = password => run('auth/password', before.session.token, { method: 'PUT', data: { currentPassword: password, newPassword } });
        assert.equal((await change('incorrect password')).status, 401);
        const changed = await change(currentPassword);
        assert.equal(changed.status, 200);
        assert.equal(changed.user.role, before.user.role);
        assert.equal((await run('auth/validate-token', before.session.token)).status, 403);
        assert.equal((await run('auth/validate-token', changed.session.token)).status, 200);
        assert.equal((await campusSignIn(accountEmail, currentPassword)).status, 401);
        assert.equal((await campusSignIn(accountEmail, newPassword)).status, 200);
      }
    } finally {
      global.fetch = fetch;
      await sql.end();
    }
  });
