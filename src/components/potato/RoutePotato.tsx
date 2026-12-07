'use client';

import {useEffect} from 'react';
import './handoff.css';

const storageKey = 'potato:route-transition';
type Navigate = Event & {destination:{url:string}; hashChange:boolean};

export function RoutePotato() {
  useEffect(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let overlay:HTMLElement|undefined;
    let timer = 0;
    function clear() {
      window.clearTimeout(timer);
      overlay?.remove();
      overlay = undefined;
    }
    function note(href:string) {
      if (reduced.matches) return;
      const to = new URL(href,location.href);
      if (to.origin !== location.origin || !/^\/(?:zh|en)(?:\/|$)/.test(to.pathname) ||
          (to.pathname === location.pathname && to.search === location.search)) return;
      try {
        const theme = /\/(?:login|compose|kitchen)$/.test(to.pathname) ? 'mash' : 'roll';
        sessionStorage.setItem(storageKey,JSON.stringify({destination:to.pathname+to.search,theme,at:Date.now()}));
      } catch { /* Navigation works when storage is disabled. */ }
    }
    function enter() {
      try {
        const raw = sessionStorage.getItem(storageKey);
        if (!raw) return;
        sessionStorage.removeItem(storageKey);
        const {destination,theme,at} = JSON.parse(raw);
        if (reduced.matches || Date.now() - at > 9000 || destination !== location.pathname + location.search) return;
        clear();
        overlay = document.createElement('div');
        overlay.className = 'spud-route-veil';
        overlay.dataset.theme = theme === 'mash' ? 'mash' : 'roll';
        overlay.setAttribute('aria-hidden','true');
        overlay.addEventListener('animationend',clear,{once:true});
        document.body.append(overlay);
        timer = window.setTimeout(clear,540);
      } catch { /* Animation is optional. */ }
    }
    const navigation = (window as Window & {navigation?:EventTarget}).navigation;
    function navigate(event:Event) {
      const route = event as Navigate;
      if (!route.hashChange) note(route.destination.url);
    }
    function click(event:MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (link && (!link.target || link.target === '_self') && !link.hasAttribute('download')) note(link.href);
    }
    if (navigation) navigation.addEventListener('navigate',navigate);
    else document.addEventListener('click',click);
    window.addEventListener('pageshow',enter);
    window.addEventListener('pagehide',clear);
    reduced.addEventListener('change',clear);
    enter();
    return () => {
      navigation?.removeEventListener('navigate',navigate);
      document.removeEventListener('click',click);
      window.removeEventListener('pageshow',enter);
      window.removeEventListener('pagehide',clear);
      reduced.removeEventListener('change',clear);
      clear();
    };
  },[]);
  return null;
}
