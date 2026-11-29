import React from 'react';
import { Check, Footprints, Layers, MapPin, X } from 'lucide-react';
import { routeCampusCheckpoint } from '../lib/citCampus';

export function walkingDirections(route, nodes) {
  const lookup = new Map(nodes.map(n => [n.id, n]));
  const path = route.path.map(n => lookup.get(n.id) || n);
  const steps = path.slice(0, -1).map((from, i) => {
    const to = path[i + 1];
    let text;
    if (from.floor !== to.floor) text = `Take ${from.name} ${to.floor < from.floor ? 'down' : 'up'} to Floor ${to.floor}. Continue from the marked stair landing.`;
    else if (from.type === 'room') text = `Leave ${from.name} through the marked doorway and follow the green walkway to ${to.name}.`;
    else if (to.type === 'assembly') text = `Follow the marked walkway out to ${to.name}.`;
    else text = `Follow ${from.name} to ${to.name}. Stay on the green walkway.`;
    return { floor: from.floor, text };
  });
  const destination = path[path.length - 1];
  const checkpoint = routeCampusCheckpoint(route, nodes);
  const arrival = !route.campusHandoff ? `At ${destination.name}, complete your assembly check-in.`
    : checkpoint ? `Complete the exit, then follow posted outdoor directions to ${checkpoint.name} for check-in.`
      : 'Complete the exit and follow campus staff directions to the assembly area.';
  steps.push({ floor: destination.floor, text: arrival });
  return steps;
}

export default function RouteGuide({ route, nodes, guidance, guideStep, onGuideStep, onFloorChange, onClear, onOpenCheckpoint }) {
  const steps = walkingDirections(route, nodes);
  const guiding = Number.isInteger(guideStep) && guideStep >= 0 && guideStep < steps.length;
  const step = guiding ? guideStep : 0;
  const path = route.path;
  const destination = path[path.length - 1];
  const checkpoint = routeCampusCheckpoint(route, nodes);
  const floors = [...new Set(path.map(n => n.floor))];
  const focusStep = next => onGuideStep(next);
  const complete = !guidance.issues.length;

  return <div className="route-result">
    <div className="route-result-header"><span><Check size={14} />{complete ? 'Walking route' : 'Path needs review'}</span><button className="icon-button" aria-label="Clear route" onClick={onClear}><X size={14} /></button></div>
    <p>{route.campusHandoff ? 'Campus destination' : 'Destination'}</p>
    <strong>{checkpoint?.name || (route.campusHandoff ? 'Campus checkpoint pending placement' : destination.name)}</strong>
    <small>{path.length - 1} {route.campusHandoff ? 'indoor connections' : 'connections'} · Cost {Number(route.totalDistance).toLocaleString()}</small>
    {checkpoint && onOpenCheckpoint && <button type="button" className="button compact campus-route-link" onClick={() => onOpenCheckpoint(checkpoint.id)}>
      <MapPin size={14} />Show checkpoint on campus map
    </button>}
    {!complete ? <div className="notice warning walking-warning" role="alert">{guidance.issues[0]} Update the floor geometry or doorway before using this path for guidance.</div> : <>
      <div className="route-floor-chips" aria-label="Route floors">{floors.map(f => <button key={f} onClick={() => onFloorChange(String(f))}><Layers size={11} />F{f}</button>)}</div>
      {guiding ? <div className="guidance-card"><span className="eyebrow">FLOOR {steps[step].floor} · STEP {step + 1} OF {steps.length}</span><p>{steps[step].text}</p><div><button className="button compact" aria-label="Previous direction" disabled={step === 0} onClick={() => focusStep(step - 1)}>Previous</button><button className="button compact primary" onClick={() => step < steps.length - 1 ? focusStep(step + 1) : onGuideStep(null)}>{step < steps.length - 1 ? 'Next direction' : 'View full route'}</button></div><small>Advance as you follow each direction.</small></div> : <button className="button primary guidance-start" onClick={() => focusStep(0)}><Footprints size={15} />Step-by-step directions</button>}
      <button className="text-button complete-route" onClick={() => onGuideStep(null)}>Show complete route</button>
      <ol className="route-steps">{steps.map((s, i) => <li key={i}><span>{i + 1}</span><button className={guiding && step === i ? 'active' : ''} onClick={() => focusStep(i)}><small>F{s.floor}</small>{s.text}</button></li>)}</ol>
      {guidance.doors.some(d => d.estimated) && <p className="field-help estimated-door-note">Doorway positions are estimated from the plan. Record measured doorways in the map editor for precise entry points.</p>}
    </>}
  </div>;
}
