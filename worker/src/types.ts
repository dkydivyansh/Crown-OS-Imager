export type ReleaseChannel = "stable" | "beta" | "alpha" | "testing";

export interface ReleaseEntry {
	tag: string;
	name: string;
	channel: ReleaseChannel;
	arch: string;
	tags: string[];
	isLatest: boolean;
	recommended: boolean;
	deprecated: boolean;
	isoUrl: string;
	mirrorUrl: string;
	sha256: string;
	gpgFingerprint: string;
	sizeBytes: number;
	releaseDate: string;
	releaseUrl: string;
	highlights: string;
}

export interface LauncherNotice {
	enabled: boolean;
	level: "info" | "warning" | "maintenance";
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

export interface ManifestPayload {
	schemaVersion: number;
	updatedAt: string;
	launcher: LauncherSettings;
	images: ReleaseEntry[];
}

export interface TokenRecordMeta {
	configured: boolean;
	hint: string | null;
	rotatedAt: string | null;
}

export interface TokenStatus {
	admin: TokenRecordMeta;
	webhook: TokenRecordMeta;
}

export interface AuthConfig {
	cloudflareAuthEnabled: boolean;
	accessTeamDomain: string;
	accessAud: string;
	emailAuthEnabled: boolean;
	allowedEmails: string[];
	emailFrom: string;
}

export type AuthSessionMethod = "bearer" | "cloudflare_access" | "email_otp";

export interface AuthSession {
	method: AuthSessionMethod;
	email: string | null;
}

export interface BootstrapStatus {
	adminInitialized: boolean;
	cloudflareAuthEnabled: boolean;
	emailAuthEnabled: boolean;
	emailDirectOtpAvailable: boolean;
	accessTeamDomain: string;
	cfAccessSession: { authenticated: boolean; email: string | null } | null;
}

export interface RevisionSnapshot {
	id: string;
	createdAt: string;
	reason: string;
	launcher: LauncherSettings;
	releases: ReleaseEntry[];
}

export type InstallerPlatform = "windows" | "macos" | "linux";
export type InstallerArch = "x86_64" | "arm64";
export type InstallerFormat = "exe" | "msi" | "dmg" | "appimage" | "deb";

export interface InstallerArtifact {
	platform: InstallerPlatform;
	arch: InstallerArch;
	format: InstallerFormat;
	fileName: string;
	url: string;
	sha256: string;
	sha256Url: string | null;
	sizeBytes: number | null;
}

export interface LatestInstallerPayload {
	schemaVersion: number;
	updatedAt: string;
	version: string;
	tag: string;
	prerelease: boolean;
	releaseUrl: string;
	publishedAt: string | null;
	installerUrl: string | null;
	sha256: string | null;
	sha256Url: string | null;
	artifacts: InstallerArtifact[];
}

export interface AdminState {
	launcher: LauncherSettings;
	releases: ReleaseEntry[];
	drafts: ReleaseEntry[];
	revisions: RevisionSnapshot[];
	tokens: TokenStatus;
	auth: AuthConfig;
	session: AuthSession;
	installer: LatestInstallerPayload | null;
}

export interface ParsedReleaseCandidate {
	entry: ReleaseEntry;
	warnings: string[];
	alreadyPublished: boolean;
	publishedChannel: ReleaseChannel | null;
	isoOk: boolean;
	mirrorOk: boolean;
}

export interface LinkProbeResult {
	url: string;
	ok: boolean;
	status: number;
	contentLength: number | null;
	contentType?: string | null;
	error?: string;
}

export interface VerifyReleaseResult {
	validSha256: boolean;
	validGpgFingerprint: boolean;
	sizeMatchesIso: boolean | null;
	isoProbe: LinkProbeResult;
	mirrorProbe: LinkProbeResult | null;
}
