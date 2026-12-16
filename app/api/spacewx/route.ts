import { sourceRoute } from '@/app/api/_helpers';

export const runtime = 'nodejs';
// Live data: without this Next.js prerenders the route once at build time and serves that frozen copy.
export const dynamic = 'force-dynamic';

export async function GET() {
  return sourceRoute('space-weather');
}
