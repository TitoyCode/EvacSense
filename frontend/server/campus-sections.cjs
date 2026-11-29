const { ok, reject, requiredString, validId } = require('./core.cjs');
const { requireUser } = require('./accounts.cjs');
const { load, list } = require('./maps.cjs');
const { faceEnabled, matchPeerFace } = require('./face-verification.cjs');

const idsOf = sections => [...new Set(sections.flatMap(section => section.studentIds))];
const safety = row => row.safeAt ? 'Verified safe' : row.pending ? 'Pending' : 'Unaccounted for';
const drillFields = sql => sql`id::int, name, activated_at as "activatedAt", ended_at as "endedAt", section_rosters`;

async function teacherSectionIds(sql, campus, teacher, drill) {
  const [row] = await sql`select p.teacher_sections, d.section_rosters from evac.people p
    left join evac.drills d on d.campus_id = p.campus_id and d.id = ${drill?.id ?? null}::bigint
    where p.campus_id = ${campus} and p.id = ${teacher}`;
  return idsOf(row?.section_rosters ? row.section_rosters[teacher] || [] : row?.teacher_sections || []);
}

async function studentRows(sql, campus, drill, ids, includeInactive = false) {
  const rows = await sql`select p.id, p.name, r.checked_in_at as "safeAt", r.peer_report_point as "reportedPoint",
    (r.peer_reported_at is not null or r.checkpoint_verified_at is not null or r.clearance_requested_by is not null) as pending
    from evac.people p left join evac.roll_call r on r.campus_id = p.campus_id and r.person_id = p.id
      and r.drill_id = ${drill?.id ?? null}::bigint
    where p.campus_id = ${campus} and p.id = any(${ids}::text[])
      and (${includeInactive} or p.status = 'active' and p.role = 'Student') order by p.name,p.id`;
  return rows.map(row => ({ ...row, status: drill ? safety(row) : 'No drill' }));
}

async function teacherSections(context) {
  const { sql, campus: { id }, method, body, query } = context;
  const teacher = await requireUser(context, ['Teacher']);
  if (method === 'GET') {
    const [person] = await sql`select teacher_sections from evac.people where campus_id = ${id} and id = ${teacher.id}`;
    const drills = await sql`select id::int, name, activated_at as "activatedAt", ended_at as "endedAt"
      from evac.drills where campus_id = ${id} order by id desc limit 50`;
    const selected = query.get('drill');
    if (selected && !/^\d{1,9}$/.test(selected)) reject(400, 'Select a campus drill.');
    const [drill] = await sql`select ${drillFields(sql)} from evac.drills where campus_id = ${id}
      and ${selected ? sql`id = ${Number(selected)}` : sql`ended_at is null`}`;
    if (selected && !drill) reject(404, 'Campus drill not found.');
    const saved = person?.teacher_sections || [];
    const snapshot = drill?.section_rosters ? drill.section_rosters[teacher.id] || [] : saved;
    const studentList = await studentRows(sql, id, drill, idsOf(snapshot), Boolean(drill));
    const byId = new Map(studentList.map(student => [student.id, student]));
    const selectedDrill = drill ? { id: drill.id, name: drill.name, activatedAt: drill.activatedAt, endedAt: drill.endedAt } : null;
    return ok({ sections: saved, drills, selectedDrill,
      monitoring: snapshot.map(section => ({ ...section, students: section.studentIds.map(studentId => byId.get(studentId)).filter(Boolean) })) });
  }

  const sectionId = requiredString(body.id, 'section code', 64);
  if (!validId(sectionId)) reject(400, 'Use letters, numbers, hyphens or underscores in the section code.');
  return sql.begin(async tx => {
    const [person] = await tx`select teacher_sections from evac.people where campus_id = ${id} and id = ${teacher.id}
      and status = 'active' and role = 'Teacher' and session_version = ${teacher.session_version} for update`;
    if (!person) reject(409, 'Your account changed. Sign in again.');
    const previous = person.teacher_sections;
    const next = previous.filter(section => section.id !== sectionId);
    if (method === 'PUT') {
      const name = requiredString(body.name, 'section name', 120);
      const level = requiredString(body.level, 'grade or year level', 60);
      if (next.length >= 25 || !Array.isArray(body.studentIds) || body.studentIds.length > 250 || !body.studentIds.every(validId)) {
        reject(400, 'Save up to 25 sections with up to 250 campus student IDs per section.');
      }
      const studentIds = [...new Set(body.studentIds)];
      const students = await tx`select id from evac.people where campus_id = ${id} and id = any(${studentIds}::text[])
        and role = 'Student' and status = 'active' and password_hash is not null`;
      const found = new Set(students.map(row => row.id));
      const missing = studentIds.filter(studentId => !found.has(studentId));
      if (missing.length) reject(400, `Check these campus student IDs: ${missing.slice(0, 10).join(', ')}.`);
      next.push({ id: sectionId, name, level, studentIds });
    } else if (next.length === previous.length) reject(404, 'Section not found.');
    await tx`update evac.people set teacher_sections = ${tx.json(next)} where campus_id = ${id} and id = ${teacher.id}`;
    return ok({ sections: next });
  });
}

