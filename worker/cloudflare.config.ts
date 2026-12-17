import { bindings, defineConfig } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
	worker: {
		name: "crownos-imager-api",
		compatibilityDate: "2026-12-03",
		compatibilityFlags: ["nodejs_compat"],
		entrypoint,
		workersDev: true,
		domains: ["crownos-imager-api.sixthminds.com"],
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
			IMAGER_GITHUB_REPO: bindings.text("dkydivyansh/Crown-OS-Imager"),
			ACCESS_TEAM_DOMAIN: bindings.text("dkydivyansh.cloudflareaccess.com"),
			ACCESS_AUD: bindings.text("f4d9e753e27ffa6de502492b2062166a2c4ff7734658f212d0c398d661248971"),
			EMAIL_FROM: bindings.text("noreply@dkydivyansh.com"),
		},
	},
});
