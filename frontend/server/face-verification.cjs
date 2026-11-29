const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { ok, reject } = require('./core.cjs');
const { takeAuthAttempt } = require('./auth-rate-limit.cjs');

const waitForMarshal = 'Photo verification is unavailable. Check in with a campus marshal.';
const photoKey = () => Buffer.from(process.env.EVACSENSE_FACE_PHOTO_KEY || '', 'base64url');

function faceRequired(campus) {
  return Boolean(campus && process.env.EVACSENSE_FACE_CAMPUSES?.split(',').some(id => id.trim() === campus.id));
}

function providerConfig() {
  const apiKey = process.env.COMPREFACE_API_KEY?.trim();
  const minimum = Number(process.env.COMPREFACE_MIN_SIMILARITY || 0.8);
  if (!apiKey || !Number.isFinite(minimum) || minimum <= 0 || minimum > 1) return null;
  try {
    const url = new URL(process.env.COMPREFACE_API_URL);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null;
    url.pathname = url.pathname.replace(/\/+$/, '') + '/api/v1/verification/verify';
    url.searchParams.set('limit', '0');
    url.searchParams.set('det_prob_threshold', '0.85');
    return { url, apiKey, minimum };
  } catch { return null; }
}

function faceEnabled(campus) {
  return faceRequired(campus) && photoKey().length === 32 && Boolean(providerConfig());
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

async function compareFaces(provider, enrolledPhoto, selfie) {
  let response, data;
  try {
    response = await fetch(provider.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': provider.apiKey },
      body: JSON.stringify({ source_image: enrolledPhoto, target_image: selfie }),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    if (response.ok) data = await response.json();
  } catch {
    reject(503, waitForMarshal);
  }
  if (response.status === 400 || response.status === 422) reject(422, 'Use a well-lit, front-facing photo of one person.');
  if (!response.ok || !Array.isArray(data?.result)) reject(503, waitForMarshal);
  const matches = data.result[0]?.face_matches;
  if (data.result.length !== 1 || !Array.isArray(matches) || matches.length !== 1) {
    reject(422, 'Take a clear photo with exactly one face.');
  }
  const score = matches[0]?.similarity;
  if (!Number.isFinite(score) || score < 0 || score > 1) reject(503, waitForMarshal);
  if (score < provider.minimum) reject(422, 'Photo did not match the enrolled face. Try again or see a campus marshal.');
}

async function matchPeerFace({ campus, sql }, reporterId, peerId, enrolledPhoto, photo) {
  if (!faceEnabled(campus)) reject(503, waitForMarshal);
  const selfie = jpeg(photo);
  if (!enrolledPhoto) reject(409, 'This classmate needs to enroll their face first. Ask a campus marshal for help.');
  await takeAuthAttempt(sql, `photo-peer:${campus.id}`, reporterId, 5, 600, 'Too many photo attempts. Ask a campus marshal for help.');
  await compareFaces(providerConfig(), unseal(enrolledPhoto, campus.id, peerId), selfie);
}

async function faceRequest({ route, method, body, sql, campus }, student) {
  if (route === 'auth/photo-status') {
    if (!faceRequired(campus)) return ok({ hasPhoto: false });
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
  const provider = providerConfig();
  if (!faceRequired(campus) || photoKey().length !== 32 || !provider) reject(503, waitForMarshal);

  if (route === 'auth/register-photo') {
    if (body.consent !== true) reject(400, 'Agree to photo processing before enrolling.');
    const photo = jpeg(body.photoBase64);
    await takeAuthAttempt(sql, `photo-enroll:${campus.id}`, student.id, 4, 600, 'Wait a few minutes before trying another photo.');
    const [current] = await sql`select face_photo from evac.people where campus_id = ${campus.id} and id = ${student.id}
      and session_version = ${student.session_version} and status = 'active'`;
    if (!current) reject(403, 'This account does not have access.');
    const baseline = current.face_photo ? unseal(current.face_photo, campus.id, student.id) : photo;
    await compareFaces(provider, baseline, photo);
    const [person] = await sql`update evac.people set face_photo = ${seal(photo, campus.id, student.id)}
      where campus_id = ${campus.id} and id = ${student.id} and session_version = ${student.session_version} and status = 'active'
      and face_photo is not distinct from ${current.face_photo}
      returning id`;
    if (!person) reject(409, 'Your account or enrollment changed. Reload and try again.');
    return ok({ hasPhoto: true, message: 'Check-in photo saved.' });
  }

  if (body.studentId !== student.id) reject(403, 'Use your own campus account for photo verification.');
  const photo = jpeg(body.photo);
  const hasOverview = campus.hasCampusOverview === true;
  const checkpointId = body.checkpointId;
  if (checkpointId != null && (typeof checkpointId !== 'string' || !checkpointId.startsWith('EXIT-') || checkpointId.length > 100)) {
    reject(400, 'Choose the current campus checkpoint.');
  }
  const methodForCampus = hasOverview ? 'checkpoint-wifi' : 'auto';
  const [entry] = await sql`select r.drill_id::int, r.room_id, p.face_photo
    from evac.roll_call r join evac.drills d on d.campus_id = r.campus_id and d.id = r.drill_id
      join evac.people p on p.campus_id = r.campus_id and p.id = r.person_id
      join evac.map_records m on m.campus_id = r.campus_id and m.kind = 'node' and m.id = r.room_id
    where r.campus_id = ${campus.id} and r.person_id = ${student.id}
      and d.ended_at is null and r.room_id like 'EXIT-%'
      and (${checkpointId == null} or r.room_id = ${checkpointId ?? ''})
      and r.detection_method = ${methodForCampus} and r.observed_at > now() - interval '60 seconds'
      and (${!hasOverview} or m.data->'checkpointWifi' is not null)
      and r.checked_in_at is null and p.status = 'active' and p.session_version = ${student.session_version}`;
  if (!entry) reject(409, 'Wait for a fresh Wi-Fi estimate at the assembly area or check in with a campus marshal.');
  if (!entry.face_photo) reject(409, 'Register a check-in photo on your dashboard or see a campus marshal.');
  await takeAuthAttempt(sql, `photo-checkin:${campus.id}`, student.id, 5, 600, 'Too many photo attempts. Check in with a campus marshal.');
  const baseline = unseal(entry.face_photo, campus.id, student.id);
  await compareFaces(provider, baseline, photo);
  const [saved] = await sql.begin(async tx => {
    const [drill] = await tx`select id from evac.drills where campus_id = ${campus.id}
      and id = ${entry.drill_id} and ended_at is null for update`;
    if (!drill) reject(409, 'The drill ended before your check-in could be saved.');
    return tx`update evac.roll_call r set checked_in_at = now(), checked_in_by = ${student.id},
      clearance_requested_by = null, checkpoint_id = r.room_id, checkpoint_name = m.data->>'name',
      checkpoint_verified_at = null, checkpoint_verified_by = null
    from evac.people p, evac.map_records m
    where r.campus_id = ${campus.id} and r.drill_id = ${entry.drill_id} and r.person_id = ${student.id}
      and p.campus_id = r.campus_id and p.id = r.person_id and p.status = 'active'
      and p.session_version = ${student.session_version} and p.face_photo = ${entry.face_photo}
      and m.campus_id = r.campus_id and m.kind = 'node' and m.id = r.room_id
      and (${!hasOverview} or m.data->'checkpointWifi' is not null)
      and r.room_id = ${entry.room_id} and r.detection_method = ${methodForCampus}
      and r.observed_at > now() - interval '60 seconds' and r.checked_in_at is null
    returning r.checkpoint_name`;
  });
  if (!saved) reject(409, 'Your check-in changed. Return to your dashboard or see a campus marshal.');
  return ok({ checkedIn: true, message: `Face matched. You are checked in at ${saved.checkpoint_name}.` });
}

module.exports = { faceEnabled, faceRequired, faceRequest, matchPeerFace };
