import assert from 'node:assert/strict';
import test from 'node:test';

let instance = 0;

async function openPopup(t, initialFiles, initialAudio = [], initialStorage = {}) {
  const original = {
    document: globalThis.document,
    chrome: globalThis.chrome,
    alert: globalThis.alert,
    confirm: globalThis.confirm,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL
  };
  const storage = { pendingFiles: structuredClone(initialFiles), pendingAudio: structuredClone(initialAudio), logs: [], ...structuredClone(initialStorage) };
  const elements = new Map();
  const messages = [];
  const downloads = [];
  const alerts = [];
  let ready;
  let latestBlob;
  const values = { 'select-sort': 'time_desc', 'audio-sort': 'time_desc', 'audio-pdf-sort': 'time_desc',
    'audio-pdf-variant': 'all', 'download-limit': '5', 'min-count': '0' };
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      id, value: values[id] || '', innerHTML: '', innerText: '', textContent: '', hidden: false,
      style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {} },
      appendChild() {}, replaceChildren() {}, addEventListener() {}, querySelectorAll() { return []; }, setAttribute() {},
      focus() {}, remove() {}, removeAttribute() {}, click() { downloads.push(latestBlob); }
    });
    return elements.get(id);
  }
  globalThis.document = {
    body: { appendChild() {}, removeChild() {} },
    addEventListener(type, callback) { if (type === 'DOMContentLoaded') ready = callback; },
    getElementById: element,
    createElement: () => element(`created-${elements.size}`),
    querySelectorAll: () => [],
    querySelector: () => ({ dataset: { tab: 'files' } })
  };
  URL.createObjectURL = blob => { latestBlob = blob; return 'blob:test'; };
  URL.revokeObjectURL = () => {};
  globalThis.alert = message => alerts.push(message);
  globalThis.confirm = () => true;
  globalThis.chrome = {
    runtime: {
      sendMessage(message, callback) {
        messages.push(message);
        callback?.({ success: true, itemCount: message.payload?.exportPayload?.items?.length });
      }
    },
    tabs: {
      async query() { return [{ id: 7, url: 'https://wx.zsxq.com/group/28888112822211' }]; },
      sendMessage(_id, message, callback) { messages.push(message); callback?.({ success: true, count: 0 }); }
    },
    storage: {
      onChanged: { addListener() {} },
      local: {
        async get(keys) {
          return structuredClone(Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(key => [key, storage[key]])));
        },
        async set(values) { Object.assign(storage, structuredClone(values)); }
      }
    }
  };
  t.after(() => {
    globalThis.document = original.document;
    globalThis.chrome = original.chrome;
    globalThis.alert = original.alert;
    globalThis.confirm = original.confirm;
    URL.createObjectURL = original.createObjectURL;
    URL.revokeObjectURL = original.revokeObjectURL;
  });
  await import(`../src/popup/popup.js?file-list-scope=${++instance}`);
  await ready();
  await new Promise(resolve => setImmediate(resolve));
  return { element, storage, messages, downloads, alerts };
}

const files = [
  { fileId: 'foreign', name: '外资.pdf', status: 'pending', topicTags: ['外资研报'], downloadCount: 40 },
  { fileId: 'memo', name: '纪要.pdf', status: 'done', topicTags: ['调研纪要'], downloadCount: 50 },
  { fileId: 'both', name: '交叉.pdf', status: 'done', topicTags: ['外资研报', '调研纪要'], downloadCount: 60 },
  { fileId: 'unknown', name: '未知.pdf', status: 'pending', downloadCount: 70 },
  { fileId: 'another-group', name: '其他星球.pdf', status: 'pending', topicTags: ['外资研报'], groupId: '123' }
];

