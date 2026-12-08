'use client';

import {useEffect,useState} from 'react';

export function usePotatoGrowth(count:number) {
  const [level,setLevel] = useState(0);
  const [playing,setPlaying] = useState(false);
  const [reduced,setReduced] = useState(false);

  useEffect(() => {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => {
      setReduced(motion.matches);
      if (motion.matches) setPlaying(false);
    };
    update();
    motion.addEventListener('change',update);
    return () => motion.removeEventListener('change',update);
  },[]);

  useEffect(() => {
    if (!playing) return;
    if (level === count - 1) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => setLevel(level + 1),660);
    return () => clearTimeout(timer);
  },[playing,level,count]);

  function seek(next:number) {
    setPlaying(false);
    setLevel(next);
  }

  function play() {
    if (reduced) {
      setLevel((level + 1) % count);
      return;
    }
    if (level === count - 1) setLevel(0);
    setPlaying(!playing);
  }

  return {level,playing,reduced,seek,play};
}
