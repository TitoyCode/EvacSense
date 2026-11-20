import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { readPlanAsset } from '../lib/planAssets';

export default function FloorPlanViewer({ token, plan, onClose }) {
  const [image, setImage] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let mounted = true;
    const query = new URLSearchParams(plan);
    apiRequest(`/nav/floor-plan?${query}`, token)
      .then(result => result.assetId ? readPlanAsset(token, result) : result.image)
      .then(source => { if (mounted) setImage(source || ''); })
      .catch(err => { if (mounted) setError(err.message); });
    return () => { mounted = false; };
  }, [token, plan]);
  return <div className="modal-backdrop"><section className="modal building-setup" role="dialog" aria-modal="true" aria-labelledby="plan-title"
    onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
    <header><h2 id="plan-title">{plan.building} · Floor {plan.floor}</h2>
      <button autoFocus aria-label="Close floor plan" className="icon-button" onClick={onClose}><X size={20} /></button>
    </header>
    {error ? <div className="notice error" role="alert">{error}</div> : image
      ? <div className="setup-plan-scroll"><img className="reference-plan" src={image} alt="Saved reference floor plan" /></div>
      : <p role="status">{image === null ? 'Loading floor plan…' : 'This floor has no saved reference image.'}</p>}
  </section></div>;
}
