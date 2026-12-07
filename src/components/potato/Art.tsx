'use client';

import {useEffect, type ReactNode} from 'react';

export type Scene = 'universe' | 'god' | 'card' | 'reply' | 'cook' | 'grow' | 'party';

export function Art({scene,children,pose}: {scene:Scene; children?:ReactNode; pose?:string|number}) {
  const poster = scene === 'cook' && pose === 1 ? 'cook-open' :
    scene === 'grow' && Number(pose) > 0 ? 'grow-' + (Number(pose) + 1) : scene;
  return <div className={'spud-art spud-art--' + scene} data-potato-scene={scene} data-pose={pose}>
    <img className="spud-poster" src={'/art/potato/' + poster + '.webp'}
      alt="" width={832} height={672} loading={scene === 'universe' ? 'eager' : 'lazy'}
      fetchPriority={scene === 'universe' ? 'high' : undefined} draggable={false}/>
    {children}
  </div>;
}

export function StoryMotion() {
  useEffect(() => {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    let dispose: (() => void) | undefined;
    let cancel = () => {};
    let revision = 0;

    function start() {
      cancel();
      dispose?.();
      dispose = undefined;
      const latest = ++revision;
      if (preference.matches) return;
      const hero = document.querySelector<HTMLImageElement>('.spud-poster');
      const ready = async () => {
        await hero?.decode().catch(() => {});
        if (latest !== revision) return;
        const firstPaint = requestAnimationFrame(() => {
          const painted = requestAnimationFrame(() => {
            const load = async () => {
              // Check capability before requesting Three.js. The same surface is reused.
              const canvas = document.createElement('canvas');
              const small = matchMedia('(max-width: 720px)').matches || navigator.hardwareConcurrency <= 6;
              const context = canvas.getContext('webgl2', {
                alpha:true, antialias:!small, powerPreference:small ? 'low-power' : 'default',
              });
              if (!context || latest !== revision) return;
              performance.mark('potato-scene-request');
              try {
                const {mountScenes} = await import('./scenes');
                if (latest === revision) dispose = mountScenes(canvas,context,small);
              } catch { /* The poster and DOM controls stay available. */ }
            };
            if (window.requestIdleCallback) {
              const idle = window.requestIdleCallback(() => { void load(); }, {timeout: 1200});
              cancel = () => window.cancelIdleCallback(idle);
            } else {
              const timer = setTimeout(() => {void load();},0);
              cancel = () => clearTimeout(timer);
            }
          });
          cancel = () => cancelAnimationFrame(painted);
        });
        cancel = () => cancelAnimationFrame(firstPaint);
      };
      void ready();
    }
    start();
    preference.addEventListener('change', start);
    return () => {
      revision++;
      cancel();
      dispose?.();
      preference.removeEventListener('change', start);
    };
  }, []);
  return null;
}