async function peerSections(sql, campus, drill, student) {
  let sections;
  if (drill) {
    const [row] = await sql`select section_rosters from evac.drills where campus_id = ${campus} and id = ${drill.id}`;
    if (row?.section_rosters) sections = Object.values(row.section_rosters).flat();
  }
  if (!sections) {
    const teachers = await sql`select teacher_sections from evac.people where campus_id = ${campus} and role = 'Teacher' and status = 'active'`;
    sections = teachers.flatMap(teacher => teacher.teacher_sections);
  }
  return sections.filter(section => section.studentIds.includes(student));
}

async function peerCheckIn(context, activeDrill) {
  const { sql, campus, method, body } = context;
  const { id } = campus;
  const isPoint = node => node?.id.startsWith('EXIT-') && (!campus.hasCampusOverview || node.campusPosition);
  const student = await requireUser(context, ['Student']);
  if (method === 'GET') {
    const drill = await activeDrill(sql, id);
    const sections = await peerSections(sql, id, drill, student.id);
    const [students, nodes] = await Promise.all([studentRows(sql, id, drill, idsOf(sections).filter(peer => peer !== student.id)), list(sql, id, 'node')]);
    return ok({ activeDrill: drill, photoVerificationAvailable: faceEnabled(campus),
      points: nodes.filter(isPoint).map(({ id, name }) => ({ id, name })),
      students: students.map(peer => ({ ...peer, sections: [...new Set(sections.filter(section => section.studentIds.includes(peer.id)).map(section => section.name))] })) });
  }

  if (!validId(body.studentId) || body.studentId === student.id || !validId(body.pointId) ||
      !body.pointId.startsWith('EXIT-') || !Number.isSafeInteger(body.drillId)) reject(400, 'Select a classmate and an assembly point in the current drill.');
  const drill = await activeDrill(sql, id, true);
  if (drill.id !== body.drillId) reject(409, 'The drill changed. Refresh the classmate list.');
  const sections = await peerSections(sql, id, drill, student.id);
  if (!idsOf(sections).includes(body.studentId)) reject(403, 'You can report a classmate from your section.');
  if (!isPoint(await load(sql, id, 'node', body.pointId))) reject(404, 'Select a mapped assembly point.');
  if (body.consent !== true) reject(400, 'Get your classmate’s agreement before taking their photo.');
  const [target] = await sql`select p.face_photo from evac.people p join evac.roll_call r
    on r.campus_id = p.campus_id and r.person_id = p.id and r.drill_id = ${drill.id}
    where p.campus_id = ${id} and p.id = ${body.studentId} and p.role = 'Student' and p.status = 'active'
    and r.checked_in_at is null and r.peer_reported_at is null`;
  if (!target) reject(409, 'This classmate is unavailable, already reported, or verified safe.');
  await matchPeerFace(context, student.id, body.studentId, target.face_photo, body.photo);

  return sql.begin(async tx => {
    const current = await activeDrill(tx, id, true, true);
    if (current.id !== drill.id) reject(409, 'The drill changed. Refresh the classmate list.');
    const point = await load(tx, id, 'node', body.pointId);
    if (!isPoint(point)) reject(404, 'Select a mapped assembly point.');
    const [reported] = await tx`update evac.roll_call r set peer_reported_at = now(), peer_reported_by = ${student.id},
      peer_report_point_id = ${point.id}, peer_report_point = ${point.name}
      from evac.people p, evac.people reporter where r.campus_id = ${id} and r.drill_id = ${drill.id} and r.person_id = ${body.studentId}
      and p.campus_id = r.campus_id and p.id = r.person_id and p.status = 'active' and p.role = 'Student'
      and p.face_photo = ${target.face_photo}
      and reporter.campus_id = r.campus_id and reporter.id = ${student.id} and reporter.status = 'active'
      and reporter.role = 'Student' and reporter.session_version = ${student.session_version}
      and r.checked_in_at is null and r.peer_reported_at is null returning r.person_id`;
    if (!reported) reject(409, 'This classmate’s check-in changed. Refresh the classmate list.');
    return ok({ message: 'Face matched. The classmate’s check-in is awaiting marshal verification.' });
  });
}

module.exports = { teacherSections, teacherSectionIds, peerCheckIn };
