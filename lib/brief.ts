import Anthropic from '@anthropic-ai/sdk';

import type { Alert } from '@/lib/data-sources/types';

export interface BriefContext {
  canary: {
    score: number;
    status: string;
    summary: string;
  };
  alerts: Alert[];
  topNews: Array<{ title: string; source?: string }>;
  marketMoves: Array<{ question: string; probability?: number }>;
}

// claude-3-5-sonnet-latest has been retired, which silently forced every brief onto the fallback text.
const BRIEF_MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';

function fallbackBrief(context: BriefContext): string {
  const priority = context.canary.status === 'red' ? '[PRIORITY-1]' : context.canary.status === 'orange' ? '[PRIORITY-2]' : '[PRIORITY-3]';
  const topAlert = context.alerts[0];
  const topHeadline = context.topNews[0];

  return [
    `${priority} Canary Grid is ${context.canary.status.toUpperCase()} (score ${context.canary.score}). ${context.canary.summary}`,
    topAlert
      ? `Top alert: ${topAlert.title} from ${topAlert.source}. ${topAlert.description}`
      : 'No critical alerts in the latest cycle.',
    topHeadline
      ? `Primary news signal: ${topHeadline.title}${topHeadline.source ? ` (${topHeadline.source})` : ''}.`
      : 'No dominant news spike detected in this interval.',
  ].join(' ');
}

export async function generateSituationalBrief(context: BriefContext): Promise<string> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) {
    return fallbackBrief(context);
  }

  const anthropic = new Anthropic({ apiKey: key });

  try {
    const response = await anthropic.messages.create({
      model: BRIEF_MODEL,
      max_tokens: 280,
      system:
        'You are an intelligence analyst generating a concise situational brief. Use factual tone, 3-5 sentences, avoid speculation.',
      messages: [
        {
          role: 'user',
          content: `Generate a brief using this JSON context: ${JSON.stringify(context)}`,
        },
      ],
    });

    const text = response.content
      .filter((item) => item.type === 'text')
      .map((item) => item.text)
      .join(' ')
      .trim();

    return text || fallbackBrief(context);
  } catch (error) {
    console.error('[LAGOON] brief: model call failed —', error instanceof Error ? error.message : error);
    return fallbackBrief(context);
  }
}
