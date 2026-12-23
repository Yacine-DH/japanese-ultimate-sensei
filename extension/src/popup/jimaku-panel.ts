import type {
  ApiCallResponse,
  EpisodeCreated,
  EpisodeOut,
  JimakuEntry,
  JimakuFile,
} from '../api/client';
import {
  describeJimakuFileWarning,
  findNextImportableFile,
  formatJimakuError,
  formatJimakuFileSize,
  isJimakuFileDimmed,
  pickDefaultJimakuFile,
  suggestNextEpisodeNumber,
} from '../lib/jimaku';

export interface JimakuPanelElements {
  details: HTMLDetailsElement;
  searchForm: HTMLFormElement;
  queryInput: HTMLInputElement;
  entriesEl: HTMLDivElement;
  filesSection: HTMLDivElement;
  epNumInput: HTMLInputElement;
  refetchFilesBtn: HTMLButtonElement;
  filesEl: HTMLDivElement;
  importBtn: HTMLButtonElement;
  statusEl: HTMLDivElement;
}

export interface JimakuPanelDeps {
  searchJimaku: (query: string) => Promise<ApiCallResponse<JimakuEntry[]>>;
  listJimakuFiles: (
    entryId: number,
    episodeNumber: number | null,
  ) => Promise<ApiCallResponse<JimakuFile[]>>;
  importFromJimaku: (payload: {
    entry_id: number;
    file_name: string;
    episode_number: number | null;
  }) => Promise<ApiCallResponse<EpisodeCreated>>;
  getAllEpisodes: () => EpisodeOut[];
  getGuessedEpisodeNumber: () => number | null;
  onEpisodeImported: (episode: EpisodeCreated) => Promise<void> | void;
}

export interface JimakuPanelController {
  mount: () => void;
  dispose: () => void;
  openManualSearch: (statusMessage?: string) => void;
  seedQueryAndEpisode: (titleQuery: string | null, episodeNumber: number | null) => void;
  close: () => void;
}

