import {notFound} from 'next/navigation';
import {MondayScene} from '@/src/components/potato/monday/MondayScene';

type Props = {params: Promise<{locale: string}>};

export async function generateMetadata({params}: Props) {
  const {locale} = await params;
  return {
    title: locale === 'en' ? 'The Potato on the Plate · Potato Church' : '盘中之物 · 土豆神教',
    robots: {index: false, follow: false},
  };
}

export default async function MondayPage({params}: Props) {
  const {locale} = await params;
  if (locale !== 'zh' && locale !== 'en') notFound();
  return <MondayScene locale={locale}/>;
}
