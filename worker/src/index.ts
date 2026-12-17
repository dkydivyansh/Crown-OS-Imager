import { env } from "cloudflare:workers";
import { ADMIN_HTML } from "./adminPage.ts";
import {
	authenticateAdminRequest,
	extractBearerToken,
	getAuthConfig,
	getTokenStatus,
	normalizeEmails,
	regenerateToken,
	requestEmailOtp,
	revokeEmailSessionToken,
	saveAuthConfig,
	verifyCloudflareAccessRequest,
	verifyEmailOtp,
	verifyStoredToken,
} from "./auth.ts";
import { fetchLatestImagerRelease, parseGitHubReleases, verifyReleaseLinks } from "./github.ts";
import {
	getAdminState,
	getDrafts,
	getLatestInstaller,
	getLauncherSettings,
	getPublicManifest,
	getReleases,
	getRevisions,
	normalizeLatestInstaller,
	publishManifest,
	recordRevision,
	saveDrafts,
	saveLatestInstaller,
} from "./storage.ts";
import type {
	AuthConfig,
	AuthSession,
	BootstrapStatus,
	InstallerArtifact,
	LauncherSettings,
	ReleaseChannel,
	ReleaseEntry,
} from "./types.ts";

const VALID_CHANNELS: ReleaseChannel[] = ["stable", "beta", "alpha", "testing"];

function authEnvDefaults(): Partial<AuthConfig> {
	return {
		accessTeamDomain: env.ACCESS_TEAM_DOMAIN,
		accessAud: env.ACCESS_AUD,
		emailFrom: env.EMAIL_FROM,
	};
}

function optionalEnvSecret(
	name: "ADMIN_TOKEN_BOOTSTRAP" | "RESEND_API_KEY" | "GITHUB_TOKEN",
): string | undefined {
	const value = (env as unknown as Record<string, unknown>)[name];
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function json(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			...extraHeaders,
		},
	});
}

function withCors(response: Response): Response {
	const headers = new Headers(response.headers);
	headers.set("Access-Control-Allow-Origin", "*");
	headers.set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
	headers.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
	return new Response(response.body, { status: response.status, headers });
}

function publicCachedJson(request: Request, data: unknown): Response {
	return withCors(
		request.method === "HEAD"
			? new Response(null, {
					status: 200,
					headers: {
						"Content-Type": "application/json; charset=utf-8",
						"Cache-Control": "public, max-age=60",
					},
				})
			: json(data, 200, {
					"Cache-Control": "public, max-age=60",
				}),
	);
}

function validateReleaseEntry(entry: ReleaseEntry): string | null {
	if (!entry.tag || !/^v\d+\.\d+\.\d+/i.test(entry.tag)) {
		return "Release tag must start with v<major>.<minor>.<patch>";
	}
	if (entry.tag.toLowerCase().startsWith("repo-")) {
		return "repo-* tags are not allowed in the ISO catalog";
	}
	if (!entry.name.trim()) return "Release name is required";
	if (!VALID_CHANNELS.includes(entry.channel)) return "Invalid release channel";
	if (!/^https?:\/\/.+/i.test(entry.isoUrl)) return "Valid isoUrl is required";
	if (entry.sha256 && !/^[0-9a-fA-F]{64}$/.test(entry.sha256)) {
		return "sha256 must be 64 hex characters";
	}
	if (entry.gpgFingerprint && !/^[0-9a-fA-F]{40}$/.test(entry.gpgFingerprint)) {
		return "gpgFingerprint must be 40 hex characters";
	}
	return null;
}

function syncChannelTags(tags: string[], channel: ReleaseChannel, arch: string): string[] {
	const channelSet = new Set<string>(VALID_CHANNELS);
	const preserved = tags.filter((t) => !channelSet.has(t.trim().toLowerCase()));
	const next = new Set<string>(preserved.length > 0 ? preserved : [arch || "x86_64"]);
	next.add(channel);
	return Array.from(next);
}

