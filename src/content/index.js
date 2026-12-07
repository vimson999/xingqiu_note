/**
 * 注入脚本 v0.4.11 - 知识星球助手
 * 核心升级：引入“状态机清理机制”，确保旧弹层彻底消失后才触发新任务。
 */

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
function currentContentGroup() {
  const url = new URL(window.location.href);
  return url.pathname.match(/^\/group\/(\d+)(?:\/|$)/)?.[1]
    || url.searchParams.get('groupId') || '28888112822211';
}

const internalLog = (msg, data = '') => {
  console.log(`%c[ZsxqContent] ${msg}`, 'color: #8e44ad; font-weight: bold;', data);
};

async function appendOperationLog(message, data = null) {
  try {
    const { logs = [] } = await chrome.storage.local.get('logs');
    const detail = data ? ` | ${JSON.stringify(data).slice(0, 400)}` : '';
    logs.push({
      timestamp: Date.now(),
      level: 'DEBUG',
      message: `[Content] ${message}${detail}`
    });
    if (logs.length > 1000) logs.shift();
    await chrome.storage.local.set({ logs });
  } catch (err) {
    internalLog('Failed to append operation log', err);
  }
}

// 1. 强力清理函数 (原子动作)
function triggerCloseActions() {
  const simulateNativeClick = (element) => {
    if (!element) return;
    const events = ['mousedown', 'mouseup', 'click'];
    events.forEach(evName => {
      element.dispatchEvent(new MouseEvent(evName, { view: window, bubbles: true, cancelable: true, clientX: 5, clientY: 5 }));
    });
  };

  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, which: 27, bubbles: true }));
  const backdrops = document.querySelectorAll('.cdk-overlay-backdrop, .overlay-backdrop, .dialog-backdrop, .cdk-overlay-container');
  backdrops.forEach(b => simulateNativeClick(b));
  const closeBtns = document.querySelectorAll('.icon-close, .close-button, .close, .btn-close, [title="关闭"]');
  closeBtns.forEach(btn => simulateNativeClick(btn));
  simulateNativeClick(document.body);
}

// 2. 状态校验：确保页面变干净 (关键思路实现)
async function ensureCleanSlate(maxWaitMs = 5000) {
  const start = Date.now();
  internalLog("正在进行前置状态校验：确保无弹窗残留...");

  while (Date.now() - start < maxWaitMs) {
    const overlays = document.querySelectorAll('.cdk-overlay-pane, .cdk-overlay-backdrop, .overlay-backdrop, .dialog-container');
    const visibleOverlays = Array.from(overlays).filter(el => {
      const s = window.getComputedStyle(el);
      return s.display !== 'none' && s.opacity !== '0' && s.visibility !== 'hidden' && el.offsetHeight > 0;
    });

    if (visibleOverlays.length === 0) {
      internalLog("状态校验通过：页面已清空。");
      return true;
    }

    internalLog(`检测到 ${visibleOverlays.length} 个存活弹层，执行清理并重试...`);
    triggerCloseActions();
    await sleep(600); // 等待关闭动画完成
  }

  internalLog("警告：清理超时，页面仍有残留。尝试强制继续...");
  return false;
}

async function closeOverlayAndWait(maxWaitMs = 5000) {
  triggerCloseActions();
  return ensureCleanSlate(maxWaitMs);
}

function isVisibleForClose(element) {
  if (!element || !element.isConnected) return false;
  const style = window.getComputedStyle(element);
  const rect = element.getBoundingClientRect();
  return style.display !== 'none'
    && style.visibility !== 'hidden'
    && style.opacity !== '0'
    && rect.width > 0
    && rect.height > 0;
}

function dispatchCloseClick(element, clientX = null, clientY = null) {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  const options = {
    view: window,
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: clientX ?? rect.left + rect.width / 2,
    clientY: clientY ?? rect.top + rect.height / 2,
    button: 0
  };
  if (window.PointerEvent) element.dispatchEvent(new PointerEvent('pointerdown', options));
  element.dispatchEvent(new MouseEvent('mousedown', options));
  if (window.PointerEvent) element.dispatchEvent(new PointerEvent('pointerup', options));
  element.dispatchEvent(new MouseEvent('mouseup', options));
  element.dispatchEvent(new MouseEvent('click', options));
}

