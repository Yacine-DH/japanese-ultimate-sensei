// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { EpisodeCreated, JimakuEntry, JimakuFile } from '../src/api/client';
import { createJimakuPanel } from '../src/popup/jimaku-panel';
import { mountUploadPanel } from '../src/popup/upload-panel';

function makeEpisode(overrides: Partial<EpisodeCreated> = {}): EpisodeCreated {
  return {
    id: 42,
    anime_id: 7,
    anime_title: 'Frieren',
    number: 3,
    title: 'Killing Magic',
    source: 'upload',
    source_filename: 'frieren-03.srt',
    line_count: 120,
    sub_offset_ms: 0,
    sync_points: [],
    created_at: '2026-12-23T00:00:00Z',
    understanding: {
      total_tokens: 500,
      known_tokens: 450,
      token_pct: 90,
      total_words: 200,
      known_words: 180,
      word_pct: 90,
    },
    ...overrides,
  } as EpisodeCreated;
}

describe('popup and options external stylesheets', () => {
  it('links external style.css instead of inline <style> blocks', () => {
    const popupHtml = readFileSync(resolve(__dirname, '../entrypoints/popup/index.html'), 'utf-8');
    const optionsHtml = readFileSync(
      resolve(__dirname, '../entrypoints/options/index.html'),
      'utf-8',
    );
    expect(popupHtml).toContain('<link rel="stylesheet" href="./style.css" />');
    expect(popupHtml).not.toContain('<style>');
    expect(optionsHtml).toContain('<link rel="stylesheet" href="./style.css" />');
    expect(optionsHtml).not.toContain('<style>');
  });
});

describe('mountUploadPanel', () => {
  function setupUploadDom() {
    document.body.innerHTML = `
      <form id="upload-form">
        <input id="upload-anime" />
        <input id="upload-ep-num" />
        <input id="upload-file" type="file" />
        <div id="upload-status"></div>
      </form>
    `;
    return {
      form: document.getElementById('upload-form') as HTMLFormElement,
      animeInput: document.getElementById('upload-anime') as HTMLInputElement,
      epNumInput: document.getElementById('upload-ep-num') as HTMLInputElement,
      fileInput: document.getElementById('upload-file') as HTMLInputElement,
      statusEl: document.getElementById('upload-status') as HTMLDivElement,
    };
  }

  it('validates missing file and invalid episode number before uploading', async () => {
    const els = setupUploadDom();
    const uploadSubtitle = vi.fn();
    const onEpisodeUploaded = vi.fn();
    const panel = mountUploadPanel(els, { uploadSubtitle, onEpisodeUploaded });

    els.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(els.statusEl.textContent).toBe('Please select a subtitle file.');
    expect(uploadSubtitle).not.toHaveBeenCalled();

    const file = new File(['hello'], 'ep3.ass', { type: 'text/plain' });
    Object.defineProperty(els.fileInput, 'files', { value: [file], configurable: true });
    els.epNumInput.value = '-2';
    els.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await Promise.resolve();
    expect(els.statusEl.textContent).toBe('Episode number must be a valid non-negative number.');
    expect(uploadSubtitle).not.toHaveBeenCalled();

    panel.dispose();
  });

  it('encodes subtitle bytes, uploads, notifies caller, and handles API errors', async () => {
    const els = setupUploadDom();
    const ep = makeEpisode();
    const uploadSubtitle = vi.fn().mockResolvedValueOnce({ ok: true, status: 200, data: ep });
    const onEpisodeUploaded = vi.fn();
    const panel = mountUploadPanel(els, { uploadSubtitle, onEpisodeUploaded });

    const file = new File(['あい'], 'frieren-03.srt', { type: 'text/plain' });
    Object.defineProperty(els.fileInput, 'files', { value: [file], configurable: true });
    els.animeInput.value = '  Frieren  ';
    els.epNumInput.value = '3';

    els.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      expect(onEpisodeUploaded).toHaveBeenCalledWith(ep);
    });

    const expectedBase64 = btoa(
      String.fromCharCode(...new Uint8Array(await file.arrayBuffer())),
    );
    expect(uploadSubtitle).toHaveBeenCalledWith({
      filename: 'frieren-03.srt',
      contentBase64: expectedBase64,
      animeTitle: 'Frieren',
      episodeNumber: 3,
    });
    expect(els.statusEl.textContent).toBe('Uploaded (120 lines, 90% known)');

    uploadSubtitle.mockResolvedValueOnce({ ok: false, status: 500, error: 'Parser failed' });
    els.animeInput.value = 'Frieren';
    els.form.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      expect(els.statusEl.textContent).toBe('Error: Parser failed');
    });

    panel.dispose();
  });
});

