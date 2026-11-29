const { createHash, randomUUID } = require('node:crypto');
const { reject, ok, requiredString, validId, mapReaders, operationsRoles } = require('./core.cjs');
const { requireUser } = require('./accounts.cjs');
const { addCitGymReference } = require('./cit-gym-reference.cjs');

const setupRole = ['System Admin'];
const floorWifiRoles = ['Admin', ...setupRole];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isExit = node => node.id.startsWith('EXIT-');
const floorId = (building, level) => JSON.stringify([building, level]);
const finite = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e6;
const validFloor = floor => Number.isInteger(floor) && Math.abs(floor) <= 999;

function floorWifiAssignments(radios, nodes) {
  return {
    accessPoints: radios.filter(radio => !radio.demoRoomId),
    demoRadios: radios.filter(radio => radio.demoRoomId).map(({ id, building, floor, macAddress }) => ({
      id, building, floor, macAddress,
    })),
    checkpoints: nodes.filter(node => isExit(node) && [node.campusPosition?.x, node.campusPosition?.y].every(finite))
      .map(({ id, name, campusPosition, campusBuildings, campusGuides, checkpointWifi }) => ({
        id, name, campusPosition, campusBuildings, campusGuides, checkpointWifi,
      })),
  };
}

function wifiBssid(value) {
  const bssid = typeof value === 'string' ? value.trim().toLowerCase().replaceAll('-', ':') : '';
  return /^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/.test(bssid) && !['02:00:00:00:00:00', '00:00:00:00:00:00'].includes(bssid)
    && (parseInt(bssid.slice(0, 2), 16) & 1) === 0 ? bssid : null;
}

async function invalidateCheckpointWifi(tx, campus, pointId) {
  await tx`update evac.roll_call r set detection_method = null, observed_at = null
    from evac.drills d where r.campus_id = ${campus} and r.drill_id = d.id and d.campus_id = r.campus_id
    and d.ended_at is null and r.room_id = ${pointId} and r.detection_method = 'checkpoint-wifi'`;
}

async function clearCheckpointWifi(tx, campus, node) {
  delete node.checkpointWifi;
  await save(tx, campus, 'node', node.id, node, true);
  await invalidateCheckpointWifi(tx, campus, node.id);
}

function wifiTransferSource(anchors, nodes, bssid, currentId, moveFromId) {
  const sources = [
    ...anchors.filter(radio => radio.id !== currentId && radio.macAddress?.toLowerCase() === bssid),
    ...nodes.filter(node => node.id !== currentId && node.checkpointWifi?.bssid === bssid),
  ];
  if (sources.length > 1) reject(409, 'This BSSID has multiple assignments. Remove its old assignments before moving it.');
  const [source] = sources;
  if (source?.id !== (moveFromId ?? undefined)) {
    reject(409, 'This router’s assignment changed. Review the current assignment and choose Move router to continue.');
  }
  return source;
}

async function removeWifiTransferSource(tx, campus, source) {
  if (!source) return;
  if (source.checkpointWifi) await clearCheckpointWifi(tx, campus, source);
  else await tx`delete from evac.map_records where campus_id = ${campus} and kind = 'radio' and id = ${source.id}`;
}

function validMappedRoom(node) {
  return node?.id?.startsWith('ROOM-') && Boolean(node.building) && validFloor(node.floor)
    && [node.xMin, node.xMax, node.yMin, node.yMax].every(finite)
    && node.xMin < node.xMax && node.yMin < node.yMax;
}

async function list(sql, campus, kind) {
  const rows = await sql`select data from evac.map_records where campus_id = ${campus} and kind = ${kind} order by id`;
  return rows.map(row => row.data);
}

async function load(sql, campus, kind, id) {
  const [row] = await sql`select data from evac.map_records where campus_id = ${campus} and kind = ${kind} and id = ${id}`;
  return row?.data;
}

async function save(sql, campus, kind, id, data, replace = false) {
  const [row] = await sql`
    insert into evac.map_records (campus_id, kind, id, data) values (${campus}, ${kind}, ${id}, ${sql.json(data)})
    on conflict (campus_id, kind, id) ${replace ? sql`do update set data = excluded.data` : sql`do nothing`} returning id
  `;
  if (!row) reject(409, 'That identifier is already in use.');
}

function space(value = {}, building = value.building) {
  const { id, floor, xMin, xMax, yMin, yMax, doorX = null, doorY = null } = value;
  if (!validId(id) || !validFloor(floor) || ![xMin, xMax, yMin, yMax].every(finite) || xMin >= xMax || yMin >= yMax) {
    reject(400, 'Enter a distinct space code, floor number, and valid dimensions.');
  }
  if (doorX !== null || doorY !== null) {
    if (![doorX, doorY].every(finite) || doorX < xMin || doorX > xMax || doorY < yMin || doorY > yMax
        || ![doorX - xMin, doorX - xMax, doorY - yMin, doorY - yMax].some(offset => Math.abs(offset) <= 0.001)) {
      reject(400, 'Place the doorway on the space boundary.');
    }
  }
  return { id, name: requiredString(value.name, 'space name', 120), building: requiredString(building, 'building'),
    floor, xMin, xMax, yMin, yMax, doorX, doorY };
}