async function closeOverlayAfterDownload() {
  const overlays = Array.from(document.querySelectorAll(
    '.file-preview-container, .cdk-overlay-pane, .dialog-container, .detail-layer, [role="dialog"]'
  )).filter(isVisibleForClose);
  const closeSelector = '.icon-close, .close-button, .close, .btn-close, [title="关闭"], [aria-label="关闭"]';
  let closed = false;

  for (const overlay of overlays) {
    // Use the same area a user would click: the lower-left or lower-right
    // corner outside the detail panel, not the center of the overlay root.
    const outsidePoints = [
      [10, Math.max(10, window.innerHeight - 10)],
      [Math.max(10, window.innerWidth - 10), Math.max(10, window.innerHeight - 10)],
      [10, Math.max(10, Math.round(window.innerHeight / 2))],
      [Math.max(10, window.innerWidth - 10), Math.max(10, Math.round(window.innerHeight / 2))]
    ];
    const backdropSelector = '.file-preview-container, .cdk-overlay-backdrop, .overlay-backdrop, .dialog-backdrop, .modal-backdrop, .el-overlay, .van-overlay, [class*="mask"]';
    const backdropHit = outsidePoints.map(([x, y]) => {
      const target = document.elementFromPoint(x, y);
      const backdrop = target?.closest?.(backdropSelector);
      return backdrop && isVisibleForClose(backdrop) ? { backdrop, x, y } : null;
    }).find(Boolean);

    if (backdropHit) {
      // The page closes this layer from an outside click; double-click the
      // lower-left hit first to tolerate a missed synthetic event.
      dispatchCloseClick(backdropHit.backdrop, backdropHit.x, backdropHit.y);
      dispatchCloseClick(backdropHit.backdrop, backdropHit.x, backdropHit.y);
      closed = true;
      break;
    }

    const closeButton = Array.from(overlay.querySelectorAll(closeSelector)).find(isVisibleForClose);
    if (closeButton) {
      dispatchCloseClick(closeButton);
      closed = true;
      break;
    }
  }

  if (!closed) triggerCloseActions();
  await ensureCleanSlate(3000);
}

