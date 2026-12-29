const line = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const Tick = ({ label }: { label: string }) => (
  <svg className="icon" role="img" aria-label={label} width="18" height="18" viewBox="0 0 18 18" strokeWidth="1.6" {...line}>
    <path d="M3.5 9.5l3.7 3.7 7.3-8" />
  </svg>
);
export const Plus = () => (
  <svg className="icon" aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" strokeWidth="1.6" {...line}>
    <path d="M3.5 9h11M9 3.5v11" />
  </svg>
);
export const Cross = () => (
  <svg className="icon" aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" strokeWidth="1.5" {...line}>
    <path d="M4.5 4.5l9 9M13.5 4.5l-9 9" />
  </svg>
);
export const Back = () => (
  <svg className="icon" aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" strokeWidth="1.8" {...line}>
    <path d="M11 3.5L5.5 9l5.5 5.5" />
  </svg>
);
export const Down = () => (
  <svg className="icon" aria-hidden="true" width="14" height="14" viewBox="0 0 18 18" strokeWidth="1.8" {...line}>
    <path d="M4 7l5 5 5-5" />
  </svg>
);
export const Heart = () => (
  <svg className="icon" aria-hidden="true" width="17" height="17" viewBox="0 0 18 18" strokeWidth="1.5" {...line}>
    <path d="M9 15.2C5.2 12.4 2.4 10 2.4 6.9 2.4 4.8 4 3.3 5.9 3.3c1.3 0 2.4.7 3.1 1.9.7-1.2 1.8-1.9 3.1-1.9 1.9 0 3.5 1.5 3.5 3.6 0 3.1-2.8 5.5-6.6 8.3z" />
  </svg>
);
