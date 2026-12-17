import { getAuthConfig, getTokenStatus } from "./auth.ts";
import type {
	AdminState,
	AuthConfig,
	AuthSession,
	InstallerArtifact,
	LauncherSettings,
	LatestInstallerPayload,
	ManifestPayload,
	ReleaseEntry,
	RevisionSnapshot,
} from "./types.ts";

const KEY_LAUNCHER = "config:launcher";
const KEY_RELEASES = "config:releases";
const KEY_DRAFTS = "config:drafts";
const KEY_REVISIONS = "config:revisions";
const KEY_PUBLIC_MANIFEST = "public:manifest";
const KEY_PUBLIC_INSTALLER = "public:installer:latest";
const MAX_REVISIONS = 15;

export function defaultLauncherSettings(): LauncherSettings {
	return {
		minAppVersion: "0.1.0",
		latestAppVersion: "0.1.0",
		forceUpdate: false,
		updateUrl: "https://github.com/dkydivyansh/Crown-OS-Imager/releases/latest",
		recommendedTag: "",
		visibleChannels: ["stable", "beta"],
		autoPublishWebhook: false,
		notice: {
			enabled: false,
			level: "info",
			title: "",
			message: "",
			linkUrl: null,
			dismissible: true,
		},
	};
}

export async function getLauncherSettings(kv: KVNamespace): Promise<LauncherSettings> {
	const stored = await kv.get<LauncherSettings>(KEY_LAUNCHER, "json");
	if (!stored) return defaultLauncherSettings();
	return {
		...defaultLauncherSettings(),
		...stored,
		notice: {
			...defaultLauncherSettings().notice,
			...stored.notice,
		},
	};
}

export async function getReleases(kv: KVNamespace): Promise<ReleaseEntry[]> {
	return (await kv.get<ReleaseEntry[]>(KEY_RELEASES, "json")) ?? [];
}

export async function getDrafts(kv: KVNamespace): Promise<ReleaseEntry[]> {
	return (await kv.get<ReleaseEntry[]>(KEY_DRAFTS, "json")) ?? [];
}

export async function getRevisions(kv: KVNamespace): Promise<RevisionSnapshot[]> {
	return (await kv.get<RevisionSnapshot[]>(KEY_REVISIONS, "json")) ?? [];
}

function normalizeReleases(releases: ReleaseEntry[], recommendedTag: string): ReleaseEntry[] {
	const sorted = [...releases].sort(
		(a, b) => Date.parse(b.releaseDate || "0") - Date.parse(a.releaseDate || "0"),
	);

	const latestStableTag =
		sorted.find((r) => !r.deprecated && r.channel === "stable")?.tag ??
		sorted.find((r) => !r.deprecated)?.tag ??
		"";

	const effectiveRecommended =
		recommendedTag || sorted.find((r) => !r.deprecated && r.recommended)?.tag || latestStableTag;

	return sorted.map((entry) => ({
		...entry,
		isLatest: entry.tag === latestStableTag,
		recommended: entry.tag === effectiveRecommended,
	}));
}

export async function publishManifest(
	kv: KVNamespace,
	launcher: LauncherSettings,
	releases: ReleaseEntry[],
): Promise<ManifestPayload> {
	const normalized = normalizeReleases(releases, launcher.recommendedTag);
	const visibleImages = normalized.filter(
		(entry) => !entry.deprecated && launcher.visibleChannels.includes(entry.channel),
	);

	const manifest: ManifestPayload = {
		schemaVersion: 1,
		updatedAt: new Date().toISOString(),
		launcher,
		images: visibleImages,
	};

	await Promise.all([
		kv.put(KEY_LAUNCHER, JSON.stringify(launcher)),
		kv.put(KEY_RELEASES, JSON.stringify(normalized)),
		kv.put(KEY_PUBLIC_MANIFEST, JSON.stringify(manifest)),
	]);

	return manifest;
}

export async function recordRevision(
	kv: KVNamespace,
	reason: string,
	launcher: LauncherSettings,
	releases: ReleaseEntry[],
): Promise<void> {
	const revisions = await getRevisions(kv);
	const snapshot: RevisionSnapshot = {
		id: crypto.randomUUID(),
		createdAt: new Date().toISOString(),
		reason,
		launcher,
		releases,
	};
	const next = [snapshot, ...revisions].slice(0, MAX_REVISIONS);
	await kv.put(KEY_REVISIONS, JSON.stringify(next));
}

export async function saveDrafts(kv: KVNamespace, drafts: ReleaseEntry[]): Promise<void> {
	await kv.put(KEY_DRAFTS, JSON.stringify(drafts));
}

export async function getPublicManifest(kv: KVNamespace): Promise<ManifestPayload> {
	const cached = await kv.get<ManifestPayload>(KEY_PUBLIC_MANIFEST, "json");
	if (cached) return cached;
	const [launcher, releases] = await Promise.all([getLauncherSettings(kv), getReleases(kv)]);
	return publishManifest(kv, launcher, releases);
}

function pickPrimaryArtifact(artifacts: InstallerArtifact[]): InstallerArtifact | null {
	return (
		artifacts.find((a) => a.platform === "windows" && a.arch === "x86_64" && a.format === "exe") ??
		artifacts.find((a) => a.platform === "windows" && a.arch === "x86_64" && a.format === "msi") ??
		artifacts.find((a) => /^[0-9a-f]{64}$/i.test(a.sha256)) ??
		artifacts[0] ??
		null
	);
}

export function normalizeLatestInstaller(input: {
	version: string;
	tag: string;
	prerelease?: boolean;
	releaseUrl: string;
	publishedAt?: string | null;
	artifacts: InstallerArtifact[];
}): LatestInstallerPayload {
	const artifacts = input.artifacts.map((a) => ({
		...a,
		sha256: a.sha256.trim().toLowerCase(),
		sha256Url: a.sha256Url?.trim() || null,
		sizeBytes: typeof a.sizeBytes === "number" && a.sizeBytes > 0 ? a.sizeBytes : null,
	}));
	const primary = pickPrimaryArtifact(artifacts);
	return {
		schemaVersion: 1,
		updatedAt: new Date().toISOString(),
		version: input.version.trim().replace(/^v/i, ""),
		tag: input.tag.trim(),
		prerelease: Boolean(input.prerelease),
		releaseUrl: input.releaseUrl.trim(),
		publishedAt: input.publishedAt ?? null,
		installerUrl: primary?.url ?? null,
		sha256: primary?.sha256 || null,
		sha256Url: primary?.sha256Url ?? null,
		artifacts,
	};
}

export async function getLatestInstaller(kv: KVNamespace): Promise<LatestInstallerPayload | null> {
	return kv.get<LatestInstallerPayload>(KEY_PUBLIC_INSTALLER, "json");
}

export async function saveLatestInstaller(
	kv: KVNamespace,
	payload: LatestInstallerPayload,
): Promise<LatestInstallerPayload> {
	await kv.put(KEY_PUBLIC_INSTALLER, JSON.stringify(payload));
	return payload;
}

export async function getAdminState(
	kv: KVNamespace,
	session: AuthSession,
	authDefaults?: Partial<AuthConfig>,
): Promise<AdminState> {
	const [launcher, releases, drafts, revisions, tokens, auth, installer] = await Promise.all([
		getLauncherSettings(kv),
		getReleases(kv),
		getDrafts(kv),
		getRevisions(kv),
		getTokenStatus(kv),
		getAuthConfig(kv, authDefaults),
		getLatestInstaller(kv),
	]);
	return { launcher, releases, drafts, revisions, tokens, auth, session, installer };
}