function pathway(value = {}, nodes) {
  const { fromNodeId, toNodeId, weight } = value;
  const from = nodes.get(fromNodeId), to = nodes.get(toNodeId);
  if (!from || !to || from === to || from.checkpointOnly || to.checkpointOnly || !finite(weight) || weight <= 0) {
    reject(400, 'Connect two mapped routing spaces with a positive route cost.');
  }
  if (from.floor !== to.floor && ![from, to].every(node => node.id.startsWith('STAIR-'))) {
    reject(400, 'Connect different floors through stair landings.');
  }
  return { id: [fromNodeId, toNodeId].sort().join(':'), fromNodeId, toNodeId, weight, isBlocked: false };
}

function destinationsFor(nodes, building) {
  const exits = nodes.filter(node => isExit(node) && !node.checkpointOnly);
  const assigned = exits.filter(node => node.assignedBuildings?.includes(building));
  return assigned.length ? assigned : exits.filter(node => !node.assignedBuildings?.length);
}

function campusCheckpointFor(nodes, building, legacyExitId) {
  const pinned = nodes.filter(node => isExit(node) && [node.campusPosition?.x, node.campusPosition?.y].every(finite));
  const assigned = pinned.filter(node => node.campusBuildings?.includes(building));
  const eligible = assigned.length ? assigned : pinned.filter(node => !node.campusBuildings?.length);
  return eligible.find(node => node.id === legacyExitId) ?? eligible[0];
}

function shortestRoute(nodes, edges, origin, hasCampusOverview = false) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const start = byId.get(origin);
  if (!start || start.checkpointOnly || (hasCampusOverview && isExit(start))) return null;
  const exits = new Set(destinationsFor(nodes, start.building).map(node => node.id));
  const approaches = new Map();
  const links = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    if (edge.isBlocked || !links.has(edge.fromNodeId) || !links.has(edge.toNodeId)) continue;
    const from = byId.get(edge.fromNodeId), to = byId.get(edge.toNodeId);
    if (hasCampusOverview && (isExit(from) || isExit(to))) {
      const [exit, approach] = isExit(from) ? [from, to] : [to, from];
      if (exits.has(exit.id) && !isExit(approach) && approach.floor === exit.floor && !approaches.has(approach.id)) {
        approaches.set(approach.id, exit.id);
      }
      continue;
    }
    links.get(edge.fromNodeId).push([edge.toNodeId, edge.weight]);
    links.get(edge.toNodeId).push([edge.fromNodeId, edge.weight]);
  }
  const targets = hasCampusOverview ? approaches : exits;
  const distance = new Map([[origin, 0]]);
  const previous = new Map();
  const awaiting = new Set([origin]);
  let destination;
  while (awaiting.size) {
    const next = [...awaiting].reduce((best, id) => distance.get(id) < distance.get(best) ? id : best);
    awaiting.delete(next);
    if (targets.has(next) || (next === origin && isExit(byId.get(origin)))) { destination = next; break; }
    for (const [other, cost] of links.get(next)) {
      const candidate = distance.get(next) + cost;
      if (candidate >= (distance.get(other) ?? Infinity)) continue;
      distance.set(other, candidate);
      previous.set(other, next);
      awaiting.add(other);
    }
  }
  if (!destination) return null;
  const path = [];
  for (let cursor = destination; cursor; cursor = previous.get(cursor)) path.unshift(byId.get(cursor));
  const terminal = path[path.length - 1];
  const exitConnection = approaches.get(destination);
  const checkpoint = hasCampusOverview ? campusCheckpointFor(nodes, start.building, exitConnection) : null;
  return {
    origin, destination: checkpoint?.id ?? terminal.id, totalDistance: distance.get(terminal.id), path,
    ...(hasCampusOverview && { campusHandoff: { exitConnection, checkpointId: checkpoint?.id ?? null } }),
    instructions: path.slice(1).map((node, index) => ({
      step: index + 1, fromNode: path[index].id, toNode: node.id,
      text: node.floor !== path[index].floor ? `Take the stairs to Floor ${node.floor}.` : `Continue to ${node.name}.`,
    })),
  };
}

function reachableFrom(edges, seeds) {
  const links = new Map();
  for (const { fromNodeId, toNodeId } of edges) {
    links.set(fromNodeId, [...(links.get(fromNodeId) || []), toNodeId]);
    links.set(toNodeId, [...(links.get(toNodeId) || []), fromNodeId]);
  }
  const queue = [...seeds];
  const found = new Set(queue);
  for (const id of queue) {
    for (const other of links.get(id) || []) {
      if (found.has(other)) continue;
      found.add(other);
      queue.push(other);
    }
  }
  return found;
}

