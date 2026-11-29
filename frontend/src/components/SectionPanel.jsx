import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const blank = { id: '', name: '', level: '', members: '' };
const statuses = ['Verified safe', 'Pending', 'Unaccounted for'];

function cell(value) {
  const text = String(value);
  return `"${(/^[\s]*[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""')}"`;
}

export default function SectionPanel({ token }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [editing, setEditing] = useState(false);
  const [section, setSection] = useState('');
  const [drill, setDrill] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [sort, setSort] = useState('name');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async signal => {
    try {
      const next = await apiRequest(`/teacher/sections?${new URLSearchParams({ drill })}`, token, { signal });
      if (!signal?.aborted) { setData(next); setError(''); }
    } catch (failure) { if (!signal?.aborted) setError(failure.message); }
  }, [token, drill]);
  useEffect(() => {
    const control = new AbortController();
    let loading = false;
    const poll = async () => {
      if (loading) return;
      loading = true;
      try { await refresh(control.signal); } finally { loading = false; }
    };
    poll();
    const timer = setInterval(poll, 5000);
    return () => { control.abort(); clearInterval(timer); };
  }, [refresh]);

  const edit = entry => {
    setEditing(Boolean(entry));
    setForm(entry ? { ...entry, members: entry.studentIds.join('\n') } : blank);
  };
  const change = field => event => setForm(old => ({ ...old, [field]: event.target.value }));
  async function save(method, input) {
    setBusy(true); setError('');
    try {
      const next = await apiRequest('/teacher/sections', token, { method, body: JSON.stringify(input) });
      setData(old => old && { ...old, sections: next.sections });
      setForm(null);
      await refresh();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }

  const rows = (data?.monitoring || []).flatMap(entry => entry.students.map(student => ({ ...student, section: entry.name, sectionId: entry.id, level: entry.level })));
  const selectedRows = rows.filter(row => !section || row.sectionId === section);
  const filtered = selectedRows.filter(row => (!status || row.status === status)
    && `${row.name} ${row.id}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a[sort].localeCompare(b[sort], undefined, { numeric: true }) || a.name.localeCompare(b.name));
  const accounted = selectedRows.filter(row => row.status === 'Verified safe').length;
  function download() {
    const csv = [['Student ID', 'Name', 'Section', 'Grade or year', 'Status'], ...filtered.map(row => [row.id, row.name, row.section, row.level, row.status])]
      .map(row => row.map(cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url; link.download = `evacsense-sections-${data.selectedDrill.id}.csv`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <div className="panel-stack">
    {error && <p className="notice error" role="alert">{error}</p>}
    <section className="panel padded">
      <div className="section-heading"><div><h2>Manage sections</h2><p>Enter the campus IDs of enrolled students. Drill reports use the section lists saved when that drill started.</p></div><button className="button primary" disabled={busy || !data} onClick={() => edit(null)}>Create section</button></div>
      {form && <form className="campus-form" onSubmit={event => { event.preventDefault(); save('PUT', { id: form.id.trim(), name: form.name, level: form.level,
        studentIds: form.members.split(/[\r\n,\t ]+/).map(id => id.trim()).filter(Boolean) }); }}>
        <div className="form-grid">
          <label>Section code<input required readOnly={editing} maxLength={64} pattern="[A-Za-z0-9_\-]+" value={form.id} onChange={change('id')} /></label>
          <label>Section name<input required maxLength={120} value={form.name} onChange={change('name')} /></label>
          <label>Grade or year level<input required maxLength={60} value={form.level} onChange={change('level')} /></label>
        </div>
        <label>Student IDs<textarea rows={5} value={form.members} onChange={change('members')} placeholder="One campus ID per line" /></label>
        <div className="row-actions"><button className="button primary" disabled={busy}>Save section</button><button type="button" className="button" disabled={busy} onClick={() => setForm(null)}>Cancel</button></div>
      </form>}
      {(data?.sections || []).map(entry => <div className="pathway" key={entry.id}>
        <span><strong>{entry.name}</strong> · {entry.level} · {entry.studentIds.length} students</span>
        <div className="row-actions"><button className="button compact" disabled={busy} onClick={() => edit(entry)}>Edit</button>
          <button className="button compact" disabled={busy} onClick={() => { if (window.confirm(`Remove ${entry.name} from future drills?`)) save('DELETE', { id: entry.id }); }}>Remove</button></div>
      </div>)}
    </section>
    <section className="panel padded">
      <div className="section-heading"><div><h2>Section evacuation report</h2><p>{data?.selectedDrill ? `${accounted} accounted for · ${selectedRows.length - accounted} unaccounted for` : 'Select a drill to review attendance.'}</p></div>
        <button className="button" disabled={!data?.selectedDrill || !filtered.length} onClick={download}>Download CSV</button></div>
      <div className="form-grid checkpoint-controls">
        <label>Drill<select value={drill} onChange={event => { setDrill(event.target.value); setSection(''); }}><option value="">Current drill</option>
          {data?.drills.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Section<select value={section} onChange={event => setSection(event.target.value)}><option value="">All sections</option>
          {data?.monitoring.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>Find by name or ID<input value={search} onChange={event => setSearch(event.target.value)} /></label>
        <label>Attendance status<select value={status} onChange={event => setStatus(event.target.value)}><option value="">All statuses</option>{statuses.map(item => <option key={item}>{item}</option>)}</select></label>
        <label>Sort by<select value={sort} onChange={event => setSort(event.target.value)}>
          <option value="name">Name</option><option value="id">Campus ID</option><option value="section">Section</option><option value="status">Attendance status</option></select></label>
      </div>
      <div className="table-wrap"><table><thead><tr><th>Student</th><th>Section</th><th>Check-in status</th></tr></thead><tbody>
        {filtered.map(row => <tr key={`${row.sectionId}/${row.id}`}><td><strong>{row.name}</strong><small>{row.id}</small></td><td>{row.section}<small>{row.level}</small></td><td>{row.status}{row.reportedPoint && <small>Reported at {row.reportedPoint}</small>}</td></tr>)}
      </tbody></table></div>
    </section>
  </div>;
}
