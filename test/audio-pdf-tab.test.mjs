import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { matchesResearchPdfVariant } from '../src/utils/topic-tags.mjs';

const html = await readFile(new URL('../src/popup/index.html', import.meta.url), 'utf8');
const panelStart = html.indexOf('<div id="tab-audio-pdf"');
const panelEnd = html.indexOf('<div id="tab-doubao"', panelStart);
const panel = html.slice(panelStart, panelEnd);

test('adds a research memo PDF tab with its own list and download controls', () => {
  assert.match(html, /data-tab="audio-pdf">音频PDF热度/);
  for (const id of [
    'audio-pdf-download-limit', 'audio-pdf-min-count', 'audio-pdf-sort', 'audio-pdf-variant',
    'audio-pdf-upload-start-time', 'audio-pdf-upload-end-time',
    'btn-batch-audio-pdf', 'btn-stop-audio-pdf', 'btn-retry-failed-audio-pdf',
    'btn-sync-audio-pdf-history', 'btn-export-audio-pdf', 'btn-export-audio-pdf-json',
    'btn-push-audio-pdf', 'btn-clear-audio-pdf', 'audio-pdf-push-status', 'audio-pdf-list'
  ]) {
    assert.ok(panel.includes(`id="${id}"`), `missing ${id}`);
  }
});

test('separates original and summary PDFs without excluding either from all', () => {
  const original = { name: '报告_原文.pdf' };
  const summary = { name: '报告_纪要.pdf' };
  assert.equal(matchesResearchPdfVariant(original, 'original'), true);
  assert.equal(matchesResearchPdfVariant(summary, 'original'), false);
  assert.equal(matchesResearchPdfVariant(summary, 'summary'), true);
  assert.equal(matchesResearchPdfVariant(original, 'all'), true);
});

test('omits search navigation, cutoff, response import and count scraping from the new tab', () => {
  for (const id of [
    'audio-download-until', 'btn-go-audio', 'btn-import-audio-response', 'btn-deep-scan-audio'
  ]) {
    assert.equal(panel.includes(`id="${id}"`), false, `unexpected ${id}`);
  }
});

test('adds push-to-analysis buttons and status bars to file and audio tabs', () => {
  for (const id of [
    'btn-push-file-list', 'file-push-status', 'file-push-text', 'file-push-link',
    'btn-push-audio', 'audio-push-status', 'audio-push-text', 'audio-push-link'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing ${id}`);
  }
});
