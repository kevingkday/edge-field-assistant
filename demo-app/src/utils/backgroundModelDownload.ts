import type { ModelConfig, ModelDownloadProgress } from '@edge-field-assistant/core';

export const BG_FETCH_PREFIX = 'twinrover-model::';

interface BackgroundFetchRegistrationLike extends EventTarget {
  readonly id: string;
  readonly downloaded: number;
  readonly downloadTotal: number;
  readonly result: '' | 'success' | 'failure';
  readonly failureReason: string;
  abort(): Promise<boolean>;
}

interface BackgroundFetchManagerLike {
  fetch(
    id: string,
    requests: Array<RequestInfo>,
    options?: {
      title?: string;
      icons?: Array<{ src: string; sizes?: string; type?: string }>;
      downloadTotal?: number;
    }
  ): Promise<BackgroundFetchRegistrationLike>;
  get(id: string): Promise<BackgroundFetchRegistrationLike | undefined>;
}

interface ServiceWorkerRegistrationWithBgFetch extends ServiceWorkerRegistration {
  backgroundFetch?: BackgroundFetchManagerLike;
}

export function supportsBackgroundFetch(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'BackgroundFetchManager' in window
  );
}

function toProgress(reg: BackgroundFetchRegistrationLike): ModelDownloadProgress {
  const receivedBytes = reg.downloaded || 0;
  const totalBytes = reg.downloadTotal || 0;
  const percent =
    totalBytes > 0 ? Math.min(99, Math.round((receivedBytes / totalBytes) * 100)) : 0;
  return { receivedBytes, totalBytes, percent };
}

async function getReadySwRegistration(): Promise<ServiceWorkerRegistrationWithBgFetch | null> {
  if (!supportsBackgroundFetch()) return null;
  try {
    const reg = (await navigator.serviceWorker.ready) as ServiceWorkerRegistrationWithBgFetch;
    return reg.backgroundFetch ? reg : null;
  } catch {
    return null;
  }
}

export async function attachExistingBackgroundDownload(
  filename: string,
  onProgress: (progress: ModelDownloadProgress) => void
): Promise<{ active: boolean; cleanup: () => void }> {
  const swReg = await getReadySwRegistration();
  if (!swReg?.backgroundFetch) {
    return { active: false, cleanup: () => {} };
  }

  try {
    const bgFetch = await swReg.backgroundFetch.get(`${BG_FETCH_PREFIX}${filename}`);
    if (!bgFetch || bgFetch.result === 'failure') {
      return { active: false, cleanup: () => {} };
    }

    onProgress(toProgress(bgFetch));
    const handleProgress = () => onProgress(toProgress(bgFetch));
    bgFetch.addEventListener('progress', handleProgress);

    return {
      active: true,
      cleanup: () => bgFetch.removeEventListener('progress', handleProgress),
    };
  } catch {
    return { active: false, cleanup: () => {} };
  }
}

export async function startBackgroundModelDownload(
  modelConfig: ModelConfig,
  estimatedSizeBytes: number,
  onProgress: (progress: ModelDownloadProgress) => void
): Promise<{ started: boolean; cleanup: () => void }> {
  const swReg = await getReadySwRegistration();
  if (!swReg?.backgroundFetch) {
    return { started: false, cleanup: () => {} };
  }

  const id = `${BG_FETCH_PREFIX}${modelConfig.filename}`;

  try {
    // Re-attach if already in progress
    let bgFetch = await swReg.backgroundFetch.get(id);
    if (bgFetch && bgFetch.result === 'failure') {
      await bgFetch.abort().catch(() => {});
      bgFetch = undefined;
    }

    if (!bgFetch) {
      bgFetch = await swReg.backgroundFetch.fetch(id, [modelConfig.downloadUrl], {
        title: `Downloading TwinRover AI (${modelConfig.filename})`,
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
        downloadTotal: estimatedSizeBytes > 0 ? estimatedSizeBytes : undefined,
      });
    }

    onProgress(toProgress(bgFetch));
    const handleProgress = () => onProgress(toProgress(bgFetch!));
    bgFetch.addEventListener('progress', handleProgress);

    return {
      started: true,
      cleanup: () => bgFetch?.removeEventListener('progress', handleProgress),
    };
  } catch {
    // Background Fetch rejected (e.g. quota, permission, or unsupported CORS redirect) -> caller falls back to streaming fetch
    return { started: false, cleanup: () => {} };
  }
}
