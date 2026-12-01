'use client';

import {useEffect} from 'react';

// A browser can retain an entire document in its back/forward cache without requesting it again.
export function RecheckPublicHistory() {
  useEffect(() => {
    const root = document.documentElement;
    const conceal = (event: PageTransitionEvent) => {
      if (event.persisted) root.style.visibility = 'hidden';
    };
    const recheck = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('pagehide', conceal);
    window.addEventListener('pageshow', recheck);
    return () => {
      window.removeEventListener('pagehide', conceal);
      window.removeEventListener('pageshow', recheck);
      root.style.removeProperty('visibility');
    };
  }, []);
  return null;
}
