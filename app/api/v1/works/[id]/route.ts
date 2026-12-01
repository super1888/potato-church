import { getWork, WorkError } from '@/src/server/works';
import { handle, json } from '../_http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle(async () => {
    const { id } = await params;
    const locale = new URL(request.url).searchParams.get('locale');
    if (locale && locale !== 'zh' && locale !== 'en') throw new WorkError(400, 'INVALID_LOCALE');
    const work = await getWork(id, locale ?? undefined);
    if (!work) throw new WorkError(404, 'NOT_FOUND');
    return json({ data: work }, 200, { ETag: '"' + work.revision + '"' });
  });
}
