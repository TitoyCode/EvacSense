const postgres = require('postgres');

const campusRoles = ['Admin', 'Drill Coordinator', 'Teacher', 'Student'];
const requestRoles = campusRoles.slice(1);
const operationsRoles = ['Admin', 'Drill Coordinator'];
const participantRoles = ['Teacher', 'Student'];
const mapReaders = ['System Admin', ...campusRoles];

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function reject(status, message) { throw new HttpError(status, message); }
function ok(details = {}, status = 200) { return { status, body: { status: 'success', ...details } }; }
function requiredString(value, label, max = 100) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) reject(400, `Enter a valid ${label}.`);
  return value.trim();
}
function validId(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}
function emailDomain(email) {
  return /^[^@\s]+@[^@\s]+$/.test(email) ? email.split('@')[1] : '';
}
function displayUser({ id, email, name, role, status }) { return { id, email, name, role, status, department: '' }; }

let db;
function database() {
  if (db) return db;
  const url = process.env.EVACSENSE_DATABASE_URL;
  if (!url || !/^postgres(?:ql)?:\/\//.test(url)) reject(503, 'The EvacSense cloud database is awaiting configuration.');
  const certificate = process.env.EVACSENSE_DATABASE_CA;
  db = postgres(url, {
    max: 2, prepare: false, idle_timeout: 15, connect_timeout: 8,
    ssl: { rejectUnauthorized: true, ...(certificate ? { ca: certificate.replace(/\\n/g, '\n') } : {}) },
  });
  return db;
}

async function campusRecord(sql, id) {
  if (!id) return null;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 40) reject(404, 'Campus workspace not found.');
  const [record] = await sql`select id, name, domains, (map_directory is not null) as "hasCampusOverview"
    from evac.campuses where id = ${id}`;
  if (!record) reject(404, 'Campus workspace not found.');
  return record;
}

module.exports = { campusRoles, requestRoles, operationsRoles, participantRoles, mapReaders,
  HttpError, reject, ok, requiredString, validId, emailDomain, displayUser, database, campusRecord };
