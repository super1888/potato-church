import {getRequestConfig} from 'next-intl/server';
import {messages} from './strings';

export default getRequestConfig(async ({requestLocale}) => {
  const locale = (await requestLocale) === 'en' ? 'en' : 'zh';
  return {locale, timeZone: 'UTC', messages: messages[locale]};
});
