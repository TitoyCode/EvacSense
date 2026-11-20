import React, { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { HOSTED_BUILD } from '../config';
import { uploadPlanAsset } from '../lib/planAssets';
import { normalizeNode } from '../lib/mapGeometry';
import { suggestSpaces } from '../lib/floorPlanGeometry';
import { buildWalkingNetwork } from '../lib/walkingPaths';
import BuildingScene from './BuildingScene';

const stages = ['Building and plans', 'Mark spaces and doors', 'Connect pathways', 'Review 3D map'];
const types = { ROOM: 'Room', CORRIDOR: 'Corridor', STAIR: 'Stair landing', 'CORRIDOR-EXIT': 'Building exit', EXIT: 'Assembly destination' };
const planWidth = 1000;
const imageTypes = ['image/png', 'image/jpeg', 'image/webp'];
const newLink = { fromNodeId: '', toNodeId: '', weight: '' };
const spaceTypeOf = id => id.startsWith('CORRIDOR-EXIT-') ? 'CORRIDOR-EXIT' : id.split('-')[0];

function toPoint(event, height) {
  const bounds = event.currentTarget.getBoundingClientRect();
  return {
    x: Math.round(planWidth * Math.min(1, Math.max(0, (event.clientX - bounds.left) / bounds.width))),
    y: Math.round(height * Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))),
  };
}

function doorOnWall(space, point) {
  const x = Math.max(space.xMin, Math.min(space.xMax, point.x));
  const y = Math.max(space.yMin, Math.min(space.yMax, point.y));
  const walls = [{ x: space.xMin, y }, { x: space.xMax, y }, { x, y: space.yMin }, { x, y: space.yMax }];
  return walls.reduce((best, wall) =>
    Math.hypot(point.x - wall.x, point.y - wall.y) < Math.hypot(point.x - best.x, point.y - best.y) ? wall : best);
}

function readPlanImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onerror = () => reject(new Error('This file could not be opened as a floor plan image.'));
    image.onload = () => {
      const height = Math.max(1, Math.round(planWidth * image.naturalHeight / image.naturalWidth));
      if (source.length <= 2_000_000) { resolve({ image: source, height }); return; }
      const ratio = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      const context = canvas.getContext('2d');
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const compressed = canvas.toDataURL('image/jpeg', 0.85);
      if (compressed.length > 2_000_000) { reject(new Error('Use a smaller or cropped floor plan image.')); return; }
      resolve({ image: compressed, height });
    };
    image.src = source;
  });
}

function referenceImage(file) {
  if (!imageTypes.includes(file.type) || file.size > 8 * 1024 * 1024) {
    return Promise.reject(new Error('Use a PDF, PNG, JPEG, or WebP floor plan up to 8 MB.'));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('This floor plan could not be read.'));
    reader.onload = () => readPlanImage(reader.result).then(resolve, reject);
    reader.readAsDataURL(file);
  });
}

async function renderPdf(token, pdf, page) {
  let data;
  if (HOSTED_BUILD) {
    const { renderPlanPage } = await import('../lib/renderPdf');
    data = await renderPlanPage(pdf, page);
  } else {
    const body = new FormData();
    body.append('file', pdf);
    body.append('page', page);
    data = await apiRequest('/nav/plan-image', token, { method: 'POST', body });
  }
  return { ...await readPlanImage(data.image), pdf, pdfPage: page, pageCount: data.pageCount };
}

function PlanCanvas({ floor, spaces, suggestions, onSuggestion, corner, doorSpace, onMark }) {
  const height = floor.height;
  const position = (x, y) => ({ left: `${100 * x / planWidth}%`, top: `${100 * y / height}%` });
  return <div className="setup-plan-scroll">
    <div className="setup-plan" onClick={event => onMark(toPoint(event, height))}>
      <img src={floor.image} alt={`Floor ${floor.number} reference plan`} draggable={false} />
      {!doorSpace && suggestions.map((shape, index) => <button key={index} type="button" className="setup-zone setup-suggestion"
        aria-label={`Trace suggested space ${index + 1}`}
        style={{ ...position(shape.xMin, shape.yMin), width: `${100 * (shape.xMax - shape.xMin) / planWidth}%`, height: `${100 * (shape.yMax - shape.yMin) / height}%` }}
        onClick={event => { event.stopPropagation(); onSuggestion(shape); }}>{index + 1}</button>)}
      {spaces.map(space => <React.Fragment key={space.id}>
        <div className={`setup-zone setup-zone-${spaceTypeOf(space.id).toLowerCase()} ${doorSpace === space.id ? 'selected' : ''}`}
          style={{ ...position(space.xMin, space.yMin), width: `${100 * (space.xMax - space.xMin) / planWidth}%`, height: `${100 * (space.yMax - space.yMin) / height}%` }}>
          <span>{space.name}</span>
        </div>
        {space.doorX != null && <span className="setup-door" style={position(space.doorX, space.doorY)} />}
      </React.Fragment>)}
      {corner && <span className="setup-door setup-corner" style={position(corner.x, corner.y)} />}
    </div>
  </div>;
}

