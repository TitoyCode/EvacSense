const { reject, ok, requiredString, campusRoles, operationsRoles, participantRoles } = require('./core.cjs');
const { requireUser } = require('./accounts.cjs');
const { list, load, shortestRoute, validMappedRoom } = require('./maps.cjs');
const { faceRequest, faceRequired } = require('./face-verification.cjs');
const { teacherCheckpoints } = require('./teacher-checkpoints.cjs');
const { teacherSections, peerCheckIn } = require('./campus-sections.cjs');

const secondsBetween = (start, end) => Math.max(0, Math.floor((new Date(end) - new Date(start)) / 1000));
const duration = seconds => `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
const isAssembly = id => typeof id === 'string' && id.startsWith('EXIT-');
const roomDemo = 'wifi-room-demo';
const floorAnchor = 'wifi-floor-anchor';
const connectedFloor = 'wifi-connected-floor';
const buildingFloor = 'wifi-building-floor';

async function active(sql, campusId, required = false, lock = false) {
  const [drill] = await sql`select id::int, name, activated_at as "activatedAt", ended_at as "endedAt"
    from evac.drills where campus_id = ${campusId} and ended_at is null ${lock ? sql`for update` : sql``}`;
  if (!drill && required) reject(409, 'There is no active drill for this campus.');
  return drill || null;
}

function wifiReadings(scans) {
  if (!Array.isArray(scans) || scans.length > 256) reject(400, 'Supply up to 256 measured Wi-Fi signals.');
  const measured = new Map();
  for (const reading of scans) {
    if (typeof reading?.macAddress !== 'string' || !Number.isFinite(reading.rssi) || reading.rssi < -85 || reading.rssi > -20) continue;
    const mac = reading.macAddress.toLowerCase();
    if (mac === '02:00:00:00:00:00' || mac === '00:00:00:00:00:00') continue;
    measured.set(mac, Math.max(measured.get(mac) ?? -Infinity, reading.rssi));
  }
  return measured;
}

function estimate(nodes, anchors, scans, connectedWifi) {
  const measured = wifiReadings(scans);
  return estimateFromReadings(nodes, anchors, measured, connectedWifi);
}

function estimateFromReadings(nodes, anchors, measured, connectedWifi) {
  const connected = wifiReadings(connectedWifi ? [connectedWifi] : []);
  const current = anchors.find(anchor => !anchor.demoRoomId
    && connected.has(anchor.macAddress?.toLowerCase()));
  if (current) {
    const onFloor = nodes.filter(node => node.building === current.building && node.floor === current.floor);
    const fix = anchorLocation(onFloor, current, true);
    if (fix) return fix;
  }
  return coordinateLocation(nodes, anchors, measured) || demoLocation(nodes, anchors, measured);
}

function checkpointInRange(nodes, anchors, measured, connectedWifi) {
  const connected = wifiReadings(connectedWifi ? [connectedWifi] : []);
  const signals = new Map([...measured, ...connected]);
  const indoor = new Set(anchors.map(radio => radio.macAddress?.toLowerCase()));
  const candidates = nodes.filter(node => isAssembly(node.id) && node.checkpointWifi && node.campusPosition
    && !indoor.has(node.checkpointWifi.bssid)).map(node => ({
    node, rssi: signals.get(node.checkpointWifi.bssid) ?? -Infinity,
  })).filter(({ node, rssi }) => rssi >= node.checkpointWifi.minimumRssi).sort((a, b) => b.rssi - a.rssi);
  const [first, second] = candidates;
  return first && (!second || first.rssi - second.rssi >= 8)
    ? { point: first.node, connected: connected.has(first.node.checkpointWifi.bssid) } : null;
}

async function observeCheckpoint(sql, campus, drill, user, nodes, anchors, body) {
  const fix = checkpointInRange(nodes, anchors, wifiReadings(body.scans), body.connectedWifi);
  if (!fix) return null;
  const { point, connected } = fix;
  const [saved] = await sql`update evac.roll_call r set room_id = ${point.id}, detection_method = 'checkpoint-wifi', observed_at = now()
    from evac.drills d, evac.map_records m
    where r.campus_id = ${campus} and r.drill_id = ${drill.id} and r.person_id = ${user.id}
      and d.campus_id = r.campus_id and d.id = r.drill_id and d.ended_at is null
      and m.campus_id = r.campus_id and m.kind = 'node' and m.id = ${point.id}
      and m.data->'checkpointWifi' = ${sql.json(point.checkpointWifi)}::jsonb
      and m.data->'campusPosition' = ${sql.json(point.campusPosition)}::jsonb
    returning r.checked_in_at, r.checkpoint_id, r.clearance_requested_by`;
  if (!saved) return null;
  return { id: point.id, name: point.name, connected, requested: saved.checkpoint_id === point.id && saved.clearance_requested_by === user.id,
    confirmed: Boolean(saved.checked_in_at) };
}

function coordinateLocation(nodes, anchors, measured) {
  const matches = anchors.filter(anchor => !anchor.demoRoomId && (anchor.floorWifi || hasAnchorCoordinates(anchor))
    && measured.has(anchor.macAddress?.toLowerCase())).map(anchor => ({
    ...anchor, signal: measured.get(anchor.macAddress.toLowerCase()),
  })).sort((a, b) => b.signal - a.signal);
  const [closest] = matches;
  if (!closest) return null;
  const sameFloor = node => node.building === closest.building && node.floor === closest.floor;
  if (matches.some(anchor => anchor.signal === closest.signal && !sameFloor(anchor))) return null;

  const floorNodes = nodes.filter(sameFloor);
  const floorRadios = matches.filter(anchor => sameFloor(anchor) && !anchor.positionMode && hasAnchorCoordinates(anchor));
  return (!closest.positionMode && floorRadios.length >= 3 && centroidLocation(floorNodes, floorRadios))
    || anchorLocation(floorNodes, closest, false);
}

function hasAnchorCoordinates(anchor) {
  return Number.isFinite(anchor.x) && Number.isFinite(anchor.y);
}

function anchorLocation(nodes, anchor, connected) {
  if (!anchor.positionMode && hasAnchorCoordinates(anchor)) {
    const fix = floorAnchorLocation(nodes, anchor, connected ? connectedFloor : floorAnchor);
    if (fix) return fix;
  }
  if (!anchor.floorWifi) return null;
  const showReference = !nodes.length && anchor.positionMode === 'reference' && hasAnchorCoordinates(anchor);
  return { name: anchor.building, building: anchor.building, floor: anchor.floor, method: buildingFloor, connected,
    ...(showReference && { x: anchor.x, y: anchor.y, positionMode: 'reference' }), observedAt: new Date().toISOString() };
}

function centroidLocation(nodes, anchors) {
  const [first, ...others] = anchors;
  const noncollinear = others.some((b, index) => others.slice(index + 1).some(c =>
    Math.abs((b.x - first.x) * (c.y - first.y) - (b.y - first.y) * (c.x - first.x)) > 0.0001));
  if (!noncollinear) return null;
  const weighted = anchors.map(anchor => ({ ...anchor, weight: 10 ** ((anchor.signal - first.signal) / 10) }));
  const totalWeight = weighted.reduce((sum, point) => sum + point.weight, 0);
  const x = weighted.reduce((sum, point) => sum + point.x * point.weight, 0) / totalWeight;
  const y = weighted.reduce((sum, point) => sum + point.y * point.weight, 0) / totalWeight;
  const area = node => (node.xMax - node.xMin) * (node.yMax - node.yMin);
  const room = nodes.filter(node => x >= node.xMin && x <= node.xMax && y >= node.yMin && y <= node.yMax)
    .sort((a, b) => Number(a.id.startsWith('CORRIDOR')) - Number(b.id.startsWith('CORRIDOR')) || area(a) - area(b))[0];
  return room ? roomEstimate(room, x, y, anchors.length, 'wifi-weighted-centroid') : null;
}

function floorAnchorLocation(nodes, anchor, method = floorAnchor) {
  const candidates = nodes.filter(validMappedRoom).map(room => {
    const x = Math.max(room.xMin, Math.min(anchor.x, room.xMax));
    const y = Math.max(room.yMin, Math.min(anchor.y, room.yMax));
    return { room, x, y, distance: Math.hypot(anchor.x - x, anchor.y - y),
      centerDistance: Math.hypot(anchor.x - (room.xMin + room.xMax) / 2, anchor.y - (room.yMin + room.yMax) / 2) };
  });
  const [nearest] = candidates.sort((a, b) => a.distance - b.distance || a.centerDistance - b.centerDistance);
  return nearest ? roomEstimate(nearest.room, nearest.x, nearest.y, 1, method) : null;
}

function roomEstimate(room, x, y, matchedAccessPoints, method) {
  return { roomId: room.id, building: room.building, floor: room.floor, name: room.name,
    x, y, matchedAccessPoints, method, observedAt: new Date().toISOString() };
}

function demoLocation(nodes, anchors, measured) {
  const byId = new Map(nodes.filter(validMappedRoom).map(room => [room.id, room]));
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
  return roomEstimate(room, (room.xMin + room.xMax) / 2, (room.yMin + room.yMax) / 2, 2, roomDemo);
}

async function record(sql, campusId, drillId, person, room, method) {
  await sql`insert into evac.roll_call (campus_id, drill_id, person_id, room_id, detection_method, observed_at)
    values (${campusId}, ${drillId}, ${person}, ${room}, ${method}, now())
    on conflict (campus_id, drill_id, person_id) do update
    set room_id = excluded.room_id, detection_method = excluded.detection_method, observed_at = excluded.observed_at`;
}

async function snapshot(sql, { id: campus, hasCampusOverview }, drill) {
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
      const outdoor = person.detection_method === 'checkpoint-wifi';
      const metric = rooms.get(room.id) || { roomId: room.id, roomName: room.name, floor: outdoor ? 'Campus' : room.floor, totalHeadcount: 0, autoRSSI: 0, manualOverride: 0, demoCount: 0 };
      metric.totalHeadcount++;
      if (person.detection_method === 'auto' || outdoor) metric.autoRSSI++;
      if (person.detection_method === 'manual') metric.manualOverride++;
      if (person.detection_method === 'demo') metric.demoCount++;
      rooms.set(room.id, metric);
      if (!outdoor && Number.isInteger(room.floor)) {
        const floor = floors.get(room.floor) || { floor: room.floor, totalOccupants: 0, evacuated: 0, remaining: 0 };
        floor.totalOccupants++;
        if (person.checked_in_at) floor.evacuated++;
        else floor.remaining++;
        floors.set(room.floor, floor);
      }
    }
    const identity = { userId: person.person_id, name: person.name, email: person.email, department: '' };
    if (!room) unverifiedList.push(identity);
    if (!person.checked_in_at) {
      const waiting = person.checkpoint_verified_at || person.clearance_requested_by || (!hasCampusOverview && isAssembly(person.room_id) && person.detection_method === 'auto'
        && secondsBetween(person.observed_at, new Date()) <= 60);
      missingList.push({ ...identity, originRoom: room?.name || 'Location unconfirmed', roomRecordedAt: person.observed_at,
        roomDemo: person.detection_method === 'demo',
        checkpointName: person.checkpoint_name, checkpointVerifiedAt: person.checkpoint_verified_at,
        faceVerified: !hasCampusOverview && person.clearance_requested_by === person.person_id,
        status: person.peer_reported_at ? 'Peer report pending' : waiting ? 'Pending Marshal Clearance' : 'Awaiting check-in',
        peerReportPoint: person.peer_report_point, peerReportPointId: person.peer_report_point_id });
    } else timeline.push({ ...identity, relativeTime: duration(secondsBetween(drill.activatedAt, person.checked_in_at)),
      timestamp: person.checked_in_at, method: person.checked_in_by === person.person_id ? 'Self check-in · Face matched'
        : person.peer_reported_at ? 'Peer check-in · Marshal confirmed'
        : person.checkpoint_verified_at ? `Checkpoint verified · ${person.checkpoint_name}` : 'Marshal confirmed' });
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

async function requestAssistance({ sql, body, campus }, user) {
  return sql.begin(async tx => {
    const drill = await active(tx, campus.id, true, true);
    let place;
    let method;
    let observedAt;
    if (Array.isArray(body.scans) && body.scans.length <= 256 && (body.scans.length || body.connectedWifi)) {
      const [nodes, anchors] = await Promise.all([list(tx, campus.id, 'node'), list(tx, campus.id, 'radio')]);
      const measured = wifiReadings(body.scans);
      const checkpoint = campus.hasCampusOverview && checkpointInRange(nodes, anchors, measured, body.connectedWifi);
      place = checkpoint?.point || estimateFromReadings(
        campus.hasCampusOverview ? nodes.filter(node => !isAssembly(node.id)) : nodes, anchors, measured, body.connectedWifi
      );
      method = checkpoint ? 'checkpoint-wifi' : place?.method === roomDemo ? 'demo' : 'auto';
    }
    if (!place) {
      const [last] = await tx`select m.data as place, r.detection_method, r.observed_at
        from evac.roll_call r join evac.map_records m
          on m.campus_id = r.campus_id and m.kind = 'node' and m.id = r.room_id
        where r.campus_id = ${campus.id} and r.drill_id = ${drill.id} and r.person_id = ${user.id}
          and r.observed_at is not null and r.detection_method in ('auto', 'demo', 'manual', 'checkpoint-wifi')`;
      place = last?.place;
      method = last?.detection_method;
      observedAt = last?.observed_at;
    }
    const source = method === 'checkpoint-wifi' ? 'checkpoint Wi-Fi estimate' : method === 'demo' ? 'two-router demo estimate'
      : method === 'manual' ? 'reported room' : 'Wi-Fi estimate';
    const parts = method === 'checkpoint-wifi' ? [place?.name, 'Campus checkpoint']
      : [place?.name, place?.building, Number.isInteger(place?.floor) && `Floor ${place.floor}`];
    const details = [...new Set(parts.filter(Boolean))].join(' · ');
    const stale = observedAt && secondsBetween(observedAt, new Date()) > 60;
    const location = details
      ? `${stale ? 'Last known · ' : ''}${details} (${source}${stale ? `, observed ${new Date(observedAt).toISOString()}` : ''})`
      : 'Location unavailable';

    await tx`insert into evac.roll_call (campus_id, drill_id, person_id, distress_at, distress_location)
      values (${campus.id}, ${drill.id}, ${user.id}, now(), ${location})
      on conflict (campus_id, drill_id, person_id) do update set distress_at = excluded.distress_at,
        distress_location = excluded.distress_location`;
    return ok({ location, message: `Assistance alert sent to the drill coordinator. ${location}.` });
  });
}

async function drills(context) {
  if (!context.campus) return null;
  const { sql, route, method, body, campus: { id } } = context;
  if (route === 'teacher/class-list' || route.startsWith('teacher/checkpoint')) return teacherCheckpoints(context, active);
  if (route === 'teacher/sections' && ['GET', 'PUT', 'DELETE'].includes(method)) return teacherSections(context);
  if (route === 'student/peers' && ['GET', 'POST'].includes(method)) return peerCheckIn(context, active);
  if (route === 'drill/active' && method === 'GET') {
    await requireUser(context, campusRoles);
    return ok({ activeDrill: await active(sql, id) });
  }
  if (route === 'drill/start' && method === 'POST') {
    await requireUser(context, operationsRoles);
    const name = requiredString(body.name, 'drill name', 140);
    const drill = await sql.begin(async tx => {
      const [created] = await tx`insert into evac.drills (campus_id, name, section_rosters) values (${id}, ${name},
        (select coalesce(jsonb_object_agg(p.id, p.teacher_sections), '{}'::jsonb) from evac.people p
          where p.campus_id = ${id} and p.status = 'active' and p.role = 'Teacher'))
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
    return ok({ activeDrill: drill, ...(drill && await snapshot(sql, context.campus, drill)) });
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
    const data = await snapshot(sql, context.campus, drill);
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
    if (!manual && drill && context.campus.hasCampusOverview) {
      const checkpointArrival = await observeCheckpoint(sql, id, drill, user, nodes, anchors, body);
      if (checkpointArrival) return ok({ location: null, route: null, checkpointArrival });
    }
    let location;
    if (manual) {
      const node = nodes.find(item => item.id === body.roomId && item.id.startsWith('ROOM-'));
      if (!node || !drill) reject(409, 'Choose a classroom during an active drill.');
      location = { roomId: node.id, name: node.name, floor: node.floor, building: node.building };
    } else {
      const positioningSpaces = context.campus.hasCampusOverview ? nodes.filter(node => !isAssembly(node.id)) : nodes;
      location = estimate(positioningSpaces, anchors, body.scans, body.connectedWifi);
    }
    if (!location) return ok({ location: null, route: null, message: 'Waiting for a reliable campus Wi-Fi signal.' });
    const method = manual ? 'manual' : location.method === roomDemo ? 'demo' : 'auto';
    if (drill) await record(sql, id, drill.id, user.id, location.roomId ?? null, method);
    const estimated = route === 'nav/locate' || method === 'demo' || [floorAnchor, connectedFloor, buildingFloor].includes(location.method);
    return ok({ location: { ...location, status: estimated ? 'estimated' : 'verified' },
      route: location.roomId ? shortestRoute(nodes, edges, location.roomId, context.campus.hasCampusOverview) : null });
  }
  if (route === 'checkin/detect' && method === 'POST') {
    const user = await requireUser(context, context.campus.hasCampusOverview ? participantRoles : ['Student']);
    const drill = await active(sql, id, true);
    if (context.campus.hasCampusOverview) {
      if (user.role === 'Student' && faceRequired(context.campus)) {
        reject(409, 'Open Request check-in on the latest Android app to complete face verification, or see a campus marshal.');
      }
      const checkpointId = body.checkpointId;
      if (checkpointId != null && (typeof checkpointId !== 'string' || !isAssembly(checkpointId) || checkpointId.length > 100)) {
        reject(400, 'Choose the current campus checkpoint.');
      }
      const [submitted] = await sql`update evac.roll_call r set clearance_requested_by = ${user.id},
        checkpoint_id = r.room_id, checkpoint_name = m.data->>'name'
        from evac.map_records m, evac.drills d where r.campus_id = ${id} and r.drill_id = ${drill.id}
          and r.person_id = ${user.id} and r.checked_in_at is null and r.checkpoint_verified_at is null
          and (${checkpointId == null} or r.room_id = ${checkpointId ?? ''})
          and r.detection_method = 'checkpoint-wifi' and r.observed_at > now() - interval '60 seconds'
          and d.campus_id = r.campus_id and d.id = r.drill_id and d.ended_at is null
          and m.campus_id = r.campus_id and m.kind = 'node' and m.id = r.room_id
          and m.data->'checkpointWifi' is not null returning r.checkpoint_name`;
      if (!submitted) reject(409, 'Wait for a fresh checkpoint Wi-Fi signal or ask campus staff to confirm your arrival.');
      return ok({ checkInRequested: true, message: `Check-in requested at ${submitted.checkpoint_name}. Wait for staff confirmation.` });
    }
    const [entry] = await sql`select room_id from evac.roll_call where campus_id = ${id} and drill_id = ${drill.id}
      and person_id = ${user.id} and detection_method = 'auto' and observed_at > now() - interval '60 seconds'`;
    if (!isAssembly(entry?.room_id)) reject(409, 'Wait for a fresh Wi-Fi estimate in the assembly area or check in with a marshal.');
    return ok({ student: { id: user.id, name: user.name }, message: 'Campus Wi-Fi places you in a mapped assembly area.' });
  }
  if (route === 'checkin/distress' && method === 'POST') {
    return requestAssistance(context, await requireUser(context, participantRoles));
  }
  const clear = /^checkin\/clear\/([^/]+)$/.exec(route);
  if (clear && method === 'PUT') {
    const user = await requireUser(context, operationsRoles);
    return sql.begin(async tx => {
      const drill = await active(tx, id, true, true);
      if (body.drillId != null && body.drillId !== drill.id) reject(409, 'The drill changed. Refresh the participant list.');
      const [updated] = await tx`update evac.roll_call set checked_in_at = now(), checked_in_by = ${user.id},
        checkpoint_id = case when checkpoint_verified_at is null then coalesce(peer_report_point_id, checkpoint_id) else checkpoint_id end,
        checkpoint_name = case when checkpoint_verified_at is null then coalesce(peer_report_point, checkpoint_name) else checkpoint_name end
        where campus_id = ${id} and drill_id = ${drill.id} and person_id = ${clear[1]} and checked_in_at is null
        and (${body.peerReportPointId == null} or peer_report_point_id = ${body.peerReportPointId ?? ''}) returning person_id`;
      if (!updated) reject(409, 'This participant is unavailable for check-in.');
      return ok({ message: 'Marshal check-in confirmed.' });
    });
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
