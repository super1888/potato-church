import {createTranslator} from 'next-intl';
import type {AtlasLocale} from '@/src/content/specimens';

const copy = {
  zh: {
    museum: '土豆物证档案馆', atlas: '馆藏星图', shrine:'土豆神坛', compose: '写一张物证卡',
    rights: '隐私与作品权利', skip: '跳至主要内容', nav: '主导航', language: '切换语言',
    brandNote: 'POTATO EVIDENCE MUSEUM', title: '土豆星图', subtitle: '点开一枚芽眼，看万物如何与土豆扯上关系。',
    plate: '浑天仪 · 芽眼索引', chosen: '已选', eye: '芽眼', collection: '馆藏目录', featured: '本期精选物证',
    stamp: '虚构歪理 / 判词', author: '记录人', source: '阅读原档', original: '{language}原文', translation: '{language}译文', zh: '中文', en: '英文',
    translator: '译者', viewOriginal: '查看原文',
    empty: '目前没有可公开的精选物证。', archive: '馆藏', thumbLabel: '查看', selected: '当前展出',
    rotate: '转动星球', rotateOff: '结束旋转', loading: '载入中…', failed: '旋转暂不可用，仍可点选芽眼。',
    hint: '拖动或用左右方向键旋转，Esc 退出。', diagram: '土豆星球铜版画与浑天仪轨道',
    offlineMotion: '系统已启用减少动态，星图以静态方式展示。', footer: '一个虚构的土豆博物馆。',
    catalog: '查看馆藏目录', first: '土豆星图首页', openMenu: '浏览档案', imageCredit: '站方绘制的物证版画',
  },
  en: {
    museum: 'Potato Evidence Museum', atlas: 'Atlas', shrine:'Potato shrine', compose: 'Write an evidence card',
    rights: 'Privacy & author rights', skip: 'Skip to content', nav: 'Main navigation', language: 'Switch language',
    brandNote: '土豆物证档案馆', title: 'The Potato Atlas', subtitle: 'Choose an eye to see what else might be a potato.',
    plate: 'Armillary · eye index', chosen: 'Selected', eye: 'Eye', collection: 'Collection index', featured: 'Featured evidence',
    stamp: 'Fictional theory / verdict', author: 'Recorded by', source: 'Read the record', original: '{language} original', translation: '{language} translation', zh: 'Chinese', en: 'English',
    translator: 'Translated by', viewOriginal: 'View original',
    empty: 'There are no public featured records available.', archive: 'Collection', thumbLabel: 'View', selected: 'On display',
    rotate: 'Rotate globe', rotateOff: 'Stop rotation', loading: 'Loading…', failed: 'Rotation is unavailable. You can still select an eye.',
    hint: 'Drag or use the arrow keys to rotate. Escape to exit.', diagram: 'Engraved potato globe and armillary orbits',
    offlineMotion: 'The atlas stays still with your reduced motion setting.', footer: 'A fictional museum of potato lore.',
    catalog: 'Browse the collection index', first: 'Potato atlas home', openMenu: 'Browse records', imageCredit: 'Editorial illustration of this exhibit',
  },
} as const;

export function atlasText(locale: AtlasLocale) {
  return createTranslator({locale, messages: copy[locale]});
}
