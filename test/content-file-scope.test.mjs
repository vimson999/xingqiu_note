import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

test('download-count scanning does not open files outside the selected external-research list', async () => {
  let listener;
  let opened = false;
  const otherFile = {
    querySelector(selector) { return selector === '.file-name' ? { innerText: '纪要.pdf' } : null; },
    scrollIntoView() { opened = true; }
  };
  const storage = { logs: [] };
  const source = await readFile(new URL('../src/content/index.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    URL, Set, Promise, setTimeout,
    console: { log() {} },
    window: { location: { href: 'https://wx.zsxq.com/group/28888112822211' }, alert() {} },
    document: { querySelectorAll() { return [otherFile]; } },
    chrome: {
      runtime: { onMessage: { addListener(callback) { listener = callback; } } },
      storage: { local: {
        async get(key) { return { [key]: storage[key] }; },
        async set(values) { Object.assign(storage, values); }
      } }
    }
  });
  const response = await new Promise(resolve => listener({
    type: 'DEEP_SCAN', payload: { filterNames: ['外资.pdf'] }
  }, {}, resolve));
  assert.equal(response.success, true);
  assert.equal(response.count, 0);
  assert.equal(opened, false);
});

test('audio download-count scanning does not open recordings outside research memos', async () => {
  let listener;
  let opened = false;
  const otherAudio = {
    querySelector() { return { innerText: '其他.mp3' }; },
    scrollIntoView() { opened = true; }
  };
  const storage = { logs: [] };
  const source = await readFile(new URL('../src/content/index.js', import.meta.url), 'utf8');
  vm.runInNewContext(source, {
    URL, Set, Promise, setTimeout,
    console: { log() {} },
    window: { location: { href: 'https://wx.zsxq.com/group/28888112822211' }, alert() {} },
    document: { querySelectorAll() { return [otherAudio]; } },
    chrome: {
      runtime: { onMessage: { addListener(callback) { listener = callback; } } },
      storage: { local: {
        async get(key) { return { [key]: storage[key] }; },
        async set(values) { Object.assign(storage, values); }
      } }
    }
  });
  const response = await new Promise(resolve => listener({
    type: 'DEEP_SCAN_AUDIO', payload: { filterNames: ['调研.mp3'] }
  }, {}, resolve));
  assert.equal(response.success, true);
  assert.equal(response.count, 0);
  assert.equal(opened, false);
});
