import React, { useCallback, useEffect, useState } from 'react';
import { Download, FilePlus2, RefreshCw, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { HOSTED_BUILD } from '../config';
import { readFileData, readPlanAsset, uploadPlanAsset } from '../lib/planAssets';

export default function PlanSubmissions({ token, setupMode = false, mappedBuildings = [], onUsePlan, revision = 0 }) {
  const [plans, setPlans] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [download, setDownload] = useState(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { setPlans((await apiRequest('/plan-submissions', token)).plans); }
    catch (failure) { setError(failure.message); }
    finally { setLoading(false); }
  }, [token]);
  useEffect(() => { load(); }, [load, revision]);

  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy('submit'); setError(''); setNotice('');
    try {
      const fields = new FormData(form);
      let body = fields;
      if (HOSTED_BUILD) {
        const file = fields.get('file');
        if (!file.size || file.size > 8 * 1024 * 1024) throw new Error('Attach a floor plan up to 8 MB.');
        const assetId = await uploadPlanAsset(token, await readFileData(file));
        body = JSON.stringify({ assetId, filename: file.name, building: fields.get('building'),
          floor: Number(fields.get('floor')), notes: fields.get('notes') });
      }
      const result = await apiRequest('/plan-submissions', token, { method: 'POST', body });
      form.reset();
      setNotice(result.message);
      await load();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(''); }
  }

  async function select(plan, action) {
    setBusy(plan.id); setError(''); setNotice(''); setDownload(null);
    const url = `/plan-submissions/${encodeURIComponent(plan.id)}`;
    try {
      if (action === 'mapped') {
        const result = await apiRequest(`${url}/mapped`, token, { method: 'PUT' });
        setNotice(result.message);
        await load();
        return;
      }
      const source = await apiRequest(url, token);
      if (source.assetId) source.dataUrl = await readPlanAsset(token, source);
      if (action === 'download') setDownload(source);
      else {
        const image = source.contentType.startsWith('image/') ? source.dataUrl : '';
        onUsePlan({ ...plan, image, download: image ? null : source });
      }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(''); }
  }

  return <div className="panel-stack">
    {!setupMode && <section className="panel padded">
      <h2>Submit a floor plan</h2>
      <p className="field-help">Send the setup team a PDF, PNG, JPEG, or WebP up to 8 MB. Name the building and floor so they can match it to your campus map.</p>
      <form className="campus-form" onSubmit={submit}>
        <div className="form-grid">
          <label>Building name<input name="building" required maxLength={100} /></label>
          <label>Floor number<input name="floor" type="number" required step="1" min="-999" max="999" /></label>
        </div>
        <label>Floor plan<input name="file" type="file" accept=".pdf,image/png,image/jpeg,image/webp" required /></label>
        <label>Notes for the setup team<textarea name="notes" maxLength={2000} rows={3} /></label>
        <button className="button primary" disabled={Boolean(busy)}><Upload size={16} />{busy === 'submit' ? 'Submitting…' : 'Submit floor plan'}</button>
      </form>
    </section>}
    <section className="panel padded">
      <div className="section-heading"><h2>{setupMode ? 'Submitted plans' : 'Your floor plans'}</h2>
        <button className="button compact" disabled={loading || Boolean(busy)} onClick={load}><RefreshCw size={15} />Refresh</button></div>
      {error && <div className="notice error" role="alert">{error}</div>}
      {notice && <div className="notice success" role="status">{notice}</div>}
      {download && <div className="notice" role="status"><a className="button compact" href={download.dataUrl} download={download.filename}><Download size={15} />Download {download.filename}</a></div>}
      {plans.length ? <div className="table-wrap"><table>
        <thead><tr><th>Building</th><th>Floor</th><th>Plan</th><th>Status</th><th>Actions</th></tr></thead>
        <tbody>{plans.map(plan => {
          const hasMap = mappedBuildings.some(name => name.toLowerCase() === plan.building.toLowerCase());
          return <tr key={plan.id}>
            <td><strong>{plan.building}</strong>{plan.notes && <small>{plan.notes}</small>}</td>
            <td>{plan.floor}</td><td>{plan.filename}<small>{new Date(plan.submittedAt).toLocaleDateString()}</small></td>
            <td><span className={`pill ${plan.mappedAt ? 'green' : 'amber'}`}>{plan.mappedAt ? 'Mapped' : 'Awaiting setup'}</span></td>
            <td><div className="row-actions">
              <button className="button compact" disabled={Boolean(busy)} onClick={() => select(plan, 'download')}><Download size={14} />Get file</button>
              {setupMode && !plan.mappedAt && (hasMap
                ? <button className="button compact" disabled={Boolean(busy)} onClick={() => select(plan, 'mapped')}>Mark mapped</button>
                : <button className="button primary compact" disabled={Boolean(busy)} onClick={() => select(plan, 'use')}><FilePlus2 size={14} />Generate 3D map</button>)}
            </div></td>
          </tr>;
        })}</tbody>
      </table></div> : <p role="status">{loading ? 'Loading floor plans…' : 'No floor plans have been submitted.'}</p>}
    </section>
  </div>;
}
