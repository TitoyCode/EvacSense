const { randomUUID } = require('node:crypto');
const { reject, ok, requiredString, validId, mapReaders, operationsRoles } = require('./core.cjs');
const { requireUser } = require('./accounts.cjs');

const setupRole = ['System Admin'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isExit = node => node.id.startsWith('EXIT-');
const floorId = (building, level) => JSON.stringify([building, level]);
const finite = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e6;
const validFloor = floor => Number.isInteger(floor) && Math.abs(floor) <= 999;

function validDemoRoom(node) {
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
  if (!from || !to || from === to || !finite(weight) || weight <= 0) reject(400, 'Connect two mapped spaces with a positive route cost.');
  if (from.floor !== to.floor && ![from, to].every(node => node.id.startsWith('STAIR-'))) {
    reject(400, 'Connect different floors through stair landings.');
  }
  return { id: [fromNodeId, toNodeId].sort().join(':'), fromNodeId, toNodeId, weight, isBlocked: false };
}

function shortestRoute(nodes, edges, origin) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  if (!byId.has(origin)) return null;
  const links = new Map(nodes.map(node => [node.id, []]));
  for (const edge of edges) {
    if (edge.isBlocked || !links.has(edge.fromNodeId) || !links.has(edge.toNodeId)) continue;
    links.get(edge.fromNodeId).push([edge.toNodeId, edge.weight]);
    links.get(edge.toNodeId).push([edge.fromNodeId, edge.weight]);
  }
  const distance = new Map([[origin, 0]]);
  const previous = new Map();
  const awaiting = new Set([origin]);
  let destination;
  while (awaiting.size) {
    const next = [...awaiting].reduce((best, id) => distance.get(id) < distance.get(best) ? id : best);
    awaiting.delete(next);
    if (isExit(byId.get(next))) { destination = next; break; }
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
  return {
    origin, destination, totalDistance: distance.get(destination), path,
    instructions: path.slice(1).map((node, index) => ({
      step: index + 1, fromNode: path[index].id, toNode: node.id,
      text: node.floor !== path[index].floor ? `Take the stairs to Floor ${node.floor}.` : `Continue to ${node.name}.`,
    })),
  };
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

async function maps(context) {
  if (!context.campus) return null;
  const { route, method, sql, body, query, campus: { id } } = context;
  if (route === 'nav/nodes' && method === 'GET') {
    await requireUser(context, mapReaders);
    const [nodes, [{ map_directory: campusDirectory }]] = await Promise.all([
      list(sql, id, 'node'), sql`select map_directory from evac.campuses where id = ${id}`,
    ]);
    return ok({ nodes, campusDirectory, citDirectory: campusDirectory?.legacyCit === true });
  }
  if (route === 'nav/edges' && method === 'GET') {
    await requireUser(context, mapReaders);
    return ok({ edges: await list(sql, id, 'edge') });
  }
  if (route === 'nav/route' && method === 'GET') {
    await requireUser(context, mapReaders);
    const [nodes, edges] = await Promise.all([list(sql, id, 'node'), list(sql, id, 'edge')]);
    const result = shortestRoute(nodes, edges, query.get('origin'));
    if (!result) reject(404, 'There is no available evacuation route from this space.');
    return ok({ route: result });
  }
  if (route === 'nav/building-setup' && method === 'POST') return publish(context, await requireUser(context, setupRole));
  const nodeEdit = /^nav\/nodes\/([^/]+)$/.exec(route);
  if ((route === 'nav/nodes' && method === 'POST') || (nodeEdit && method === 'PUT')) {
    await requireUser(context, setupRole);
    const node = space(body);
    if (nodeEdit && nodeEdit[1] !== node.id) reject(400, 'The saved space code cannot change.');
    if (nodeEdit && !await load(sql, id, 'node', node.id)) reject(404, 'Mapped space not found.');
    await save(sql, id, 'node', node.id, node, Boolean(nodeEdit));
    return ok({ node }, nodeEdit ? 200 : 201);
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
  if (route === 'nav/access-points' && method === 'GET') {
    await requireUser(context, setupRole);
    return ok({ accessPoints: await list(sql, id, 'radio') });
  }
  const radio = /^nav\/access-points\/([^/]+)$/.exec(route);
  if (radio && method === 'DELETE') {
    await requireUser(context, setupRole);
    const [removed] = await sql`delete from evac.map_records where campus_id = ${id} and kind = 'radio'
      and id = ${radio[1]} and data->>'demoRoomId' is not null returning id`;
    if (!removed) reject(404, 'Two-router demo radio not found.');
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
      const radioData = { id: radio[1], macAddress, ssid: body.ssid, building, floor, x, y, demoRoomId: null };
      if (demoRoomId != null) {
        const room = nodes.find(node => node.id === demoRoomId);
        if (!validDemoRoom(room)) reject(400, 'Choose a classroom with saved boundaries for the demo radio.');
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

module.exports = { maps, list, load, shortestRoute, validDemoRoom };
