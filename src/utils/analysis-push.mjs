import { resolveRemoteHistoryEndpoint } from '../config/settings.js';
import { buildRemoteHistorySigningText, hmacSha256Hex, sha256Hex } from './remote-history.mjs';

const ANALYSIS_PUSH_PATH = '/api/v1/zsxq-analysis/runs/push';

function responseDetail(body) {
  const candidates = [
    body?.message,
    body?.error?.message,
    body?.error,
    body?.errors?.[0]
  ];
  return candidates.find(value => typeof value === 'string' && value.trim()) || '';
}

export function buildAnalysisPushUrl(endpointValue) {
  const base = new URL(resolveRemoteHistoryEndpoint(endpointValue));
  return `${base.origin}${ANALYSIS_PUSH_PATH}`;
}

export function buildAnalysisViewUrl(endpointValue, viewPath) {
  const base = new URL(resolveRemoteHistoryEndpoint(endpointValue));
  const path = String(viewPath || '').trim();
  if (!path.startsWith('/')) return `${base.origin}/zsxq-analysis.html`;
  return `${base.origin}${path}`;
}

export async function pushAnalysisExport(
  config,
  payload,
  { filename = '', fetchImpl = fetch, timeoutMs = 60000 } = {}
) {
  const endpoint = new URL(buildAnalysisPushUrl(config?.endpoint));
  const appId = String(config?.appId || '').trim();
  const secret = String(config?.appSecret || '').trim();
  const body = JSON.stringify(payload);

  const headers = {
    'Content-Type': 'application/json',
    'X-Analysis-Kind': String(payload?.kind || '')
  };
  if (filename) {
    headers['X-Source-Filename'] = String(filename);
  }

  let signature = '';
  if (appId && secret) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    signature = await hmacSha256Hex(
      secret,
      buildRemoteHistorySigningText({
        appId,
        timestamp,
        path: endpoint.pathname,
        bodySha256: await sha256Hex(body)
      })
    );
    headers['X-App-Id'] = appId;
    headers['X-Timestamp'] = timestamp;
    headers['X-Signature'] = signature;
  }

  const sanitize = (value) => {
    let text = String(value);
    for (const credential of [secret, signature, appId]) {
      if (credential) text = text.replaceAll(credential, '[redacted]');
    }
    return text.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 300);
  };
  const failure = (error, detail = '') => ({
    success: false,
    error,
    message: `推送失败：${error}\n接口：${endpoint.origin}${endpoint.pathname}${detail ? `\n说明：${sanitize(detail)}` : ''}`
  });

  const controller = new AbortController();
  let timedOut = false;
  let timer;
  try {
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error('ANALYSIS_PUSH_TIMEOUT'));
      }, timeoutMs);
    });
    return await Promise.race([
      timeout,
      (async () => {
        const response = await fetchImpl(endpoint.href, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers,
          body
        });
        let responseBody;
        try {
          responseBody = JSON.parse(await response.text());
        } catch {
          if (controller.signal.aborted) throw new Error('ANALYSIS_PUSH_TIMEOUT');
          return failure(
            response.ok ? 'ANALYSIS_PUSH_INVALID_RESPONSE' : `ANALYSIS_PUSH_HTTP_${response.status}`,
            '服务端未返回有效 JSON。'
          );
        }
        if (!response.ok) {
          return failure(`ANALYSIS_PUSH_HTTP_${response.status}`, responseDetail(responseBody));
        }
        if (responseBody?.success !== true) {
          return failure('ANALYSIS_PUSH_REQUEST_FAILED', responseDetail(responseBody));
        }
        const run = responseBody?.data?.run || {};
        return {
          success: true,
          runId: run.id || null,
          kind: run.kind || String(payload?.kind || ''),
          itemCount: Number(run.item_count ?? payload?.items?.length ?? 0),
          viewUrl: buildAnalysisViewUrl(config?.endpoint, responseBody?.data?.view_url),
          body: responseBody
        };
      })()
    ]);
  } catch (error) {
    return timedOut
      ? failure('ANALYSIS_PUSH_TIMEOUT', `请求超过 ${timeoutMs / 1000} 秒。`)
      : failure('ANALYSIS_PUSH_NETWORK_ERROR', error.message);
  } finally {
    clearTimeout(timer);
  }
}
