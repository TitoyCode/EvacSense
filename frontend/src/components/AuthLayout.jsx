import React from 'react';
import { Building2, Map, Users } from 'lucide-react';
import Brand from './Brand';

const capabilities = [
  { icon: Building2, title: 'Building plans', description: 'Rooms, stairways, exits, and assembly areas in one spatial plan.' },
  { icon: Map, title: 'Evacuation routing', description: 'Walkable paths with floor-by-floor directions and blockage updates.' },
  { icon: Users, title: 'Drill attendance', description: 'Participant baselines, assembly check-ins, and clearance records.' },
];

export default function AuthLayout({ children }) {
  return <div className="auth-layout">
    <aside className="auth-story">
      <Brand />
      <div className="auth-story-content">
        <div className="auth-site-label"><span />CAMPUS SAFETY</div>
        <h1>Campus evacuation<br /><span>operations.</span></h1>
        <p className="auth-story-intro">The operations workspace for building plans, evacuation routes, and coordinated drills.</p>
        <div className="auth-capabilities">{capabilities.map(({ icon: Icon, title, description }, i) => <div key={title} className="auth-capability"><span className="capability-index">0{i + 1}</span><Icon size={18} strokeWidth={1.5} /><div><h3>{title}</h3><p>{description}</p></div></div>)}</div>
      </div>
      <div className="auth-story-footer"><span>EVACSENSE / OPERATIONS PORTAL</span></div>
    </aside>
    <main className="auth-main"><div className="auth-card">{children}</div><span className="auth-main-footer">EvacSense · Campus evacuation management</span></main>
  </div>;
}
