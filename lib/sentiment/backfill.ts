import { collectDay, finishedDays } from '@/lib/sentiment/collect';
import { PROVIDER_BY_ID } from '@/lib/sentiment/providers';
import { SOCIAL_TOPICS } from '@/lib/sentiment/topics';

// Loads past days of social sentiment, one provider at a time. Bluesky is the default because it is
// free and searchable back to 2023; X needs a key and costs money per post read.

export interface SocialBackfillResult {
  provider: string;
  ok: string[];
  failed: Array<{ topic: string; reason: string }>;
  daysWithTone: number;
  daysWithVolume: number;
  daysCapped: number;
}

export async function backfillSocial(
  providerId: string,
  days: number,
  log: (line: string) => void = console.log,
): Promise<SocialBackfillResult> {
  const provider = PROVIDER_BY_ID[providerId];
  if (!provider) throw new Error(`Unknown social provider "${providerId}"`);
  if (!provider.supportsHistory) throw new Error(`${provider.label} cannot answer for past days`);
  if (!provider.configured()) throw new Error(`${provider.label} is not configured. ${provider.costNote}`);

  const result: SocialBackfillResult = { provider: provider.label, ok: [], failed: [], daysWithTone: 0, daysWithVolume: 0, daysCapped: 0 };
  const dayList = finishedDays(days);

  for (const topic of SOCIAL_TOPICS) {
    let tone = 0;
    let volume = 0;
    let sampled = 0;
    try {
      for (const day of dayList) {
        const outcome = await collectDay(provider, topic, day);
        sampled += outcome.sampled;
        if (outcome.tone !== null) tone += 1;
        if (outcome.volume !== null) volume += 1;
        else if (outcome.sampled > 0) result.daysCapped += 1;
      }
      result.ok.push(topic.label);
      result.daysWithTone += tone;
      result.daysWithVolume += volume;
      log(`  ${topic.label.padEnd(30)} ${sampled} posts read · tone on ${tone} of ${dayList.length} days · volume on ${volume}`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      result.failed.push({ topic: topic.label, reason });
      log(`  ${topic.label.padEnd(30)} FAILED (${reason})`);
      // An auth or billing refusal will repeat for every topic; stop instead of hammering the API.
      if (/401|402|403|not set|refused/i.test(reason)) break;
    }
  }

  return result;
}
