import type { AuthConfig, AuthSession, TokenRecordMeta, TokenStatus } from "./types.ts";

export type TokenTarget = "admin" | "webhook";

interface StoredTokenRecord {
	hash: string;
	hint: string;
	rotatedAt: string;
}

interface StoredSessionRecord {
	email: string;
	createdAt: string;
}

interface StoredOtpRecord {
	hash: string;
	attempts: number;
	expiresAt: number;
}

interface AccessJwk extends JsonWebKey {
	kid?: string;
}

interface AccessCertsResponse {
	keys?: AccessJwk[];
}

interface AccessJwtPayload {
	aud?: string | string[];
	email?: string;
	exp?: number;
	iss?: string;
	nbf?: number;
}

const KEY_ADMIN_TOKEN = "auth:admin_token";
const KEY_WEBHOOK_TOKEN = "auth:webhook_token";
const KEY_AUTH_CONFIG = "config:auth";
const KEY_SESSION_PREFIX = "auth:session:";
const KEY_OTP_PREFIX = "auth:otp:";
const DEFAULT_ALLOWED_EMAILS = ["mrdkydiv@gmail.com", "hello@dkydivyansh.com"];
const JWKS_CACHE_TTL_MS = 300_000;

const jwksCache = new Map<string, { fetchedAt: number; keys: AccessJwk[] }>();

function tokenKey(target: TokenTarget): string {
	return target === "admin" ? KEY_ADMIN_TOKEN : KEY_WEBHOOK_TOKEN;
}

function tokenPrefix(target: TokenTarget): string {
	return target === "admin" ? "crown_adm_" : "crown_whk_";
}

export function generateToken(target: TokenTarget): string {
	const bytes = new Uint8Array(24);
	crypto.getRandomValues(bytes);
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
	return `${tokenPrefix(target)}${hex}`;
}

function generateSessionToken(): string {
	const bytes = new Uint8Array(24);
	crypto.getRandomValues(bytes);
	const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
	return `crown_ses_${hex}`;
}

function generateSixDigitOtp(): string {
	const bytes = new Uint32Array(1);
	crypto.getRandomValues(bytes);
	return String(bytes[0]! % 1_000_000).padStart(6, "0");
}

function buildHint(token: string): string {
	if (token.length <= 12) return "****";
	return `${token.slice(0, 12)}...${token.slice(-4)}`;
}

export async function sha256Hex(input: string): Promise<string> {
	const encoded = new TextEncoder().encode(input);
	const digest = await crypto.subtle.digest("SHA-256", encoded);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function timingSafeEqualStrings(a: string, b: string): Promise<boolean> {
	const encoder = new TextEncoder();
	const [hashA, hashB] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(a)),
		crypto.subtle.digest("SHA-256", encoder.encode(b)),
	]);
	return crypto.subtle.timingSafeEqual(hashA, hashB);
}

export function extractBearerToken(request: Request): string | null {
	const header = request.headers.get("Authorization");
	if (!header) return null;
	const match = /^Bearer\s+(.+)$/i.exec(header.trim());
	return match?.[1]?.trim() || null;
}

function normalizeHost(raw: string): string {
	return raw
		.trim()
		.replace(/^https?:\/\//i, "")
		.replace(/\/.*$/, "")
		.toLowerCase();
}

export function normalizeEmails(list: string[]): string[] {
	return Array.from(
		new Set(
			list.map((e) => e.trim().toLowerCase()).filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)),
		),
	);
}

export function defaultAuthConfig(defaults?: {
	accessTeamDomain?: string;
	accessAud?: string;
	emailFrom?: string;
}): AuthConfig {
	return {
		cloudflareAuthEnabled: true,
		accessTeamDomain: normalizeHost(
			defaults?.accessTeamDomain || "dkydivyansh.cloudflareaccess.com",
		),
		accessAud: (defaults?.accessAud || "").trim(),
		emailAuthEnabled: true,
		allowedEmails: [...DEFAULT_ALLOWED_EMAILS],
		emailFrom: (defaults?.emailFrom || "noreply@dkydivyansh.com").trim(),
	};
}

export async function getAuthConfig(
	kv: KVNamespace,
	defaults?: { accessTeamDomain?: string; accessAud?: string; emailFrom?: string },
): Promise<AuthConfig> {
	const base = defaultAuthConfig(defaults);
	const stored = await kv.get<Partial<AuthConfig>>(KEY_AUTH_CONFIG, "json");
	if (!stored) return base;
	return {
		cloudflareAuthEnabled: stored.cloudflareAuthEnabled ?? base.cloudflareAuthEnabled,
		accessTeamDomain: stored.accessTeamDomain
			? normalizeHost(stored.accessTeamDomain)
			: base.accessTeamDomain,
		accessAud: (stored.accessAud ?? base.accessAud).trim(),
		emailAuthEnabled: stored.emailAuthEnabled ?? base.emailAuthEnabled,
		allowedEmails: Array.isArray(stored.allowedEmails)
			? normalizeEmails(stored.allowedEmails)
			: base.allowedEmails,
		emailFrom: (stored.emailFrom || base.emailFrom).trim(),
	};
}