async function requireAdminSession(
	request: Request,
): Promise<{ session: AuthSession; response: null } | { session: null; response: Response }> {
	const authConfig = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
	const result = await authenticateAdminRequest(
		request,
		env.MANIFEST_KV,
		authConfig,
		optionalEnvSecret("ADMIN_TOKEN_BOOTSTRAP"),
	);
	if (!result.authorized) {
		return {
			session: null,
			response: json(
				{
					error: "Unauthorized: valid Admin Bearer Token, Cloudflare Access, or Email OTP required",
				},
				401,
			),
		};
	}
	return { session: result.session, response: null };
}

async function handleSaveInstallerUpdate(request: Request): Promise<Response> {
	const body = await request.json<{
		version?: string;
		tag?: string;
		prerelease?: boolean;
		releaseUrl?: string;
		publishedAt?: string | null;
		artifacts?: InstallerArtifact[];
		syncLauncher?: boolean;
	}>();
	const tag = String(body.tag ?? "").trim();
	const version = String(body.version ?? tag.replace(/^v/i, "")).trim();
	const releaseUrl =
		String(body.releaseUrl ?? "").trim() ||
		`https://github.com/${env.IMAGER_GITHUB_REPO}/releases/tag/${tag}`;
	const artifacts = Array.isArray(body.artifacts) ? body.artifacts : [];
	if (!tag || !version) {
		return json({ error: "Release tag and version are required" }, 400);
	}
	if (!artifacts.length) {
		return json({ error: "At least one installer artifact is required" }, 400);
	}
	for (const artifact of artifacts) {
		if (!artifact.url || !/^https?:\/\/.+/i.test(artifact.url)) {
			return json({ error: "Each installer artifact requires a valid URL" }, 400);
		}
		if (artifact.sha256 && !/^[0-9a-fA-F]{64}$/.test(artifact.sha256.trim())) {
			return json({ error: "Artifact sha256 must be 64 hex characters" }, 400);
		}
	}

	const installer = await saveLatestInstaller(
		env.MANIFEST_KV,
		normalizeLatestInstaller({
			version,
			tag,
			prerelease: body.prerelease,
			releaseUrl,
			publishedAt: body.publishedAt ?? new Date().toISOString(),
			artifacts,
		}),
	);

	let manifest = undefined;
	if (body.syncLauncher !== false) {
		const [prevLauncher, releases] = await Promise.all([
			getLauncherSettings(env.MANIFEST_KV),
			getReleases(env.MANIFEST_KV),
		]);
		const nextLauncher: LauncherSettings = {
			...prevLauncher,
			latestAppVersion: installer.version,
			updateUrl: `https://github.com/${env.IMAGER_GITHUB_REPO}/releases/latest`,
		};
		manifest = await publishManifest(env.MANIFEST_KV, nextLauncher, releases);
	}

	return json({ installer, manifest });
}

function normalizePath(pathname: string): string {
	return pathname.length > 1 ? pathname.replace(/\/+$/, "") || "/" : pathname;
}

function resolveSameOriginRedirect(
	raw: string | null,
	origin: string,
	fallbackPath = "/admin",
): string {
	if (!raw) return `${origin}${fallbackPath}`;
	try {
		const parsed = new URL(raw, origin);
		return parsed.origin === origin ? parsed.toString() : `${origin}${fallbackPath}`;
	} catch {
		return `${origin}${fallbackPath}`;
	}
}

