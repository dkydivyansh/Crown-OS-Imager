import type {
	LinkProbeResult,
	ParsedReleaseCandidate,
	ReleaseChannel,
	ReleaseEntry,
	VerifyReleaseResult,
} from "./types.ts";

interface GitHubAsset {
	name: string;
	browser_download_url: string;
}

interface GitHubRelease {
	tag_name: string;
	name: string | null;
	body: string | null;
	draft: boolean;
	prerelease: boolean;
	published_at: string | null;
	created_at: string;
	html_url: string;
	assets?: GitHubAsset[];
}

interface NormalizedSourceRelease {
	tag: string;
	name: string;
	prerelease: boolean;
	releaseDate: string;
	releaseUrl: string;
	isoUrl: string;
	mirrorUrl: string;
	gpgFingerprint: string;
	highlights: string;
	shaUrls: string[];
}

const VALID_ISO_TAG = /^v\d+\.\d+\.\d+(?:[-+].+)?$/i;
const MIN_ISO_SIZE_BYTES = 50 * 1024 * 1024;

export function inferChannel(tag: string, prerelease: boolean): ReleaseChannel {
	const lower = tag.toLowerCase();
	if (lower.includes("alpha")) return "alpha";
	if (lower.includes("beta") || lower.includes("rc")) return "beta";
	if (lower.includes("test")) return "testing";
	return prerelease ? "beta" : "stable";
}

function decodeHtmlEntities(input: string): string {
	return input
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&#39;|&apos;/g, "'")
		.replace(/&amp;/g, "&");
}

export function extractFromReleaseBody(body: string): {
	isoUrl: string;
	mirrorUrl: string;
	gpgFingerprint: string;
	highlights: string;
} {
	const isoMatch = /Download:\s*\[[^\]]+\]\((https?:\/\/[^\s)]+\.iso)\)/i.exec(body);
	const mirrorMatch = /\(mirror:\s*\[[^\]]+\]\((https?:\/\/[^\s)]+\.iso)\)\)/i.exec(body);
	const gpgMatch = /CrownOS ISO key\s+`?([0-9A-Fa-f]{40})`?/i.exec(body);

	let highlights = "";
	const highlightsMatch = /(?:^|\n)#*\s*Highlights\s*\n+([\s\S]+)/i.exec(body);
	if (highlightsMatch?.[1]) {
		highlights = highlightsMatch[1]
			.replace(/\r/g, "")
			.split(/\n{2,}/)
			.slice(0, 2)
			.join(" ")
			.replace(/[#*`]/g, "")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 280);
	}

	return {
		isoUrl: isoMatch?.[1] ?? "",
		mirrorUrl: mirrorMatch?.[1] ?? "",
		gpgFingerprint: gpgMatch?.[1]?.toUpperCase() ?? "",
		highlights,
	};
}

export function extractFromAtomHtml(html: string): {
	isoUrl: string;
	mirrorUrl: string;
	gpgFingerprint: string;
	highlights: string;
} {
	const isoMatch = /Download:\s*<a[^>]+href="(https?:\/\/[^"]+\.iso)"/i.exec(html);
	const mirrorMatch = /mirror:\s*<a[^>]+href="(https?:\/\/[^"]+\.iso)"/i.exec(html);
	const gpgMatch = /CrownOS ISO key\s*(?:<[^>]+>)*([0-9A-Fa-f]{40})/i.exec(html);

	let highlights = "";
	const highlightsMatch = /<h\d[^>]*>\s*Highlights\s*<\/h\d>([\s\S]+)/i.exec(html);
	if (highlightsMatch?.[1]) {
		highlights = highlightsMatch[1]
			.replace(/<\/(?:li|p|div)>/gi, " ")
			.replace(/<[^>]+>/g, " ")
			.replace(/\s+/g, " ")
			.trim()
			.slice(0, 280);
	}

	return {
		isoUrl: isoMatch?.[1] ?? "",
		mirrorUrl: mirrorMatch?.[1] ?? "",
		gpgFingerprint: gpgMatch?.[1]?.toUpperCase() ?? "",
		highlights,
	};
}