async function reviseAssembly({ sql, body, campus: { id } }, pointId) {
  return sql.begin(async tx => {
    await tx`select id from evac.campuses where id = ${id} for update`;
    const nodes = await list(tx, id, 'node');
    const edges = await list(tx, id, 'edge');
    const current = nodes.find(node => node.id === pointId && isExit(node));
    if (!current || current.checkpointOnly) reject(404, 'Indoor assembly point not found.');
    const buildings = new Set(nodes.filter(node => !isExit(node)).map(node => node.building));
    if (!Array.isArray(body.assignedBuildings) || !body.assignedBuildings.every(name => buildings.has(name))) {
      reject(400, 'Select buildings from this campus.');
    }
    const next = { ...current, assignedBuildings: [...new Set(body.assignedBuildings)] };
    let nextEdges = edges;
    let connection;
    if (body.position !== undefined) {
      const { anchorId, x, y } = body.position || {};
      const anchor = nodes.find(node => node.id === anchorId && !isExit(node));
      if (!anchor || ![x, y, anchor.xMin, anchor.xMax, anchor.yMin, anchor.yMax].every(finite)) {
        reject(400, 'Select a connected map space and a valid location for the assembly point.');
      }
      const width = current.xMax - current.xMin || 4, height = current.yMax - current.yMin || 4;
      Object.assign(next, space({ id: pointId, name: current.name, floor: anchor.floor,
        xMin: x - width / 2, xMax: x + width / 2, yMin: y - height / 2, yMax: y + height / 2 }, anchor.building));
      delete next.footprint;
      const weight = Math.max(1, Math.round(Math.hypot(x - (anchor.xMin + anchor.xMax) / 2, y - (anchor.yMin + anchor.yMax) / 2)));
      connection = pathway({ fromNodeId: anchor.id, toNodeId: pointId, weight }, new Map([[anchor.id, anchor], [pointId, next]]));
      connection.isBlocked = edges.find(edge => edge.id === connection.id)?.isBlocked === true;
      nextEdges = [...edges.filter(edge => edge.fromNodeId !== pointId && edge.toNodeId !== pointId), connection];
    }
    const nextNodes = nodes.map(node => node.id === pointId ? next : node);
    const pointReach = reachableFrom(nextEdges, [pointId]);
    for (const building of buildings) {
      const spaces = nodes.filter(node => node.building === building && !isExit(node));
      if (next.assignedBuildings.includes(building) && !spaces.some(node => pointReach.has(node.id))) {
        reject(409, `${building} has no mapped connection to this assembly point.`);
      }
      const prior = reachableFrom(edges, destinationsFor(nodes, building).map(node => node.id));
      const after = reachableFrom(nextEdges, destinationsFor(nextNodes, building).map(node => node.id));
      if (spaces.some(node => prior.has(node.id) && !after.has(node.id))) {
        reject(409, `This change would leave mapped spaces in ${building} without a route to an assembly point.`);
      }
    }
    await save(tx, id, 'node', pointId, next, true);
    if (connection) {
      await tx`delete from evac.map_records where campus_id = ${id} and kind = 'edge'
        and (data->>'fromNodeId' = ${pointId} or data->>'toNodeId' = ${pointId})`;
      await save(tx, id, 'edge', connection.id, connection, true);
    }
    return ok({ node: next });
  });
}

