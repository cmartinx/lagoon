import { NextRequest } from 'next/server';

import { sourceRoute } from '@/app/api/_helpers';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  return sourceRoute('nasa-firms', request);
}
