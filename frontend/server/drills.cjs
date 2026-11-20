const { reject, ok, requiredString, campusRoles, operationsRoles, participantRoles } = require('./core.cjs');
const { requireUser } = require('./accounts.cjs');
const { list, load, shortestRoute, validDemoRoom } = require('./maps.cjs');
const { faceRequest } = require('./face-verification.cjs');

const secondsBetween = (start, end) => Math.max(0, Math.floor((new Date(end) - new Date(start)) / 1000));
const duration = seconds => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
const isAssembly = id => typeof id === 'string' && id.startsWith('EXIT-');
const roomDemo = 'wifi-room-demo';

async function active(sql, campusId, required = false) {
  const [drill] = await sql`select id::int, name, activated_at as "activatedAt", ended_at as "endedAt"
    from evac.drills where campus_id = ${campusId} and ended_at is null`;
  if (!drill && required) reject(409, 'There is no active drill for this campus.');
  return drill || null;
}

function estimate(nodes, anchors, scans) {
  if (!Array.isArray(scans) || scans.length > 256) reject(400, 'Supply up to 256 measured Wi-Fi signals.');
  const measured = new Map();
  for (const reading of scans) {
    if (typeof reading?.macAddress !== 'string' || !Number.isFinite(reading.rssi) || reading.rssi < -85 || reading.rssi > -20) continue;
    const mac = reading.macAddress.toLowerCase();
    measured.set(mac, Math.max(measured.get(mac) ?? -Infinity, reading.rssi));
  }
  return coordinateLocation(nodes, anchors, measured) || demoLocation(nodes, anchors, measured);
}

function coordinateLocation(nodes, anchors, measured) {
  const groups = new Map();
  let total = 0;
  for (const anchor of anchors) {
    if (anchor.demoRoomId) continue;
    const signal = measured.get(anchor.macAddress);
    if (signal === undefined) continue;
    const key = JSON.stringify([anchor.building, anchor.floor]);
    const group = groups.get(key) || { anchors: [], strength: 0 };
    const weight = Math.pow(10, (signal + 100) / 10);
    total += weight;
    group.anchors.push({ ...anchor, weight });
    group.strength += weight;
    groups.set(key, group);
  }
  const strongest = [...groups.values()].sort((a, b) => b.strength - a.strength)[0];
  if (!strongest || strongest.anchors.length < 3 || strongest.strength / total < 0.65) return null;
  const [first, ...others] = strongest.anchors;
  const noncollinear = others.some((b, index) => others.slice(index + 1).some(c =>
    Math.abs((b.x - first.x) * (c.y - first.y) - (b.y - first.y) * (c.x - first.x)) > 0.0001));
  if (!noncollinear) return null;
  const x = strongest.anchors.reduce((sum, point) => sum + point.x * point.weight, 0) / strongest.strength;
  const y = strongest.anchors.reduce((sum, point) => sum + point.y * point.weight, 0) / strongest.strength;
  const area = node => (node.xMax - node.xMin) * (node.yMax - node.yMin);
  const room = nodes.filter(node => node.building === first.building && node.floor === first.floor &&
    x >= node.xMin && x <= node.xMax && y >= node.yMin && y <= node.yMax)
    .sort((a, b) => Number(a.id.startsWith('CORRIDOR')) - Number(b.id.startsWith('CORRIDOR')) || area(a) - area(b))[0];
  if (!room) return null;
  return { roomId: room.id, building: room.building, floor: room.floor, name: room.name,
    x, y, matchedAccessPoints: strongest.anchors.length, method: 'wifi-weighted-centroid', observedAt: new Date().toISOString() };
}

