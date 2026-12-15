import Anthropic from '@anthropic-ai/sdk';
import { NextRequest, NextResponse } from 'next/server';
import { REPORT_GENERATION_PROMPT, FIRST_LIGHT_PROMPT } from '@/lib/bop-system-prompt';
import { SessionState } from '@/lib/types';

export const maxDuration = 300; // 5 minutes - Vercel hard ceiling

// Soft client-side timeouts: abort the Anthropic call a few seconds before
// Vercel would kill the function, so we can return a clean error instead of
// a connection drop. The processing page's "check your email" message then
// shows, and /api/refulfill can later rescue the session (which we save
// BEFORE this call runs — see VoiceInterface).
const FIRST_LIGHT_TIMEOUT_MS = 90_000;   // First Light is short, should finish fast
const DEEP_DIVE_TIMEOUT_MS   = 270_000;  // Deep Dive is heavier, leave 30s headroom

// Long-transcript ceiling. Above this many characters we truncate the middle
// of the transcript before building the prompt. We always keep the first and
// last slices because that's where the orientation, the three frustrations,
// the childhood context, and the BOP hypothesis all live.
const TRANSCRIPT_MAX_CHARS = 18_000;
const KEEP_HEAD_CHARS      = 8_500;
const KEEP_TAIL_CHARS      = 8_500;

function truncateMiddle(text: string): { text: string; truncated: boolean } {
  if (text.length <= TRANSCRIPT_MAX_CHARS) return { text, truncated: false };
  const head = text.slice(0, KEEP_HEAD_CHARS);
  const tail = text.slice(-KEEP_TAIL_CHARS);
  const marker = '\n\n[ ...transcript middle elided to fit model context; ' +
                 'opening frustrations and closing BOP hypothesis kept in full... ]\n\n';
  return { text: head + marker + tail, truncated: true };
}

async function callClaude(
  client: Anthropic,
  prompt: string,
  maxTokens: number,
  timeoutMs: number,
) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await client.messages.create(
      {
        model: 'claude-sonnet-4-5',
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
      },
      { signal: controller.signal }
    );
  } finally {
    clearTimeout(t);
  }
}

export async function POST(req: NextRequest) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY! });

  const { sessionState, tier, firstLightAnchor }: {
    sessionState: SessionState;
    version?: 'A' | 'B';
    tier?: 1 | 2 | null;
    firstLightAnchor?: { invisibleRule?: string; coreInsight?: string };
  } = await req.json();

  const messagesTextRaw = sessionState.messages
    .map(m => `${m.role.toUpperCase()}: ${m.content}`)
    .join('\n\n');

  const { text: messagesText, truncated } = truncateMiddle(messagesTextRaw);

  const hypothesis = sessionState.confirmedHypothesis || sessionState.workingHypothesis;

  // Tier 1 (paid First Light $7) and free users (tier null/undefined) both get First Light
  if (tier === 1 || tier == null) {
    const prompt = FIRST_LIGHT_PROMPT({ messages: messagesText, hypothesis });
    let response;
    try {
      response = await callClaude(client, prompt, 800, FIRST_LIGHT_TIMEOUT_MS);
    } catch (err) {
      // Timeout or Anthropic error. The session was already saved before this
      // call ran (see VoiceInterface pre-generation save), so /api/refulfill
      // can regenerate later. Return a 503 so the processing page shows the
      // "we're emailing you" fallback instead of a hang.
      console.error('First Light generation failed:', err);
      return NextResponse.json(
        { error: 'generation_timeout', message: 'Report queued — it will be emailed shortly.' },
        { status: 503 }
      );
    }
    const rawText = response.content[0].type === 'text' ? response.content[0].text : '';
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return NextResponse.json({ error: 'Failed to parse First Light report' }, { status: 500 });
    const reportData = JSON.parse(jsonMatch[0]);
    return NextResponse.json({ report: reportData, tier: tier ?? null, truncated });
  }

  // Tier 2 (Deep Dive $97): full multi-section report. If a First Light anchor
  // is provided, the Deep Dive must expand THAT exact statement rather than
  // produce a new one.
  const prompt = REPORT_GENERATION_PROMPT({
    messages: messagesText,
    tolerations: sessionState.tolerations,
    patternData: JSON.stringify(sessionState.patternData, null, 2),
    hypothesis,
    archetype: sessionState.detectedArchetype || 'Not yet determined',
    version: 'B',
    firstLightAnchor,
  });

  let response;
  try {
    response = await callClaude(client, prompt, 8000, DEEP_DIVE_TIMEOUT_MS);
  } catch (err) {
    console.error('Deep Dive generation failed:', err);
    return NextResponse.json(
      { error: 'generation_timeout', message: 'Deep Dive queued — it will be emailed within 15 minutes.' },
      { status: 503 }
    );
  }

  const rawText = response.content[0].type === 'text' ? response.content[0].text : '';
  const jsonMatch = rawText.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return NextResponse.json({ error: 'Failed to parse report' }, { status: 500 });

  const reportData = JSON.parse(jsonMatch[0]);

  // Version A aliases: downstream consumers (generate-audio, generate-video,
  // generate-slides) read Version A field names. Add aliases so the Version B
  // Deep Dive content reaches the podcast/video/slides prompts. Only fill if
  // the target key is absent - never overwrite real content.
  if (!reportData.bopStatement && reportData.fullBopHypothesis) {
    reportData.bopStatement = reportData.fullBopHypothesis;
  }
  if (!reportData.whatItProtected && reportData.payoffAndCost) {
    reportData.whatItProtected = reportData.payoffAndCost;
  }
  if (!reportData.costToday && reportData.payoffAndCost) {
    reportData.costToday = reportData.payoffAndCost;
  }
  if (!reportData.evolvedPrinciple && reportData.newOperatingPrinciple) {
    reportData.evolvedPrinciple = reportData.newOperatingPrinciple;
  }
  if (!reportData.nextSteps && reportData.thirtyDayPlan) {
    reportData.nextSteps = reportData.thirtyDayPlan;
  }
  if (!reportData.evidenceSection && reportData.originContext) {
    reportData.evidenceSection = reportData.originContext;
  }
  if (!reportData.tolerationsSummary && reportData.tolerationsMapped) {
    reportData.tolerationsSummary = reportData.tolerationsMapped;
  }

  return NextResponse.json({ report: reportData, version: 'B', tier: 2, truncated });
}
