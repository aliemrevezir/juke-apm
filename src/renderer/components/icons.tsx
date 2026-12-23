import React from 'react';

/** 16 px line icons, drawn on the same grid with one stroke weight. */
function Icon({ children, size = 16 }: { children: React.ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export const LiveIcon = () => (
  <Icon>
    <path d="M2 9.5v-2M5 12V5M8 14V2M11 11V6M14 9.5v-2" />
  </Icon>
);
export const HistoryIcon = () => (
  <Icon>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.8V8l2.2 1.6" />
  </Icon>
);
export const StatsIcon = () => (
  <Icon>
    <path d="M2 2.5v11h12" />
    <path d="M4.8 10.2 7.6 7l2.2 1.8L13.4 4.5" />
  </Icon>
);
export const SettingsIcon = () => (
  <Icon>
    <path d="M2 5h6.2M12.2 5H14M2 11h1.8M7.8 11H14" />
    <circle cx="10.2" cy="5" r="2" />
    <circle cx="5.8" cy="11" r="2" />
  </Icon>
);
export const BackIcon = () => (
  <Icon>
    <path d="M9.8 3.2 5 8l4.8 4.8" />
  </Icon>
);
export const ChevronIcon = () => (
  <Icon size={12}>
    <path d="M5.5 3 10.5 8l-5 5" />
  </Icon>
);
export const DownIcon = () => (
  <Icon size={12}>
    <path d="M3 5.5 8 10.5l5-5" />
  </Icon>
);

/** Juke Lab mark (docs/brand/mark.svg) */
export const Mark = () => (
  <svg width="18" height="18" viewBox="0 0 64 64" fill="currentColor" aria-hidden="true">
    <path d="M43.31 5.62 A25 25 0 0 0 19.83 49.77 ZM20.69 58.38 A25 25 0 0 0 44.17 14.23 Z" />
  </svg>
);
