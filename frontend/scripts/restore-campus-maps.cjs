const { readFileSync } = require('node:fs');
const { database } = require('../server/core.cjs');

async function restore() {
  const [snapshot, project, campusId] = process.argv.slice(2);
  const connection = new URL(process.env.EVACSENSE_DATABASE_URL);
  if (!/^[a-z]{20}$/.test(project) || !connection.hostname.endsWith('.pooler.supabase.com')
      || !connection.username.endsWith(`.${project}`)) throw new Error('Unexpected Supabase database target.');
  const { campus, directory, records } = JSON.parse(readFileSync(snapshot, 'utf8'));
  if (!campusId || campusId !== campus.id) throw new Error('Unexpected workspace target.');

  const sql = database();
  try {
    const counts = await sql.begin(async tx => {
      await tx`insert into evac.campuses (id, name, domains, map_directory)
        values (${campus.id}, ${campus.name}, ${campus.domains}, ${tx.json(directory)})
        on conflict (id) do nothing`;
      const [existing] = await tx`select domains from evac.campuses where id = ${campus.id} for update`;
      if (!existing.domains.includes(campus.domains[0]) || existing.domains.some(domain => !campus.domains.includes(domain))) {
        throw new Error('Existing workspace uses different institutional domains.');
      }

      const existingNodes = await tx`select id, data from evac.map_records where campus_id = ${campus.id} and kind = 'node'`;
      const importedNodes = new Map(records.filter(record => record.kind === 'node').map(record => [record.id, record.data]));
      for (const { id, data } of existingNodes) {
        const incoming = importedNodes.get(id);
        if (incoming && (data.building !== incoming.building || data.floor !== incoming.floor)) {
          throw new Error('A saved space code already belongs to a different building or floor.');
        }
      }

      await tx`update evac.campuses set map_directory = ${tx.json(directory)}
        where id = ${campus.id} and map_directory is null`;
      await tx`insert into evac.map_records (campus_id, kind, id, data)
        select ${campus.id}, record->>'kind', record->>'id', record->'data'
        from jsonb_array_elements(${tx.json(records)}) as source(record)
        on conflict (campus_id, kind, id) do nothing`;
      return tx`select kind, count(*)::int as count from evac.map_records
        where campus_id = ${campus.id} group by kind order by kind`;
    });
    console.log(`Restored map records for ${campus.id}: ${counts.map(row => `${row.kind}=${row.count}`).join(', ')}.`);
  } finally {
    await sql.end();
  }
}

restore().catch(error => {
  console.error('Campus map restore failed:', error.code || (error.name === 'Error' ? error.message : error.name));
  process.exitCode = 1;
});
