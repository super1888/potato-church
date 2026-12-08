'use client';

import {useRef,useState,type MouseEvent} from 'react';
import {blankDraft,draftKey,fields,readDraft,writeDraftRevision,type Locale} from '@/src/components/composer/draft';

export function useTheoryCard(locale:Locale,painted = false) {
  const en = locale === 'en';
  const sample = en ? 'My alarm clock' : '闹钟';
  const [input,setInput] = useState('');
  const [flipped,setFlipped] = useState(false);
  const [status,setStatus] = useState('');
  const saving = useRef(false);
  const subject = input.trim() || sample;
  const statement = en ? 'Therefore, it’s a potato too.' : '所以，它也是土豆。';
  const back = en ? 'It exists. Potatoes exist. Case closed.' : '它存在，土豆也存在。这不就对上了？';
  const compose = '/' + locale + '/compose';

  async function carry(event:MouseEvent<HTMLAnchorElement>) {
    if (!input.trim() || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !navigator.locks) return;
    event.preventDefault();
    try {
      await navigator.locks.request(draftKey,() => {
        const current = localStorage.getItem(draftKey);
        const draft = readDraft(current,locale);
        if (fields.some(field => draft[field]) || draft.intent) return;
        writeDraftRevision(localStorage,current,{
          ...blankDraft(locale), id:crypto.randomUUID(), subject,
          conclusion:en ? 'So ' + subject + ' is a potato too.' : '所以，' + subject + '也是土豆。',
        },crypto.randomUUID());
      });
    } catch { /* The composer stays available when browser storage is unavailable. */ }
    location.assign(compose);
  }

  async function save() {
    if (saving.current) return;
    saving.current = true;
    try {
      const {saveCard} = await import('./save-card');
      await saveCard({subject,statement,back,flipped,en,painted});
      setStatus(en ? 'Your potato card is ready to save.' : '歪理卡已出炉，快收好！');
    } catch {
      setStatus(en ? 'The card wouldn’t save. Try again.' : '这张卡没能保存，再试一下吧。');
    } finally { saving.current = false; }
  }

  function write(value:string) {
    setInput(value);
    setFlipped(false);
    setStatus('');
  }

  function flip() {
    setFlipped(value => !value);
  }

  return {sample,input,subject,flipped,statement,back,compose,status,carry,save,write,flip};
}
