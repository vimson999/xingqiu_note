function decodeTagTitle(value) {
  let title = String(value || '').trim();
  try {
    title = decodeURIComponent(title);
  } catch {
    // Keep the original title when the annotation contains malformed encoding.
  }
  return title.replace(/^#+|#+$/g, '').trim();
}

function getAttribute(attributes, name) {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'));
  return match?.[2] || '';
}

function namesFromAnnotation(annotation) {
  if (typeof annotation !== 'string') return [];
  const names = [];
  for (const match of annotation.matchAll(/<e\b([^>]*)\/?\s*>/gi)) {
    const attributes = match[1];
    if (getAttribute(attributes, 'type').toLowerCase() !== 'hashtag') continue;
    const name = decodeTagTitle(getAttribute(attributes, 'title'));
    if (name) names.push(name);
  }
  return names;
}

function namesFromTagList(tags) {
  if (!Array.isArray(tags)) return [];
  return tags.map(tag => decodeTagTitle(typeof tag === 'string' ? tag : tag?.title || tag?.name))
    .filter(Boolean);
}

export function getTopicTags(topic = {}) {
  return [...new Set([
    ...namesFromAnnotation(topic.annotation),
    ...namesFromAnnotation(topic.talk?.annotation),
    ...namesFromAnnotation(topic.question?.annotation),
    ...namesFromTagList(topic.hashtags),
    ...namesFromTagList(topic.tags)
  ])];
}

export function mergeTopicTags(...tagLists) {
  return [...new Set(tagLists.flatMap(namesFromTagList))];
}

export const RESEARCH_MEMO_TAG = '调研纪要';
export const FOREIGN_RESEARCH_TAG = '外资研报';

export function isForeignResearchPdf(item) {
  return Array.isArray(item?.topicTags) && item.topicTags.includes(FOREIGN_RESEARCH_TAG);
}

export function isResearchMemoItem(item) {
  return Array.isArray(item?.topicTags) && item.topicTags.includes(RESEARCH_MEMO_TAG);
}

export function isResearchMemoPdf(item) {
  return isResearchMemoItem(item);
}

export function matchesAudioScope(item, scope) {
  if (scope === 'research-memo') return isResearchMemoItem(item);
  return !scope;
}

export function matchesPdfScope(item, scope) {
  if (scope === 'foreign-research') return isForeignResearchPdf(item);
  if (scope === 'research-memo') return isResearchMemoPdf(item);
  return !scope;
}

export function matchesResearchPdfVariant(item, variant = 'all') {
  if (variant === 'all') return true;
  const name = String(item?.name || '');
  const isSummary = /(?:[-_－—]纪要)\.pdf$/i.test(name);
  return variant === 'summary' ? isSummary : variant === 'original' && !isSummary;
}
