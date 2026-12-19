import { loadCatalog, loadContract, venueLabel } from '@/lib/contracts/catalog';
import { buildProfile, type ContractProfile } from '@/lib/contracts/profile';
import { scoreEvent, scoreHeadline, type EventItem, type Reason, type Tier } from '@/lib/contracts/score';
import { mid, type PredictionMarket } from '@/lib/prediction/types';

// From an event to the contracts it may affect: the same scoring as the contract page, run the other
// way. Every open contract is read from its question first; the best candidates are then re-read with
// their full rules, because a title match that the rules contradict should fall away.

export interface AffectedContract {
  venue: string;
  venueName: string;
  id: string;
  title: string;
  probability: number | null;
  closesAt: number | null;
  volume24h: number;
  score: number;
  tier: Tier;
  reasons: Reason[];
  // False when the rules could not be read, so the score rests on the question alone.
  rulesRead: boolean;
}

const profiles = new Map<string, ContractProfile>();

function titleProfile(market: PredictionMarket): ContractProfile {
  const key = `${market.venue}:${market.id}`;
  let profile = profiles.get(key);
  if (!profile) {
    profile = buildProfile({ question: market.title, closesAt: market.closesAt });
    profiles.set(key, profile);
    if (profiles.size > 120_000) profiles.clear();
  }
  return profile;
}

export interface AffectedResult {
  contracts: AffectedContract[];
  scanned: number;
  errors: string[];
}

export async function contractsForEvent(event: EventItem, options: { limit?: number; now?: number } = {}): Promise<AffectedResult> {
  const now = options.now ?? Date.now();
  const limit = options.limit ?? 8;
  const catalog = await loadCatalog();

  const score = (profile: ContractProfile) => {
    // A news item is scored as a headline when it has no better identity than its words.
    const asEvent = scoreEvent({ ...profile, window: { from: null, to: profile.window.to } }, event, now);
    const asHeadline = event.layer.startsWith('gdelt-') || event.layer === 'news' ? scoreHeadline(profile, { id: event.id, title: event.title, source: '', time: event.time }, now) : null;
    if (asEvent && asHeadline) return asEvent.score >= asHeadline.score ? asEvent : asHeadline;
    return asEvent ?? asHeadline;
  };

  const first: Array<{ market: PredictionMarket; score: number }> = [];
  for (const market of catalog.markets) {
    if (market.closesAt !== null && market.closesAt < now) continue;
    const scored = score(titleProfile(market));
    if (scored && scored.score >= 45) first.push({ market, score: scored.score });
  }
  // Prefer the stronger link, then the busier market, and re-read only the front of the queue.
  first.sort((a, b) => b.score - a.score || b.market.volume24h - a.market.volume24h);

  const contracts: AffectedContract[] = [];
  await Promise.all(
    first.slice(0, Math.max(limit * 2, 12)).map(async ({ market }) => {
      let profile = titleProfile(market);
      let rulesRead = false;
      try {
        const detail = await loadContract(market.venue, market.id);
        if (detail.rules) {
          profile = buildProfile({ question: market.title, rules: detail.rules, opensAt: detail.opensAt, closesAt: market.closesAt });
          rulesRead = true;
        }
      } catch {
        // Keep the question-only reading.
      }
      const scored = score(profile);
      if (!scored || scored.score < 45) return;
      contracts.push({
        venue: market.venue,
        venueName: venueLabel(market.venue),
        id: market.id,
        title: market.title,
        probability: mid(market),
        closesAt: market.closesAt,
        volume24h: market.volume24h,
        score: scored.score,
        tier: scored.tier,
        reasons: scored.reasons,
        rulesRead,
      });
    }),
  );

  contracts.sort((a, b) => b.score - a.score || b.volume24h - a.volume24h);
  return { contracts: contracts.slice(0, limit), scanned: catalog.markets.length, errors: catalog.errors };
}
