'use client';

import {useState} from 'react';
import {questions} from './questions';

export function useGodQuestions() {
  const [batch,setBatch] = useState(0);
  const [answer,setAnswer] = useState<number|null>(null);
  const [reaction,setReaction] = useState(0);

  return {
    answer,
    picks: questions.slice(batch * 3,batch * 3 + 3),
    reaction,
    ask(index: number) {
      setAnswer(index);
      setReaction(value => value + 1);
    },
    next() {
      setBatch(value => (value + 1) % (questions.length / 3));
      setAnswer(null);
    },
  };
}