async function pollGitHubReleasesBackground(targetTag?: string): Promise<void> {
	const attempts = 4;
	const intervalMs = 15_000;
	const githubToken = optionalEnvSecret("GITHUB_TOKEN");

	for (let i = 0; i < attempts; i++) {
		try {
			const [launcher, releases, drafts] = await Promise.all([
				getLauncherSettings(env.MANIFEST_KV),
				getReleases(env.MANIFEST_KV),
				getDrafts(env.MANIFEST_KV),
			]);
			const publishedMap = new Map(releases.map((r) => [r.tag, r]));
			const candidates = await parseGitHubReleases(env.GITHUB_REPO, publishedMap, githubToken);

			const fresh = candidates.filter(
				(c) =>
					!c.alreadyPublished &&
					/^https?:\/\/.+/i.test(c.entry.isoUrl) &&
					(!targetTag || c.entry.tag === targetTag),
			);

			if (fresh.length > 0) {
				const newest = fresh[0]!.entry;
				if (launcher.autoPublishWebhook) {
					await recordRevision(
						env.MANIFEST_KV,
						`Webhook poll publish ${newest.tag}`,
						launcher,
						releases,
					);
					const next = [newest, ...releases.filter((r) => r.tag !== newest.tag)];
					await publishManifest(env.MANIFEST_KV, launcher, next);
				} else {
					const nextDrafts = [newest, ...drafts.filter((d) => d.tag !== newest.tag)];
					await saveDrafts(env.MANIFEST_KV, nextDrafts);
				}
				return;
			}
		} catch (error) {
			console.error(
				JSON.stringify({
					message: "webhook poll failed",
					attempt: i + 1,
					error: error instanceof Error ? error.message : "unknown",
				}),
			);
		}
		if (i < attempts - 1) {
			await new Promise((resolve) => setTimeout(resolve, intervalMs));
		}
	}
}