export function createJimakuPanel(
  elements: JimakuPanelElements,
  deps: JimakuPanelDeps,
): JimakuPanelController {
  let selectedEntry: JimakuEntry | null = null;
  let files: JimakuFile[] = [];
  let selectedFileName = '';

  function renderFiles(): void {
    elements.filesEl.innerHTML = '';
    elements.importBtn.disabled = !selectedFileName;

    for (const file of files) {
      const warning = describeJimakuFileWarning(file);
      const btn = document.createElement('button');
      btn.type = 'button';
      const classes = ['jimaku-item'];
      if (!file.supported) {
        classes.push('disabled');
        btn.disabled = true;
      } else if (isJimakuFileDimmed(file)) {
        classes.push('dimmed');
      }
      if (selectedFileName === file.name) {
        classes.push('active');
      }
      btn.className = classes.join(' ');
      if (warning) {
        btn.title = warning;
      }

      const nameEl = document.createElement('div');
      nameEl.textContent = file.name;
      nameEl.style.wordBreak = 'break-all';
      btn.appendChild(nameEl);

      const tags = document.createElement('div');
      tags.className = 'jimaku-tags';
      if (file.recommended) {
        const t = document.createElement('span');
        t.className = 'tag rec';
        t.textContent = 'Recommended';
        tags.appendChild(t);
      }
      if (file.web_source) {
        const t = document.createElement('span');
        t.className = 'tag web';
        t.textContent = 'Web';
        tags.appendChild(t);
      }
      if (file.dual_language) {
        const t = document.createElement('span');
        t.className = 'tag warn';
        t.textContent = 'JP+EN';
        t.title = 'Contains non-Japanese lines';
        tags.appendChild(t);
      }
      const fmt = document.createElement('span');
      fmt.className = 'tag';
      fmt.textContent = `${file.format.toUpperCase()} · ${formatJimakuFileSize(file.size)}`;
      tags.appendChild(fmt);
      if (!file.supported) {
        const w = document.createElement('span');
        w.className = 'tag warn';
        w.textContent = 'Unsupported';
        tags.appendChild(w);
      } else if (file.multi_episode) {
        const w = document.createElement('span');
        w.className = 'tag warn';
        w.textContent = 'Multi-ep';
        tags.appendChild(w);
      }
      btn.appendChild(tags);

      btn.addEventListener('click', () => {
        if (!file.supported) return;
        selectedFileName = file.name;
        renderFiles();
      });
      elements.filesEl.appendChild(btn);
    }
  }

  async function fetchFilesForSelected(): Promise<void> {
    if (!selectedEntry) return;
    const epVal = elements.epNumInput.value.trim() ? Number(elements.epNumInput.value) : null;
    elements.statusEl.textContent = 'Loading subtitle files...';
    elements.filesEl.innerHTML = '';
    elements.importBtn.disabled = true;

    const res = await deps.listJimakuFiles(
      selectedEntry.id,
      epVal !== null && Number.isFinite(epVal) ? epVal : null,
    );
    if (!res.ok || !res.data) {
      elements.statusEl.textContent = formatJimakuError(res.status, res.error);
      return;
    }

    files = res.data;
    const def = pickDefaultJimakuFile(files);
    selectedFileName = def?.name ?? '';
    renderFiles();
    elements.statusEl.textContent =
      files.length > 0
        ? `${files.length} file(s) found.`
        : 'No files for this episode number (clear Ep # to see all).';
  }

  const handleSearchSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const q = elements.queryInput.value.trim();
    if (!q) return;
    elements.statusEl.textContent = 'Searching jimaku.cc...';
    elements.entriesEl.innerHTML = '';
    elements.filesSection.style.display = 'none';
    selectedEntry = null;
    files = [];
    selectedFileName = '';

    const res = await deps.searchJimaku(q);
    if (!res.ok || !res.data) {
      elements.statusEl.textContent = formatJimakuError(res.status, res.error);
      return;
    }
    if (res.data.length === 0) {
      elements.statusEl.textContent = 'No matching anime found on jimaku.cc.';
      return;
    }

    elements.statusEl.textContent = `Found ${res.data.length} anime — pick one:`;
    for (const entry of res.data) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'jimaku-item';

      const title = document.createElement('div');
      title.style.fontWeight = '600';
      title.textContent = entry.english_name || entry.name;
      btn.appendChild(title);

      const subText = [entry.japanese_name, entry.english_name ? entry.name : null]
        .filter(Boolean)
        .join(' · ');
      if (subText) {
        const sub = document.createElement('div');
        sub.className = 'jimaku-sub';
        sub.textContent = subText;
        btn.appendChild(sub);
      }

      btn.addEventListener('click', () => {
        selectedEntry = entry;
        for (const child of Array.from(elements.entriesEl.children)) {
          child.classList.remove('active');
        }
        btn.classList.add('active');
        elements.filesSection.style.display = 'block';
        const epNum =
          deps.getGuessedEpisodeNumber() ?? suggestNextEpisodeNumber(entry, deps.getAllEpisodes());
        elements.epNumInput.value = String(epNum);
        void fetchFilesForSelected();
      });
      elements.entriesEl.appendChild(btn);
    }
  };

  const handleRefetch = (): void => {
    void fetchFilesForSelected();
  };

  const handleImport = async (): Promise<void> => {
    if (!selectedEntry || !selectedFileName) return;
    elements.importBtn.disabled = true;
    elements.statusEl.textContent = 'Downloading & tokenizing...';
    const epVal = elements.epNumInput.value.trim() ? Number(elements.epNumInput.value) : null;

    try {
      const res = await deps.importFromJimaku({
        entry_id: selectedEntry.id,
        file_name: selectedFileName,
        episode_number: epVal !== null && Number.isFinite(epVal) ? epVal : null,
      });

      if (res.ok && res.data) {
        elements.statusEl.textContent = `Imported & attached (${res.data.line_count} lines, ${res.data.understanding.token_pct}% known).`;
        await deps.onEpisodeImported(res.data);
        elements.details.open = false;
      } else {
        elements.statusEl.textContent = formatJimakuError(res.status, res.error);
        if (res.status === 422) {
          const next = findNextImportableFile(files, selectedFileName);
          if (next) {
            selectedFileName = next.name;
            renderFiles();
          }
        }
      }
    } catch (err) {
      elements.statusEl.textContent = `Error: ${err instanceof Error ? err.message : 'Import failed'}`;
    } finally {
      elements.importBtn.disabled = !selectedFileName;
    }
  };

  return {
    mount: () => {
      elements.searchForm.addEventListener('submit', handleSearchSubmit);
      elements.refetchFilesBtn.addEventListener('click', handleRefetch);
      elements.importBtn.addEventListener('click', handleImport);
    },
    dispose: () => {
      elements.searchForm.removeEventListener('submit', handleSearchSubmit);
      elements.refetchFilesBtn.removeEventListener('click', handleRefetch);
      elements.importBtn.removeEventListener('click', handleImport);
    },
    openManualSearch: (statusMessage?: string) => {
      elements.details.open = true;
      if (statusMessage) {
        elements.statusEl.textContent = statusMessage;
      }
      elements.queryInput.focus();
    },
    seedQueryAndEpisode: (titleQuery: string | null, episodeNumber: number | null) => {
      if (!elements.queryInput.value && titleQuery) {
        elements.queryInput.value = titleQuery;
      }
      if (!elements.epNumInput.value && episodeNumber !== null) {
        elements.epNumInput.value = String(episodeNumber);
      }
    },
    close: () => {
      elements.details.open = false;
    },
  };
}