export async function saveAuthConfig(kv: KVNamespace, config: AuthConfig): Promise<AuthConfig> {
	const normalized: AuthConfig = {
		cloudflareAuthEnabled: Boolean(config.cloudflareAuthEnabled),
		accessTeamDomain: normalizeHost(config.accessTeamDomain || "dkydivyansh.cloudflareaccess.com"),
		accessAud: (config.accessAud || "").trim(),
		emailAuthEnabled: Boolean(config.emailAuthEnabled),
		allowedEmails: normalizeEmails(config.allowedEmails || []),
		emailFrom: (config.emailFrom || "noreply@dkydivyansh.com").trim(),
	};
	await kv.put(KEY_AUTH_CONFIG, JSON.stringify(normalized));
	return normalized;
}

export async function getTokenStatus(kv: KVNamespace): Promise<TokenStatus> {
	const [adminRaw, webhookRaw] = await Promise.all([
		kv.get<StoredTokenRecord>(KEY_ADMIN_TOKEN, "json"),
		kv.get<StoredTokenRecord>(KEY_WEBHOOK_TOKEN, "json"),
	]);

	const toMeta = (record: StoredTokenRecord | null): TokenRecordMeta =>
		record
			? { configured: true, hint: record.hint, rotatedAt: record.rotatedAt }
			: { configured: false, hint: null, rotatedAt: null };

	return {
		admin: toMeta(adminRaw),
		webhook: toMeta(webhookRaw),
	};
}

export async function saveToken(
	kv: KVNamespace,
	target: TokenTarget,
	plaintext: string,
): Promise<TokenRecordMeta> {
	const record: StoredTokenRecord = {
		hash: await sha256Hex(plaintext),
		hint: buildHint(plaintext),
		rotatedAt: new Date().toISOString(),
	};
	await kv.put(tokenKey(target), JSON.stringify(record));
	return {
		configured: true,
		hint: record.hint,
		rotatedAt: record.rotatedAt,
	};
}

export async function regenerateToken(
	kv: KVNamespace,
	target: TokenTarget,
): Promise<{ token: string; meta: TokenRecordMeta }> {
	const token = generateToken(target);
	const meta = await saveToken(kv, target, token);
	return { token, meta };
}

export async function verifyStoredToken(
	kv: KVNamespace,
	target: TokenTarget,
	provided: string | null,
	bootstrapSecret?: string,
): Promise<boolean> {
	if (!provided) return false;
	const stored = await kv.get<StoredTokenRecord>(tokenKey(target), "json");

	if (stored) {
		const providedHash = await sha256Hex(provided);
		return timingSafeEqualStrings(providedHash, stored.hash);
	}

	if (target === "admin" && bootstrapSecret && bootstrapSecret.trim().length > 0) {
		const matches = await timingSafeEqualStrings(provided, bootstrapSecret.trim());
		if (matches) {
			await saveToken(kv, "admin", bootstrapSecret.trim());
			return true;
		}
	}

	return false;
}

function base64UrlToUint8Array(input: string): Uint8Array {
	const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
	const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
	const binary = atob(padded);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}

function decodeJwtPart<T>(segment: string): T | null {
	try {
		const bytes = base64UrlToUint8Array(segment);
		return JSON.parse(new TextDecoder().decode(bytes)) as T;
	} catch {
		return null;
	}
}

function parseCookie(cookieHeader: string | null, name: string): string | null {
	if (!cookieHeader) return null;
	for (const part of cookieHeader.split(";")) {
		const idx = part.indexOf("=");
		if (idx <= 0) continue;
		const key = part.slice(0, idx).trim();
		if (key === name) {
			const raw = part.slice(idx + 1).trim();
			try {
				return decodeURIComponent(raw);
			} catch {
				return raw;
			}
		}
	}
	return null;
}

export function extractCloudflareAccessJwt(request: Request): string | null {
	const headerJwt = request.headers.get("Cf-Access-Jwt-Assertion")?.trim();
	if (headerJwt) return headerJwt;
	const cookieJwt = parseCookie(request.headers.get("Cookie"), "CF_Authorization");
	return cookieJwt?.trim() || null;
}