export default {
	async fetch(request: Request, _env: unknown, ctx: ExecutionContext): Promise<Response> {
		const url = new URL(request.url);
		const path = normalizePath(url.pathname);

		if (request.method === "OPTIONS") {
			return withCors(new Response(null, { status: 204 }));
		}

		try {
			if (
				(request.method === "GET" || request.method === "HEAD") &&
				(path === "/" || path === "/admin" || path === "/login")
			) {
				return new Response(request.method === "HEAD" ? null : ADMIN_HTML, {
					status: 200,
					headers: {
						"Content-Type": "text/html; charset=utf-8",
						"Cache-Control": "no-store",
					},
				});
			}

			if (request.method === "GET" && path === "/cdn-cgi/access/login") {
				const authConfig = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
				const target = resolveSameOriginRedirect(url.searchParams.get("redirect_url"), url.origin);
				if (!authConfig.cloudflareAuthEnabled || !authConfig.accessTeamDomain) {
					return Response.redirect(`${url.origin}/admin?cf_error=disabled`, 302);
				}
				const teamLogin = new URL(
					`https://${authConfig.accessTeamDomain}/cdn-cgi/access/login/${url.host}`,
				);
				teamLogin.searchParams.set("redirect_url", target);
				return Response.redirect(teamLogin.toString(), 302);
			}

			if (request.method === "GET" && path === "/cdn-cgi/access/logout") {
				const authConfig = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
				const location =
					authConfig.cloudflareAuthEnabled && authConfig.accessTeamDomain
						? `https://${authConfig.accessTeamDomain}/cdn-cgi/access/logout`
						: `${url.origin}/admin`;
				const secureAttr = url.protocol === "https:" ? "; Secure" : "";
				return new Response(null, {
					status: 302,
					headers: {
						Location: location,
						"Set-Cookie": `CF_Authorization=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secureAttr}`,
					},
				});
			}

			if (request.method === "GET" && path === "/cdn-cgi/access/authorized") {
				const authConfig = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
				const cfIdentity = await verifyCloudflareAccessRequest(request, authConfig);
				const dest = cfIdentity
					? `${url.origin}/admin`
					: `${url.origin}/admin?cf_error=unprotected_host`;
				return Response.redirect(dest, 302);
			}

			if ((request.method === "GET" || request.method === "HEAD") && path === "/manifest.json") {
				const manifest = await getPublicManifest(env.MANIFEST_KV);
				return publicCachedJson(request, manifest);
			}

			if (
				(request.method === "GET" || request.method === "HEAD") &&
				(path === "/installer/latest.json" || path === "/api/installer/latest")
			) {
				let latest = await getLatestInstaller(env.MANIFEST_KV);
				if (!latest) {
					const synced = await fetchLatestImagerRelease(
						env.IMAGER_GITHUB_REPO,
						optionalEnvSecret("GITHUB_TOKEN"),
					);
					if (synced) {
						latest = await saveLatestInstaller(env.MANIFEST_KV, synced);
					}
				}
				if (!latest) {
					return withCors(json({ error: "No installer release published yet" }, 404));
				}
				return publicCachedJson(request, latest);
			}

			if (
				(request.method === "GET" || request.method === "POST") &&
				path === "/api/webhook/release"
			) {
				const token = extractBearerToken(request);
				if (token) {
					const authorized = await verifyStoredToken(env.MANIFEST_KV, "webhook", token);
					if (!authorized) {
						return json({ error: "Invalid webhook bearer token" }, 401);
					}
				}

				const body =
					request.method === "POST"
						? await request.json<Partial<ReleaseEntry>>().catch(() => ({}) as Partial<ReleaseEntry>)
						: ({} as Partial<ReleaseEntry>);
				const tag = String(body.tag ?? "").trim();

				if (!token || (!body.isoUrl && !tag.toLowerCase().startsWith("repo-"))) {
					ctx.waitUntil(pollGitHubReleasesBackground(tag || undefined));
					return json(
						{
							status: "accepted",
							message: `Webhook triggered; polling ${env.GITHUB_REPO} up to 4 time(s) (15s interval).`,
							pollAttempts: 4,
							pollIntervalSeconds: 15,
						},
						202,
					);
				}

				const channel: ReleaseChannel = VALID_CHANNELS.includes(body.channel as ReleaseChannel)
					? (body.channel as ReleaseChannel)
					: "stable";
				const arch = String(body.arch ?? "x86_64").trim();

				const entry: ReleaseEntry = {
					tag,
					name: String(body.name ?? "").trim() || `CrownOS ${tag}`,
					channel,
					arch,
					tags: Array.isArray(body.tags) ? body.tags.map(String) : [arch, channel],
					isLatest: false,
					recommended: Boolean(body.recommended),
					deprecated: Boolean(body.deprecated),
					isoUrl: String(body.isoUrl ?? "").trim(),
					mirrorUrl: String(body.mirrorUrl ?? "").trim(),
					sha256: String(body.sha256 ?? "")
						.trim()
						.toLowerCase(),
					gpgFingerprint: String(body.gpgFingerprint ?? "")
						.trim()
						.toUpperCase(),
					sizeBytes: Number(body.sizeBytes ?? 0),
					releaseDate: String(body.releaseDate ?? new Date().toISOString()),
					releaseUrl:
						String(body.releaseUrl ?? "").trim() ||
						`https://github.com/${env.GITHUB_REPO}/releases/tag/${tag}`,
					highlights: String(body.highlights ?? "").trim(),
				};

				const validationError = validateReleaseEntry(entry);
				if (validationError) {
					return json({ error: validationError }, 400);
				}

				const launcher = await getLauncherSettings(env.MANIFEST_KV);
				if (launcher.autoPublishWebhook) {
					const releases = await getReleases(env.MANIFEST_KV);
					await recordRevision(env.MANIFEST_KV, `Webhook publish ${entry.tag}`, launcher, releases);
					const next = [entry, ...releases.filter((r) => r.tag !== entry.tag)];
					const manifest = await publishManifest(env.MANIFEST_KV, launcher, next);
					console.log(JSON.stringify({ message: "webhook published release", tag: entry.tag }));
					return json({ status: "published", tag: entry.tag, manifest }, 200);
				}

				const drafts = await getDrafts(env.MANIFEST_KV);
				const nextDrafts = [entry, ...drafts.filter((d) => d.tag !== entry.tag)];
				await saveDrafts(env.MANIFEST_KV, nextDrafts);
				console.log(JSON.stringify({ message: "webhook staged draft release", tag: entry.tag }));
				return json({ status: "draft", tag: entry.tag }, 202);
			}

			if (
				(request.method === "POST" || request.method === "PUT") &&
				path === "/api/webhook/installer"
			) {
				const token = extractBearerToken(request);
				const authorized = token
					? await verifyStoredToken(env.MANIFEST_KV, "webhook", token)
					: false;
				if (!authorized) {
					return json({ error: "Unauthorized: valid Webhook Bearer Token required" }, 401);
				}
				const response = await handleSaveInstallerUpdate(request);
				if (response.ok) {
					console.log(JSON.stringify({ message: "webhook updated latest installer" }));
				}
				return response;
			}

			if (request.method === "GET" && path === "/api/admin/bootstrap-status") {
				const [status, authConfig] = await Promise.all([
					getTokenStatus(env.MANIFEST_KV),
					getAuthConfig(env.MANIFEST_KV, authEnvDefaults()),
				]);
				const cfIdentity = await verifyCloudflareAccessRequest(request, authConfig);
				const payload: BootstrapStatus = {
					adminInitialized: status.admin.configured,
					cloudflareAuthEnabled: authConfig.cloudflareAuthEnabled,
					emailAuthEnabled: authConfig.emailAuthEnabled,
					emailDirectOtpAvailable: Boolean(optionalEnvSecret("RESEND_API_KEY")),
					accessTeamDomain: authConfig.accessTeamDomain,
					cfAccessSession: cfIdentity ? { authenticated: true, email: cfIdentity.email } : null,
				};
				return json(payload);
			}

			if (request.method === "POST" && path === "/api/admin/init") {
				const status = await getTokenStatus(env.MANIFEST_KV);
				if (status.admin.configured) {
					return json({ error: "Admin token is already initialized" }, 409);
				}
				const [adminRes, webhookRes] = await Promise.all([
					regenerateToken(env.MANIFEST_KV, "admin"),
					regenerateToken(env.MANIFEST_KV, "webhook"),
				]);
				console.log(JSON.stringify({ message: "initialized admin and webhook tokens" }));
				return json({
					adminToken: adminRes.token,
					webhookToken: webhookRes.token,
				});
			}

			if (request.method === "POST" && path === "/api/admin/auth/email/request") {
				const body = await request.json<{ email: string }>();
				const authConfig = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
				const res = await requestEmailOtp(
					env.MANIFEST_KV,
					authConfig,
					String(body.email ?? ""),
					optionalEnvSecret("RESEND_API_KEY"),
				);
				if (!res.ok) return json({ error: res.error }, res.status);
				return json(res);
			}

			if (request.method === "POST" && path === "/api/admin/auth/email/verify") {
				const body = await request.json<{ email: string; code: string }>();
				const authConfig = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
				const res = await verifyEmailOtp(
					env.MANIFEST_KV,
					authConfig,
					String(body.email ?? ""),
					String(body.code ?? ""),
				);
				if (!res.ok) return json({ error: res.error }, res.status);
				console.log(JSON.stringify({ message: "email otp login", email: res.email }));
				return json({ token: res.token, email: res.email });
			}

			if (request.method === "POST" && path === "/api/admin/auth/logout") {
				const bearer = extractBearerToken(request);
				await revokeEmailSessionToken(env.MANIFEST_KV, bearer);
				return json({ ok: true });
			}

			if (path.startsWith("/api/admin/")) {
				const authResult = await requireAdminSession(request);
				if (authResult.response) return authResult.response;

				if (request.method === "GET" && path === "/api/admin/state") {
					return json(await getAdminState(env.MANIFEST_KV, authResult.session, authEnvDefaults()));
				}

				if (request.method === "PUT" && path === "/api/admin/auth") {
					const body = await request.json<
						Omit<Partial<AuthConfig>, "allowedEmails"> & { allowedEmails?: string[] | string }
					>();
					const current = await getAuthConfig(env.MANIFEST_KV, authEnvDefaults());
					const rawEmails = Array.isArray(body.allowedEmails)
						? body.allowedEmails
						: typeof body.allowedEmails === "string"
							? body.allowedEmails.split(/[\s,;]+/)
							: current.allowedEmails;

					const saved = await saveAuthConfig(env.MANIFEST_KV, {
						cloudflareAuthEnabled: body.cloudflareAuthEnabled ?? current.cloudflareAuthEnabled,
						accessTeamDomain: body.accessTeamDomain ?? current.accessTeamDomain,
						accessAud: body.accessAud ?? current.accessAud,
						emailAuthEnabled: body.emailAuthEnabled ?? current.emailAuthEnabled,
						allowedEmails: normalizeEmails(rawEmails),
						emailFrom: body.emailFrom ?? current.emailFrom,
					});
					return json({ auth: saved });
				}

				if (request.method === "POST" && path === "/api/admin/sync-github") {
					const releases = await getReleases(env.MANIFEST_KV);
					const publishedMap = new Map(releases.map((r) => [r.tag, r]));
					const candidates = await parseGitHubReleases(
						env.GITHUB_REPO,
						publishedMap,
						optionalEnvSecret("GITHUB_TOKEN"),
					);
					return json({ candidates });
				}

				if (request.method === "POST" && path === "/api/admin/sync-installer") {
					const body = await request
						.json<{ includePrerelease?: boolean }>()
						.catch(() => ({ includePrerelease: false }));
					const synced = await fetchLatestImagerRelease(
						env.IMAGER_GITHUB_REPO,
						optionalEnvSecret("GITHUB_TOKEN"),
						Boolean(body.includePrerelease),
					);
					if (!synced) {
						return json({ error: `No releases found for ${env.IMAGER_GITHUB_REPO}` }, 404);
					}
					const installer = await saveLatestInstaller(env.MANIFEST_KV, synced);
					return json({ installer });
				}

				if (request.method === "PUT" && path === "/api/admin/installer") {
					return handleSaveInstallerUpdate(request);
				}

				if (request.method === "POST" && path === "/api/admin/verify-release") {
					const body = await request.json<{
						isoUrl: string;
						mirrorUrl?: string;
						sha256: string;
						gpgFingerprint: string;
						sizeBytes: number;
					}>();
					const result = await verifyReleaseLinks(body);
					return json(result);
				}

				if (request.method === "PUT" && path === "/api/admin/releases") {
					const body = await request.json<{
						entry: ReleaseEntry;
						originalTag?: string | null;
						draftIndex?: number | null;
					}>();
					const normalizedEntry: ReleaseEntry = {
						...body.entry,
						tags: syncChannelTags(body.entry.tags ?? [], body.entry.channel, body.entry.arch),
					};
					const validationError = validateReleaseEntry(normalizedEntry);
					if (validationError) return json({ error: validationError }, 400);

					const [launcher, releases, drafts] = await Promise.all([
						getLauncherSettings(env.MANIFEST_KV),
						getReleases(env.MANIFEST_KV),
						getDrafts(env.MANIFEST_KV),
					]);

					await recordRevision(
						env.MANIFEST_KV,
						`Publish release ${normalizedEntry.tag}`,
						launcher,
						releases,
					);

					const excludeTags = new Set([normalizedEntry.tag]);
					if (body.originalTag) excludeTags.add(body.originalTag);
					const nextReleases = [
						normalizedEntry,
						...releases.filter((r) => !excludeTags.has(r.tag)),
					];

					if (typeof body.draftIndex === "number" && body.draftIndex >= 0) {
						const nextDrafts = drafts.filter((_, idx) => idx !== body.draftIndex);
						await saveDrafts(env.MANIFEST_KV, nextDrafts);
					}

					const manifest = await publishManifest(env.MANIFEST_KV, launcher, nextReleases);
					return json({ manifest });
				}

				if (request.method === "PATCH" && path === "/api/admin/releases/channel") {
					const body = await request.json<{ tag: string; channel: ReleaseChannel }>();
					const tag = String(body.tag ?? "").trim();
					if (!tag) return json({ error: "Release tag is required" }, 400);
					if (!VALID_CHANNELS.includes(body.channel)) {
						return json({ error: "Invalid release channel" }, 400);
					}

					const [launcher, releases] = await Promise.all([
						getLauncherSettings(env.MANIFEST_KV),
						getReleases(env.MANIFEST_KV),
					]);
					const target = releases.find((r) => r.tag === tag);
					if (!target) return json({ error: `Release ${tag} not found` }, 404);

					await recordRevision(
						env.MANIFEST_KV,
						`Switch ${tag} channel to ${body.channel}`,
						launcher,
						releases,
					);

					const nextReleases = releases.map((r) =>
						r.tag === tag
							? {
									...r,
									channel: body.channel,
									tags: syncChannelTags(r.tags ?? [], body.channel, r.arch),
								}
							: r,
					);
					const manifest = await publishManifest(env.MANIFEST_KV, launcher, nextReleases);
					return json({ manifest, tag, channel: body.channel });
				}

				if (request.method === "DELETE" && path.startsWith("/api/admin/releases/")) {
					const tag = decodeURIComponent(path.slice("/api/admin/releases/".length));
					const [launcher, releases] = await Promise.all([
						getLauncherSettings(env.MANIFEST_KV),
						getReleases(env.MANIFEST_KV),
					]);
					await recordRevision(env.MANIFEST_KV, `Delete release ${tag}`, launcher, releases);
					const nextReleases = releases.filter((r) => r.tag !== tag);
					const manifest = await publishManifest(env.MANIFEST_KV, launcher, nextReleases);
					return json({ manifest });
				}

				if (request.method === "PUT" && path === "/api/admin/launcher") {
					const body = await request.json<LauncherSettings>();
					const [prevLauncher, releases] = await Promise.all([
						getLauncherSettings(env.MANIFEST_KV),
						getReleases(env.MANIFEST_KV),
					]);
					await recordRevision(env.MANIFEST_KV, "Update launcher settings", prevLauncher, releases);

					const nextLauncher: LauncherSettings = {
						...prevLauncher,
						...body,
						visibleChannels: Array.isArray(body.visibleChannels)
							? body.visibleChannels.filter((c) => VALID_CHANNELS.includes(c))
							: prevLauncher.visibleChannels,
						notice: {
							...prevLauncher.notice,
							...body.notice,
						},
					};
					const manifest = await publishManifest(env.MANIFEST_KV, nextLauncher, releases);
					return json({ manifest });
				}

				if (request.method === "POST" && path === "/api/admin/rollback") {
					const body = await request.json<{ revisionId: string }>();
					const [revisions, currentLauncher, currentReleases] = await Promise.all([
						getRevisions(env.MANIFEST_KV),
						getLauncherSettings(env.MANIFEST_KV),
						getReleases(env.MANIFEST_KV),
					]);
					const target = revisions.find((r) => r.id === body.revisionId);
					if (!target) return json({ error: "Revision not found" }, 404);

					await recordRevision(
						env.MANIFEST_KV,
						`Rollback to ${target.createdAt}`,
						currentLauncher,
						currentReleases,
					);
					const manifest = await publishManifest(env.MANIFEST_KV, target.launcher, target.releases);
					return json({ manifest });
				}

				if (request.method === "POST" && path === "/api/admin/tokens/regenerate") {
					const body = await request.json<{ target: "admin" | "webhook" }>();
					if (body.target !== "admin" && body.target !== "webhook") {
						return json({ error: "Invalid token target" }, 400);
					}
					const rotated = await regenerateToken(env.MANIFEST_KV, body.target);
					console.log(JSON.stringify({ message: "token regenerated", target: body.target }));
					return json(rotated);
				}
			}

			return json({ error: "Not found" }, 404);
		} catch (error) {
			const message = error instanceof Error ? error.message : "Internal server error";
			console.error(JSON.stringify({ message: "unhandled error", path, error: message }));
			return json({ error: message }, 500);
		}
	},
} satisfies ExportedHandler;
