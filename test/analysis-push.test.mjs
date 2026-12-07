import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildAnalysisPushUrl,
  buildAnalysisViewUrl,
  pushAnalysisExport
} from '../src/utils/analysis-push.mjs';

test('derives analysis push and view URLs from the configured remote history endpoint', () => {
  assert.equal(
    buildAnalysisPushUrl('http://127.0.0.1:5001/api/v1/zsxq/browser-import/history'),
    'http://127.0.0.1:5001/api/v1/zsxq-analysis/runs/push'
  );
  assert.equal(
    buildAnalysisPushUrl('https://analysis.example/api/v1/zsxq/browser-import/history'),
    'https://analysis.example/api/v1/zsxq-analysis/runs/push'
  );
  assert.equal(
    buildAnalysisPushUrl('https://xiaoshanqing.tech/api/v1/zsxq/browser-import/history'),
    'http://127.0.0.1:5001/api/v1/zsxq-analysis/runs/push'
  );
  assert.equal(
    buildAnalysisViewUrl('http://127.0.0.1:5001/api/v1/zsxq/browser-import/history', '/zsxq-analysis.html?kind=audio-pdf&run_id=r1'),
    'http://127.0.0.1:5001/zsxq-analysis.html?kind=audio-pdf&run_id=r1'
  );
});

test('posts signed export payload and returns run id and view url', async () => {
  const requests = [];
  const payload = {
    schema: 'zsxq-list-export/v1',
    kind: 'audio-pdf',
    exportedAt: '2026-11-27T09:00:00.000Z',
    summary: { total: 1 },
    items: [{ name: '测试纪要.pdf', downloadCount: 18, status: 'pending' }]
  };

  const result = await pushAnalysisExport(
    {
      endpoint: 'http://127.0.0.1:5001/api/v1/zsxq/browser-import/history',
      appId: 'app-1234567890abcdef',
      appSecret: 'super-secret-value'
    },
    payload,
    {
      filename: 'zsxq_audio-pdf_list.json',
      fetchImpl: async (url, init) => {
        requests.push({ url, init });
        return new Response(JSON.stringify({
          success: true,
          data: {
            run: { id: 'run-42', kind: 'audio-pdf', item_count: 1 },
            view_url: '/zsxq-analysis.html?kind=audio-pdf&run_id=run-42'
          }
        }), { status: 201, headers: { 'content-type': 'application/json' } });
      }
    }
  );

  assert.equal(result.success, true);
  assert.equal(result.runId, 'run-42');
  assert.equal(result.itemCount, 1);
  assert.equal(result.viewUrl, 'http://127.0.0.1:5001/zsxq-analysis.html?kind=audio-pdf&run_id=run-42');
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, 'http://127.0.0.1:5001/api/v1/zsxq-analysis/runs/push');
  assert.equal(requests[0].init.headers['X-Analysis-Kind'], 'audio-pdf');
  assert.equal(requests[0].init.headers['X-Source-Filename'], 'zsxq_audio-pdf_list.json');
  assert.ok(requests[0].init.headers['X-Signature']);
  assert.equal(requests[0].init.body, JSON.stringify(payload));
});

test('redacts credentials when server returns an error', async () => {
  const result = await pushAnalysisExport(
    {
      endpoint: 'http://127.0.0.1:5001/api/v1/zsxq/browser-import/history',
      appId: 'app-1234567890abcdef',
      appSecret: 'very-secret-token'
    },
    { schema: 'zsxq-list-export/v1', kind: 'audio-pdf', items: [] },
    {
      fetchImpl: async () => new Response(JSON.stringify({
        success: false,
        error: { message: 'rejected app-1234567890abcdef and very-secret-token' }
      }), { status: 401, headers: { 'content-type': 'application/json' } })
    }
  );

  assert.equal(result.success, false);
  assert.equal(result.error, 'ANALYSIS_PUSH_HTTP_401');
  assert.equal(result.message.includes('very-secret-token'), false);
  assert.equal(result.message.includes('app-1234567890abcdef'), false);
});

test('background PUSH_ANALYSIS_EXPORT posts using configured remote endpoint and logs success', async (t) => {
  const listeners = new Set();
  const storage = {
    remoteHistoryConfig: {
      endpoint: 'http://127.0.0.1:5001/api/v1/zsxq/browser-import/history',
      appId: 'app-bg-1234567890ab',
      appSecret: 'bg-secret'
    },
    logs: []
  };
  const posted = [];
  const original = { chrome: globalThis.chrome, fetch: globalThis.fetch };
  t.after(() => Object.assign(globalThis, original));

  globalThis.fetch = async (url, init) => {
    posted.push({ url, init });
    return new Response(JSON.stringify({
      success: true,
      data: {
        run: { id: 'run-bg-1', kind: 'audio-pdf', item_count: 2 },
        view_url: '/zsxq-analysis.html?kind=audio-pdf&run_id=run-bg-1'
      }
    }), { status: 201, headers: { 'content-type': 'application/json' } });
  };

  globalThis.chrome = {
    runtime: {
      lastError: undefined,
      onMessage: { addListener: fn => listeners.add(fn) }
    },
    alarms: { onAlarm: { addListener() {} }, async clear() {}, create() {} },
    storage: {
      local: {
        async get(keys) {
          const list = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(list.map(k => [k, storage[k]]));
        },
        async set(values) {
          Object.assign(storage, values);
        }
      }
    }
  };

  await import(`../src/background/main.js?analysis-push-test=${Date.now()}`);
  const listener = [...listeners][0];
  const response = await new Promise((resolve) => {
    listener({
      type: 'PUSH_ANALYSIS_EXPORT',
      payload: {
        filename: 'zsxq_audio-pdf_list.json',
        exportPayload: {
          schema: 'zsxq-list-export/v1',
          kind: 'audio-pdf',
          exportedAt: '2026-11-27T09:00:00.000Z',
          summary: { total: 2 },
          items: [
            { name: '纪要1.pdf', downloadCount: 10, status: 'pending' },
            { name: '纪要2.pdf', downloadCount: 30, status: 'done' }
          ]
        }
      }
    }, {}, resolve);
  });

  assert.equal(response.success, true);
  assert.equal(response.runId, 'run-bg-1');
  assert.equal(response.itemCount, 2);
  assert.equal(response.viewUrl, 'http://127.0.0.1:5001/zsxq-analysis.html?kind=audio-pdf&run_id=run-bg-1');
  assert.equal(posted.length, 1);
  assert.equal(posted[0].url, 'http://127.0.0.1:5001/api/v1/zsxq-analysis/runs/push');
  assert.ok(storage.logs.some(entry => entry.message.includes('audio-pdf') && entry.message.includes('run-bg-1')));

  const pdfResponse = await new Promise((resolve) => {
    listener({
      type: 'PUSH_ANALYSIS_EXPORT',
      payload: {
        filename: 'zsxq_pdf_list.json',
        exportPayload: {
          schema: 'zsxq-list-export/v1',
          kind: 'pdf',
          exportedAt: '2026-11-27T09:00:00.000Z',
          summary: { total: 1 },
          items: [{ name: '研报.pdf', downloadCount: 25, status: 'done' }]
        }
      }
    }, {}, resolve);
  });
  assert.equal(pdfResponse.success, true);
  assert.equal(posted[1].init.headers['X-Analysis-Kind'], 'pdf');
});