test('the file list displays and exports only external research for the current group', async t => {
  const popup = await openPopup(t, files);
  const rendered = popup.element('file-list').innerHTML;
  assert.match(rendered, /外资\.pdf/);
  assert.match(rendered, /交叉\.pdf/);
  assert.doesNotMatch(rendered, /纪要\.pdf|未知\.pdf|其他星球\.pdf/);
  assert.equal(popup.element('count-found').innerText, 2);
  assert.equal(popup.element('count-done').innerText, 1);
  assert.match(popup.element('audio-pdf-list').innerHTML, /纪要\.pdf/);
  assert.match(popup.element('audio-pdf-list').innerHTML, /交叉\.pdf/);

  await popup.element('btn-export-list').onclick();
  const csv = await popup.downloads.at(-1).text();
  assert.match(csv, /外资\.pdf/);
  assert.match(csv, /交叉\.pdf/);
  assert.doesNotMatch(csv, /纪要\.pdf|未知\.pdf|其他星球\.pdf/);

  await popup.element('btn-export-list-json').onclick();
  const exported = JSON.parse(await popup.downloads.at(-1).text());
  assert.deepEqual(exported.items.map(item => item.name), ['外资.pdf', '交叉.pdf']);
  await popup.element('btn-push-file-list').onclick();
  const pushed = popup.messages.find(message => message.type === 'PUSH_ANALYSIS_EXPORT');
  assert.deepEqual(pushed.payload.exportPayload.items.map(item => item.name), ['外资.pdf', '交叉.pdf']);
});

test('batch operations and download-count scanning stay within external research', async t => {
  const popup = await openPopup(t, files);
  await popup.element('btn-start-batch').onclick();
  const batch = popup.messages.find(message => message.type === 'START_BATCH_DOWNLOAD');
  assert.deepEqual(batch.payload.filterNames, ['外资.pdf']);
  assert.equal(batch.payload.pdfScope, 'foreign-research');
  await popup.element('btn-deep-scan').onclick();
  const scan = popup.messages.find(message => message.type === 'DEEP_SCAN');
  assert.deepEqual(scan.payload.filterNames, ['外资.pdf', '交叉.pdf']);
});

test('clearing the file list preserves other categories and shared records', async t => {
  const popup = await openPopup(t, files);
  await popup.element('btn-clear-files').onclick();
  assert.ok(popup.storage.pendingFiles.some(item => item.fileId === 'memo'));
  assert.ok(popup.storage.pendingFiles.some(item => item.fileId === 'unknown'));
  assert.ok(popup.storage.pendingFiles.some(item => item.fileId === 'another-group'));
  const shared = popup.storage.pendingFiles.find(item => item.fileId === 'both');
  assert.ok(shared);
  assert.deepEqual(shared.topicTags, ['调研纪要']);
  assert.equal(popup.storage.pendingFiles.some(item => item.fileId === 'foreign'), false);
});

test('manual imports cannot add PDFs without evidence of external research membership', async t => {
  const popup = await openPopup(t, []);
  popup.element('file-import-response').value = JSON.stringify({ succeeded: true, resp_data: { topics: [{
    annotation: '<e type="hashtag" title="%23调研纪要%23" />',
    talk: { files: [{ file_id: 'other', name: '纪要.pdf' }] }
  }] } });
  await popup.element('btn-confirm-file-import').onclick();
  assert.deepEqual(popup.storage.pendingFiles, []);
  assert.ok(popup.alerts.length);
});

test('manual imports keep verified external research while skipping other tagged PDFs', async t => {
  const popup = await openPopup(t, []);
  popup.element('file-import-response').value = JSON.stringify({ succeeded: true, resp_data: { topics: [{
    annotation: '<e type="hashtag" title="%23外资研报%23" />',
    talk: { files: [{ file_id: 'foreign', name: '外资.pdf' }] }
  }, {
    annotation: '<e type="hashtag" title="%23调研纪要%23" />',
    talk: { files: [{ file_id: 'memo', name: '纪要.pdf' }] }
  }] } });
  await popup.element('btn-confirm-file-import').onclick();
  assert.deepEqual(popup.storage.pendingFiles.map(item => item.name), ['外资.pdf']);
  assert.deepEqual(popup.storage.pendingFiles[0].topicTags, ['外资研报']);
});

