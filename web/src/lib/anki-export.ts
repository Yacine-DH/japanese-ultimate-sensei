import { apiClient } from '../api/client';

export function downloadBlobFile(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  try {
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
  } finally {
    anchor.remove();
    URL.revokeObjectURL(url);
  }
}

export async function exportAndDownloadAnkiDeck(params: {
  deck?: string;
  since?: string;
}): Promise<{ filename: string }> {
  const { blob, filename } = await apiClient.downloadAnkiApkg(params);
  downloadBlobFile(blob, filename);
  return { filename };
}