function demoLocation(nodes, anchors, measured) {
  const byId = new Map(nodes.filter(validDemoRoom).map(room => [room.id, room]));
  const signals = new Map();
  for (const anchor of anchors) {
    const room = byId.get(anchor.demoRoomId);
    const rssi = measured.get(anchor.macAddress);
    if (!room || rssi === undefined || room.building !== anchor.building || room.floor !== anchor.floor) continue;
    if (rssi > (signals.get(room.id)?.rssi ?? -Infinity)) signals.set(room.id, { room, rssi });
  }
  const [first, second] = [...signals.values()].sort((a, b) => b.rssi - a.rssi);
  if (!second || first.rssi < -70 || first.rssi - second.rssi < 8) return null;
  const { room } = first;
  if (room.building !== second.room.building || room.floor !== second.room.floor) return null;
  return { roomId: room.id, building: room.building, floor: room.floor, name: room.name,
    x: (room.xMin + room.xMax) / 2, y: (room.yMin + room.yMax) / 2,
    matchedAccessPoints: 2, method: roomDemo, observedAt: new Date().toISOString() };
}

async function record(sql, campusId, drillId, person, room, method) {
  await sql`insert into evac.roll_call (campus_id, drill_id, person_id, room_id, detection_method, observed_at)
    values (${campusId}, ${drillId}, ${person}, ${room}, ${method}, now())
    on conflict (campus_id, drill_id, person_id) do update
    set room_id = excluded.room_id, detection_method = excluded.detection_method, observed_at = excluded.observed_at`;
}

async function snapshot(sql, campus, drill) {
  const [nodes, people] = await Promise.all([
    list(sql, campus, 'node'),
    sql`select r.*, p.name, p.email, p.role from evac.roll_call r join evac.people p
      on p.campus_id = r.campus_id and p.id = r.person_id where r.campus_id = ${campus} and r.drill_id = ${drill.id}`,
  ]);
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rooms = new Map();
  const floors = new Map();
  const missingList = [], unverifiedList = [], distressList = [], timeline = [];
  for (const person of people) {
    const room = byId.get(person.room_id);
    if (room) {
      const metric = rooms.get(room.id) || { roomId: room.id, roomName: room.name, floor: room.floor, totalHeadcount: 0, autoRSSI: 0, manualOverride: 0, demoCount: 0 };
      metric.totalHeadcount++;
      if (person.detection_method === 'auto') metric.autoRSSI++;
      if (person.detection_method === 'manual') metric.manualOverride++;
      if (person.detection_method === 'demo') metric.demoCount++;
      rooms.set(room.id, metric);
      const floor = floors.get(room.floor) || { floor: room.floor, totalOccupants: 0, evacuated: 0, remaining: 0 };
      floor.totalOccupants++;
      if (person.checked_in_at) floor.evacuated++;
      else floor.remaining++;
      floors.set(room.floor, floor);
    }
    const identity = { userId: person.person_id, name: person.name, email: person.email, department: '' };
    if (!room) unverifiedList.push(identity);
    if (!person.checked_in_at) {
      const waiting = person.clearance_requested_by || (isAssembly(person.room_id) && person.detection_method === 'auto'
        && secondsBetween(person.observed_at, new Date()) <= 60);
      missingList.push({ ...identity, originRoom: room?.name || 'Location unconfirmed', roomRecordedAt: person.observed_at,
        roomDemo: person.detection_method === 'demo',
        faceVerified: person.clearance_requested_by === person.person_id,
        status: waiting ? 'Pending Marshal Clearance' : 'Awaiting check-in' });
    } else timeline.push({ ...identity, relativeTime: duration(secondsBetween(drill.activatedAt, person.checked_in_at)),
      timestamp: person.checked_in_at, method: 'Marshal confirmed' });
    if (person.distress_at) distressList.push({ ...identity, location: person.distress_location, timestamp: person.distress_at });
  }
  return { totalParticipants: people.length, arrivedCount: timeline.length, distressCount: distressList.length, missingList,
    unverifiedList, distressList, timeline: timeline.sort((a, b) => a.timestamp - b.timestamp),
    rooms: [...rooms.values()], floorClearances: [...floors.values()].sort((a, b) => a.floor - b.floor) };
}

