const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { ok, reject } = require('./core.cjs');
const { takeAuthAttempt } = require('./auth-rate-limit.cjs');

const provider = 'https://faceapi.mxface.ai/api/v3/Face/';
const waitForMarshal = 'Photo verification is unavailable. Check in with a campus marshal.';
const photoKey = () => Buffer.from(process.env.EVACSENSE_FACE_PHOTO_KEY || '', 'base64url');

function faceEnabled(campus) {
  return Boolean(campus && process.env.MXFACE_API_KEY?.trim() && photoKey().length === 32
    && process.env.EVACSENSE_FACE_CAMPUSES?.split(',').some(id => id.trim() === campus.id));
}

function aad(campusId, studentId) {
  return Buffer.from(JSON.stringify([campusId, studentId]));
}

function seal(photo, campusId, studentId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', photoKey(), iv);
  cipher.setAAD(aad(campusId, studentId));
  const encrypted = Buffer.concat([cipher.update(photo, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.');
}

function unseal(value, campusId, studentId) {
  try {
    const [iv, tag, encrypted] = value.split('.').map(part => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', photoKey(), iv);
    decipher.setAAD(aad(campusId, studentId));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    reject(503, waitForMarshal);
  }
}

function jpeg(value) {
  if (typeof value !== 'string' || value.length > 800000 || !value.startsWith('/9j/')
      || value.length % 4 !== 0 || !/^[a-z0-9+/]+={0,2}$/i.test(value)) {
    reject(400, 'Take a new JPEG photo with the camera.');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 4 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) reject(400, 'Take a new JPEG photo with the camera.');
  return value;
}

async function mxface(action, images) {
  let response;
  try {
    response = await fetch(provider + action, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Subscriptionkey: process.env.MXFACE_API_KEY.trim() },
      body: JSON.stringify(images),
      redirect: 'error',
      signal: AbortSignal.timeout(7000),
    });
  } catch {
    reject(503, waitForMarshal);
  }
  if (response.status === 400 || response.status === 422) reject(422, 'Use a well-lit, front-facing photo of one person.');
  if (!response.ok) reject(503, waitForMarshal);
  try { return await response.json(); }
  catch { reject(503, waitForMarshal); }
}

async function faceRequest({ route, method, body, sql, campus }, student) {
  const enabled = faceEnabled(campus);
  if (route === 'auth/photo-status') {
    if (!enabled) return ok({ hasPhoto: false });
    const [person] = await sql`select (face_photo is not null) as "hasPhoto" from evac.people
      where campus_id = ${campus.id} and id = ${student.id} and session_version = ${student.session_version} and status = 'active'`;
    if (!person) reject(403, 'This account does not have access.');
    return ok(person);
  }
  if (route === 'auth/register-photo' && method === 'DELETE') {
    const [person] = await sql`update evac.people set face_photo = null
      where campus_id = ${campus.id} and id = ${student.id} and session_version = ${student.session_version} and status = 'active'
      returning id`;
    if (!person) reject(403, 'This account does not have access.');
    return ok({ hasPhoto: false });
  }
  if (!enabled) reject(503, waitForMarshal);

  if (route === 'auth/register-photo') {
    if (body.consent !== true) reject(400, 'Agree to photo processing before enrolling.');
    const photo = jpeg(body.photoBase64);
    await takeAuthAttempt(sql, `photo-enroll:${campus.id}`, student.id, 4, 600, 'Wait a few minutes before trying another photo.');
    const detection = await mxface('detect', { encoded_image: photo });
    if (!Array.isArray(detection) || detection.length !== 1 || detection[0]?.faces?.length !== 1) {
      reject(422, 'Take a clear photo with exactly one face.');
    }
    const [person] = await sql`update evac.people set face_photo = ${seal(photo, campus.id, student.id)}
      where campus_id = ${campus.id} and id = ${student.id} and session_version = ${student.session_version} and status = 'active'
      returning id`;
    if (!person) reject(403, 'This account does not have access.');
    return ok({ hasPhoto: true, message: 'Check-in photo saved.' });
  }

  if (body.studentId !== student.id) reject(403, 'Use your own campus account for photo verification.');
  const photo = jpeg(body.photo);
  const [entry] = await sql`select r.drill_id::int, p.face_photo
    from evac.roll_call r join evac.drills d on d.campus_id = r.campus_id and d.id = r.drill_id
      join evac.people p on p.campus_id = r.campus_id and p.id = r.person_id
    where r.campus_id = ${campus.id} and r.person_id = ${student.id}
      and d.ended_at is null and r.room_id like 'EXIT-%'
      and r.detection_method = 'auto' and r.observed_at > now() - interval '60 seconds'
      and r.checked_in_at is null and p.status = 'active' and p.session_version = ${student.session_version}`;
  if (!entry) reject(409, 'Wait for a fresh Wi-Fi estimate at the assembly area or check in with a campus marshal.');
  if (!entry.face_photo) reject(409, 'Register a check-in photo on your dashboard or see a campus marshal.');
  await takeAuthAttempt(sql, `photo-checkin:${campus.id}`, student.id, 5, 600, 'Too many photo attempts. Check in with a campus marshal.');
  const baseline = unseal(entry.face_photo, campus.id, student.id);
  const match = await mxface('verify', { encoded_image1: baseline, encoded_image2: photo, compareAllFaces: true });
  if (!Array.isArray(match?.matchedFaces) || match.matchedFaces.length !== 1 || match.matchedFaces[0]?.matchResult !== 1) {
    reject(422, 'Photo did not match. Try again or check in with a campus marshal.');
  }
  const [saved] = await sql`update evac.roll_call r set clearance_requested_by = ${student.id}
    from evac.drills d, evac.people p
    where r.campus_id = ${campus.id} and r.drill_id = ${entry.drill_id} and r.person_id = ${student.id}
      and d.campus_id = r.campus_id and d.id = r.drill_id and d.ended_at is null
      and p.campus_id = r.campus_id and p.id = r.person_id and p.status = 'active'
      and p.session_version = ${student.session_version} and p.face_photo = ${entry.face_photo}
      and r.room_id like 'EXIT-%' and r.detection_method = 'auto'
      and r.observed_at > now() - interval '60 seconds' and r.checked_in_at is null
    returning r.person_id`;
  if (!saved) reject(409, 'Your check-in changed. Return to your dashboard or see a campus marshal.');
  return ok({ message: 'Photo matched. Ask a marshal to confirm your check-in.' });
}

module.exports = { faceEnabled, faceRequest };
