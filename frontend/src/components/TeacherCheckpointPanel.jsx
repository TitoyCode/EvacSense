import React, { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

export default function TeacherCheckpointPanel({ token }) {
  const [data, setData] = useState(null);
  const [point, setPoint] = useState('');
  const [student, setStudent] = useState('');
  const [revision, setRevision] = useState(0);
  const [readError, setReadError] = useState('');
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    let reading = false;
    const query = new URLSearchParams({ point, student });
    async function refresh() {
      if (reading) return;
      reading = true;
      try {
        const next = await apiRequest(`/teacher/checkpoint?${query}`, token);
        if (current) { setData(next); setReadError(''); }
      } catch (error) { if (current) setReadError(error.message); }
      finally { reading = false; }
    }
    refresh();
    const timer = setInterval(refresh, 5000);
    return () => { current = false; clearInterval(timer); };
  }, [token, point, student, revision]);

  async function mutate(action) {
    setStatus(null); setBusy(true);
    try {
      setStatus({ text: await action() });
      setRevision(value => value + 1);
    } catch (error) { setStatus({ error: true, text: error.message }); }
    finally { setBusy(false); }
  }

  async function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const file = new FormData(form).get('classList');
    if (!file?.size || file.size > 100000) { setStatus({ error: true, text: 'Choose a nonempty CSV or text file under 100 KB.' }); return; }
    await mutate(async () => {
      const lines = (await file.text()).split(/\r?\n/).map(line => line.split(/[,\t]/, 1)[0].trim().replace(/^"(.*)"$/, '$1')).filter(Boolean);
      if (/^(?:student[ _-]?id|campus[ _-]?id|id)$/i.test(lines[0])) lines.shift();
      const studentIds = [...new Set(lines)];
      if (!studentIds.length || studentIds.length > 250 || studentIds.some(id => !/^[A-Za-z0-9_-]{1,64}$/.test(id))) {
        throw new Error('Put up to 250 campus student IDs in the first column.');
      }
      const saved = await apiRequest('/teacher/class-list', token, { method: 'PUT', body: JSON.stringify({ studentIds }) });
      form.reset();
      return `Saved ${saved.studentIds.length} students in your class list.`;
    });
  }

  const checkpoint = data?.points.find(item => item.id === point);
  const active = Boolean(data?.activeDrill);
  const students = data?.students || [];
  const confirmStudent = (row, action) => {
    if (action === 'verify' && !window.confirm(`Confirm that you have identified ${row.name} in person at ${checkpoint.name}?`)) return;
    mutate(async () => (await apiRequest(`/teacher/checkpoint/${action}`, token, {
      method: 'POST', body: JSON.stringify({ studentId: row.id, pointId: point, drillId: data.activeDrill.id }),
    })).message);
  };

  return <div className="panel-stack">
    <section className="panel padded">
      <div className="section-heading"><div><h2>Class list</h2><p>Upload a CSV with campus student IDs in the first column. A new upload replaces your current list.</p></div></div>
      <form className="campus-form" onSubmit={upload}>
        <label>Class list file<input name="classList" type="file" accept=".csv,.txt,text/csv,text/plain" required /></label>
        <button className="button primary" disabled={busy}>Upload class list</button>
      </form>
    </section>
    <section className="panel padded">
      <div className="section-heading"><div><h2>Checkpoint roll call</h2><p>{active ? data.activeDrill.name : 'Checkpoint verification becomes available when a drill starts.'} Lists refresh every five seconds.</p></div></div>
      <div className="form-grid checkpoint-controls">
        <label>Your checkpoint<select value={point} onChange={event => setPoint(event.target.value)}>
          <option value="">Select your checkpoint</option>
          {data?.points.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <form className="campus-form" onSubmit={event => { event.preventDefault(); setStudent(new FormData(event.currentTarget).get('studentId').trim()); }}>
          <label>Find a student by campus ID<input name="studentId" maxLength={64} pattern="[A-Za-z0-9_-]+" /></label>
          <button className="button" disabled={!active || !checkpoint}>Find student</button>
        </form>
      </div>
      {readError && <p className="notice error" role="alert">{readError}</p>}
      {status && <p className={`notice ${status.error ? 'error' : 'success'}`} role={status.error ? 'alert' : 'status'}>{status.text}</p>}
      {student && active && checkpoint && !students.some(item => item.id === student) && <p className="field-help">No student with that ID was found in this drill.</p>}
      {[[true, 'My class'], [false, 'Other students']].map(([inClass, title]) => <div className="checkpoint-list" key={title}>
        <h3>{title}</h3>
        <div className="table-wrap"><table><thead><tr><th>Student</th><th>Drill status</th><th>Action</th></tr></thead>
          <tbody>{students.filter(item => item.inClass === inClass).map(row => <tr key={row.id}>
            <td><strong>{row.name}</strong><small>{row.id}</small></td>
            <td>{row.safeAt ? 'Safe' : row.reportedPoint ? 'Awaiting marshal verification' : row.verifiedAt ? 'Verified at checkpoint' : active ? 'Awaiting verification' : 'On the roster'}
              {row.reportedPoint && <small>Classmate reported arrival at {row.reportedPoint}</small>}
              {row.verifiedAt && <small>{row.checkpointName} · {row.verifiedBy || 'Teacher'} · {new Date(row.verifiedAt).toLocaleTimeString()}</small>}</td>
            <td>{active && !row.safeAt && !row.reportedPoint && (row.verifiedAt ? row.inClass && <button className="button compact primary" disabled={busy || Boolean(readError)} onClick={() => confirmStudent(row, 'safe')}>Mark safe</button>
              : <button className="button compact" disabled={busy || !checkpoint || Boolean(readError)} onClick={() => confirmStudent(row, 'verify')}>Verify in person</button>)}</td>
          </tr>)}</tbody></table></div>
      </div>)}
    </section>
  </div>;
}
