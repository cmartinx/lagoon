// Matching already-loaded headlines to a place or situation by keyword.

export interface Headline {
  id: string;
  title: string;
  source: string;
  link?: string;
  timestamp: number;
}

interface GdeltArticle {
  id?: string;
  title?: string;
  url?: string;
  source?: string;
  timestamp?: string;
}

interface RssItem {
  title: string;
  source: string;
  link?: string;
  pubDate?: string;
}

export function mergeHeadlines(gdelt: GdeltArticle[] | null, rss: RssItem[] | null): Headline[] {
  const rows: Headline[] = [
    ...(gdelt ?? []).map((item, index) => ({
      id: item.id ?? `gdelt-${index}`,
      title: item.title ?? '',
      source: item.source ?? 'GDELT',
      link: item.url,
      timestamp: Date.parse(item.timestamp ?? '') || 0,
    })),
    ...(rss ?? []).map((item, index) => ({
      id: `rss-${index}`,
      title: item.title ?? '',
      source: item.source ?? 'RSS',
      link: item.link,
      timestamp: Date.parse(item.pubDate ?? '') || 0,
    })),
  ];

  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = row.title.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// Keywords per chokepoint: the name plus the places and actors that headlines about it usually mention.
export const CHOKEPOINT_KEYWORDS: Record<string, string[]> = {
  hormuz: ['hormuz', 'persian gulf', 'gulf of oman', 'iran'],
  malacca: ['malacca', 'singapore strait', 'south china sea'],
  suez: ['suez', 'red sea'],
  'bab-el-mandeb': ['bab el-mandeb', 'bab al-mandab', 'red sea', 'houthi', 'yemen', 'gulf of aden'],
  panama: ['panama canal', 'panama'],
  bosphorus: ['bosphorus', 'black sea', 'odesa', 'odessa', 'turkish straits'],
  'good-hope': ['cape of good hope', 'cape route'],
  gibraltar: ['gibraltar'],
  lombok: ['lombok', 'sunda strait'],
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'near', 'with', 'from', 'this', 'that', 'into', 'over', 'after', 'event', 'reported', 'report',
  'conflict', 'unknown', 'region', 'north', 'south', 'east', 'west', 'northern', 'southern', 'eastern', 'western',
  'live', 'camera', 'sample', 'alert', 'warning', 'update', 'area', 'city', 'province', 'state', 'county',
]);

// Pull place-like words out of free text such as "M5.8 - 42 km SW of Hualien City, Taiwan".
export function keywordsFromText(...parts: Array<string | undefined>): string[] {
  const words = parts
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .replace(/[^a-zÀ-ɏ\s'-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length >= 4 && !STOP_WORDS.has(word));
  return [...new Set(words)].slice(0, 6);
}

export function relatedHeadlines(headlines: Headline[], keywords: string[], limit = 4): Headline[] {
  const needles = keywords.map((keyword) => keyword.toLowerCase()).filter((keyword) => keyword.length >= 4);
  if (needles.length === 0) return [];

  return headlines
    .map((headline) => {
      const title = headline.title.toLowerCase();
      const score = needles.reduce((total, needle) => total + (title.includes(needle) ? 1 : 0), 0);
      return { headline, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || b.headline.timestamp - a.headline.timestamp)
    .slice(0, limit)
    .map((entry) => entry.headline);
}