function csvCell(value) {
  let text = String(value ?? '');
  if (/^\s*[=+\-@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

async function drills(context) {
  if (!context.campus) return null;
  const { sql, route, method, body, campus: { id } } = context;
  if (route === 'drill/active' && method === 'GET') {
    await requireUser(context, campusRoles);
    return ok({ activeDrill: await active(sql, id) });
  }
  if (route === 'drill/start' && method === 'POST') {
    await requireUser(context, operationsRoles);
    const name = requiredString(body.name, 'drill name', 140);
    const drill = await sql.begin(async tx => {
      const [created] = await tx`insert into evac.drills (campus_id, name) values (${id}, ${name})
        on conflict do nothing returning id::int, name, activated_at as "activatedAt"`;
      if (!created) reject(409, 'Conclude the active drill before starting another.');
      await tx`insert into evac.roll_call (campus_id, drill_id, person_id)
        select campus_id, ${created.id}, id from evac.people
        where campus_id = ${id} and status = 'active' and role in ('Student','Teacher')`;
      return created;
    });
    return ok({ activeDrill: drill, message: 'Drill started.' }, 201);
  }
  if (route === 'drill/conclude' && method === 'POST') {
    await requireUser(context, operationsRoles);
    const [ended] = await sql`update evac.drills set ended_at = now() where campus_id = ${id} and ended_at is null returning id`;
    if (!ended) reject(409, 'There is no active drill to conclude.');
    return ok({ message: 'Drill concluded.' });
  }
  if (route === 'presence/occupancy' && method === 'GET') {
    await requireUser(context, operationsRoles);
    const drill = await active(sql, id);
    return ok({ activeDrill: drill, ...(drill && await snapshot(sql, id, drill)) });
  }
  if (route === 'reports/list' && method === 'GET') {
    await requireUser(context, operationsRoles);
    const rows = await sql`select id::int, name, activated_at as "activatedAt", ended_at as "endedAt"
      from evac.drills where campus_id = ${id} order by id desc`;
    return ok({ drills: rows });
  }
  const report = /^reports\/(report|export\/csv)\/(\d{1,9})$/.exec(route);
  if (report && method === 'GET') {
    await requireUser(context, operationsRoles);
    const [drill] = await sql`select id::int, name, activated_at as "activatedAt", ended_at as "endedAt"
      from evac.drills where campus_id = ${id} and id = ${Number(report[2])}`;
    if (!drill) reject(404, 'Drill record not found.');
    const data = await snapshot(sql, id, drill);
    if (report[1] === 'report') return ok({ report: { ...drill, totalParticipants: data.totalParticipants,
      evacuatedCount: data.arrivedCount, missingCount: data.missingList.length, floorClearance: data.floorClearances,
      clearTime: duration(secondsBetween(drill.activatedAt, drill.endedAt || new Date())), timeline: data.timeline, distressLogs: data.distressList } });
    const csv = ['Campus ID,Name,Status', ...data.timeline.map(person => [person.userId, person.name, 'Present'].map(csvCell).join(',')),
      ...data.missingList.map(person => [person.userId, person.name, person.status].map(csvCell).join(','))].join('\n');
    return { status: 200, csv };
  }
  if ((route === 'nav/locate' || route === 'presence/scan' || route === 'presence/manual') && method === 'POST') {
    const user = await requireUser(context, participantRoles);
    const [nodes, edges, anchors, drill] = await Promise.all([
      list(sql, id, 'node'), list(sql, id, 'edge'), list(sql, id, 'radio'), active(sql, id),
    ]);
    const manual = route === 'presence/manual';
    let location;
    if (manual) {
      const node = nodes.find(item => item.id === body.roomId && item.id.startsWith('ROOM-'));
      if (!node || !drill) reject(409, 'Choose a classroom during an active drill.');
      location = { roomId: node.id, name: node.name, floor: node.floor, building: node.building };
    } else location = estimate(nodes, anchors, body.scans);
    if (!location) return ok({ location: null, route: null, message: 'Waiting for a reliable campus Wi-Fi signal.' });
    const method = manual ? 'manual' : location.method === roomDemo ? 'demo' : 'auto';
    if (drill) await record(sql, id, drill.id, user.id, location.roomId, method);
    return ok({ location: { ...location, status: route === 'nav/locate' || method === 'demo' ? 'estimated' : 'verified' },
      route: shortestRoute(nodes, edges, location.roomId) });
  }
  if (route === 'checkin/detect' && method === 'POST') {
    const user = await requireUser(context, ['Student']);
    const drill = await active(sql, id, true);
    const [entry] = await sql`select room_id from evac.roll_call where campus_id = ${id} and drill_id = ${drill.id}
      and person_id = ${user.id} and detection_method = 'auto' and observed_at > now() - interval '60 seconds'`;
    if (!isAssembly(entry?.room_id)) reject(409, 'Wait for a fresh Wi-Fi estimate in the assembly area or check in with a marshal.');
    return ok({ student: { id: user.id, name: user.name }, message: 'Campus Wi-Fi places you in a mapped assembly area.' });
  }
  if (route === 'checkin/distress' && method === 'POST') {
    const user = await requireUser(context, participantRoles);
    const drill = await active(sql, id, true);
    await sql`insert into evac.roll_call (campus_id, drill_id, person_id, distress_at, distress_location)
      values (${id}, ${drill.id}, ${user.id}, now(), 'Location unconfirmed')
      on conflict (campus_id, drill_id, person_id) do update set distress_at = now(),
        distress_location = coalesce((select data->>'name' from evac.map_records where campus_id = ${id}
          and kind = 'node' and map_records.id = roll_call.room_id and roll_call.detection_method = 'auto'
          and roll_call.observed_at > now() - interval '60 seconds'), 'Location unconfirmed')`;
    return ok({ message: 'Assistance request recorded in the campus dashboard.' });
  }
  const clear = /^checkin\/clear\/([^/]+)$/.exec(route);
  if (clear && method === 'PUT') {
    const user = await requireUser(context, operationsRoles);
    const drill = await active(sql, id, true);
    const [updated] = await sql`update evac.roll_call set checked_in_at = now(), checked_in_by = ${user.id}
      where campus_id = ${id} and drill_id = ${drill.id} and person_id = ${clear[1]} and checked_in_at is null returning person_id`;
    if (!updated) reject(409, 'This participant is unavailable for check-in.');
    return ok({ message: 'Marshal check-in confirmed.' });
  }
  if ((route === 'teacher/roster' && method === 'GET') || (route === 'teacher/request-clearance' && method === 'POST')) {
    const user = await requireUser(context, ['Teacher']);
    const drill = await active(sql, id, true);
    const [teacher] = await sql`select room_id from evac.roll_call where campus_id = ${id}
      and drill_id = ${drill.id} and person_id = ${user.id}`;
    if (!teacher?.room_id) reject(409, 'Record your classroom location before opening the roster.');
    if (method === 'POST') {
      const studentId = requiredString(body.studentId, 'campus student ID', 64);
      const [student] = await sql`update evac.roll_call r set clearance_requested_by = ${user.id}
        from evac.people p where r.campus_id = ${id} and r.drill_id = ${drill.id} and r.room_id = ${teacher.room_id}
          and p.campus_id = r.campus_id and p.id = r.person_id and p.role = 'Student' and p.status = 'active'
          and r.person_id = ${studentId} and r.checked_in_at is null returning person_id`;
      if (!student) reject(404, 'Student is not awaiting clearance in this room.');
      return ok({ message: 'Clearance request sent to campus marshals.' });
    }
    const students = await sql`select p.id,p.name,'' as department,case when r.checked_in_at is not null then 'Present'
      when r.clearance_requested_by is not null then 'Pending Marshal Clearance' else 'Absent' end as status
      from evac.roll_call r join evac.people p on p.campus_id = r.campus_id and p.id = r.person_id
      where r.campus_id = ${id} and r.drill_id = ${drill.id} and r.room_id = ${teacher.room_id}
        and p.role = 'Student' and p.status = 'active'`;
    return ok({ roomId: teacher.room_id, students });
  }
  if ((route === 'auth/photo-status' && method === 'GET') ||
      (route === 'auth/register-photo' && ['POST', 'DELETE'].includes(method)) ||
      (route === 'checkin/face' && method === 'POST')) {
    return faceRequest(context, await requireUser(context, ['Student']));
  }
  return null;
}

module.exports = { drills, estimate };
