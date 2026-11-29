import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';
import { ANDROID_DOWNLOAD_URL } from '../config';

export default function PeerCheckInPanel({ token }) {
  const [data, setData] = useState(null);
  const [failure, setFailure] = useState('');
  const refresh = useCallback(async signal => {
    try {
      const next = await apiRequest('/student/peers', token, { signal });
      if (!signal?.aborted) { setData(next); setFailure(''); }
    } catch (error) { if (!signal?.aborted) setFailure(error.message); }
  }, [token]);
  useEffect(() => {
    const control = new AbortController();
    let pending = false;
    const check = async () => {
      if (pending) return;
      pending = true;
      try { await refresh(control.signal); } finally { pending = false; }
    };
    check();
    const timer = setInterval(check, 5000);
    return () => { control.abort(); clearInterval(timer); };
  }, [refresh]);

  return <section className="panel padded">
    <div className="section-heading"><div><h2>Classmate check-in</h2><p>{data?.activeDrill?.name || 'Peer reports are available during an active drill.'}</p></div></div>
    <p className="field-help">Use Android <strong>Peer check-in</strong> to enter your classmate’s campus ID and take their photo at the assembly point. A marshal confirms the report. {ANDROID_DOWNLOAD_URL && <a href={ANDROID_DOWNLOAD_URL} download>Download for Android</a>}</p>
    {data?.photoVerificationAvailable === false && <p className="field-help">Face verification is unavailable for this campus. Ask a campus marshal to check in.</p>}
    {failure && <p className="notice error" role="alert">{failure}</p>}
    <div className="table-wrap"><table><thead><tr><th>Classmate</th><th>Section</th><th>Status</th></tr></thead><tbody>
      {data?.students.map(student => <tr key={student.id}>
        <td><strong>{student.name}</strong></td><td>{student.sections.join(', ')}</td><td>{student.status}{student.reportedPoint && <small>Reported at {student.reportedPoint}</small>}</td>
      </tr>)}
    </tbody></table>{data?.students.length === 0 && <p className="table-empty">Classmates appear after your teacher adds you to a section.</p>}</div>
  </section>;
}
