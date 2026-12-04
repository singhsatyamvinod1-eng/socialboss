// Curated reference notes, not model training or a live policy feed.
const reviewedAt = '2026-12-04';
const sources = {
  linkedin: { title: 'LinkedIn Pages best practices', url: 'https://business.linkedin.com/advertise/linkedin-pages/best-practices' },
  instagram: { title: 'Meta Blueprint: Instagram Insights', url: 'https://en-gb.facebook.com/business/learn/lessons/instagram-insights-course' },
  x: { title: 'X: Get your business started', url: 'https://business.x.com/en/basics/get-your-business-started-with-x' },
  replies: { title: 'X: Community management', url: 'https://business.x.com/en/basics/community-management' },
};
const topics = {
  recovery: { match: /\b(failed|failure|retry|retries|duplicate|uncertain|unconfirmed|needs attention|not published|not visible)\b/i,
    note: 'Recovery: a submitted but unconfirmed post/reply may already exist. Check the platform and saved history before retrying; never promise success or suggest repeated blind submissions.', sources: [] },
  analytics: { match: /\b(analytics|metrics|impressions?|reach|engagement|performance|clicks?|insights)\b/i,
    note: 'Measurement: impressions can include repeated displays; reach estimates distinct accounts and cannot safely be summed across overlapping posts/platforms. State period, coverage and denominator. Unknown is not zero. Compare like-for-like periods; correlation is not proof of sales. Socialboss normally computes engagement as (likes+comments+clicks)/impressions x100 only with complete data; native rates may use another basis.', sources: ['instagram'] },
  replies: { match: /\b(repl(?:y|ies)|comments?|customer|complaint)\b/i,
    note: 'Replies: address the actual comment and post in a natural brand voice; add a useful answer, not generic praise or repeated promotion. Ask for missing facts; never invent a resolution, security promise or product ability. Do not request personal or banking information publicly.', sources: ['replies'] },
  schedule: { match: /\b(schedule|calendar|time|timezone|timing|when|weekly|daily|plan)\b/i,
    note: 'Planning: use the workspace timezone, future date and explicit local time. Clarify ambiguous timing. Suggest a manageable mix of useful topics based on saved posts. There is no guaranteed best posting time; use comparable audience results. Saving a proposal alone does not publish it; the server must be running and online for scheduled work.', sources: ['linkedin'] },
  story: { match: /\b(story|stories|reel|visual|video|image)\b/i,
    note: 'Visuals: propose one clear idea, readable text and a suitable user-supplied visual; never claim to see media that is not supplied. In Socialboss stories are separate Instagram/Facebook media posts. A story caption is only a saved note, not rendered on the image; add required media in the editor. Do not claim reel-specific tools are available.', sources: [] },
  content: { match: /\b(draft|write|create|compose|caption|content|hook|strategy|post|idea|linkedin|instagram|facebook|twitter|\bx\b)\b/i,
    note: 'Content: choose audience, goal and one useful takeaway. Start with a specific hook, support it with supplied facts, finish with a natural next step only when useful. LinkedIn: professional insight or practical example. Instagram/Facebook: clear visual idea and conversational context. X: concise conversational point. Adapt each draft to the selected platform; avoid invented offers, client names, certifications or guaranteed growth.', sources: ['linkedin', 'x'] },
};

export const assistantKnowledgeLimitations = 'Curated guidance, not live browsing or model training. Access is limited to supplied saved workspace context. Current platform policies, trends and account access require fresh verification.';

export function assistantGuidanceFor(message) {
  const selected = Object.entries(topics).filter(([, topic]) => topic.match.test(message)).slice(0, 3);
  const sourceIds = [...new Set(selected.flatMap(([, topic]) => topic.sources))];
  return {
    prompt: `Reference notes reviewed ${reviewedAt}. ${assistantKnowledgeLimitations}\n${selected.map(([, topic]) => topic.note).join('\n')}`,
    metadata: { reviewedAt, topics: selected.map(([id]) => id), limitations: assistantKnowledgeLimitations,
      sources: sourceIds.map(id => ({ ...sources[id], checkedAt: reviewedAt })) },
  };
}

// Definitions stay deterministic so a model cannot turn an explanation into fabricated account totals.
export function explainMetricQuestion(message) {
  if (!/\b(impressions?|reach|engagement rate|clicks?)\b/i.test(message) || /\b(draft|write|compose|caption)\b/i.test(message)) return null;
  const explicitlyConceptual = /\b(meaning|definition|define|difference|formula|calculated|calculate|mean)\b/i.test(message);
  const simpleDefinition = /\bwhat (?:is|are)\b/i.test(message) && !/\b(my|our|idsspl|saved|latest|current|today|yesterday|this|last)\b/i.test(message);
  if (!explicitlyConceptual && !simpleDefinition) return null;
  // Requests to calculate the user's actual results must continue to the saved report path.
  if (/\b(calculate|calculated)\b/i.test(message) && !/\b(how|formula|what|explain)\b/i.test(message)) return null;
  const lines = [];
  if (/\b(impressions?|reach)\b/i.test(message)) lines.push('Impressions count displays, including repeat views. Reach estimates distinct accounts that saw content in the selected period. The same person can see several posts, so adding post or platform reach can double-count people.');
  if (/\bengagement rate\b/i.test(message)) lines.push('Socialboss usually calculates engagement rate as (likes + comments + clicks) ÷ impressions × 100. It needs complete measurements and impressions greater than zero; otherwise the result is unknown. Platform-provided rates may use a different denominator.');
  if (/\bclicks?\b/i.test(message)) lines.push('Clicks count the interactions reported by the source. Check whether that source means link clicks or all post clicks; clicks alone do not prove a website visit or a sale.');
  lines.push('These are definitions, not new account measurements. Compare the same period and coverage; missing data is not zero.');
  return lines.join('\n\n');
}

export function asksForSocialAdvice(message) {
  return /\b(how (?:can|should|do|does|to)|why|explain|improve|meaning|definition|difference|tips|advice|recommend|best practice|policy|policies|rules|trend)\b/i.test(message);
}

export function containsUnsupportedMetricCount(message) {
  // Numbered advice is not an account measurement. Keep the guard for actual numeric metric claims.
  const text = message.replace(/^\s*\d+[.)]\s+/gm, '');
  return /\b(impressions?|clicks?|likes?|comments?|engagement rate|members reached|reach)\b/i.test(text) && /\d/.test(text);
}
