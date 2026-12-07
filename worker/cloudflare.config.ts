import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "crownos-imager-api",
		compatibilityDate: "2026-12-03",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		observability: {
			enabled: true,
			logs: {
				enabled: true,
				headSamplingRate: 1,
			},
			traces: {
				enabled: true,
				headSamplingRate: 0.05,
			},
		},
		env: {
			MANIFEST_KV: bindings.kv({ id: "92d6e1fab716451481d7edad3aefdce4" }),
			GITHUB_REPO: bindings.text("Crown-OS/crownos-iso"),
			ACCESS_TEAM_DOMAIN: bindings.text("dkydivyansh.cloudflareaccess.com"),
			ACCESS_AUD: bindings.text(""),
			EMAIL_FROM: bindings.text("noreply@dkydivyansh.com"),
		},
	},
});
