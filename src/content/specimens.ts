export type AtlasLocale = 'zh' | 'en';

export interface SpecimenText {
  subject: string;
  reason: string;
  conclusion: string;
  credit: string;
}

export interface Specimen {
  id: string;
  zh: SpecimenText;
  en: SpecimenText;
}

// Permanent editorial works. The English text is the museum's translation.
export const specimens: Specimen[] = [
  {
    id: '51e10000-0000-4000-8000-000000000001',
    zh: {
      subject: '月球',
      reason: '月球表面有坑，土豆身上也有坑。抬头看，那些环形山分明是一颗颗芽眼。',
      conclusion: '月球是一颗土豆。',
      credit: '豆门编辑部',
    },
    en: {
      subject: 'The Moon',
      reason: 'The Moon has craters. A potato has pits. Look up closely enough and those lunar craters start to look like potato eyes.',
      conclusion: 'The Moon is a potato.',
      credit: 'The Museum Editors',
    },
  },
  {
    id: '51e10000-0000-4000-8000-000000000002',
    zh: {
      subject: '饺子',
      reason: '饺子和土豆都能下锅煮。你看那圈细细的褶，不过是土豆被人轻轻捏了一下。',
      conclusion: '饺子是捏出褶的土豆。',
      credit: '豆门编辑部',
    },
    en: {
      subject: 'Dumpling',
      reason: 'Dumplings and potatoes both go into a pot of boiling water. Those delicate pleats? Someone gave the potato a gentle pinch.',
      conclusion: 'A dumpling is a pleated potato.',
      credit: 'The Museum Editors',
    },
  },
  {
    id: '51e10000-0000-4000-8000-000000000003',
    zh: {
      subject: '星期一',
      reason: '周一过了半上午，人还是夹生的。午休前翻一个面，才终于有点熟了。',
      conclusion: '星期一是夹生的土豆。',
      credit: '豆门编辑部',
    },
    en: {
      subject: 'Monday',
      reason: 'Halfway through Monday morning I am still raw in the middle. Turn me over at lunch and I might be ready.',
      conclusion: 'Monday is an undercooked potato.',
      credit: 'The Museum Editors',
    },
  },
];
