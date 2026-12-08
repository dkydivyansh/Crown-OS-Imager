import type { CrownEdition } from '../data/mockData';

export const MANIFEST_ENDPOINTS = [
  'https://crownos-imager-api.sixthminds.com/manifest.json',
  'https://crownos-imager-api.mrdkydiv.workers.dev/manifest.json',
] as const;

export type ReleaseChannel = 'stable' | 'beta' | 'alpha' | 'testing';

export interface LauncherNotice {
  enabled: boolean;
  level: 'info' | 'warning' | 'maintenance';
  title: string;
  message: string;
  linkUrl: string | null;
  dismissible: boolean;
}

export interface LauncherSettings {
  minAppVersion: string;
  latestAppVersion: string;
  forceUpdate: boolean;
  updateUrl: string;
  recommendedTag: string;
  visibleChannels: ReleaseChannel[];
  autoPublishWebhook: boolean;
  notice: LauncherNotice;
}

export interface ApiReleaseEntry {
  tag: string;
  name: string;
  channel: ReleaseChannel;
  arch: string;
  tags?: string[];
  isLatest?: boolean;
  recommended?: boolean;
  deprecated?: boolean;
  isoUrl: string;
  mirrorUrl?: string;
  sha256?: string;
  gpgFingerprint?: string;
  sizeBytes: number;
  releaseDate: string;
  releaseUrl?: string;
  highlights?: string;
}

export interface ManifestResponse {
  schemaVersion: number;
  updatedAt: string;
  launcher?: LauncherSettings;
  images: ApiReleaseEntry[];
}

export interface LoadedManifest {
  editions: CrownEdition[];
  launcher: LauncherSettings | null;
  updatedAt: string;
}

export function formatSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return 'Unknown size';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${bytes} B`;
}

export function mapReleaseToEdition(
  entry: ApiReleaseEntry,
  recommendedTag?: string
): CrownEdition {
  const sha = (entry.sha256 ?? '').trim().toLowerCase();
  const shaPreview =
    sha.length >= 16 ? `${sha.slice(0, 8)}...${sha.slice(-8)}` : sha || 'Pending';

  const isRecommended = Boolean(
    recommendedTag ? entry.tag === recommendedTag : entry.recommended
  );

  return {
    id: entry.tag,
    name: entry.name || `CrownOS ${entry.tag}`,
    tagline: entry.highlights?.trim() || 'Crown OS bootable installation image.',
    version: entry.tag,
    arch: entry.arch || 'x86_64',
    format: 'Hybrid ISO (UEFI / BIOS)',
    sizeBytes: Number(entry.sizeBytes) || 0,
    sizeLabel: formatSizeLabel(Number(entry.sizeBytes) || 0),
    sha256Preview: shaPreview,
    releaseDate: entry.releaseDate,
    recommended: isRecommended,
    category: entry.channel === 'stable' ? 'Workstation' : 'Specialized',
    channel: entry.channel,
    isoUrl: entry.isoUrl,
    mirrorUrl: entry.mirrorUrl,
    sha256: sha,
    gpgFingerprint: entry.gpgFingerprint,
    releaseUrl: entry.releaseUrl,
    isLatest: entry.isLatest,
  };
}

async function fetchWithTimeout(
  url: string,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    return await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      cache: 'no-cache',
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function fetchManifest(
  externalSignal?: AbortSignal
): Promise<LoadedManifest> {
  let lastError: Error | null = null;

  for (const endpoint of MANIFEST_ENDPOINTS) {
    if (externalSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    try {
      const response = await fetchWithTimeout(endpoint, 10_000, externalSignal);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from release API`);
      }

      const data = (await response.json()) as ManifestResponse;
      if (data.schemaVersion !== 1 || !Array.isArray(data.images)) {
        throw new Error('Unexpected manifest schema');
      }

      const visibleChannels = data.launcher?.visibleChannels;
      const filtered = data.images.filter((img) => {
        if (img.deprecated) return false;
        if (visibleChannels && visibleChannels.length > 0) {
          return visibleChannels.includes(img.channel);
        }
        return true;
      });

      const editions = filtered.map((entry) =>
        mapReleaseToEdition(entry, data.launcher?.recommendedTag)
      );

      return {
        editions,
        launcher: data.launcher ?? null,
        updatedAt: data.updatedAt,
      };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        if (externalSignal?.aborted) throw error;
        lastError = new Error('Request timed out while fetching releases');
      } else {
        lastError =
          error instanceof Error ? error : new Error('Failed to fetch release manifest');
      }
    }
  }

  throw lastError ?? new Error('Unable to reach release API');
}
