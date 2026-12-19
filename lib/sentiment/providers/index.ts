import { blueskyProvider } from '@/lib/sentiment/providers/bluesky';
import { stocktwitsProvider } from '@/lib/sentiment/providers/stocktwits';
import { xProvider } from '@/lib/sentiment/providers/x';
import type { SocialProvider } from '@/lib/sentiment/types';

// Every provider Lagoon knows. Adding a network means writing one SocialProvider and listing it here;
// collection, storage, the backfill and the correlation scanner pick it up from this list.
export const SOCIAL_PROVIDERS: SocialProvider[] = [blueskyProvider, xProvider, stocktwitsProvider];

export const PROVIDER_BY_ID = Object.fromEntries(SOCIAL_PROVIDERS.map((provider) => [provider.id, provider])) as Record<
  string,
  SocialProvider
>;

export function configuredProviders(): SocialProvider[] {
  return SOCIAL_PROVIDERS.filter((provider) => provider.configured());
}