async function fetchAccessJwks(teamDomain: string, forceRefresh = false): Promise<AccessJwk[]> {
	const cached = jwksCache.get(teamDomain);
	if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_CACHE_TTL_MS) {
		return cached.keys;
	}
	const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, {
		headers: { Accept: "application/json" },
	});
	if (!res.ok) return [];
	const data = await res.json<AccessCertsResponse>();
	const keys = Array.isArray(data.keys) ? data.keys : [];
	jwksCache.set(teamDomain, { fetchedAt: Date.now(), keys });
	return keys;
}

export async function verifyCloudflareAccessJwtWithKeys(
	token: string,
	keys: AccessJwk[],
	options: { expectedIssuer: string; expectedAud?: string; allowedEmails?: string[] },
): Promise<{ email: string } | null> {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	const [headerB64, payloadB64, sigB64] = parts;
	if (!headerB64 || !payloadB64 || !sigB64) return null;

	const header = decodeJwtPart<{ alg?: string; kid?: string }>(headerB64);
	const payload = decodeJwtPart<AccessJwtPayload>(payloadB64);
	if (!header || !payload || header.alg !== "RS256") return null;

	const nowSec = Math.floor(Date.now() / 1000);
	if (typeof payload.exp !== "number" || nowSec >= payload.exp) return null;
	if (typeof payload.nbf === "number" && nowSec < payload.nbf - 30) return null;
	if (payload.iss !== options.expectedIssuer) return null;

	if (options.expectedAud && options.expectedAud.trim().length > 0) {
		const expectedAud = options.expectedAud.trim();
		const audList = Array.isArray(payload.aud) ? payload.aud : payload.aud ? [payload.aud] : [];
		if (!audList.includes(expectedAud)) return null;
	}

	const email = String(payload.email ?? "")
		.trim()
		.toLowerCase();
	if (!email) return null;
	if (options.allowedEmails && options.allowedEmails.length > 0) {
		if (!options.allowedEmails.includes(email)) return null;
	}

	const candidates = header.kid ? keys.filter((k) => k.kid === header.kid) : keys;
	const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
	const signature = base64UrlToUint8Array(sigB64);

	for (const jwk of candidates) {
		try {
			const cryptoKey = await crypto.subtle.importKey(
				"jwk",
				jwk,
				{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
				false,
				["verify"],
			);
			const verified = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, data);
			if (verified) return { email };
		} catch {
			continue;
		}
	}
	return null;
}

export async function verifyCloudflareAccessRequest(
	request: Request,
	config: AuthConfig,
): Promise<{ email: string } | null> {
	if (!config.cloudflareAuthEnabled || !config.accessTeamDomain) return null;
	const token = extractCloudflareAccessJwt(request);
	if (!token) return null;

	const issuer = `https://${normalizeHost(config.accessTeamDomain)}`;
	const opts = {
		expectedIssuer: issuer,
		expectedAud: config.accessAud,
		allowedEmails: config.allowedEmails,
	};

	const keys = await fetchAccessJwks(config.accessTeamDomain);
	const verified = await verifyCloudflareAccessJwtWithKeys(token, keys, opts);
	if (verified) return verified;

	const refreshedKeys = await fetchAccessJwks(config.accessTeamDomain, true);
	return verifyCloudflareAccessJwtWithKeys(token, refreshedKeys, opts);
}

export async function requestEmailOtp(
	kv: KVNamespace,
	config: AuthConfig,
	emailRaw: string,
	resendApiKey?: string,
): Promise<
	| { ok: true; mode: "direct_otp"; expiresInSeconds: number }
	| { ok: true; mode: "cloudflare_access_otp"; loginUrl: string }
	| { ok: false; status: number; error: string }