function withinFootprint(x, y, item) {
  if (x < item.xMin || x > item.xMax || y < item.yMin || y > item.yMax) return false;
  const polygon = item.footprint;
  if (!Array.isArray(polygon) || polygon.length < 3) return true;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i], [bx, by] = polygon[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

async function saveCampusCheckpoint({ sql, campus: { id }, body }, pointId) {
  const name = requiredString(body.name, 'checkpoint name', 120);
  const { x, y } = body.campusPosition || {};
  if (![x, y].every(finite)) reject(400, 'Choose a checkpoint location on the campus map.');
  return sql.begin(async tx => {
    const [{ map_directory: directory }] = await tx`select map_directory from evac.campuses where id = ${id} for update`;
    const footprints = (directory?.buildings || []).filter(item => [item.xMin, item.xMax, item.yMin, item.yMax].every(finite));
    if (!footprints.length) reject(409, 'A campus overview must be published before placing an outdoor checkpoint.');
    const left = Math.min(...footprints.map(item => item.xMin)), right = Math.max(...footprints.map(item => item.xMax));
    const top = Math.min(...footprints.map(item => item.yMin)), bottom = Math.max(...footprints.map(item => item.yMax));
    const pad = Math.max(10, right - left, bottom - top) * .025;
    const open = (px, py) => finite(px) && finite(py) && px >= left - pad && px <= right + pad && py >= top - pad && py <= bottom + pad
      && !footprints.some(item => item.type !== 'corridor' && withinFootprint(px, py, item));
    if (!open(x, y)) {
      reject(400, 'Place the checkpoint in an open area within the campus map.');
    }
    const allowedBuildings = new Set(footprints.map(item => item.name));
    if (!Array.isArray(body.campusBuildings) || !body.campusBuildings.every(name => allowedBuildings.has(name))) {
      reject(400, 'Select buildings from this campus map.');
    }
    const existing = pointId ? await load(tx, id, 'node', pointId) : null;
    if (pointId && !existing) reject(404, 'Campus checkpoint not found.');
    const node = { ...(existing || { id: 'EXIT-' + randomUUID(), checkpointOnly: true }), name,
      campusPosition: { x, y }, campusBuildings: [...new Set(body.campusBuildings)] };
    const moved = existing?.campusPosition?.x !== x || existing?.campusPosition?.y !== y;
    if (moved) delete node.campusGuides;
    if (body.campusGuides !== undefined) {
      const guides = body.campusGuides;
      if (!guides || typeof guides !== 'object' || Array.isArray(guides)) reject(400, 'Draw the outdoor guide on the campus map.');
      for (const [building, vertices] of Object.entries(guides)) {
        if (!allowedBuildings.has(building) || !Array.isArray(vertices) || !vertices.length || vertices.length > 30 ||
            !vertices.every(point => Array.isArray(point) && point.length === 2 && open(...point))) {
          reject(400, 'Draw the guide through open areas on the campus map.');
        }
        const path = [...vertices, [x, y]];
        const crossesBuilding = path.slice(1).some(([bx, by], index) => {
          const [ax, ay] = path[index];
          const steps = Math.min(300, Math.ceil(Math.hypot(bx - ax, by - ay) * 4));
          for (let step = 1; step < steps; step++) {
            if (!open(ax + (bx - ax) * step / steps, ay + (by - ay) * step / steps)) return true;
          }
          return false;
        });
        if (crossesBuilding) reject(400, 'Add a turn to follow the walkway around the building.');
      }
      node.campusGuides = guides;
    }
    if (body.checkpointWifi !== undefined) {
      const wifi = body.checkpointWifi;
      if (wifi === null) delete node.checkpointWifi;
      else {
        const bssid = wifiBssid(wifi?.bssid);
        if (!bssid || !Number.isInteger(wifi?.minimumRssi) ||
            wifi.minimumRssi < -80 || wifi.minimumRssi > -30) reject(400, 'Enter a checkpoint BSSID and a minimum signal between −80 and −30 dBm.');
        const nodes = await list(tx, id, 'node');
        if (nodes.some(point => point.id !== node.id && point.checkpointWifi?.bssid === bssid)) {
          reject(409, 'This Wi-Fi radio is assigned to another checkpoint.');
        }
        if ((await list(tx, id, 'radio')).some(radio => radio.macAddress === bssid) &&
            existing?.checkpointWifi?.bssid !== bssid) reject(409, 'Use Floor Wi-Fi to transfer this router to the checkpoint.');
        node.checkpointWifi = { bssid, minimumRssi: wifi.minimumRssi };
      }
    }
    await save(tx, id, 'node', node.id, node, Boolean(existing));
    if (existing && (moved || existing.checkpointWifi?.bssid !== node.checkpointWifi?.bssid ||
        existing.checkpointWifi?.minimumRssi !== node.checkpointWifi?.minimumRssi)) {
      await invalidateCheckpointWifi(tx, id, node.id);
    }
    return ok({ node }, existing ? 200 : 201);
  });
}

async function deleteCampusCheckpoint({ sql, campus: { id } }, pointId) {
  return sql.begin(async tx => {
    await tx`select id from evac.campuses where id = ${id} for update`;
    const point = await load(tx, id, 'node', pointId);
    if (!point?.campusPosition) reject(404, 'This checkpoint is no longer placed on the campus map.');
    // Serialize removal with staff confirmation and peer reports during a drill.
    await tx`select id from evac.drills where campus_id = ${id} and ended_at is null for update`;
    if (point.checkpointOnly) {
      await tx`delete from evac.map_records where campus_id = ${id} and kind = 'node' and id = ${pointId}`;
    } else {
      const { campusPosition, campusBuildings, campusGuides, checkpointWifi, ...indoorExit } = point;
      await save(tx, id, 'node', pointId, indoorExit, true);
    }
    await tx`update evac.roll_call r set room_id = null, detection_method = null, observed_at = null
      from evac.drills d where r.campus_id = ${id} and d.campus_id = r.campus_id and d.id = r.drill_id
      and d.ended_at is null and r.room_id = ${pointId} and r.detection_method = 'checkpoint-wifi'`;
    await tx`update evac.roll_call r set checkpoint_id = null, checkpoint_name = null, clearance_requested_by = null
      from evac.drills d where r.campus_id = ${id} and d.campus_id = r.campus_id and d.id = r.drill_id
      and d.ended_at is null and r.checkpoint_id = ${pointId}
      and r.checkpoint_verified_at is null and r.checked_in_at is null`;
    await tx`update evac.roll_call r set peer_report_point_id = null, peer_report_point = null,
      peer_reported_at = null, peer_reported_by = null
      from evac.drills d where r.campus_id = ${id} and d.campus_id = r.campus_id and d.id = r.drill_id
      and d.ended_at is null and r.peer_report_point_id = ${pointId}
      and r.checkpoint_verified_at is null and r.checked_in_at is null`;
    return ok({ removedId: pointId });
  });
}

function format(bytes) {
  if (bytes.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'image/jpeg';
  if (bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  return '';
}

async function claimAsset(sql, campus, owner, id, imageOnly = false) {
  if (typeof id !== 'string' || !uuid.test(id)) reject(400, 'Attach the floor plan before saving.');
  const rows = await sql`select chunk, content from evac.plan_chunks where campus_id = ${campus} and id = ${id}
    and uploader = ${owner} and expires_at > now() order by chunk for update`;
  const contentType = rows.length && format(Buffer.from(rows[0].content.slice(0, 24), 'base64'));
  const length = rows.reduce((total, row) => total + row.content.length, 0);
  if (!contentType || (imageOnly && !contentType.startsWith('image/')) || length > 11_184_812
      || (imageOnly && length > 2_000_000) || rows.some((row, index) =>
        row.chunk !== index || (index < rows.length - 1 && row.content.endsWith('=')))) {
    reject(400, 'Upload a complete supported floor plan within the file size limit.');
  }
  await sql`update evac.plan_chunks set expires_at = null where campus_id = ${campus} and id = ${id}`;
  return { assetId: id, chunks: rows.length, contentType };
}

async function publish(context, user) {
  const { body, sql, campus: { id } } = context;
  const building = requiredString(body.building, 'building name');
  const { floors, spaces, links } = body;
  if (!Array.isArray(floors) || !floors.length || floors.length > 20 || !Array.isArray(spaces) || spaces.length > 500
      || !Array.isArray(links) || links.length > 1500) reject(400, 'Provide 1 to 20 floors with a valid layout and pathways.');
  const levels = new Set(floors.map(floor => floor.floor));
  const nodes = spaces.map(item => space(item, building));
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (levels.size !== floors.length || [...levels].some(level => !validFloor(level)) || byId.size !== nodes.length
      || nodes.some(node => !levels.has(node.floor) || (node.id.startsWith('ROOM-') && node.doorX === null))
      || !nodes.some(isExit) || !nodes.some(node => node.id.startsWith('ROOM-'))
      || [...levels].some(level => !nodes.some(node => node.floor === level && !isExit(node)))) {
    reject(400, 'Trace each floor, mark room doors, and include an assembly destination.');
  }
  const edges = links.map(edge => pathway(edge, byId));
  if (new Set(edges.map(edge => edge.id)).size !== edges.length) reject(400, 'Each pathway can be added once.');
  const connected = new Set(nodes.filter(isExit).map(node => node.id));
  const adjacency = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    adjacency.get(edge.fromNodeId).push(edge.toNodeId);
    adjacency.get(edge.toNodeId).push(edge.fromNodeId);
  }
  for (const key of connected) for (const other of adjacency.get(key)) connected.add(other);
  if (connected.size !== nodes.length) reject(400, 'Connect all spaces to a path that reaches an assembly destination.');
  await sql.begin(async tx => {
    await tx`select id from evac.campuses where id = ${id} for update`;
    const stored = await list(tx, id, 'node');
    if (stored.some(node => node.building.toLowerCase() === building.toLowerCase())) reject(409, 'This building already has a map.');
    for (const floor of floors) {
      const asset = await claimAsset(tx, id, user.id, floor.assetId, true);
      await save(tx, id, 'floor', floorId(building, floor.floor), { ...asset, building, floor: floor.floor });
    }
    await tx`insert into evac.map_records (campus_id, kind, id, data)
      select ${id}, 'node', value->>'id', value from jsonb_array_elements(${tx.json(nodes)})`;
    await tx`insert into evac.map_records (campus_id, kind, id, data)
      select ${id}, 'edge', value->>'id', value from jsonb_array_elements(${tx.json(edges)})`;
  });
  return ok({ building }, 201);
}

async function changeCheckpointWifi(tx, campus, nodes, anchors, body, method) {
  const target = nodes.find(node => node.id === body.checkpointId && isExit(node) && node.campusPosition);
  if (!target) reject(404, 'Place the check-in location on the campus map first.');
  if (body.expectedBssid !== undefined && body.expectedBssid !== (target.checkpointWifi?.bssid ?? null)) {
    reject(409, 'The checkpoint router changed. Review the current assignment and try again.');
  }
  if (method === 'DELETE') {
    if (target.checkpointWifi) await clearCheckpointWifi(tx, campus, target);
    return floorWifiAssignments(anchors, nodes);
  }
  const bssid = wifiBssid(body.macAddress);
  const { minimumRssi } = body;
  if (!bssid || !Number.isInteger(minimumRssi) || minimumRssi < -80 || minimumRssi > -30) {
    reject(400, 'Enter a checkpoint BSSID and a minimum signal between −80 and −30 dBm.');
  }
  const source = wifiTransferSource(anchors, nodes, bssid, target.id, body.moveFromId);
  await removeWifiTransferSource(tx, campus, source);
  const changed = target.checkpointWifi?.bssid !== bssid || target.checkpointWifi?.minimumRssi !== minimumRssi;
  target.checkpointWifi = { bssid, minimumRssi };
  await save(tx, campus, 'node', target.id, target, true);
  if (changed) await invalidateCheckpointWifi(tx, campus, target.id);
  return floorWifiAssignments(anchors.filter(radio => radio.id !== source?.id), nodes);
}

function floorWifiPlacement(directory, nodes, building, floor, x, y) {
  const entry = directory?.buildings?.find(item => item.name === building ||
    directory.references?.[item.id]?.aliases?.includes(building));
  const saved = nodes.filter(node => node.building === building);
  if (!entry && !saved.some(node => !isExit(node))) reject(400, 'Choose a building in this campus.');
  const mapped = saved.filter(node => node.floor === floor && !isExit(node));
  const reference = !mapped.length && entry ? directory.references?.[entry.id]?.nodes?.filter(node => node.floor === floor) : null;
  const spaces = (reference ?? mapped).filter(node => [node.xMin, node.xMax, node.yMin, node.yMax].every(finite));
  const canPlace = spaces.some(node => validMappedRoom(node) || (reference && node.type === 'room'));
  if (!canPlace && x === null && y === null) return { x: null, y: null, positionMode: 'floor' };
  if (!canPlace || !finite(x) || !finite(y) ||
      x < Math.min(...spaces.map(node => node.xMin)) || x > Math.max(...spaces.map(node => node.xMax)) ||
      y < Math.min(...spaces.map(node => node.yMin)) || y > Math.max(...spaces.map(node => node.yMax))) {
    reject(400, 'Place the router within the selected floor plan.');
  }
  return { x, y, ...(reference && { positionMode: 'reference' }) };
}

async function maps(context) {
  if (!context.campus) return null;
  const { route, method, sql, body, query, campus: { id } } = context;
  if (route === 'nav/nodes' && method === 'GET') {
    const actor = await requireUser(context, mapReaders);
    const [nodes, [{ map_directory: campusDirectory }]] = await Promise.all([
      list(sql, id, 'node'), sql`select map_directory from evac.campuses where id = ${id}`,
    ]);
    const mapNodes = ['Admin', ...setupRole].includes(actor.role) ? nodes : nodes.map(node => {
      const { checkpointWifi, ...visible } = node;
      return checkpointWifi ? { ...visible, checkpointWifiConfigured: true } : visible;
    });
    return ok({ nodes: mapNodes, campusDirectory: addCitGymReference(id, campusDirectory, nodes),
      citDirectory: campusDirectory?.legacyCit === true });
  }
  if (route === 'nav/edges' && method === 'GET') {
    await requireUser(context, mapReaders);
    return ok({ edges: await list(sql, id, 'edge') });
  }
  if (route === 'nav/route' && method === 'GET') {
    await requireUser(context, mapReaders);
    const [nodes, edges] = await Promise.all([list(sql, id, 'node'), list(sql, id, 'edge')]);
    const result = shortestRoute(nodes, edges, query.get('origin'), context.campus.hasCampusOverview);
    if (!result) reject(404, 'There is no available evacuation route from this space.');
    return ok({ route: result });
  }
  if (route === 'nav/building-setup' && method === 'POST') return publish(context, await requireUser(context, setupRole));
  const assembly = /^nav\/assembly\/(EXIT-[A-Za-z0-9_-]+)$/.exec(route);
  if (assembly && method === 'DELETE') {
    await requireUser(context, floorWifiRoles);
    return deleteCampusCheckpoint(context, assembly[1]);
  }
  if ((route === 'nav/assembly' && method === 'POST') || (assembly && method === 'PUT' && body.campusPosition !== undefined)) {
    await requireUser(context, ['Admin', ...setupRole]);
    return saveCampusCheckpoint(context, assembly?.[1]);
  }
  if (assembly && method === 'PUT') {
    await requireUser(context, ['Admin', ...setupRole]);
    return reviseAssembly(context, assembly[1]);
  }
  const nodeEdit = /^nav\/nodes\/([^/]+)$/.exec(route);
  if ((route === 'nav/nodes' && method === 'POST') || (nodeEdit && method === 'PUT')) {
    await requireUser(context, setupRole);
    const node = space(body);
    if (nodeEdit && nodeEdit[1] !== node.id) reject(400, 'The saved space code cannot change.');
    if (!nodeEdit) {
      await save(sql, id, 'node', node.id, node);
      return ok({ node }, 201);
    }
    return sql.begin(async tx => {
      await tx`select id from evac.campuses where id = ${id} for update`;
      const previous = await load(tx, id, 'node', node.id);
      if (!previous || previous.checkpointOnly) reject(404, 'Indoor space not found.');
      const updated = { ...node };
      for (const field of ['assignedBuildings', 'campusPosition', 'campusBuildings', 'campusGuides', 'checkpointWifi']) {
        if (previous[field] !== undefined) updated[field] = previous[field];
      }
      await save(tx, id, 'node', node.id, updated, true);
      return ok({ node: updated });
    });
  }
  if (route === 'nav/edges' && method === 'POST') {
    await requireUser(context, setupRole);
    const nodes = new Map((await list(sql, id, 'node')).map(node => [node.id, node]));
    const edge = pathway(body, nodes);
    await save(sql, id, 'edge', edge.id, edge);
    return ok({ edge }, 201);
  }
  if (route === 'nav/block' && method === 'POST') {
    await requireUser(context, operationsRoles);
    if (typeof body.edgeId !== 'string' || typeof body.isBlocked !== 'boolean') reject(400, 'Choose a pathway and status.');
    const [changed] = await sql`update evac.map_records set data = jsonb_set(data, '{isBlocked}', ${sql.json(body.isBlocked)})
      where campus_id = ${id} and kind = 'edge' and id = ${body.edgeId} returning data`;
    if (!changed) reject(404, 'Pathway not found.');
    return ok({ edge: changed.data });
  }
  if (route === 'nav/floor-wifi' && ['GET', 'PUT', 'DELETE'].includes(method)) {
    await requireUser(context, floorWifiRoles);
    if (method === 'GET') {
      const [radios, nodes, [{ map_directory: directory }]] = await Promise.all([
        list(sql, id, 'radio'), list(sql, id, 'node'), sql`select map_directory from evac.campuses where id = ${id}`,
      ]);
      return ok({ ...floorWifiAssignments(radios, nodes), campusDirectory: addCitGymReference(id, directory, nodes) });
    }
    const { building, floor, x, y, expectedBssid, moveFromId } = body;
    const point = await sql.begin(async tx => {
      const [{ map_directory: directory }] = await tx`select map_directory from evac.campuses where id = ${id} for update`;
      const [anchors, nodes] = await Promise.all([list(tx, id, 'radio'), list(tx, id, 'node')]);
      if (body.checkpointId !== undefined) return changeCheckpointWifi(tx, id, nodes, anchors, body, method);
      if (typeof building !== 'string' || !validFloor(floor)) reject(400, 'Select a building and floor.');
      const onFloor = anchors.filter(radio => !radio.demoRoomId && radio.building === building && radio.floor === floor);
      const current = onFloor.find(radio => radio.floorWifi) || (onFloor.length === 1 ? onFloor[0] : null);
      if (expectedBssid !== undefined && expectedBssid !== (current?.macAddress ?? null)) {
        reject(409, 'The floor assignment changed. Review the current router and try again.');
      }
      if (method === 'DELETE') {
        if (!current) reject(404, 'No floor router is assigned.');
        await tx`delete from evac.map_records where campus_id = ${id} and kind = 'radio' and id = ${current.id}`;
        return { removedId: current.id, ...floorWifiAssignments(anchors.filter(radio => radio.id !== current.id), nodes) };
      }
      const macAddress = wifiBssid(body.macAddress);
      if (!macAddress) reject(400, 'Enter the router’s Wi-Fi BSSID.');
      const registered = anchors.find(radio => radio.macAddress?.toLowerCase() === macAddress);
      const source = wifiTransferSource(anchors, nodes, macAddress, current?.id, moveFromId);
      if (!current && onFloor.length > 1) reject(409, 'This floor has multiple radios. Ask System Admin to adjust them in Wi-Fi positioning.');
      const position = floorWifiPlacement(addCitGymReference(id, directory, nodes), nodes, building, floor, x, y);
      const key = createHash('sha256').update(floorId(building, floor)).digest('hex').slice(0, 24);
      const radio = { id: current?.id || `FLOOR-WIFI-${key}`, building, floor, ...position, macAddress,
        ssid: registered?.ssid ?? '', demoRoomId: null, floorWifi: true };
      await removeWifiTransferSource(tx, id, source);
      await save(tx, id, 'radio', radio.id, radio, true);
      return { accessPoint: radio, ...floorWifiAssignments([
        ...anchors.filter(anchor => anchor.id !== source?.id && anchor.id !== radio.id), radio,
      ], nodes) };
    });
    return ok(point);
  }
  if (route === 'nav/access-points' && method === 'GET') {
    await requireUser(context, setupRole);
    return ok({ accessPoints: await list(sql, id, 'radio') });
  }
  const radio = /^nav\/access-points\/([^/]+)$/.exec(route);
  if (radio && method === 'DELETE') {
    await requireUser(context, setupRole);
    const [removed] = await sql.begin(async tx => {
      await tx`select id from evac.campuses where id = ${id} for update`;
      return tx`delete from evac.map_records where campus_id = ${id} and kind = 'radio'
        and id = ${radio[1]} returning id`;
    });
    if (!removed) reject(404, 'Registered Wi-Fi radio not found.');
    return ok({ removedId: removed.id });
  }
  if (radio && method === 'PUT') {
    await requireUser(context, setupRole);
    const { macAddress, building, floor, x, y, demoRoomId } = body;
    if (!validId(radio[1]) || typeof macAddress !== 'string' || !/^(?:[a-f0-9]{2}:){5}[a-f0-9]{2}$/.test(macAddress)
        || typeof body.ssid !== 'string' || body.ssid.length > 100) reject(400, 'Enter a radio code and valid Wi-Fi BSSID.');
    if (demoRoomId != null && !validId(demoRoomId)) reject(400, 'Choose a mapped room for the demo radio.');
    const point = await sql.begin(async tx => {
      await tx`select id from evac.campuses where id = ${id} for update`;
      const [nodes, anchors] = await Promise.all([list(tx, id, 'node'), list(tx, id, 'radio')]);
      const others = anchors.filter(anchor => anchor.id !== radio[1]);
      if (others.some(anchor => anchor.macAddress === macAddress)) reject(409, 'This Wi-Fi BSSID is already registered.');
      if (nodes.some(node => node.checkpointWifi?.bssid === macAddress)) reject(409, 'Use Floor Wi-Fi to transfer a checkpoint router.');
      const radioData = { id: radio[1], macAddress, ssid: body.ssid, building, floor, x, y, demoRoomId: null };
      if (demoRoomId != null) {
        const room = nodes.find(node => node.id === demoRoomId);
        if (!validMappedRoom(room)) reject(400, 'Choose a classroom with saved boundaries for the demo radio.');
        const sameFloor = others.filter(anchor => anchor.demoRoomId && anchor.building === room.building && anchor.floor === room.floor);
        if (sameFloor.some(anchor => anchor.demoRoomId === room.id)) reject(409, 'This room already has a demo radio.');
        if (sameFloor.length >= 2) reject(409, 'This floor already has two demo radios. Edit or remove one to change the pair.');
        Object.assign(radioData, { building: room.building, floor: room.floor, demoRoomId: room.id,
          x: (room.xMin + room.xMax) / 2, y: (room.yMin + room.yMax) / 2 });
      } else if (!validFloor(floor) || !finite(x) || !finite(y) || !nodes.some(node => node.building === building && node.floor === floor)) {
        reject(400, 'Use a floor and coordinates from a saved building.');
      }
      await save(tx, id, 'radio', radioData.id, radioData, true);
      return radioData;
    });
    return ok({ accessPoint: point });
  }
  if (route === 'nav/floor-plan' && method === 'GET') {
    await requireUser(context, mapReaders);
    const floor = await load(sql, id, 'floor', floorId(query.get('building'), Number(query.get('floor'))));
    return ok(floor || { image: '' });
  }
  if (route === 'plan-assets' && method === 'POST') {
    const user = await requireUser(context, ['System Admin', 'Admin']);
    const { assetId, chunk, content } = body;
    if (typeof assetId !== 'string' || !uuid.test(assetId) || !Number.isInteger(chunk) || chunk < 0 || chunk > 31
        || typeof content !== 'string' || content.length > 600000 || content.length < 4 || content.length % 4
        || !/^[A-Za-z0-9+/]+={0,2}$/.test(content)) reject(400, 'Invalid floor plan upload chunk.');
    if (chunk === 0) await sql`delete from evac.plan_chunks where expires_at < now()`;
    const [written] = await sql`insert into evac.plan_chunks (campus_id, uploader, id, chunk, content, expires_at)
      values (${id}, ${user.id}, ${assetId}, ${chunk}, ${content}, now() + interval '30 minutes')
      on conflict (campus_id, id, chunk) do update set content = excluded.content
      where plan_chunks.uploader = excluded.uploader and plan_chunks.expires_at > now() returning chunk`;
    if (!written) reject(409, 'This floor plan upload is already finalized.');
    return ok();
  }
  const asset = /^plan-assets\/([^/]+)\/(\d+)$/.exec(route);
  if (asset && method === 'GET') {
    const user = await requireUser(context, mapReaders);
    if (!uuid.test(asset[1]) || Number(asset[2]) > 31) reject(404, 'Floor plan file not found.');
    const [reference] = await sql`select kind from evac.map_records where campus_id = ${id}
      and kind in ('floor','plan') and data->>'assetId' = ${asset[1]} limit 1`;
    if (!reference || (reference.kind === 'plan' && !['System Admin', 'Admin'].includes(user.role))) reject(404, 'Floor plan file not found.');
    const [chunk] = await sql`select content from evac.plan_chunks where campus_id = ${id} and id = ${asset[1]} and chunk = ${Number(asset[2])}`;
    if (!chunk) reject(404, 'Floor plan file not found.');
    return ok(chunk);
  }
  if (route === 'plan-submissions' && method === 'GET') {
    await requireUser(context, ['Admin', 'System Admin']);
    return ok({ plans: await list(sql, id, 'plan') });
  }
  if (route === 'plan-submissions' && method === 'POST') {
    const user = await requireUser(context, ['Admin']);
    if (!validFloor(body.floor)) reject(400, 'Enter a valid floor number.');
    const plan = { id: randomUUID(), building: requiredString(body.building, 'building name'), floor: body.floor,
      filename: requiredString(body.filename, 'plan filename', 140).replace(/[\\/\p{Cc}]/gu, '_'),
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) : '',
      submittedAt: new Date().toISOString(), submittedBy: user.email, mappedAt: null };
    await sql.begin(async tx => {
      const asset = await claimAsset(tx, id, user.id, body.assetId);
      await save(tx, id, 'plan', plan.id, { ...plan, ...asset });
    });
    return ok({ id: plan.id, message: 'Floor plan submitted to the setup team.' }, 201);
  }
  const plan = /^plan-submissions\/([^/]+)(\/mapped)?$/.exec(route);
  if (plan && ((method === 'GET' && !plan[2]) || (method === 'PUT' && plan[2]))) {
    await requireUser(context, plan[2] ? setupRole : ['Admin', 'System Admin']);
    const current = await load(sql, id, 'plan', plan[1]);
    if (!current) reject(404, 'Floor plan submission not found.');
    if (!plan[2]) return ok(current);
    if (!(await list(sql, id, 'node')).some(node => node.floor === current.floor &&
      node.building.toLowerCase() === current.building.toLowerCase())) reject(409, 'Save the submitted floor before marking it mapped.');
    await save(sql, id, 'plan', current.id, { ...current, mappedAt: new Date().toISOString() }, true);
    return ok({ message: 'Floor plan marked as mapped.' });
  }
  return null;
}

module.exports = { maps, list, load, shortestRoute, validMappedRoom };
