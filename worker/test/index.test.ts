import { SELF } from "cloudflare:test";
import { describe, expect, it } from "vite-plus/test";
import { verifyCloudflareAccessJwtWithKeys } from "../src/auth.ts";
import {
	extractFromReleaseBody,
	inferChannel,
	parseAtomReleasesXml,
	parseExpandedAssetsHtml,
	parseSha256Sums,
} from "../src/github.ts";

describe("GitHub release body extraction", () => {
	it("extracts isoUrl, mirrorUrl, gpgFingerprint, and highlights", () => {
		const sampleBody = `Download: [crownos-2026.12.03-x86_64.iso](https://download.crownos.org/crownos-2026.12.03-x86_64.iso) (mirror: [SourceForge](https://downloads.sourceforge.net/project/crownos/v0.5.0/crownos-2026.12.03-x86_64.iso))

Signed with the CrownOS ISO key \`D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5\`. To verify:

\`\`\`sh
gpg --recv-keys D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5
\`\`\`

### Highlights

The launcher works out of the box. Press Super+Space to open it.`;

		const parsed = extractFromReleaseBody(sampleBody);
		expect(parsed.isoUrl).toBe("https://download.crownos.org/crownos-2026.12.03-x86_64.iso");
		expect(parsed.mirrorUrl).toBe(
			"https://downloads.sourceforge.net/project/crownos/v0.5.0/crownos-2026.12.03-x86_64.iso",
		);
		expect(parsed.gpgFingerprint).toBe("D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5");
		expect(parsed.highlights).toContain("The launcher works out of the box.");
	});

	it("infers channel from tag suffix", () => {
		expect(inferChannel("v0.5.0", false)).toBe("stable");
		expect(inferChannel("v0.6.0-beta.1", true)).toBe("beta");
		expect(inferChannel("v0.6.0-alpha.2", true)).toBe("alpha");
	});

	it("parses Atom release feed fallback while ignoring repo-* tags", () => {
		const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <entry>
    <link rel="alternate" type="text/html" href="https://github.com/Crown-OS/crownos-iso/releases/tag/repo-v0.5.0"/>
    <title>repo-v0.5.0</title>
    <updated>2026-12-03T16:08:13Z</updated>
    <content type="html">&lt;p&gt;Repo snapshot&lt;/p&gt;</content>
  </entry>
  <entry>
    <link rel="alternate" type="text/html" href="https://github.com/Crown-OS/crownos-iso/releases/tag/v0.4.0"/>
    <title>v0.4.0</title>
    <updated>2026-11-25T17:09:59Z</updated>
    <content type="html">&lt;p&gt;Download: &lt;a href=&quot;https://download.crownos.org/crownos-2026.11.25-x86_64.iso&quot;&gt;crownos-2026.11.25-x86_64.iso&lt;/a&gt; (mirror: &lt;a href=&quot;https://downloads.sourceforge.net/project/crownos/v0.4.0/crownos-2026.11.25-x86_64.iso&quot;&gt;SourceForge&lt;/a&gt;)&lt;/p&gt;&lt;p&gt;Signed with the CrownOS ISO key &lt;code&gt;D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5&lt;/code&gt;.&lt;/p&gt;&lt;h2&gt;Highlights&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;Faster boot.&lt;/li&gt;&lt;/ul&gt;</content>
  </entry>
</feed>`;
		const parsed = parseAtomReleasesXml("Crown-OS/crownos-iso", sampleXml);
		expect(parsed).toHaveLength(1);
		expect(parsed[0]).toMatchObject({
			tag: "v0.4.0",
			isoUrl: "https://download.crownos.org/crownos-2026.11.25-x86_64.iso",
			mirrorUrl:
				"https://downloads.sourceforge.net/project/crownos/v0.4.0/crownos-2026.11.25-x86_64.iso",
			gpgFingerprint: "D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5",
			highlights: "Faster boot.",
		});
		expect(parsed[0]?.shaUrls[0]).toContain("crownos-2026.11.25-x86_64.iso.sha256");
	});

	it("parses SHA256SUMS entries and GitHub expanded_assets links for Windows installers", () => {
		const sums =
			`${"b".repeat(64)}  crown-os-imager-0.1.0-x86_64-windows-setup.exe\n` +
			`${"c".repeat(64)}  crown-os-imager-0.1.0-x86_64-windows.msi\n`;
		const map = parseSha256Sums(sums);
		expect(map.get("crown-os-imager-0.1.0-x86_64-windows-setup.exe")).toBe("b".repeat(64));
		expect(map.get("crown-os-imager-0.1.0-x86_64-windows.msi")).toBe("c".repeat(64));

		const html = `
      <a href="/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows-setup.exe">exe</a>
      <a href="/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/SHA256SUMS">SHA256SUMS</a>
    `;
		const parsedAssets = parseExpandedAssetsHtml(html);
		expect(parsedAssets).toHaveLength(2);
		expect(parsedAssets[0]?.browser_download_url).toBe(
			"https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows-setup.exe",
		);
	});
});

describe("Admin auth, token regeneration, webhook & manifest flow", () => {
	it("initializes tokens once, regenerates both tokens, and publishes manifest", async () => {
		const bootBefore = await SELF.fetch("https://example.com/api/admin/bootstrap-status");
		expect(await bootBefore.json()).toMatchObject({
			adminInitialized: false,
			cloudflareAuthEnabled: true,
			emailAuthEnabled: true,
			accessTeamDomain: "dkydivyansh.cloudflareaccess.com",
		});

		const initRes = await SELF.fetch("https://example.com/api/admin/init", {
			method: "POST",
		});
		expect(initRes.status).toBe(200);
		const initData = await initRes.json<{
			adminToken: string;
			webhookToken: string;
		}>();
		expect(initData.adminToken.startsWith("crown_adm_")).toBe(true);
		expect(initData.webhookToken.startsWith("crown_whk_")).toBe(true);

		const secondInit = await SELF.fetch("https://example.com/api/admin/init", {
			method: "POST",
		});
		expect(secondInit.status).toBe(409);

		const unauthState = await SELF.fetch("https://example.com/api/admin/state");
		expect(unauthState.status).toBe(401);

		const authState = await SELF.fetch("https://example.com/api/admin/state", {
			headers: { Authorization: `Bearer ${initData.adminToken}` },
		});
		expect(authState.status).toBe(200);

		const regenWebhook = await SELF.fetch("https://example.com/api/admin/tokens/regenerate", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${initData.adminToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ target: "webhook" }),
		});
		expect(regenWebhook.status).toBe(200);
		const newWebhook = await regenWebhook.json<{ token: string }>();
		expect(newWebhook.token).not.toBe(initData.webhookToken);

		const oldWebhookAttempt = await SELF.fetch("https://example.com/api/webhook/release", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${initData.webhookToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({}),
		});
		expect(oldWebhookAttempt.status).toBe(401);

		const repoTagAttempt = await SELF.fetch("https://example.com/api/webhook/release", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${newWebhook.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				tag: "repo-v0.5.0",
				isoUrl: "https://download.crownos.org/crownos-2026.12.03-x86_64.iso",
			}),
		});
		expect(repoTagAttempt.status).toBe(400);

		const draftWebhook = await SELF.fetch("https://example.com/api/webhook/release", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${newWebhook.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				tag: "v0.5.0",
				name: "CrownOS v0.5.0",
				channel: "stable",
				isoUrl: "https://download.crownos.org/crownos-2026.12.03-x86_64.iso",
				mirrorUrl:
					"https://downloads.sourceforge.net/project/crownos/v0.5.0/crownos-2026.12.03-x86_64.iso",
				sha256: "a".repeat(64),
				gpgFingerprint: "D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5",
				sizeBytes: 2576980377,
			}),
		});
		expect(draftWebhook.status).toBe(202);

		const publishRes = await SELF.fetch("https://example.com/api/admin/releases", {
			method: "PUT",
			headers: {
				Authorization: `Bearer ${initData.adminToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				draftIndex: 0,
				entry: {
					tag: "v0.5.0",
					name: "CrownOS v0.5.0",
					channel: "stable",
					arch: "x86_64",
					tags: ["x86_64", "stable"],
					isLatest: false,
					recommended: true,
					deprecated: false,
					isoUrl: "https://download.crownos.org/crownos-2026.12.03-x86_64.iso",
					mirrorUrl:
						"https://downloads.sourceforge.net/project/crownos/v0.5.0/crownos-2026.12.03-x86_64.iso",
					sha256: "a".repeat(64),
					gpgFingerprint: "D9495DC2C8125886FF2A8A192E6C624C6DD3D5B5",
					sizeBytes: 2576980377,
					releaseDate: "2026-12-03T00:00:00Z",
					releaseUrl: "https://github.com/Crown-OS/crownos-iso/releases/tag/v0.5.0",
					highlights: "Initial test release",
				},
			}),
		});
		expect(publishRes.status).toBe(200);

		const manifestRes = await SELF.fetch("https://example.com/manifest.json");
		expect(manifestRes.status).toBe(200);
		const manifest = await manifestRes.json<{
			images: Array<{ tag: string; isLatest: boolean; recommended: boolean }>;
		}>();
		expect(manifest.images).toHaveLength(1);
		expect(manifest.images[0]).toMatchObject({
			tag: "v0.5.0",
			isLatest: true,
			recommended: true,
		});

		const regenAdmin = await SELF.fetch("https://example.com/api/admin/tokens/regenerate", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${initData.adminToken}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ target: "admin" }),
		});
		expect(regenAdmin.status).toBe(200);
		const newAdmin = await regenAdmin.json<{ token: string }>();

		const oldAdminAttempt = await SELF.fetch("https://example.com/api/admin/state", {
			headers: { Authorization: `Bearer ${initData.adminToken}` },
		});
		expect(oldAdminAttempt.status).toBe(401);

		const newAdminAttempt = await SELF.fetch("https://example.com/api/admin/state", {
			headers: { Authorization: `Bearer ${newAdmin.token}` },
		});
		expect(newAdminAttempt.status).toBe(200);

		const switchChanRes = await SELF.fetch("https://example.com/api/admin/releases/channel", {
			method: "PATCH",
			headers: {
				Authorization: `Bearer ${newAdmin.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({ tag: "v0.5.0", channel: "beta" }),
		});
		expect(switchChanRes.status).toBe(200);
		const switchedManifest = await switchChanRes.json<{
			manifest: { images: Array<{ tag: string; channel: string; tags: string[] }> };
		}>();
		expect(switchedManifest.manifest.images[0]).toMatchObject({
			tag: "v0.5.0",
			channel: "beta",
			tags: ["x86_64", "beta"],
		});

		const blockedEmail = await SELF.fetch("https://example.com/api/admin/auth/email/request", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: "intruder@example.com" }),
		});
		expect(blockedEmail.status).toBe(403);

		const allowedEmail = await SELF.fetch("https://example.com/api/admin/auth/email/request", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: "mrdkydiv@gmail.com" }),
		});
		expect(allowedEmail.status).toBe(200);
		expect(await allowedEmail.json()).toMatchObject({
			ok: true,
			mode: "cloudflare_access_otp",
		});

		const installerPayload = {
			tag: "v0.1.0",
			version: "0.1.0",
			prerelease: false,
			releaseUrl: "https://github.com/dkydivyansh/Crown-OS-Imager/releases/tag/v0.1.0",
			syncLauncher: true,
			artifacts: [
				{
					platform: "windows",
					arch: "x86_64",
					format: "msi",
					fileName: "crown-os-imager-0.1.0-x86_64-windows.msi",
					url: "https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows.msi",
					sha256: "c".repeat(64),
					sha256Url:
						"https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows.msi.sha256",
					sizeBytes: 12345678,
				},
				{
					platform: "windows",
					arch: "x86_64",
					format: "exe",
					fileName: "crown-os-imager-0.1.0-x86_64-windows-setup.exe",
					url: "https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows-setup.exe",
					sha256: "b".repeat(64),
					sha256Url:
						"https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows-setup.exe.sha256",
					sizeBytes: 9876543,
				},
			],
		};

		const unauthWebhookInstaller = await SELF.fetch("https://example.com/api/webhook/installer", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(installerPayload),
		});
		expect(unauthWebhookInstaller.status).toBe(401);

		const adminTokenOnWebhook = await SELF.fetch("https://example.com/api/webhook/installer", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${newAdmin.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(installerPayload),
		});
		expect(adminTokenOnWebhook.status).toBe(401);

		const putInstaller = await SELF.fetch("https://example.com/api/webhook/installer", {
			method: "POST",
			headers: {
				Authorization: `Bearer ${newWebhook.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(installerPayload),
		});
		expect(putInstaller.status).toBe(200);

		const adminUpdateInstaller = await SELF.fetch("https://example.com/api/admin/installer", {
			method: "PUT",
			headers: {
				Authorization: `Bearer ${newAdmin.token}`,
				"Content-Type": "application/json",
			},
			body: JSON.stringify(installerPayload),
		});
		expect(adminUpdateInstaller.status).toBe(200);

		for (const endpoint of ["/installer/latest.json", "/api/installer/latest"]) {
			const latestRes = await SELF.fetch(`https://example.com${endpoint}`);
			expect(latestRes.status).toBe(200);
			const latestJson = await latestRes.json<{
				version: string;
				tag: string;
				installerUrl: string;
				sha256: string;
				sha256Url: string;
				artifacts: Array<{ format: string }>;
			}>();
			expect(latestJson).toMatchObject({
				version: "0.1.0",
				tag: "v0.1.0",
				installerUrl:
					"https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows-setup.exe",
				sha256: "b".repeat(64),
				sha256Url:
					"https://github.com/dkydivyansh/Crown-OS-Imager/releases/download/v0.1.0/crown-os-imager-0.1.0-x86_64-windows-setup.exe.sha256",
			});
			expect(latestJson.artifacts).toHaveLength(2);
		}
	});
});

