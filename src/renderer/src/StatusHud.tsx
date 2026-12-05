import { useEffect, useState } from 'react';
import { useStore } from './store';

const HOLD_MS = 1300;
const FADE_OUT_MS = 250;

export function StatusHud(): JSX.Element | null {
  const statusHud = useStore((s) => s.statusHud);
  const clearStatusHud = useStore((s) => s.clearStatusHud);
  const [phase, setPhase] = useState<'entering' | 'visible' | 'leaving'>('entering');

  useEffect(() => {
    if (!statusHud) return;
    setPhase('entering');

    const rafId = window.requestAnimationFrame(() => {
      setPhase('visible');
    });

    const leaveTimer = window.setTimeout(() => {
      setPhase('leaving');
    }, HOLD_MS);

    const clearTimer = window.setTimeout(() => {
      clearStatusHud(statusHud.id);
    }, HOLD_MS + FADE_OUT_MS);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.clearTimeout(leaveTimer);
      window.clearTimeout(clearTimer);
    };
  }, [statusHud, clearStatusHud]);

  if (!statusHud) return null;

  return (
    <div
      key={statusHud.id}
      className={`status-hud status-hud-${phase}`}
      role="status"
      aria-live="polite"
    >
      <svg
        className="status-hud-icon"
        width="17"
        height="17"
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="10" cy="10" r="8" stroke="currentColor" strokeWidth="1.75" />
        <path
          d="M6.75 10.25L9 12.5L13.5 7.75"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="status-hud-label">{statusHud.message}</span>
    </div>
  );
}
