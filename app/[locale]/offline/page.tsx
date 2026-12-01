import {Offline} from '@/src/components/Offline';
export const dynamic = 'force-static';
export default async function OfflinePage({params}: {params:Promise<{locale:'zh'|'en'}>}) {
  return <Offline locale={(await params).locale}/>;
}
