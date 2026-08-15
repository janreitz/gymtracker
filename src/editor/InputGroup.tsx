import * as React from 'react';

export function InputGroup({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="set-input-group">
      <label className="set-input-label">{label}</label>
      {children}
    </div>
  );
}
