import React from 'react';

export default function Brand({ onClick }) {
  const content = <>
    <span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 28 28" fill="none"><path d="M5 23V5h10v18H5Z" stroke="currentColor" strokeWidth="1.7" /><path d="M11 14h13m-4-4 4 4-4 4" stroke="currentColor" strokeWidth="1.9" strokeLinecap="square" strokeLinejoin="miter" /><path d="M3 23h14" stroke="currentColor" strokeWidth="1.7" /></svg></span>
    <span className="brand-wordmark">EvacSense<span className="brand-caption">EVACUATION OPERATIONS</span></span>
  </>;
  return onClick ? <button type="button" className="brand" onClick={onClick} aria-label="EvacSense home">{content}</button> : <div className="brand">{content}</div>;
}
