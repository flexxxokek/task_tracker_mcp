import { useEffect, useState, type ReactNode } from 'react';
import { TrackerApp } from './tracker/TrackerApp';

type Theme = 'light' | 'dark';

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem('tt-theme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // storage is unavailable in some sandboxed frames
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

/** Standalone shell: owns the theme and the same-origin tracker client. */
export function App(): ReactNode {
  const [theme, setTheme] = useState<Theme>(readTheme);
  useEffect(() => {
    try {
      localStorage.setItem('tt-theme', theme);
    } catch {
      // ignore
    }
  }, [theme]);
  return (
    <TrackerApp
      apiBase=""
      theme={theme}
      onToggleTheme={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
    />
  );
}