export function parseAtomReleasesXml(repo: string, xml: string): NormalizedSourceRelease[] {
	const entries: NormalizedSourceRelease[] = [];
	const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
	let match: RegExpExecArray | null;

	while ((match = entryRegex.exec(xml)) !== null) {
		const block = match[1] ?? "";
		const hrefMatch = /<link[^>]+href="([^"]+)"/i.exec(block);
		const releaseUrl = hrefMatch?.[1]?.trim() ?? "";
		const tag = decodeHtmlEntities(releaseUrl.split("/").pop() ?? "").trim();
		if (!VALID_ISO_TAG.test(tag)) continue;

		const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(block);
		const updatedMatch = /<updated[^>]*>([\s\S]*?)<\/updated>/i.exec(block);
		const contentMatch = /<content[^>]*>([\s\S]*?)<\/content>/i.exec(block);

		const html = decodeHtmlEntities(contentMatch?.[1] ?? "");
		const parsed = extractFromAtomHtml(html);
		const isoFile = parsed.isoUrl.split("/").pop() ?? "";
		const shaUrls = isoFile
			? [
					`https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(isoFile)}.sha256`,
					`https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/SHA256SUMS`,
				]
			: [`https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/SHA256SUMS`];

		const titleText = decodeHtmlEntities(titleMatch?.[1] ?? "").trim();
		entries.push({
			tag,
			name: titleText && titleText !== tag ? titleText : `CrownOS ${tag}`,
			prerelease: /alpha|beta|rc|test/i.test(tag),
			releaseDate: decodeHtmlEntities(updatedMatch?.[1] ?? "").trim() || new Date().toISOString(),
			releaseUrl: releaseUrl || `https://github.com/${repo}/releases/tag/${tag}`,
			isoUrl: parsed.isoUrl,
			mirrorUrl: parsed.mirrorUrl,
			gpgFingerprint: parsed.gpgFingerprint,
			highlights: parsed.highlights,
			shaUrls,
		});
	}

	return entries;
}

export async function probeUrl(url: string): Promise<LinkProbeResult> {
	if (!url || !/^https?:\/\//i.test(url)) {
		return { url, ok: false, status: 0, contentLength: null, error: "Invalid URL" };
	}
	try {
		const res = await fetch(url, {
			method: "HEAD",
			redirect: "follow",
			headers: { "User-Agent": "Crown-OS-Imager-Worker/1.0" },
		});
		const contentType = res.headers.get("Content-Type");
		const lenHeader = res.headers.get("Content-Length");
		const parsedLen = lenHeader ? Number.parseInt(lenHeader, 10) : Number.NaN;
		const isHtmlPage = Boolean(contentType?.toLowerCase().includes("text/html"));
		const validSize =
			!isHtmlPage && Number.isFinite(parsedLen) && parsedLen >= MIN_ISO_SIZE_BYTES
				? parsedLen
				: null;
		return {
			url,
			ok: res.ok && !isHtmlPage,
			status: res.status,
			contentLength: validSize,
			contentType,
		};
	} catch (error) {
		return {
			url,
			ok: false,
			status: 0,
			contentLength: null,
			error: error instanceof Error ? error.message : "Probe failed",
		};
	}
}

async function fetchSha256FromUrls(urls: string[]): Promise<string> {
	for (const url of urls) {
		try {
			const res = await fetch(url, {
				redirect: "follow",
				headers: { "User-Agent": "Crown-OS-Imager-Worker/1.0" },
			});
			if (!res.ok) continue;
			const text = (await res.text()).slice(0, 4096);
			const match = /\b([0-9a-fA-F]{64})\b/.exec(text);
			if (match?.[1]) return match[1].toLowerCase();
		} catch {
			continue;
		}
	}
	return "";
}

async function fetchSourceReleases(
	repo: string,
	githubToken?: string,
): Promise<NormalizedSourceRelease[]> {
	const headers: Record<string, string> = {
		Accept: "application/vnd.github+json",
		"User-Agent": "Crown-OS-Imager-Worker/1.0",
	};
	if (githubToken?.trim()) {
		headers["Authorization"] = `Bearer ${githubToken.trim()}`;
	}

	const apiUrl = `https://api.github.com/repos/${repo}/releases?per_page=25`;
	const response = await fetch(apiUrl, { headers });

	if (response.ok) {
		const rawReleases = await response.json<GitHubRelease[]>();
		return rawReleases
			.filter((rel) => !rel.draft && VALID_ISO_TAG.test(rel.tag_name))
			.map((rel) => {
				const parsed = extractFromReleaseBody(rel.body ?? "");
				const assets = rel.assets ?? [];
				const shaAsset =
					assets.find((a) => a.name.toLowerCase().endsWith(".iso.sha256")) ??
					assets.find((a) => a.name.toUpperCase() === "SHA256SUMS");
				return {
					tag: rel.tag_name,
					name: rel.name?.trim() || `CrownOS ${rel.tag_name}`,
					prerelease: rel.prerelease,
					releaseDate: rel.published_at || rel.created_at,
					releaseUrl: rel.html_url,
					isoUrl: parsed.isoUrl,
					mirrorUrl: parsed.mirrorUrl,
					gpgFingerprint: parsed.gpgFingerprint,
					highlights: parsed.highlights,
					shaUrls: shaAsset ? [shaAsset.browser_download_url] : [],
				};
			});
	}

	if (response.status === 403 || response.status === 429) {
		const atomRes = await fetch(`https://github.com/${repo}/releases.atom`, {
			headers: { "User-Agent": "Crown-OS-Imager-Worker/1.0" },
		});
		if (atomRes.ok) {
			return parseAtomReleasesXml(repo, await atomRes.text());
		}
	}

	throw new Error(`GitHub API returned HTTP ${response.status}`);
}