const audios = [
  { fileId: 'memo', name: '调研.mp3', topicTags: ['调研纪要'], status: 'pending', downloadCount: 30 },
  { fileId: 'other', name: '其他.mp3', topicTags: ['其他专题'], status: 'done', downloadCount: 40 },
  { fileId: 'both', name: '共同.mp3', topicTags: ['调研纪要', '其他专题'], status: 'done', downloadCount: 50 },
  { fileId: 'unknown', name: '未知.mp3', status: 'pending', downloadCount: 60 },
  { fileId: 'elsewhere', name: '其他星球.mp3', topicTags: ['调研纪要'], groupId: '123', status: 'pending' }
];

test('audio display, exports, push and batch use only research-memo recordings', async t => {
  const popup = await openPopup(t, files, audios);
  const rendered = popup.element('audio-list').innerHTML;
  assert.match(rendered, /调研\.mp3/);
  assert.match(rendered, /共同\.mp3/);
  assert.doesNotMatch(rendered, /其他\.mp3|未知\.mp3|其他星球\.mp3/);
  assert.equal(popup.element('audio-found-count').innerText, 2);
  await popup.element('btn-export-audio').onclick();
  const csv = await popup.downloads.at(-1).text();
  assert.match(csv, /调研\.mp3/);
  assert.doesNotMatch(csv, /其他\.mp3|未知\.mp3/);
  await popup.element('btn-export-audio-json').onclick();
  const exported = JSON.parse(await popup.downloads.at(-1).text());
  assert.deepEqual(exported.items.map(item => item.name), ['调研.mp3', '共同.mp3']);
  await popup.element('btn-push-audio').onclick();
  const pushed = popup.messages.find(message => message.type === 'PUSH_ANALYSIS_EXPORT');
  assert.deepEqual(pushed.payload.exportPayload.items.map(item => item.name), ['调研.mp3', '共同.mp3']);
  await popup.element('btn-batch-audio').onclick();
  const batch = popup.messages.find(message => message.type === 'START_BATCH_AUDIO_DOWNLOAD');
  assert.deepEqual(batch.payload.filterNames, ['调研.mp3']);
  assert.equal(batch.payload.audioScope, 'research-memo');
  await popup.element('btn-deep-scan-audio').onclick();
  const scan = popup.messages.find(message => message.type === 'DEEP_SCAN_AUDIO');
  assert.deepEqual(scan.payload.filterNames, ['调研.mp3', '共同.mp3']);
});

test('clearing audio and its download history preserves unrelated categories', async t => {
  const popup = await openPopup(t, files, audios, {
    downloadedAudioHistory: ['其他.mp3', '共同.mp3', 'group:123:其他星球.mp3']
  });
  await popup.element('btn-clear-audio-history').onclick();
  assert.equal(popup.storage.pendingAudio.find(item => item.fileId === 'other').status, 'done');
  assert.equal(popup.storage.pendingAudio.find(item => item.fileId === 'both').status, 'pending');
  assert.deepEqual(popup.storage.downloadedAudioHistory.sort(), ['group:123:其他星球.mp3', '其他.mp3'].sort());
  await popup.element('btn-clear-audio').onclick();
  assert.ok(popup.storage.pendingAudio.some(item => item.fileId === 'other'));
  assert.ok(popup.storage.pendingAudio.some(item => item.fileId === 'unknown'));
  assert.ok(popup.storage.pendingAudio.some(item => item.fileId === 'elsewhere'));
  assert.deepEqual(popup.storage.pendingAudio.find(item => item.fileId === 'both').topicTags, ['其他专题']);
  assert.equal(popup.storage.pendingAudio.some(item => item.fileId === 'memo'), false);
});

test('audio and audio-PDF history synchronization request the research-memo scope', async t => {
  const popup = await openPopup(t, files, audios);
  await popup.element('btn-sync-audio-history').onclick();
  await popup.element('btn-sync-audio-pdf-history').onclick();
  const syncs = popup.messages.filter(message => message.type === 'SYNC_REMOTE_HISTORY');
  assert.deepEqual(syncs.map(message => message.payload), [
    { kind: 'mp3', scope: 'research-memo' },
    { kind: 'pdf', scope: 'research-memo' }
  ]);
});