> {
	if (!config.emailAuthEnabled) {
		return { ok: false, status: 403, error: "Email authentication is disabled" };
	}

	const email = emailRaw.trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
		return { ok: false, status: 400, error: "Enter a valid email address" };
	}

	if (config.allowedEmails.length > 0 && !config.allowedEmails.includes(email)) {
		return { ok: false, status: 403, error: "Email address is not in the admin allowlist" };
	}

	const apiKey = resendApiKey?.trim();
	if (!apiKey) {
		const loginUrl = `https://${normalizeHost(config.accessTeamDomain)}`;
		return { ok: true, mode: "cloudflare_access_otp", loginUrl };
	}

	const code = generateSixDigitOtp();
	const otpKey = `${KEY_OTP_PREFIX}${await sha256Hex(email)}`;
	const record: StoredOtpRecord = {
		hash: await sha256Hex(`${email}:${code}`),
		attempts: 0,
		expiresAt: Date.now() + 600_000,
	};
	await kv.put(otpKey, JSON.stringify(record), { expirationTtl: 600 });

	const mailRes = await fetch("https://api.resend.com/emails", {
		method: "POST",
		headers: {
			Authorization: `Bearer ${apiKey}`,
			"Content-Type": "application/json",
		},
		body: JSON.stringify({
			from: config.emailFrom || "noreply@dkydivyansh.com",
			to: [email],
			subject: "CrownOS Imager Admin Login Code",
			text: `Your CrownOS Imager verification code is: ${code}\n\nThis code expires in 10 minutes.`,
		}),
	});

	if (!mailRes.ok) {
		await kv.delete(otpKey);
		return { ok: false, status: 502, error: `Email delivery failed (HTTP ${mailRes.status})` };
	}

	return { ok: true, mode: "direct_otp", expiresInSeconds: 600 };
}

export async function verifyEmailOtp(
	kv: KVNamespace,
	config: AuthConfig,
	emailRaw: string,
	codeRaw: string,
): Promise<
	{ ok: true; token: string; email: string } | { ok: false; status: number; error: string }
> {
	if (!config.emailAuthEnabled) {
		return { ok: false, status: 403, error: "Email authentication is disabled" };
	}

	const email = emailRaw.trim().toLowerCase();
	const code = codeRaw.trim();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^\d{6}$/.test(code)) {
		return { ok: false, status: 400, error: "Valid email and 6-digit code are required" };
	}

	const otpKey = `${KEY_OTP_PREFIX}${await sha256Hex(email)}`;
	const stored = await kv.get<StoredOtpRecord>(otpKey, "json");
	if (!stored || Date.now() > stored.expiresAt) {
		return { ok: false, status: 401, error: "Verification code expired or not found" };
	}

	const candidateHash = await sha256Hex(`${email}:${code}`);
	const matches = await timingSafeEqualStrings(candidateHash, stored.hash);
	if (!matches) {
		const nextAttempts = stored.attempts + 1;
		if (nextAttempts >= 5) {
			await kv.delete(otpKey);
			return { ok: false, status: 401, error: "Too many invalid attempts; request a new code" };
		}
		await kv.put(otpKey, JSON.stringify({ ...stored, attempts: nextAttempts }), {
			expirationTtl: 600,
		});
		return { ok: false, status: 401, error: "Invalid verification code" };
	}

	await kv.delete(otpKey);
	const token = generateSessionToken();
	const sessionKey = `${KEY_SESSION_PREFIX}${await sha256Hex(token)}`;
	const session: StoredSessionRecord = {
		email,
		createdAt: new Date().toISOString(),
	};
	await kv.put(sessionKey, JSON.stringify(session), { expirationTtl: 86_400 });
	return { ok: true, token, email };
}

export async function verifyEmailSessionToken(
	kv: KVNamespace,
	token: string | null,
): Promise<{ email: string } | null> {
	if (!token || !token.startsWith("crown_ses_")) return null;
	const sessionKey = `${KEY_SESSION_PREFIX}${await sha256Hex(token)}`;
	const stored = await kv.get<StoredSessionRecord>(sessionKey, "json");
	return stored ? { email: stored.email } : null;
}

export async function revokeEmailSessionToken(
	kv: KVNamespace,
	token: string | null,
): Promise<void> {
	if (!token || !token.startsWith("crown_ses_")) return;
	await kv.delete(`${KEY_SESSION_PREFIX}${await sha256Hex(token)}`);
}

export async function authenticateAdminRequest(
	request: Request,
	kv: KVNamespace,
	authConfig: AuthConfig,
	bootstrapSecret?: string,
): Promise<{ authorized: true; session: AuthSession } | { authorized: false }> {
	const bearer = extractBearerToken(request);
	if (bearer) {
		if (bearer.startsWith("crown_ses_")) {
			if (!authConfig.emailAuthEnabled) return { authorized: false };
			const ses = await verifyEmailSessionToken(kv, bearer);
			if (ses) {
				return { authorized: true, session: { method: "email_otp", email: ses.email } };
			}
			return { authorized: false };
		}

		const bearerOk = await verifyStoredToken(kv, "admin", bearer, bootstrapSecret);
		if (bearerOk) {
			return { authorized: true, session: { method: "bearer", email: null } };
		}
	}

	const cfIdentity = await verifyCloudflareAccessRequest(request, authConfig);
	if (cfIdentity) {
		return {
			authorized: true,
			session: { method: "cloudflare_access", email: cfIdentity.email },
		};
	}

	return { authorized: false };
}
