'use client';
import {useEffect, useRef, useState} from 'react';
import type {ComponentType} from 'react';

export interface RotationLabels {
  start: string; stop: string; loading: string; failed: string; hint: string; reduced: string;
}

export interface ViewerProps {
  onExit: () => void;
  onError: () => void;
  label: string;
}

export function Rotation({labels}: {labels: RotationLabels}) {
  const [enhanced, setEnhanced] = useState(false);
  const [reduced, setReduced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [Viewer, setViewer] = useState<ComponentType<ViewerProps> | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    setEnhanced(true);
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    function sync() {
      setReduced(query.matches);
      if (query.matches) setViewer(null);
    }
    sync();
    query.addEventListener('change', sync);
    return () => { alive.current = false; query.removeEventListener('change', sync); };
  }, []);

  function close() {
    setViewer(null);
    trigger.current?.focus();
  }
  async function toggle() {
    if (Viewer) { close(); return; }
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const {CanvasGlobe} = await import('./globe-viewer');
      if (alive.current && !matchMedia('(prefers-reduced-motion: reduce)').matches) setViewer(() => CanvasGlobe);
    } catch { if (alive.current) setFailed(true); }
    finally { if (alive.current) setBusy(false); }
  }
  if (!enhanced) return null;
  return <>
    {Viewer && <Viewer onExit={close} onError={() => { setFailed(true); close(); }} label={labels.hint}/>}
    {!reduced && <button ref={trigger} className="rotation-toggle" type="button" onClick={toggle}
      disabled={busy} aria-pressed={!!Viewer} aria-describedby="rotation-status">
      <span aria-hidden="true">⟳</span> {busy ? labels.loading : Viewer ? labels.stop : labels.start}
    </button>}
    <p id="rotation-status" className={Viewer || failed ? 'rotation-hint' : 'museum-visually-hidden'} role="status">
      {reduced ? labels.reduced : failed ? labels.failed : Viewer ? labels.hint : ''}
    </p>
  </>;
}
