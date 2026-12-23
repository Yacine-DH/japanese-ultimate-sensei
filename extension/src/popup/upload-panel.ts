import type { ApiCallResponse, EpisodeCreated } from '../api/client';

export interface UploadPanelElements {
  form: HTMLFormElement;
  animeInput: HTMLInputElement;
  epNumInput: HTMLInputElement;
  fileInput: HTMLInputElement;
  statusEl: HTMLElement;
}

export interface UploadPanelDeps {
  uploadSubtitle: (payload: {
    filename: string;
    contentBase64: string;
    animeTitle: string;
    episodeNumber: number | null;
  }) => Promise<ApiCallResponse<EpisodeCreated>>;
  onEpisodeUploaded: (episode: EpisodeCreated) => Promise<void> | void;
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export function mountUploadPanel(
  elements: UploadPanelElements,
  deps: UploadPanelDeps,
): { dispose: () => void } {
  const handleSubmit = async (event: Event): Promise<void> => {
    event.preventDefault();
    const file = elements.fileInput.files?.[0];
    if (!file) {
      elements.statusEl.textContent = 'Please select a subtitle file.';
      return;
    }

    const rawEp = elements.epNumInput.value.trim();
    const episodeNumber = rawEp ? Number(rawEp) : null;
    if (episodeNumber !== null && (!Number.isFinite(episodeNumber) || episodeNumber < 0)) {
      elements.statusEl.textContent = 'Episode number must be a valid non-negative number.';
      return;
    }

    elements.statusEl.textContent = 'Uploading & tokenizing...';
    const buf = await file.arrayBuffer();
    const contentBase64 = encodeBytesToBase64(new Uint8Array(buf));

    const res = await deps.uploadSubtitle({
      filename: file.name,
      contentBase64,
      animeTitle: elements.animeInput.value.trim(),
      episodeNumber,
    });

    if (res.ok && res.data) {
      elements.statusEl.textContent = `Uploaded (${res.data.line_count} lines, ${res.data.understanding.token_pct}% known)`;
      await deps.onEpisodeUploaded(res.data);
      elements.form.reset();
    } else {
      elements.statusEl.textContent = `Error: ${res.error ?? 'Upload failed'}`;
    }
  };

  elements.form.addEventListener('submit', handleSubmit);
  return {
    dispose: () => {
      elements.form.removeEventListener('submit', handleSubmit);
    },
  };
}