export default function BuildingSetup({ token, onClose, onSaved, initialBuilding = '', initialPlan }) {
  const [step, setStep] = useState(0);
  const [building, setBuilding] = useState(initialBuilding);
  const [floors, setFloors] = useState([{ key: 1, number: String(initialPlan?.floor ?? 1), image: '' }]);
  const [floorKey, setFloorKey] = useState(1);
  const [spaces, setSpaces] = useState([]);
  const [links, setLinks] = useState([]);
  const [spaceType, setSpaceType] = useState('ROOM');
  const [spaceName, setSpaceName] = useState('');
  const [suggestions, setSuggestions] = useState([]);
  const [detecting, setDetecting] = useState(false);
  const [suggestionNote, setSuggestionNote] = useState('');
  const [previewFloor, setPreviewFloor] = useState('all');
  const [previewSpace, setPreviewSpace] = useState('');
  const [corner, setCorner] = useState(null);
  const [doorSpace, setDoorSpace] = useState(null);
  const [link, setLink] = useState(newLink);
  const [error, setError] = useState('');
  const [uploading, setUploading] = useState(Boolean(initialPlan?.image || initialPlan?.download));
  const [saving, setSaving] = useState(false);
  const floorSequence = useRef(1);
  const spaceSequence = useRef(0);
  const [idPrefix] = useState(() => crypto.randomUUID().slice(0, 8).toUpperCase());
  useEffect(() => {
    const source = initialPlan?.image || initialPlan?.download?.dataUrl;
    if (!source) return;
    let live = true;
    const importSource = async () => {
      if (initialPlan?.download?.contentType !== 'application/pdf') return readPlanImage(source);
      const pdf = await fetch(source).then(result => result.blob());
      return renderPdf(token, pdf, 1);
    };
    importSource()
      .then(plan => { if (live) setFloors(current => current.map(item => item.key === 1 ? { ...item, ...plan } : item)); })
      .catch(failure => { if (live) setError(failure.message); })
      .finally(() => { if (live) setUploading(false); });
    return () => { live = false; };
  }, [initialPlan, token]);

  const floor = floors.find(item => item.key === floorKey) || floors[0];
  const currentSpaces = spaces.filter(space => space.floor === floor.key);
  const namedSpaces = spaces.map(space => ({ ...space, building: building.trim(), floor: Number(floors.find(f => f.key === space.floor).number) }));
  const selected = namedSpaces.find(space => space.id === link.fromNodeId);
  const floorOrder = floors.map(f => Number(f.number)).sort((a, b) => a - b);
  const connected = (a, b) => links.some(item =>
    (item.fromNodeId === a && item.toNodeId === b) || (item.fromNodeId === b && item.toNodeId === a));
  const destinations = selected ? namedSpaces.filter(space => space.id !== selected.id && !connected(selected.id, space.id)
    && (space.floor === selected.floor || (selected.id.startsWith('STAIR-') && space.id.startsWith('STAIR-')
      && Math.abs(floorOrder.indexOf(space.floor) - floorOrder.indexOf(selected.floor)) === 1))) : [];
  const reviewNodes = step === 3 ? namedSpaces.map(normalizeNode) : [];
  const reviewNetwork = step === 3 ? buildWalkingNetwork(reviewNodes, links) : null;
  const issues = reviewNetwork?.links.filter(item => item.issue) || [];
  const hasLayout = spaces.length > 0;

  function move(next) {
    setError('');
    setCorner(null);
    setDoorSpace(null);
    setSuggestions([]);
    setSuggestionNote('');
    setStep(next);
  }

  async function upload(key, file, page = 1) {
    if (!file) return;
    setError('');
    setUploading(true);
    try {
      const plan = file.type === 'application/pdf' || file.name?.toLowerCase().endsWith('.pdf')
        ? await renderPdf(token, file, page)
        : { ...await referenceImage(file), pdf: null };
      setFloors(current => current.map(item => item.key === key ? { ...item, ...plan } : item));
    } catch (err) { setError(err.message); }
    finally { setUploading(false); }
  }

  function addSpace(bounds) {
    if (!spaceName.trim()) { setError('Name the space before marking it on the plan.'); return false; }
    if (spaces.length >= 500) { setError('A building can have up to 500 spaces.'); return false; }
    const id = `${spaceType}-${idPrefix}-${++spaceSequence.current}`;
    setError('');
    setSpaces(current => [...current, { id, name: spaceName.trim(), floor: floor.key, ...bounds }]);
    setCorner(null);
    setSpaceName('');
    if (spaceType === 'ROOM') setDoorSpace(id);
    return true;
  }

  async function detect() {
    setDetecting(true); setError(''); setSuggestionNote('');
    try {
      const candidates = await suggestSpaces(floor.image, planWidth, floor.height);
      const unused = candidates.filter(box => !currentSpaces.some(space =>
        box.xMin >= space.xMin && box.xMax <= space.xMax && box.yMin >= space.yMin && box.yMax <= space.yMax));
      setSuggestions(unused);
      setSuggestionNote(unused.length ? 'Name and classify a space before selecting its outline. Check every outline against the plan.'
        : 'No closed outlines were found. Trace spaces by selecting their opposite corners.');
    } catch {
      setError('The plan could not be scanned. Trace the spaces directly on the image.');
    } finally { setDetecting(false); }
  }

  function mark(point) {
    setError('');
    if (doorSpace) {
      const target = currentSpaces.find(space => space.id === doorSpace);
      if (!target) return;
      const door = doorOnWall(target, point);
      setSpaces(current => current.map(space => space.id === target.id ? { ...space, doorX: door.x, doorY: door.y } : space));
      setDoorSpace(null);
      return;
    }
    if (!spaceName.trim()) { setError('Name the space before marking it on the plan.'); return; }
    if (!corner) { setCorner(point); return; }
    if (point.x === corner.x || point.y === corner.y) { setError('Choose the opposite corner of the space.'); return; }
    addSpace({
      xMin: Math.min(point.x, corner.x), xMax: Math.max(point.x, corner.x),
      yMin: Math.min(point.y, corner.y), yMax: Math.max(point.y, corner.y),
    });
  }

  function removeSpace(id) {
    setSpaces(current => current.filter(space => space.id !== id));
    setLinks(current => current.filter(item => item.fromNodeId !== id && item.toNodeId !== id));
    setLink(newLink);
    setDoorSpace(null);
    setCorner(null);
  }

  function next() {
    setError('');
    if (step === 0 && (!building.trim() || floors.some(item => item.number === '' || !Number.isInteger(Number(item.number))
      || Math.abs(Number(item.number)) > 999 || !item.image) || new Set(floorOrder).size !== floors.length)) {
      setError('Enter a building name and upload an image for each distinct floor number.');
      return;
    }
    if (step === 1 && (floors.some(item => !spaces.some(space => space.floor === item.key && !space.id.startsWith('EXIT-')))
      || !spaces.some(space => space.id.startsWith('ROOM-')) || !spaces.some(space => space.id.startsWith('EXIT-'))
      || spaces.some(space => space.id.startsWith('ROOM-') && space.doorX == null))) {
      setError('Mark spaces on every floor, including at least one room and one assembly destination. Mark each room’s doorway.');
      return;
    }
    if (step === 2 && !links.length) { setError('Add pathways to the assembly destination.'); return; }
    move(step + 1);
  }

  function addLink(event) {
    event.preventDefault();
    if (!selected || !destinations.some(space => space.id === link.toNodeId) || !(Number(link.weight) > 0)) return;
    const saved = { ...link, weight: Number(link.weight), id: `${link.fromNodeId}:${link.toNodeId}`, isBlocked: false };
    setLinks(current => [...current, saved]);
    setLink(current => ({ ...current, toNodeId: '' }));
  }

  function chooseDestination(toNodeId) {
    const destination = destinations.find(space => space.id === toNodeId);
    let weight = '';
    if (destination && selected.floor === destination.floor) {
      const x = (selected.xMin + selected.xMax - destination.xMin - destination.xMax) / 2;
      const y = (selected.yMin + selected.yMax - destination.yMin - destination.yMax) / 2;
      const distance = Math.round(Math.hypot(x, y) * 100) / 100;
      if (distance > 0) weight = String(distance);
    }
    setLink(current => ({ ...current, toNodeId, weight }));
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const plans = [];
      for (const item of floors) {
        const asset = HOSTED_BUILD ? { assetId: await uploadPlanAsset(token, item.image) } : { image: item.image };
        plans.push({ floor: Number(item.number), ...asset });
      }
      await apiRequest('/nav/building-setup', token, {
        method: 'POST',
        body: JSON.stringify({
          building: building.trim(), spaces: namedSpaces,
          floors: plans,
          links: links.map(({ fromNodeId, toNodeId, weight }) => ({ fromNodeId, toNodeId, weight })),
        }),
      });
      await onSaved(building.trim());
    } catch (err) { setError(err.message); }
    finally { setSaving(false); }
  }

  const option = space => <option key={space.id} value={space.id}>{space.name} · Floor {space.floor}</option>;
  const nameOf = id => namedSpaces.find(space => space.id === id)?.name || id;

  return <div className="modal-backdrop"><section className="modal building-setup" role="dialog" aria-modal="true" aria-labelledby="setup-title"
    onKeyDown={event => { if (event.key === 'Escape' && !saving) onClose(); }}>
    <header><div><span className="eyebrow">FLOOR PLAN TO 3D · {step + 1} OF {stages.length}</span><h2 id="setup-title">{stages[step]}</h2></div>
      <button aria-label="Close setup" className="icon-button" disabled={saving} onClick={onClose}><X size={20} /></button>
    </header>
    {step === 0 && <div className="setup-content">
      <label>Building name<input required value={building} maxLength={100} onChange={event => setBuilding(event.target.value)} /></label>
      <p className="field-help">Add a PDF page or an image for each floor. Keep every floor at the same scale and orientation so stairs line up.</p>
      {initialPlan?.download && <a className="button compact" href={initialPlan.download.dataUrl} download={initialPlan.download.filename}>Download submitted plan</a>}
      {floors.map(item => <fieldset key={item.key}><legend>Floor plan</legend>
        <div className="form-grid">
          <label>Floor number<input type="number" step="1" value={item.number} onChange={event => setFloors(current => current.map(old => old.key === item.key ? { ...old, number: event.target.value } : old))} /></label>
          <label>Plan image or PDF<input type="file" accept={['.pdf', 'application/pdf', ...imageTypes].join(',')} disabled={uploading || spaces.some(space => space.floor === item.key)}
            onChange={event => upload(item.key, event.target.files[0])} />{item.image && <small>Image attached</small>}</label>
          {item.pageCount > 1 && item.pdf && <label>PDF page<select value={item.pdfPage} disabled={uploading || spaces.some(space => space.floor === item.key)}
            onChange={event => upload(item.key, item.pdf, Number(event.target.value))}>
            {Array.from({ length: Math.min(item.pageCount, 200) }, (_, index) => <option key={index} value={index + 1}>{index + 1}</option>)}
          </select></label>}
        </div>
        {floors.length > 1 && !spaces.some(space => space.floor === item.key) &&
          <button className="text-button" onClick={() => setFloors(current => current.filter(old => old.key !== item.key))}>Remove floor</button>}
      </fieldset>)}
      <button className="button compact" disabled={uploading || floors.length >= 20} onClick={() => {
        const key = ++floorSequence.current;
        setFloors(current => [...current, { key, number: String(Math.max(...current.map(item => Number(item.number) || 0)) + 1), image: '' }]);
      }}><Plus size={15} />Add floor</button>
      {hasLayout && <p className="field-help">To replace a traced floor image, first remove its marked spaces.</p>}
    </div>}
    {step === 1 && <div className="setup-content">
      <div className="form-grid">
        <label>Floor<select value={floor.key} disabled={detecting} onChange={event => { setFloorKey(Number(event.target.value)); setCorner(null); setDoorSpace(null); setSuggestions([]); setSuggestionNote(''); }}>
          {floors.map(item => <option key={item.key} value={item.key}>Floor {item.number}</option>)}
        </select></label>
        <label>Space type<select value={spaceType} onChange={event => { setSpaceType(event.target.value); setCorner(null); }}>
          {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select></label>
      </div>
      <label>Space name<input value={spaceName} maxLength={120} placeholder="e.g. Laboratory 101" onChange={event => setSpaceName(event.target.value)} /></label>
      <p className="field-help" aria-live="polite">{doorSpace ? `Click the evacuation doorway of ${nameOf(doorSpace)}. It snaps to the nearest wall.`
        : corner ? 'Click the opposite corner.' : 'Name the space, then click two opposite corners on the plan.'}</p>
      <div className="row-actions">
        <button className="button compact" type="button" disabled={detecting || Boolean(doorSpace)} onClick={detect}>{detecting ? 'Scanning plan…' : 'Suggest enclosed spaces'}</button>
        {!!suggestions.length && <button className="text-button" type="button" onClick={() => { setSuggestions([]); setSuggestionNote(''); }}>Hide suggestions</button>}
      </div>
      {suggestionNote && <p className="field-help" role="status">{suggestionNote}</p>}
      <PlanCanvas floor={floor} spaces={currentSpaces} suggestions={suggestions}
        onSuggestion={shape => { if (addSpace(shape)) setSuggestions(current => current.filter(item => item !== shape)); }}
        corner={corner} doorSpace={doorSpace} onMark={mark} />
      <ul className="setup-items">{currentSpaces.map(space => <li key={space.id}><span>{space.name} · {types[spaceTypeOf(space.id)]}</span>
        {space.id.startsWith('ROOM-') && <button type="button" className="text-button" onClick={() => { setCorner(null); setDoorSpace(space.id); }}>{space.doorX == null ? 'Mark door' : 'Move door'}</button>}
        <button type="button" className="text-button" onClick={() => removeSpace(space.id)}>Remove</button></li>)}</ul>
    </div>}
    {step === 2 && <div className="setup-content">
      <p className="field-help">Connect rooms to their walkways and link the walkways to an assembly destination. Pair stair landings to connect floors.</p>
      <form onSubmit={addLink}>
        <div className="form-grid">
          <label>From space<select required value={link.fromNodeId} onChange={event => setLink({ ...newLink, fromNodeId: event.target.value })}>
            <option value="">Select a space</option>{namedSpaces.map(option)}
          </select></label>
          <label>To space<select required disabled={!selected} value={link.toNodeId} onChange={event => chooseDestination(event.target.value)}>
            <option value="">Select a space</option>{destinations.map(option)}
          </select></label>
        </div>
        <label>Route cost<input required type="number" min="0.01" step="any" value={link.weight} onChange={event => setLink(current => ({ ...current, weight: event.target.value }))} /></label>
        <p className="field-help">Same-floor links start with the straight-line distance in plan units. Adjust for detours and enter the distance for stair links on the same scale.</p>
        <button className="button compact" disabled={!link.toNodeId}><Plus size={15} />Add pathway</button>
      </form>
      <ul className="setup-items">{links.map(item => <li key={item.id}><span>{nameOf(item.fromNodeId)} ↔ {nameOf(item.toNodeId)}</span>
        <button type="button" className="text-button" onClick={() => setLinks(current => current.filter(old => old.id !== item.id))}>Remove</button></li>)}</ul>
    </div>}
    {step === 3 && <div className="setup-content">
      <h3>{building}</h3>
      <p>{floors.length} floors · {spaces.length} spaces · {spaces.filter(space => spaceTypeOf(space.id) === 'CORRIDOR-EXIT').length} building exits · {links.length} pathways</p>
      <div className="setup-preview">
        <BuildingScene nodes={reviewNodes} network={reviewNetwork} floor={previewFloor} floors={floorOrder}
          selected={previewSpace} onSelect={setPreviewSpace} onFloorChange={setPreviewFloor} showLabels showConnections />
      </div>
      {issues.length > 0 && <div className="notice warning"><div>Review these pathway geometries against the floor plans before relying on them.
        <ul>{issues.map(item => {
          const edge = links.find(current => current.id === item.id);
          return <li key={item.id}>{edge ? `${nameOf(edge.fromNodeId)} ↔ ${nameOf(edge.toNodeId)}. ` : ''}{item.issue}</li>;
        })}</ul>
      </div></div>}
      <p>Check doorways, stair connections, exits, and assembly areas against the campus plans before publishing. Configure campus routers under <strong>Edit map → Wi-Fi positioning</strong>.</p>
    </div>}
    {error && <div className="notice error" role="alert">{error}</div>}
    <footer>
      {step > 0 && <button className="button" disabled={saving || detecting} onClick={() => move(step - 1)}>Back</button>}
      {step < 3 ? <button className="button primary" disabled={uploading || detecting} onClick={next}>Continue</button>
        : <button className="button primary" disabled={saving} onClick={save}>{saving ? 'Publishing…' : 'Publish building and pathways'}</button>}
    </footer>
  </section></div>;
}
