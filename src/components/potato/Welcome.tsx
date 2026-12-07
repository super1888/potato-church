'use client';

import {useEffect} from 'react';
import {Art,StoryMotion} from './Art';
import {clearArrival} from './arrival';
import type {Locale} from '@/src/components/composer/draft';

export function Welcome({locale,name,returnPath}: {locale:Locale; name:string; returnPath:string}) {
  const en = locale === 'en';
  const create = '/' + locale + '/compose';
  useEffect(() => clearArrival(returnPath),[returnPath]);
  return <main id="main-content" className="spud-welcome">
    <StoryMotion/>
    <div className="spud-scene-inner">
      <div className="spud-copy">
        <p className="spud-kicker"><span aria-hidden="true">✷</span> {en ? 'The potatoes are cheering' : '小土豆们都来啦'}</p>
        <h1>{en ? 'Hooray, ' : '嘭！'}<br/><em>{name}</em>{en ? '!' : '，欢迎入伙！'}</h1>
        <p className="spud-welcome-title" role="status">{en ? 'Your welcome title' : '获得入伙称号'} <strong>{en ? 'Fresh Sprout' : '新芽土豆'}</strong></p>
        <a className="spud-btn" href={create} onClick={() => clearArrival(returnPath)}>
          {en ? 'Make my first theory card' : '去做第一张歪理卡'} <span aria-hidden="true">↗</span>
        </a>
        {returnPath !== create && <a className="spud-text-link" href={returnPath}
          onClick={() => clearArrival(returnPath)}>{en ? 'Pick up where I left off' : '接着做刚才的事'} ↗</a>}
      </div>
      <Art scene="party"/>
    </div>
  </main>;
}