describe("Cloudflare Access JWT verification", () => {
	function toBase64Url(input: ArrayBuffer | string): string {
		const bytes =
			typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
		let bin = "";
		for (const b of bytes) bin += String.fromCharCode(b);
		return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
	}

	it("accepts valid RS256 Access JWT for allowlisted email and rejects invalid aud/email", async () => {
		const keyPair = (await crypto.subtle.generateKey(
			{
				name: "RSASSA-PKCS1-v1_5",
				modulusLength: 2048,
				publicExponent: new Uint8Array([1, 0, 1]),
				hash: "SHA-256",
			},
			true,
			["sign", "verify"],
		)) as CryptoKeyPair;
		const pubJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey & {
			kid?: string;
		};
		pubJwk.kid = "test-kid-1";

		const signJwt = async (payload: Record<string, unknown>): Promise<string> => {
			const header = toBase64Url(JSON.stringify({ alg: "RS256", kid: "test-kid-1" }));
			const body = toBase64Url(JSON.stringify(payload));
			const sig = await crypto.subtle.sign(
				"RSASSA-PKCS1-v1_5",
				keyPair.privateKey,
				new TextEncoder().encode(`${header}.${body}`),
			);
			return `${header}.${body}.${toBase64Url(sig)}`;
		};

		const now = Math.floor(Date.now() / 1000);
		const validJwt = await signJwt({
			iss: "https://dkydivyansh.cloudflareaccess.com",
			aud: ["aud-123"],
			email: "mrdkydiv@gmail.com",
			exp: now + 300,
			nbf: now - 10,
		});

		const verified = await verifyCloudflareAccessJwtWithKeys(validJwt, [pubJwk], {
			expectedIssuer: "https://dkydivyansh.cloudflareaccess.com",
			expectedAud: "aud-123",
			allowedEmails: ["mrdkydiv@gmail.com"],
		});
		expect(verified).toEqual({ email: "mrdkydiv@gmail.com" });

		const wrongAud = await verifyCloudflareAccessJwtWithKeys(validJwt, [pubJwk], {
			expectedIssuer: "https://dkydivyansh.cloudflareaccess.com",
			expectedAud: "wrong-aud",
			allowedEmails: ["mrdkydiv@gmail.com"],
		});
		expect(wrongAud).toBeNull();

		const unlistedEmailJwt = await signJwt({
			iss: "https://dkydivyansh.cloudflareaccess.com",
			aud: ["aud-123"],
			email: "stranger@example.com",
			exp: now + 300,
		});
		const rejectedEmail = await verifyCloudflareAccessJwtWithKeys(unlistedEmailJwt, [pubJwk], {
			expectedIssuer: "https://dkydivyansh.cloudflareaccess.com",
			expectedAud: "aud-123",
			allowedEmails: ["mrdkydiv@gmail.com"],
		});
		expect(rejectedEmail).toBeNull();
	});

	it("handles Cloudflare Access fallback routes and trailing slashes without 404", async () => {
		const adminSlash = await SELF.fetch("https://example.com/admin/");
		expect(adminSlash.status).toBe(200);

		const loginRoute = await SELF.fetch("https://example.com/login");
		expect(loginRoute.status).toBe(200);

		const cfLogin = await SELF.fetch(
			"https://example.com/cdn-cgi/access/login?redirect_url=%2Fadmin",
			{ redirect: "manual" },
		);
		expect(cfLogin.status).toBe(302);
		expect(cfLogin.headers.get("Location")).toBe(
			"https://dkydivyansh.cloudflareaccess.com/cdn-cgi/access/login/example.com?redirect_url=https%3A%2F%2Fexample.com%2Fadmin",
		);

		const cfLoginExternal = await SELF.fetch(
			"https://example.com/cdn-cgi/access/login?redirect_url=https%3A%2F%2Fevil.example%2Fsteal",
			{ redirect: "manual" },
		);
		expect(cfLoginExternal.status).toBe(302);
		expect(cfLoginExternal.headers.get("Location")).toBe(
			"https://dkydivyansh.cloudflareaccess.com/cdn-cgi/access/login/example.com?redirect_url=https%3A%2F%2Fexample.com%2Fadmin",
		);

		const cfLogout = await SELF.fetch("https://example.com/cdn-cgi/access/logout", {
			redirect: "manual",
		});
		expect(cfLogout.status).toBe(302);
		expect(cfLogout.headers.get("Location")).toBe(
			"https://dkydivyansh.cloudflareaccess.com/cdn-cgi/access/logout",
		);

		const cfAuthorized = await SELF.fetch("https://example.com/cdn-cgi/access/authorized", {
			redirect: "manual",
		});
		expect(cfAuthorized.status).toBe(302);
		expect(cfAuthorized.headers.get("Location")).toBe(
			"https://example.com/admin?cf_error=unprotected_host",
		);
	});
});
