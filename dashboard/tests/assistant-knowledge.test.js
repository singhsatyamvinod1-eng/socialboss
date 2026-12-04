import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { SocialAssistant } from '../lib/assistant.js';
import { assistantGuidanceFor, containsUnsupportedMetricCount, explainMetricQuestion } from '../lib/assistant-knowledge.js';

function fixture(answer = { type: 'answer', message: 'Use a clear opening and a useful example.' }) {
  const calls = [];
  const model = { model: 'gemma3:4b', request: async (...args) => { calls.push(args); return { message: { content: JSON.stringify(answer) } }; } };
  const assistant = new SocialAssistant(os.tmpdir(), { model, now: () => Date.parse('2026-12-04T10:00:00Z'),
    getPosts: async () => [], getOwnedPosts: async () => [], getAccounts: async () => [], getComments: async () => null,
    getReport: async () => ({ summary: { impressions: 150, likes: 0, clicks: null }, coverage: {} }),
    getBrandContext: () => ({ profileContext: 'IT services for banks. No verified case studies supplied.' }) });
  return { assistant, calls, model };
}

test('guidance is compact, topic selected, dated and honest about source/access limits', () => {
  const guidance = assistantGuidanceFor('Write a LinkedIn post');
  assert.deepEqual(guidance.metadata.topics, ['content']);
  assert.match(guidance.prompt, /supplied facts/);
  assert.match(guidance.prompt, /not live browsing or model training/);
  assert.ok(guidance.metadata.sources.every(source => source.checkedAt === '2026-12-04' && source.url.startsWith('https://')));
  const all = assistantGuidanceFor('Retry failed comments with reach analytics and weekly stories and LinkedIn captions');
  assert.ok(all.prompt.length < 1800);
  assert.equal(all.metadata.topics.length, 3);
  assert.match(all.prompt, /before retrying/);
  assert.match(all.prompt, /Unknown is not zero/);
  assert.equal(assistantGuidanceFor('Hello').metadata.sources.length, 0);
});

test('metric definitions distinguish unique reach, denominator, unknown and actual report requests', () => {
  assert.match(explainMetricQuestion('What is reach?'), /double-count/);
  assert.match(explainMetricQuestion('What is engagement rate?'), /likes \+ comments \+ clicks/);
  assert.match(explainMetricQuestion('How is engagement rate calculated?'), /greater than zero/);
  assert.match(explainMetricQuestion('What do clicks mean?'), /do not prove/);
  for (const message of ['What is my reach?', 'Show our engagement rate', 'Calculate my engagement rate', 'Draft a caption about impressions']) {
    assert.equal(explainMetricQuestion(message), null, message);
  }
});

test('definitions use workspace provenance and do not call AI or present account totals', async () => {
  const { assistant, calls } = fixture();
  const answer = await assistant.chat({ message: 'Difference between impressions and reach?' });
  assert.match(answer.message, /repeat views/);
  assert.doesNotMatch(answer.message, /150/);
  assert.equal(answer.provider, 'workspace');
  assert.equal(answer.model, null);
  assert.equal(answer.guidance.sources[0].title, 'Meta Blueprint: Instagram Insights');
  assert.equal(calls.length, 0);
  const actual = await assistant.chat({ message: 'What is my reach?' });
  assert.match(actual.message, /Impressions: 150/);
  assert.match(actual.message, /Members reached: not measured/);
  assert.equal(actual.provider, 'workspace');
  assert.equal(calls.length, 0);
});

test('advice gets brand-aware guidance and readable numbered answers without losing count guards', async () => {
  const message = '1. Answer the real question in the comments.\n2. Use a clear hook.\n3. Compare like-for-like impressions.';
  const { assistant, calls } = fixture({ type: 'answer', message });
  const result = await assistant.chat({ message: 'How can we improve LinkedIn engagement?' });
  assert.equal(result.message, message);
  assert.equal(calls.length, 1);
  const request = calls[0][1];
  assert.match(request.messages[0].content, /short paragraphs/);
  assert.match(request.messages[0].content, /State period, coverage and denominator/);
  assert.match(request.messages[1].content, /No verified case studies supplied/);
  assert.equal(request.tools, undefined);
  assert.equal(request.format.oneOf[0].properties.message.const, '');
  assert.equal(request.options.num_predict, 500);
  assert.equal(result.model, 'gemma3:4b');
  assert.equal(result.provider, 'local');
  assert.equal(containsUnsupportedMetricCount(message), false);
  for (const claim of ['You have 55555 impressions.', 'Your reach improved to 77.', 'Engagement rate is 12%.']) assert.equal(containsUnsupportedMetricCount(claim), true);
});

test('model provenance uses the model actually used after fallback and never leaks extra provider fields', async () => {
  const { assistant, model } = fixture();
  model.model = 'gemini-3.8-flash';
  model.request = async () => {
    model.lastUsed = { provider: 'local', model: 'gemma3:4b', reason: 'Gemini reached its limit. Using local AI for 5 minutes.', apiKey: 'PRIVATE_KEY' };
    return { message: { content: JSON.stringify({ type: 'answer', message: 'Start with a useful customer question.' }) } };
  };
  const answer = await assistant.chat({ message: 'Suggest a content approach' });
  assert.equal(answer.provider, 'local');
  assert.equal(answer.model, 'gemma3:4b');
  assert.match(answer.providerNote, /reached its limit/);
  assert.doesNotMatch(JSON.stringify(answer), /PRIVATE_KEY/);
  const report = await assistant.chat({ message: 'Show my analytics' });
  assert.equal(report.provider, 'workspace');
  assert.equal(report.model, null);
  assert.equal(report.providerNote, undefined);
});

test('fabricated numerical account claims still become saved measurements', async () => {
  const { assistant } = fixture({ type: 'answer', message: '1. Your account has 55555 impressions.' });
  const answer = await assistant.chat({ message: 'How can we improve our content?' });
  assert.match(answer.message, /Impressions: 150/);
  assert.doesNotMatch(answer.message, /55555/);
  assert.equal(answer.provider, 'workspace');
  assert.equal(answer.model, null);
});
