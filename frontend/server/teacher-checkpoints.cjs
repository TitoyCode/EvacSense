const { reject, ok, validId } = require('./core.cjs');
const { requireUser } = require('./accounts.cjs');
const { list } = require('./maps.cjs');
const { teacherSectionIds } = require('./campus-sections.cjs');

async function teacherCheckpoints(context, activeDrill) {
  const { sql, campus: { id }, route, method, body, query } = context;
  if (route === 'teacher/class-list' && ['GET', 'PUT'].includes(method)) {
    const teacher = await requireUser(context, ['Teacher']);
    if (method === 'GET') {
      const [row] = await sql`select teacher_class_ids as "studentIds" from evac.people where campus_id = ${id} and id = ${teacher.id}`;
      return ok(row);
    }
    if (!Array.isArray(body.studentIds) || body.studentIds.length > 250 || !body.studentIds.every(validId)) {
      reject(400, 'Upload up to 250 campus student IDs.');
    }
    const studentIds = [...new Set(body.studentIds)];
    const students = await sql`select id from evac.people where campus_id = ${id} and id = any(${studentIds}::text[])
      and role = 'Student' and status = 'active' and password_hash is not null`;
    const found = new Set(students.map(student => student.id));
    const unknown = studentIds.filter(studentId => !found.has(studentId));
    if (unknown.length) reject(400, `These IDs are not active campus students: ${unknown.slice(0, 10).join(', ')}${unknown.length > 10 ? ' and more' : ''}.`);
    const [updated] = await sql`update evac.people set teacher_class_ids = ${studentIds}
      where campus_id = ${id} and id = ${teacher.id} and role = 'Teacher' and status = 'active'
      and session_version = ${teacher.session_version} returning id`;
    if (!updated) reject(409, 'Your account changed. Sign in again.');
    return ok({ studentIds });
  }

  if (route === 'teacher/checkpoint' && method === 'GET') {
    const teacher = await requireUser(context, ['Teacher']);
    const pointId = query.get('point') || '';
    const studentId = query.get('student') || '';
    if ((pointId && !validId(pointId)) || (studentId && !validId(studentId))) reject(400, 'Enter a valid checkpoint or student ID.');
    const [drill, nodes] = await Promise.all([activeDrill(sql, id), list(sql, id, 'node')]);
    const sectionIds = await teacherSectionIds(sql, id, teacher.id, drill);
    const points = nodes.filter(node => node.id.startsWith('EXIT-')).map(({ id, name }) => ({ id, name }));
    if (pointId && !points.some(point => point.id === pointId)) reject(404, 'Select a checkpoint on the campus map.');
    const students = await sql`select p.id, p.name, (p.id = any(t.teacher_class_ids) or p.id = any(${sectionIds}::text[])) as "inClass",
      r.checkpoint_name as "checkpointName", r.checkpoint_verified_at as "verifiedAt", verifier.name as "verifiedBy",
      r.checked_in_at as "safeAt", r.peer_report_point as "reportedPoint"
      from evac.people t join evac.people p on p.campus_id = t.campus_id
      left join evac.roll_call r on r.campus_id = p.campus_id and r.person_id = p.id and r.drill_id = ${drill?.id ?? null}::bigint
      left join evac.people verifier on verifier.campus_id = r.campus_id and verifier.id = r.checkpoint_verified_by
      where t.campus_id = ${id} and t.id = ${teacher.id} and p.role = 'Student' and p.status = 'active' and p.password_hash is not null
        and (p.id = any(t.teacher_class_ids) or p.id = any(${sectionIds}::text[]) or ${Boolean(pointId)} and r.person_id is not null and (
          p.id = ${studentId} or r.checkpoint_id = ${pointId} or r.peer_report_point_id = ${pointId} or (r.room_id = ${pointId} and r.detection_method in ('auto','checkpoint-wifi')
            and r.observed_at > now() - interval '60 seconds')))
      order by "inClass" desc, p.name, p.id limit 500`;
    return ok({ activeDrill: drill, points, students });
  }

  if (method === 'POST' && ['teacher/checkpoint/verify', 'teacher/checkpoint/safe'].includes(route)) {
    const teacher = await requireUser(context, ['Teacher']);
    if (!validId(body.studentId) || !Number.isSafeInteger(body.drillId)) reject(400, 'Select a student from the current drill.');
    return sql.begin(async tx => {
      const drill = await activeDrill(tx, id, true, true);
      if (body.drillId !== drill.id) reject(409, 'The drill changed. Refresh the checkpoint list.');
      if (route.endsWith('/verify')) {
        if (!validId(body.pointId) || !body.pointId.startsWith('EXIT-')) reject(400, 'Select the checkpoint where you are verifying the student.');
        const [point] = await tx`select data->>'name' as name from evac.map_records
          where campus_id = ${id} and kind = 'node' and id = ${body.pointId}`;
        if (!point) reject(404, 'This checkpoint is no longer on the map.');
        const [updated] = await tx`update evac.roll_call r set checkpoint_id = ${body.pointId}, checkpoint_name = ${point.name},
          checkpoint_verified_by = ${teacher.id}, checkpoint_verified_at = now() from evac.people p, evac.people t
          where r.campus_id = ${id} and r.drill_id = ${drill.id} and r.person_id = ${body.studentId}
          and p.campus_id = r.campus_id and p.id = r.person_id and p.role = 'Student' and p.status = 'active'
          and t.campus_id = r.campus_id and t.id = ${teacher.id} and t.role = 'Teacher' and t.status = 'active'
          and t.session_version = ${teacher.session_version}
          and r.checkpoint_verified_at is null and r.checked_in_at is null returning r.person_id`;
        if (!updated) {
          const [existing] = await tx`select checkpoint_id, checkpoint_verified_by from evac.roll_call
            where campus_id = ${id} and drill_id = ${drill.id} and person_id = ${body.studentId}`;
          if (existing?.checkpoint_id !== body.pointId || existing.checkpoint_verified_by !== teacher.id) {
            reject(409, 'This student is unavailable for verification or already recorded at a checkpoint.');
          }
        }
        return ok({ message: 'Checkpoint verification shared with the class teacher.' });
      }

      const sectionIds = await teacherSectionIds(tx, id, teacher.id, drill);
      const [student] = await tx`update evac.roll_call r set checked_in_at = coalesce(r.checked_in_at, now()),
        checked_in_by = coalesce(r.checked_in_by, ${teacher.id}) from evac.people t, evac.people p
        where t.campus_id = ${id} and t.id = ${teacher.id} and t.role = 'Teacher' and t.status = 'active'
        and t.session_version = ${teacher.session_version} and (r.person_id = any(t.teacher_class_ids) or r.person_id = any(${sectionIds}::text[]))
        and p.campus_id = r.campus_id and p.id = r.person_id and p.role = 'Student' and p.status = 'active'
        and r.campus_id = ${id} and r.drill_id = ${drill.id} and r.person_id = ${body.studentId}
        and r.checkpoint_verified_at is not null and r.peer_reported_at is null returning r.person_id`;
      if (!student) reject(409, 'Class teachers can mark students safe after staff checkpoint verification. Peer reports need a marshal.');
      return ok({ message: 'Student marked safe in the campus drill.' });
    });
  }
  return null;
}

module.exports = { teacherCheckpoints };