test('manual audio import accepts only records identified as research memos', async t => {
  const popup = await openPopup(t, [], []);
  popup.element('audio-import-response').value = JSON.stringify({ succeeded: true, resp_data: { topics: [{
    annotation: '<e type="hashtag" title="%23调研纪要%23" />',
    talk: { files: [{ file_id: 'memo', name: '调研.mp3' }] }
  }, {
    annotation: '<e type="hashtag" title="%23其他专题%23" />',
    talk: { files: [{ file_id: 'other', name: '其他.mp3' }] }
  }] } });
  await popup.element('btn-confirm-audio-import').onclick();
  assert.deepEqual(popup.storage.pendingAudio.map(item => item.name), ['调研.mp3']);
  assert.deepEqual(popup.storage.pendingAudio[0].topicTags, ['调研纪要']);
});

test('audio PDF display, exports and batch exclude PDFs from other topics', async t => {
  const popup = await openPopup(t, files.map(item => item.fileId === 'memo' ? { ...item, status: 'pending' } : item), audios);
  const rendered = popup.element('audio-pdf-list').innerHTML;
  assert.match(rendered, /纪要\.pdf/);
  assert.match(rendered, /交叉\.pdf/);
  assert.doesNotMatch(rendered, /外资\.pdf|未知\.pdf/);
  await popup.element('btn-export-audio-pdf-json').onclick();
  const exported = JSON.parse(await popup.downloads.at(-1).text());
  assert.deepEqual(exported.items.map(item => item.name), ['纪要.pdf', '交叉.pdf']);
  await popup.element('btn-batch-audio-pdf').onclick();
  const batch = popup.messages.find(message => message.type === 'START_BATCH_DOWNLOAD');
  assert.deepEqual(batch.payload.filterNames, ['纪要.pdf']);
  assert.equal(batch.payload.pdfScope, 'research-memo');
});

test('clearing audio PDFs preserves other topics, groups and download history', async t => {
  const otherGroup = { fileId: 'other-memo', name: '其他星球纪要.pdf', groupId: '123',
    topicTags: ['调研纪要'], status: 'done' };
  const history = ['scope:research-memo:纪要.pdf', 'scope:foreign-research:交叉.pdf'];
  const popup = await openPopup(t, [...files, otherGroup], audios, { downloadedHistory: history });
  const clear = popup.element('btn-clear-audio-pdf');
  assert.equal(typeof clear.onclick, 'function', 'audio PDF clear button should be wired');
  await clear.onclick();

  assert.equal(popup.storage.pendingFiles.some(item => item.fileId === 'memo'), false);
  assert.deepEqual(popup.storage.pendingFiles.find(item => item.fileId === 'both').topicTags, ['外资研报']);
  assert.equal(popup.storage.pendingFiles.find(item => item.fileId === 'both').status, 'done');
  for (const id of ['foreign', 'unknown', 'another-group', 'other-memo']) {
    assert.ok(popup.storage.pendingFiles.some(item => item.fileId === id));
  }
  assert.deepEqual(popup.storage.pendingAudio, audios);
  assert.deepEqual(popup.storage.downloadedHistory, history);
  assert.equal(popup.element('audio-pdf-found-count').innerText, 0);
  assert.doesNotMatch(popup.element('audio-pdf-list').innerHTML, /纪要\.pdf|交叉\.pdf/);
});

test('cancelling audio PDF clearing leaves all stored data untouched', async t => {
  const popup = await openPopup(t, files, audios, { downloadedHistory: ['纪要.pdf'] });
  const before = structuredClone(popup.storage);
  const clear = popup.element('btn-clear-audio-pdf');
  assert.equal(typeof clear.onclick, 'function', 'audio PDF clear button should be wired');
  globalThis.confirm = () => false;
  await clear.onclick();
  assert.deepEqual(popup.storage, before);
});
