import {redirect} from 'next/navigation';
import {currentAccount} from '@/src/server/auth';

export const dynamic='force-dynamic';

export default async function MyPassport({params}:{params:Promise<{locale:'zh'|'en'}>}) {
  const {locale}=await params;
  const path='/'+locale+'/passport';
  const actor=await currentAccount(true);
  redirect(actor?path+'/'+actor.id:'/'+locale+'/login?returnTo='+encodeURIComponent(path));
}