describe('createJimakuPanel', () => {
  function setupJimakuDom() {
    document.body.innerHTML = `
      <details id="jimaku-details">
        <form id="jimaku-search-form">
          <input id="jimaku-query" />
        </form>
        <div id="jimaku-entries"></div>
        <div id="jimaku-files-section" style="display:none">
          <input id="jimaku-ep-num" />
          <button id="jimaku-refetch-files-btn" type="button">Reload</button>
          <div id="jimaku-files"></div>
          <button id="jimaku-import-btn" type="button" disabled>Import</button>
        </div>
        <div id="jimaku-status"></div>
      </details>
    `;
    return {
      details: document.getElementById('jimaku-details') as HTMLDetailsElement,
      searchForm: document.getElementById('jimaku-search-form') as HTMLFormElement,
      queryInput: document.getElementById('jimaku-query') as HTMLInputElement,
      entriesEl: document.getElementById('jimaku-entries') as HTMLDivElement,
      filesSection: document.getElementById('jimaku-files-section') as HTMLDivElement,
      epNumInput: document.getElementById('jimaku-ep-num') as HTMLInputElement,
      refetchFilesBtn: document.getElementById('jimaku-refetch-files-btn') as HTMLButtonElement,
      filesEl: document.getElementById('jimaku-files') as HTMLDivElement,
      importBtn: document.getElementById('jimaku-import-btn') as HTMLButtonElement,
      statusEl: document.getElementById('jimaku-status') as HTMLDivElement,
    };
  }

  it('searches entries, picks files, imports on success, and falls back on 422', async () => {
    const els = setupJimakuDom();
    const entry: JimakuEntry = {
      id: 101,
      name: 'Sousou no Frieren',
      english_name: 'Frieren',
      japanese_name: '葬送のフリーレン',
      anilist_id: 154587,
    } as JimakuEntry;
    const files: JimakuFile[] = [
      {
        name: 'frieren-03-web.ass',
        size: 2048,
        format: 'ass',
        supported: true,
        recommended: true,
        web_source: true,
        dual_language: false,
        multi_episode: false,
      },
      {
        name: 'frieren-03-alt.srt',
        size: 1024,
        format: 'srt',
        supported: true,
        recommended: false,
        web_source: false,
        dual_language: false,
        multi_episode: false,
      },
      {
        name: 'frieren-03.sup',
        size: 4096,
        format: 'sup',
        supported: false,
        recommended: false,
        web_source: false,
        dual_language: false,
        multi_episode: false,
      },
    ] as JimakuFile[];

    const ep = makeEpisode();
    const searchJimaku = vi.fn().mockResolvedValue({ ok: true, status: 200, data: [entry] });
    const listJimakuFiles = vi.fn().mockResolvedValue({ ok: true, status: 200, data: files });
    const importFromJimaku = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 422, error: 'Unsupported encoding' })
      .mockResolvedValueOnce({ ok: true, status: 200, data: ep });
    const onEpisodeImported = vi.fn();

    const panel = createJimakuPanel(els, {
      searchJimaku,
      listJimakuFiles,
      importFromJimaku,
      getAllEpisodes: () => [],
      getGuessedEpisodeNumber: () => 3,
      onEpisodeImported,
    });
    panel.mount();

    panel.seedQueryAndEpisode('Frieren', 3);
    panel.seedQueryAndEpisode('Other', 9);
    expect(els.queryInput.value).toBe('Frieren');
    expect(els.epNumInput.value).toBe('3');

    panel.openManualSearch();
    expect(els.details.open).toBe(true);

    els.searchForm.dispatchEvent(new Event('submit', { cancelable: true }));
    await vi.waitFor(() => {
      expect(els.entriesEl.children.length).toBe(1);
    });

    (els.entriesEl.children[0] as HTMLButtonElement).click();
    await vi.waitFor(() => {
      expect(els.filesEl.children.length).toBe(3);
    });
    expect(els.importBtn.disabled).toBe(false);
    expect((els.filesEl.children[2] as HTMLButtonElement).disabled).toBe(true);
    expect(els.filesEl.children[0]!.classList.contains('active')).toBe(true);

    // First import fails with 422 -> selects next importable file automatically
    els.importBtn.click();
    await vi.waitFor(() => {
      expect(els.filesEl.children[1]!.classList.contains('active')).toBe(true);
    });
    expect(els.importBtn.disabled).toBe(false);

    // Second import succeeds with fallback file
    els.importBtn.click();
    await vi.waitFor(() => {
      expect(onEpisodeImported).toHaveBeenCalledWith(ep);
    });
    expect(importFromJimaku).toHaveBeenLastCalledWith({
      entry_id: 101,
      file_name: 'frieren-03-alt.srt',
      episode_number: 3,
    });
    expect(els.details.open).toBe(false);

    panel.dispose();
  });
});
