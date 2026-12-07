import { normalizeDownloadFilename } from './download-match.mjs';
import { topicAttachments } from './topic-attachments.mjs';
import { sameGroup, wasDownloaded } from './group-scope.mjs';
import { getTopicTags, isResearchMemoItem, mergeTopicTags } from './topic-tags.mjs';

const AUDIO_EXTENSION_PATTERN = /\.(?:mp3|m4a|wav)$/i;

function toOptionalString(value) {
  if (value === null || value === undefined || value === '') return null;
  return String(value);
}

function toNonNegativeNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function formatImportedUploadTime(value) {
  const text = String(value || '').trim();
  const matched = text.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (matched) return `${matched[1]} ${matched[2]}`;
  return text || '未知';
}

function normalizeAudioItem(rawItem, sourceTag) {
  const file = rawItem?.file;
  const name = String(file?.name || '').trim();
  if (!name || !AUDIO_EXTENSION_PATTERN.test(name)) return null;

  const topicTags = mergeTopicTags(getTopicTags(rawItem), sourceTag ? [sourceTag] : []);
  return {
    fileId: toOptionalString(file.file_id),
    name,
    uploadTime: formatImportedUploadTime(file.create_time),
    downloadCount: toNonNegativeNumber(file.download_count),
    fileHash: toOptionalString(file.hash),
    fileSize: toNonNegativeNumber(file.size),
    duration: toNonNegativeNumber(file.duration),
    // topic_id may exceed JavaScript's safe integer range; topic_uid preserves its exact value.
    topicId: toOptionalString(rawItem.topic_uid || rawItem.topic_id),
    topicUid: toOptionalString(rawItem.topic_uid),
    groupId: toOptionalString(rawItem.group?.group_id),
    groupName: toOptionalString(rawItem.group?.name),
    ...(topicTags.length ? { topicTags } : {}),
    source: 'api-import'
  };
}

function getItemIndexForImport(items, importedItem) {
  if (importedItem.fileId) {
    const byFileId = items.findIndex(item => sameGroup(item, importedItem) && toOptionalString(item.fileId) === importedItem.fileId);
    if (byFileId !== -1) return byFileId;
  }

  const importedName = normalizeDownloadFilename(importedItem.name);
  if (!importedName) return -1;

  return items.findIndex((item) => {
    if (!sameGroup(item, importedItem)) return false;
    // Name matching only bridges entries collected before an API import assigned a file ID.
    if (importedItem.fileId && toOptionalString(item.fileId)) return false;
    return normalizeDownloadFilename(item.name) === importedName;
  });
}

export function parseAudioSearchResponse(rawResponse, { sourceTag } = {}) {
  let response;
  try {
    response = typeof rawResponse === 'string' ? JSON.parse(rawResponse) : rawResponse;
  } catch {
    throw new Error('AUDIO_IMPORT_JSON_INVALID');
  }

  if (!response || response.succeeded !== true) {
    throw new Error('AUDIO_IMPORT_RESPONSE_NOT_SUCCEEDED');
  }
  const responseFiles = response.resp_data?.files;
  const responseTopics = response.resp_data?.topics;
  if (!Array.isArray(responseFiles) && !Array.isArray(responseTopics)) {
    throw new Error('AUDIO_IMPORT_FILES_MISSING');
  }

  const sourceFiles = topicAttachments(response.resp_data);
  const unique = new Map();
  for (const { topic, file, audioSource } of sourceFiles) {
    const item = normalizeAudioItem({ ...topic, file }, sourceTag);
    if (!item) continue;
    if (audioSource === 'content_voice') item.audioSource = audioSource;
    const key = `${item.groupId}:${item.fileId || item.name}`;
    const previous = unique.get(key);
    const topicTags = mergeTopicTags(previous?.topicTags, item.topicTags);
    unique.set(key, { ...previous, ...item, ...(topicTags.length ? { topicTags } : {}) });
  }
  const items = [...unique.values()];
  return {
    items,
    nextIndex: Array.isArray(responseFiles) && Number.isFinite(Number(response.resp_data.index))
      ? Number(response.resp_data.index)
      : null,
    sourceCount: sourceFiles.length,
    skippedCount: sourceFiles.length - items.length
  };
}

export function isKnownResearchMemoAudio(item, existingItems = []) {
  if (isResearchMemoItem(item)) return true;
  const index = getItemIndexForImport(existingItems, item);
  return index !== -1 && isResearchMemoItem(existingItems[index]);
}

export function mergeImportedAudioItems(existingItems = [], importedItems = [], downloadedAudioHistory = []) {
  const items = existingItems.map(item => ({ ...item }));
  const downloadedNames = new Set(downloadedAudioHistory);
  const normalizedNames = new Set(downloadedAudioHistory.map(normalizeDownloadFilename));
  let addedCount = 0;
  let updatedCount = 0;

  for (const importedItem of importedItems) {
    const existingIndex = getItemIndexForImport(items, importedItem);
    if (existingIndex === -1) {
      const isDownloaded = wasDownloaded(downloadedNames, importedItem)
        || wasDownloaded(normalizedNames, { ...importedItem, name: normalizeDownloadFilename(importedItem.name) });
      items.push({
        ...importedItem,
        status: isDownloaded ? 'done' : 'pending'
      });
      addedCount++;
      continue;
    }

    const existingItem = items[existingIndex];
    const topicTags = mergeTopicTags(existingItem.topicTags, importedItem.topicTags);
    items[existingIndex] = {
      ...existingItem,
      ...importedItem,
      ...(topicTags.length ? { topicTags } : {}),
      status: existingItem.status || 'pending'
    };
    updatedCount++;
  }

  return { items, addedCount, updatedCount };
}
