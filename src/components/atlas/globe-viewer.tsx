'use client';
import {useEffect, useRef} from 'react';
import {animate} from 'framer-motion';
import type {ViewerProps} from './Rotation';

export function CanvasGlobe({onExit, onError, label}: ViewerProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const exit = useRef(onExit);
  const failure = useRef(onError);
  useEffect(() => { exit.current = onExit; failure.current = onError; }, [onExit, onError]);

  useEffect(() => {
    const surface = canvas.current;
    const context = surface?.getContext('2d');
    if (!surface || !context) { failure.current(); return; }
    const element = surface;
    const ctx = context;
    const image = new Image();
    let disposed = false;
    let angle = 0;
    let drag: {pointer: number; x: number; startAngle: number} | null = null;
    let movement: ReturnType<typeof animate<number>> | undefined;

    function draw() {
      if (!image.naturalWidth) return;
      const width = element.clientWidth;
      const height = element.clientHeight;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const pixelWidth = Math.round(width * scale);
      const pixelHeight = Math.round(height * scale);
      if (element.width !== pixelWidth || element.height !== pixelHeight) {
        element.width = pixelWidth;
        element.height = pixelHeight;
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.translate(width / 2, height / 2);
      ctx.rotate(angle);
      ctx.drawImage(image, -width / 2, -height / 2, width, height);
    }
    const observer = new ResizeObserver(draw);
    observer.observe(element);

    function start(event: PointerEvent) {
      if (drag || event.button !== 0) return;
      movement?.stop();
      drag = {pointer: event.pointerId, x: event.clientX, startAngle: angle};
      element.setPointerCapture(event.pointerId);
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== drag?.pointer) return;
      angle = drag.startAngle + (event.clientX - drag.x) / Math.max(element.clientWidth / 2, 1);
      draw();
    }
    function end(event: PointerEvent) {
      if (event.pointerId === drag?.pointer) drag = null;
    }
    function key(event: KeyboardEvent) {
      if (event.key === 'Escape') { exit.current(); return; }
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      movement?.stop();
      movement = animate(angle, angle + (event.key === 'ArrowLeft' ? -.15 : .15), {
        duration: .14, onUpdate: value => { angle = value; draw(); },
      });
    }
    image.onload = () => { if (!disposed) { draw(); element.classList.add('is-ready'); element.focus({preventScroll: true}); } };
    image.onerror = () => { if (!disposed) failure.current(); };
    image.src = '/art/potato-armillary.svg';
    element.addEventListener('pointerdown', start);
    element.addEventListener('pointermove', move);
    element.addEventListener('pointerup', end);
    element.addEventListener('lostpointercapture', end);
    element.addEventListener('keydown', key);
    return () => {
      disposed = true;
      movement?.stop();
      observer.disconnect();
      element.removeEventListener('pointerdown', start);
      element.removeEventListener('pointermove', move);
      element.removeEventListener('pointerup', end);
      element.removeEventListener('lostpointercapture', end);
      element.removeEventListener('keydown', key);
    };
  }, []);
  return <canvas className="atlas-canvas" ref={canvas} role="group" tabIndex={0} aria-label={label}/>;
}