export async function parseGitHubReleases(
	repo: string,
	published: Set<string> | Map<string, ReleaseEntry>,
	githubToken?: string,
): Promise<ParsedReleaseCandidate[]> {
	const sources = (await fetchSourceReleases(repo, githubToken)).slice(0, 12);

	return Promise.all(
		sources.map(async (rel): Promise<ParsedReleaseCandidate> => {
			const existing = published instanceof Map ? published.get(rel.tag) : undefined;
			const alreadyPublished =
				published instanceof Map ? published.has(rel.tag) : published.has(rel.tag);

			const reuseExistingSha = Boolean(existing?.sha256 && /^[0-9a-f]{64}$/i.test(existing.sha256));
			const shaPromise = reuseExistingSha
				? Promise.resolve(existing!.sha256)
				: fetchSha256FromUrls(rel.shaUrls);

			const isoPromise = rel.isoUrl ? probeUrl(rel.isoUrl) : Promise.resolve(null);
			const [sha256, isoProbe] = await Promise.all([shaPromise, isoPromise]);

			const needMirrorProbe =
				Boolean(rel.mirrorUrl) && (!isoProbe?.ok || isoProbe.contentLength === null);
			const mirrorProbe = needMirrorProbe ? await probeUrl(rel.mirrorUrl) : null;

			const guessedChannel = inferChannel(rel.tag, rel.prerelease);
			const channel = existing?.channel ?? guessedChannel;
			const sizeBytes =
				isoProbe?.contentLength ?? mirrorProbe?.contentLength ?? existing?.sizeBytes ?? 0;
			const warnings: string[] = [];

			if (!rel.isoUrl) {
				warnings.push("Missing primary ISO URL");
			} else if (isoProbe && !isoProbe.ok) {
				warnings.push(
					mirrorProbe?.ok
						? `Primary ISO HTTP ${isoProbe.status} (mirror reachable)`
						: `Primary ISO HTTP ${isoProbe.status || "unreachable"}`,
				);
			}
			if (!rel.mirrorUrl) warnings.push("Missing SourceForge mirror URL");
			if (!rel.gpgFingerprint) warnings.push("Missing GPG signing fingerprint");
			if (!sha256) warnings.push("Missing SHA-256 checksum");
			if (sizeBytes <= 0) warnings.push("Could not detect ISO size via HEAD");

			const arch = rel.isoUrl.toLowerCase().includes("arm64") ? "arm64" : "x86_64";

			const entry: ReleaseEntry = {
				tag: rel.tag,
				name: existing?.name || rel.name || `CrownOS ${rel.tag}`,
				channel,
				arch: existing?.arch || arch,
				tags: existing?.tags?.length ? existing.tags : [arch, channel],
				isLatest: existing?.isLatest ?? false,
				recommended: existing?.recommended ?? false,
				deprecated: existing?.deprecated ?? false,
				isoUrl: rel.isoUrl,
				mirrorUrl: rel.mirrorUrl,
				sha256,
				gpgFingerprint: rel.gpgFingerprint,
				sizeBytes,
				releaseDate: rel.releaseDate,
				releaseUrl: rel.releaseUrl,
				highlights: rel.highlights,
			};

			return {
				entry,
				warnings,
				alreadyPublished,
				publishedChannel: existing?.channel ?? null,
				isoOk: Boolean(isoProbe?.ok),
				mirrorOk: Boolean(mirrorProbe?.ok),
			};
		}),
	);
}

export async function verifyReleaseLinks(input: {
	isoUrl: string;
	mirrorUrl?: string;
	sha256: string;
	gpgFingerprint: string;
	sizeBytes: number;
}): Promise<VerifyReleaseResult> {
	const [isoProbe, mirrorProbe] = await Promise.all([
		probeUrl(input.isoUrl),
		input.mirrorUrl?.trim() ? probeUrl(input.mirrorUrl.trim()) : Promise.resolve(null),
	]);

	const validSha256 = /^[0-9a-fA-F]{64}$/.test(input.sha256.trim());
	const validGpgFingerprint = /^[0-9A-Fa-f]{40}$/.test(input.gpgFingerprint.trim());
	const detectedSize = isoProbe.contentLength ?? mirrorProbe?.contentLength ?? null;
	const sizeMatchesIso =
		detectedSize !== null && input.sizeBytes > 0 ? detectedSize === input.sizeBytes : null;

	return {
		validSha256,
		validGpgFingerprint,
		sizeMatchesIso,
		isoProbe,
		mirrorProbe,
	};
}
