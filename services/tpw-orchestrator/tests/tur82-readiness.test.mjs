import { test } from 'node:test';
import assert from 'node:assert/strict';

// Fictional planning metadata only; not a runtime authorization or publish gate.
const evidenceKeys = ['ackResult', 'finalReceipt', 'independentReader', 'globalNonce'];
function planningStatus(evidence) {
  return evidenceKeys.every(key => evidence?.[key] === 'VERIFIED')
    ? 'EVIDENCE_REVIEW_REQUIRED' : 'EVIDENCE_INCOMPLETE';
}
function previewMetadata(article) {
  return article?.fixture === true && ['tr', 'en'].every(lang =>
    typeof article.title?.[lang] === 'string' && article.title[lang].trim().length > 0)
    ? 'SYNTHETIC_PREVIEW_ONLY' : 'INCOMPLETE';
}
const full = Object.fromEntries(evidenceKeys.map(key => [key, 'VERIFIED']));
for (const key of evidenceKeys) {
  test(`missing ${key} remains incomplete`, () => {
    const partial = { ...full }; delete partial[key];
    assert.equal(planningStatus(partial), 'EVIDENCE_INCOMPLETE');
  });
}
test('historical signature-only metadata is incomplete', () => {
  assert.equal(planningStatus({ ackResult: 'SIGNED_CLAIM_ONLY' }), 'EVIDENCE_INCOMPLETE');
});
test('all fictional evidence labels still require review', () => {
  assert.equal(planningStatus(full), 'EVIDENCE_REVIEW_REQUIRED');
});
test('bilingual fictional title is preview only', () => {
  assert.equal(previewMetadata({ fixture: true, title: { tr: 'Sentetik örnek', en: 'Synthetic example' } }), 'SYNTHETIC_PREVIEW_ONLY');
});
test('missing English title is incomplete', () => {
  assert.equal(previewMetadata({ fixture: true, title: { tr: 'Sentetik örnek' } }), 'INCOMPLETE');
});
test('missing Turkish title is incomplete', () => {
  assert.equal(previewMetadata({ fixture: true, title: { en: 'Synthetic example' } }), 'INCOMPLETE');
});
test('non-fixture is not accepted by preview metadata', () => {
  assert.equal(previewMetadata({ fixture: false, title: { tr: 'Örnek', en: 'Example' } }), 'INCOMPLETE');
});