function normalizeFileName(name = '') {
  return name
    .replace(/\.(pdf|mp3|m4a|wav)$/i, '')
    .replace(/\.pdf$/i, '')
    .replace(/\.{3}|…/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function getFileListItems() {
  return Array.from(document.querySelectorAll('.file-gallery-container .item, .file-gallery-container-box .item'));
}

function getAudioListItems() {
  return Array.from(document.querySelectorAll([
    '.file-container .item',
    '.file-gallery-container .item',
    '.file-gallery-container-box .item',
    '.search-result-list .item',
    '.topic-list .item',
    '.item'
  ].join(', '))).filter(item => getAudioNameFromItem(item));
}

function getAudioNameFromItem(item) {
  return item.querySelector('.name, .file-name, .title, .content-title')?.innerText?.trim() || '';
}

function getAudioTimeFromItem(item) {
  return item.querySelector('.time, .date, .create-time')?.innerText?.trim() || '未知';
}

function getVisibleDownloadButton() {
  const btns = document.querySelectorAll('.btn.download');
  return Array.from(btns).find(btn => {
    const s = window.getComputedStyle(btn);
    return s.display !== 'none'
      && s.opacity !== '0'
      && s.visibility !== 'hidden'
      && btn.offsetWidth > 0
      && btn.offsetHeight > 0;
  });
}

function findFileItemByName(fileName) {
  const wanted = normalizeFileName(fileName);
  const items = getFileListItems();
  const candidates = items.map(item => {
    const nameEl = item.querySelector('.file-name');
    return {
      item,
      rawName: nameEl?.innerText.trim() || '',
      normalizedName: normalizeFileName(nameEl?.innerText || '')
    };
  }).filter(c => c.normalizedName);

  let match = candidates.find(c => c.normalizedName === wanted);
  if (match) return match;

  // Group topic attachments are not rendered in the file-gallery container.
  const topicAttachments = Array.from(document.querySelectorAll('a, button, span, div'))
    .filter(element => element.children.length === 0
      && element.getClientRects().length > 0
      && /\.pdf$/i.test(element.textContent?.trim() || ''))
    .map(element => ({
      item: element,
      rawName: element.textContent.trim(),
      normalizedName: normalizeFileName(element.textContent)
    }));
  match = topicAttachments.find(c => c.normalizedName === wanted);
  if (match) return match;

  match = candidates.find(c => wanted.includes(c.normalizedName) || c.normalizedName.includes(wanted));
  if (match) return match;

  const prefix = wanted.substring(0, 24);
  return candidates.find(c => c.normalizedName.startsWith(prefix) || prefix.startsWith(c.normalizedName.substring(0, 24)));
}

function findAudioItemByName(audioName) {
  const wanted = normalizeFileName(audioName);
  const items = getAudioListItems();
  const candidates = items.map(item => {
    const rawName = getAudioNameFromItem(item);
    return { item, rawName, normalizedName: normalizeFileName(rawName) };
  }).filter(c => c.normalizedName);

  return candidates.find(c => c.normalizedName === wanted)
    || candidates.find(c => wanted.includes(c.normalizedName) || c.normalizedName.includes(wanted))
    || candidates.find(c => namesMatch(c.rawName, audioName));
}

function namesMatch(a = '', b = '') {
  const left = normalizeFileName(a);
  const right = normalizeFileName(b);
  if (!left || !right) return false;
  return left === right
    || left.includes(right)
    || right.includes(left)
    || left.substring(0, 24) === right.substring(0, 24);
}

async function writeDownloadCount(storageKey, itemName, downloadCount, scope = '') {
  const data = await chrome.storage.local.get(storageKey);
  const items = data[storageKey] || [];
  const writeResults = [];
  const updatedItems = items.map(item => {
    if (String(item.groupId || '28888112822211') !== currentContentGroup() || !namesMatch(item.name, itemName)
      || (scope === 'foreign-research' && !item.topicTags?.includes('外资研报'))
      || (scope === 'research-memo' && !item.topicTags?.includes('调研纪要'))) return item;
    writeResults.push({
      name: item.name,
      before: item.downloadCount || 0,
      captured: downloadCount,
      after: downloadCount
    });
    return { ...item, downloadCount };
  });
  await chrome.storage.local.set({ [storageKey]: updatedItems });
  return writeResults;
}

function overlayMatchesFile(container, fileName) {
  const wanted = normalizeFileName(fileName);
  const text = normalizeFileName(container?.innerText || '');
  const tokens = wanted
    .split(/[-_：:；;，,（）()\[\]\s]+/)
    .filter(t => t.length >= 2)
    .slice(0, 5);
  const tokenHits = tokens.filter(t => text.includes(t)).length;
  return text.includes(wanted)
    || text.includes(wanted.substring(0, 24))
    || tokenHits >= Math.min(3, tokens.length);
}

function parseDownloadCount(text = '') {
  const normalized = String(text).replace(/\s+/g, ' ');
  const patterns = [
    /下载量\s*[:：]?\s*([0-9,，]+)/,
    /下载次数\s*[:：]?\s*([0-9,，]+)/,
    /下载数\s*[:：]?\s*([0-9,，]+)/,
    /([0-9,，]+)\s*次下载/,
    /已下载\s*([0-9,，]+)\s*次/,
    /下载\s*([0-9,，]+)\s*次/,
    /([0-9,，]+)\s*人?下载/
  ];
  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (match) return parseInt(match[1].replace(/[,，]/g, ''), 10);
  }
  return null;
}

function parseDownloadCountFromOverlay(overlay) {
  if (!overlay) return null;

  const recordEl = overlay.querySelector('.download-record');
  if (recordEl) {
    const parsed = parseDownloadCount(recordEl.innerText || recordEl.textContent || '');
    if (parsed !== null) return parsed;
  }

  const downloadInfoEl = overlay.querySelector('.download-info');
  if (downloadInfoEl) {
    const parsed = parseDownloadCount(downloadInfoEl.innerText || downloadInfoEl.textContent || '');
    if (parsed !== null) return parsed;
  }

  return parseDownloadCount(overlay.innerText || overlay.textContent || '');
}

function getOverlayTextSample(overlay) {
  return (overlay?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 260);
}

function findDetailOverlay(itemName) {
  const overlays = Array.from(document.querySelectorAll('.cdk-overlay-pane, .dialog-container, .detail-layer, .content'));
  const visibleOverlays = overlays.filter(o => {
    const s = window.getComputedStyle(o);
    return s.display !== 'none' && s.opacity !== '0' && s.visibility !== 'hidden' && o.offsetHeight > 0;
  });

  const detailOverlays = visibleOverlays.filter(o => {
    const text = o.innerText || '';
    return text.includes('文件详情')
      || text.includes('音频详情')
      || text.includes('下载次数')
      || text.includes('下载记录')
      || o.querySelector?.('.download-record, .download-info');
  });

  const candidates = detailOverlays.length > 0 ? detailOverlays : visibleOverlays;
  return candidates.find(o => (o.innerText || '').includes(itemName.substring(0, 10)))
    || candidates.find(o => overlayMatchesFile(o, itemName))
    || candidates[0];
}

function clickLikeUser(element) {
  if (!element) return;
  const rect = element.getBoundingClientRect();
  const clientX = rect.left + Math.min(rect.width / 2, 40);
  const clientY = rect.top + Math.min(rect.height / 2, 20);
  ['mousedown', 'mouseup', 'click'].forEach(type => {
    element.dispatchEvent(new MouseEvent(type, {
      view: window,
      bubbles: true,
      cancelable: true,
      clientX,
      clientY
    }));
  });
}

async function openDetailFromItem(item, labelEl) {
  item.scrollIntoView({ behavior: 'smooth', block: 'center' });
  window.scrollBy(0, -100);
  await sleep(400);
  clickLikeUser(labelEl || item);
  await sleep(250);
  clickLikeUser(item);
}

function describeElement(element, container) {
  if (!element) return null;
  return {
    tag: element.tagName || '',
    className: String(element.className || ''),
    text: (element.innerText || element.textContent || '').trim().substring(0, 120),
    href: element.href || element.getAttribute?.('href') || '',
    role: element.getAttribute?.('role') || '',
    containerText: (container?.innerText || '').trim().substring(0, 180)
  };
}

async function clickFileAndWaitForDownload(fileName) {
  internalLog(`[1. 预备阶段] ${fileName}`);
  await closeOverlayAndWait();
  await sleep(300);

  const match = findFileItemByName(fileName);
  if (!match) {
    internalLog("错误：未在当前文件列表中找到目标", fileName);
    return { success: false, error: 'NOT_FOUND_IN_FILE_LIST' };
  }

  const triggerClick = () => {
    internalLog(`[2. 执行点击] ${match.rawName}`);
    match.item.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.scrollBy(0, -100);
    setTimeout(() => {
      const clickable = match.item.querySelector('.file-name') || match.item;
      clickable.click();
    }, 400);
  };

  triggerClick();
  const startedAt = Date.now();
  let retry = 0;

  while (Date.now() - startedAt < 30000) {
    await sleep(500);
    const btn = getVisibleDownloadButton();

    if (btn) {
      const container = btn.closest('.cdk-overlay-pane, .dialog-container, .modal-content, .detail-layer') || btn.parentElement?.parentElement?.parentElement;
      const matched = overlayMatchesFile(container, fileName);
      if (matched) {
        internalLog("[3. 结果确认] 弹层文件名匹配，点击下载", {
          expected: fileName,
          actualText: (container?.innerText || '').substring(0, 120)
        });
        btn.click();
        return { success: true, clickedDownload: describeElement(btn, container) };
      }

      internalLog("[3. 结果拒绝] 弹层文件名不匹配，关闭后重试", {
        expected: fileName,
        actualText: (container?.innerText || '').substring(0, 120)
      });
      await closeOverlayAndWait();
      triggerClick();
      retry++;
      continue;
    }

    if (retry === 8 || retry === 18) {
      internalLog("详情层未弹出，执行补点...");
      triggerClick();
    }
    retry++;
  }

  internalLog("严重错误：等待下载按钮最终超时", fileName);
  await closeOverlayAndWait();
  return { success: false, error: 'TIMEOUT_ON_PAGE' };
}

let isDeepScanStopped = false;

// 3. 消息监听
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'STOP_DEEP_SCAN') {
    isDeepScanStopped = true;
    sendResponse({ success: true });
    return true;
  }
  if (message.type === 'SCAN_FILES') {
    // ... 原有扫描逻辑保持不变 ...
    const items = document.querySelectorAll('.file-gallery-container .item, .file-gallery-container-box .item');
    const newFiles = Array.from(items).map(item => {
      const name = item.querySelector('.file-name')?.innerText.trim();
      let uploadTime = '未知';
      let parent = item.parentElement;
      for (let i = 0; i < 10; i++) { if (!parent) break; const dateEl = parent.querySelector('.date'); if (dateEl) { uploadTime = dateEl.innerText.trim(); break; } parent = parent.parentElement; }
      return name ? { name, uploadTime, downloadCount: 0, status: 'pending' } : null;
    }).filter(f => f);
    chrome.runtime.sendMessage({ type: 'MERGE_SCANNED_ITEMS',
      payload: { kind: 'pdf', groupId: currentContentGroup(), items: newFiles } }, response => {
      void chrome.runtime.lastError;
      sendResponse(response || { count: 0 });
    });
    return true;
  }

  if (message.type === 'SCAN_AUDIO') {
    const items = getAudioListItems();
    const newAudio = Array.from(items).map(item => {
      const name = getAudioNameFromItem(item);
      const uploadTime = getAudioTimeFromItem(item);
      return name ? { name, uploadTime, downloadCount: 0, status: 'pending' } : null;
    }).filter(Boolean);

    chrome.runtime.sendMessage({ type: 'MERGE_SCANNED_ITEMS',
      payload: { kind: 'audio', groupId: currentContentGroup(), items: newAudio } }, response => {
      void chrome.runtime.lastError;
      sendResponse(response || { count: 0, found: 0 });
    });
    return true;
  }

  if (message.type === 'TRIGGER_CLICK') {
    (async () => {
      try {
        const result = await clickFileAndWaitForDownload(message.payload.fileName);
        sendResponse(result);
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  if (message.type === 'CLOSE_DOWNLOAD_OVERLAY') {
    (async () => {
      await closeOverlayAfterDownload();
      sendResponse({ success: true });
    })();
    return true;
  }

  if (message.type === 'BATCH_DOWNLOAD_COMPLETE') {
    window.alert(message.payload?.message || '批量下载任务已完成。');
    sendResponse({ success: true });
    return true;
  }

  // 音频逻辑保持一致性
  if (message.type === 'TRIGGER_AUDIO_CLICK') {
    (async () => {
      try {
        const { fileName } = message.payload;
        await ensureCleanSlate();
        const targetMatch = findAudioItemByName(fileName);
        if (!targetMatch) {
          const seen = getAudioListItems().slice(0, 8).map(item => getAudioNameFromItem(item));
          await appendOperationLog(`音频下载未找到页面条目: ${fileName}`, { seen });
          sendResponse({ success: false, error: 'NOT_FOUND' });
          return;
        }
        const targetItem = targetMatch.item;
        
        const clickAudio = () => { targetItem.scrollIntoView({ behavior: 'smooth', block: 'center' }); window.scrollBy(0, -100); setTimeout(() => targetItem.click(), 400); };
        clickAudio();

        let retry = 0;
        const checkInterval = setInterval(async () => {
          const btns = document.querySelectorAll('.btn.download, .download, .download-info button');
          const btn = Array.from(btns).find(b => { const s = window.getComputedStyle(b); return s.display !== 'none' && s.opacity !== '0' && b.offsetWidth > 0; });
          if (btn) {
            const container = btn.closest('.cdk-overlay-pane, .dialog-container, .modal-content, .detail-layer') || btn.parentElement?.parentElement;
            if ((container?.innerText || '').includes(fileName.substring(0, 10))) {
              clearInterval(checkInterval);
              btn.click();
              sendResponse({ success: true });
              return;
            }
          }
          if (retry === 8) clickAudio();
          if (retry++ > 25) { clearInterval(checkInterval); sendResponse({ success: false, error: 'TIMEOUT' }); }
        }, 500);
      } catch (err) { sendResponse({ success: false, error: err.message }); }
    })();
    return true;
  }

  // 深度扫描获取下载量 (文件)
  if (message.type === 'DEEP_SCAN') {
    (async () => {
      try {
        isDeepScanStopped = false;
        internalLog("开始深度扫描文件下载量...");
        const filterNames = new Set(Array.isArray(message.payload?.filterNames) ? message.payload.filterNames : []);
        const items = getFileListItems().filter(item => filterNames.has(item.querySelector('.file-name')?.innerText.trim()));
        await appendOperationLog(`文件下载量获取开始，发现 ${items.length} 个页面条目`);
        let count = 0;
        let failed = 0;
        for (const item of items) {
          if (isDeepScanStopped) { internalLog("深度扫描已手动停止"); break; }
          
          const nameEl = item.querySelector('.file-name');
          if (!nameEl) continue;
          const fileName = nameEl.innerText.trim();
          
          await closeOverlayAndWait();
          await openDetailFromItem(item, nameEl);
          
          let downloadCount = null;
          let overlaySample = '';
          const startedAt = Date.now();
          while (Date.now() - startedAt < 5000) {
            if (isDeepScanStopped) break;
            const overlay = findDetailOverlay(fileName);
            if (overlay) {
              overlaySample = getOverlayTextSample(overlay);
              const parsed = parseDownloadCountFromOverlay(overlay);
              if (parsed !== null) { downloadCount = parsed; break; }
            }
            await sleep(300);
          }
          
          if (downloadCount !== null) {
            const writeResults = await writeDownloadCount('pendingFiles', fileName, downloadCount, 'foreign-research');
            if (writeResults.length > 0) {
              count++;
              await appendOperationLog(`文件下载量写回成功: ${fileName}`, {
                captured: downloadCount,
                writes: writeResults
              });
            } else {
              failed++;
              await appendOperationLog(`文件下载量解析成功但未匹配到列表项: ${fileName}`, {
                captured: downloadCount
              });
            }
          } else {
            failed++;
            await appendOperationLog(`文件下载量未解析: ${fileName}`, { overlaySample });
          }
          await closeOverlayAfterDownload();
        }
        internalLog(`深度扫描完成，更新了 ${count} 个文件的下载量`);
        await appendOperationLog(`文件下载量获取完成，更新 ${count} 条，失败 ${failed} 条`);
        window.alert(`文件下载量获取完成：更新 ${count} 条，失败 ${failed} 条。`);
        sendResponse({ success: true, count, failed });
      } catch (err) {
        internalLog("深度扫描发生异常:", err);
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }

  // 深度扫描获取下载量 (音频)
  if (message.type === 'DEEP_SCAN_AUDIO') {
    (async () => {
      try {
        isDeepScanStopped = false;
        internalLog("开始深度扫描音频下载量...");
        const filterNames = new Set(Array.isArray(message.payload?.filterNames) ? message.payload.filterNames : []);
        const items = getAudioListItems().filter(item => filterNames.has(getAudioNameFromItem(item)));
        await appendOperationLog(`音频下载量获取开始，发现 ${items.length} 个页面条目`);
        let count = 0;
        let failed = 0;
        for (const item of items) {
          if (isDeepScanStopped) { internalLog("音频深度扫描已停止"); break; }
          
          const audioName = getAudioNameFromItem(item);
          if (!audioName) continue;
          const nameEl = item.querySelector('.name, .file-name, .title, .content-title') || item;
          
          await closeOverlayAndWait();
          await openDetailFromItem(item, nameEl);
          
          let downloadCount = null;
          let overlaySample = '';
          const startedAt = Date.now();
          while (Date.now() - startedAt < 5000) {
            if (isDeepScanStopped) break;
            const overlay = findDetailOverlay(audioName);
            if (overlay) {
              overlaySample = getOverlayTextSample(overlay);
              const parsed = parseDownloadCountFromOverlay(overlay);
              if (parsed !== null) { downloadCount = parsed; break; }
            }
            await sleep(300);
          }
          
          if (downloadCount !== null) {
            const writeResults = await writeDownloadCount('pendingAudio', audioName, downloadCount, 'research-memo');
            if (writeResults.length > 0) {
              count++;
              await appendOperationLog(`音频下载量写回成功: ${audioName}`, {
                captured: downloadCount,
                writes: writeResults
              });
            } else {
              failed++;
              await appendOperationLog(`音频下载量解析成功但未匹配到列表项: ${audioName}`, {
                captured: downloadCount
              });
            }
          } else {
            failed++;
            await appendOperationLog(`音频下载量未解析: ${audioName}`, { overlaySample });
          }
          await closeOverlayAfterDownload();
        }
        internalLog(`音频深度扫描完成，更新了 ${count} 个音频的下载量`);
        await appendOperationLog(`音频下载量获取完成，更新 ${count} 条，失败 ${failed} 条`);
        window.alert(`音频下载量获取完成：更新 ${count} 条，失败 ${failed} 条。`);
        sendResponse({ success: true, count, failed });
      } catch (err) {
        internalLog("音频深度扫描异常:", err);
        sendResponse({ success: false, error: err.message });
      }
    })();
    return true;
  }
});
