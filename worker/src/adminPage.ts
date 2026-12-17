export const ADMIN_HTML = `<!doctype html>
<html lang="en" class="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CrownOS Imager · Admin</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: #000000;
      color: #f4f4f5;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
    .shell { max-width: 1120px; margin: 0 auto; padding: 28px 24px 64px; }
    .card {
      background: rgba(255, 255, 255, 0.03);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 18px;
      padding: 20px;
      backdrop-filter: blur(18px);
    }
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .grid2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 14px; }
    .stack { display: flex; flex-direction: column; gap: 12px; }
    h1, h2, h3 { margin: 0; font-weight: 600; letter-spacing: -0.02em; }
    h1 { font-size: 22px; }
    h2 { font-size: 16px; }
    label { display: block; font-size: 12px; color: #a1a1aa; margin-bottom: 6px; }
    input[type="text"], input[type="email"], input[type="password"], input[type="number"], select, textarea {
      width: 100%;
      background: rgba(0, 0, 0, 0.55);
      border: 1px solid rgba(255, 255, 255, 0.12);
      border-radius: 12px;
      color: #f4f4f5;
      padding: 9px 12px;
      font-size: 13px;
      font-family: inherit;
      outline: none;
    }
    select.inline-select {
      width: auto;
      padding: 7px 10px;
      border-radius: 10px;
      font-size: 12px;
      background: rgba(255, 255, 255, 0.06);
    }
    input:focus, select:focus, textarea:focus { border-color: rgba(255, 255, 255, 0.45); }
    textarea { min-height: 70px; resize: vertical; }
    button {
      cursor: pointer;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      color: #f4f4f5;
      padding: 9px 14px;
      font-size: 12.5px;
      font-weight: 500;
      transition: background 0.15s ease, border-color 0.15s ease;
    }
    button:hover:not(:disabled) { background: rgba(255, 255, 255, 0.12); border-color: rgba(255, 255, 255, 0.28); }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    button.primary { background: #ffffff; color: #09090b; border-color: #ffffff; font-weight: 600; }
    button.primary:hover:not(:disabled) { background: #e4e4e7; }
    button.danger { border-color: rgba(239, 68, 68, 0.4); background: rgba(239, 68, 68, 0.12); color: #fca5a5; }
    button.danger:hover:not(:disabled) { background: rgba(239, 68, 68, 0.22); }
    .tabs { display: flex; gap: 6px; padding: 5px; border-radius: 14px; border: 1px solid rgba(255,255,255,0.1); background: rgba(255,255,255,0.03); flex-wrap: wrap; }
    .tab, .auth-tab, .chan-pill { border: none; background: transparent; color: #a1a1aa; padding: 8px 14px; border-radius: 10px; }
    .tab.active, .auth-tab.active, .chan-pill.active { background: rgba(255,255,255,0.12); color: #ffffff; }
    .badge {
      display: inline-flex; align-items: center; gap: 4px;
      border-radius: 999px; padding: 2px 9px; font-size: 11px; font-weight: 500;
      border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.06); color: #e4e4e7;
    }
    .badge.ok { border-color: rgba(52, 211, 153, 0.4); background: rgba(16, 185, 129, 0.14); color: #6ee7b7; }
    .badge.amber { border-color: rgba(251, 191, 36, 0.35); background: rgba(251, 191, 36, 0.12); color: #fcd34d; }
    .badge.warn { border-color: rgba(248, 113, 113, 0.35); background: rgba(248, 113, 113, 0.12); color: #fca5a5; }
    .muted { color: #a1a1aa; font-size: 12px; }
    .hidden { display: none !important; }
    pre {
      margin: 0; padding: 14px; border-radius: 12px; overflow: auto;
      background: rgba(0,0,0,0.65); border: 1px solid rgba(255,255,255,0.08);
      font-size: 11.5px; line-height: 1.5; color: #d4d4d8;
    }
    .checkline { display: flex; align-items: center; gap: 8px; font-size: 13px; color: #e4e4e7; cursor: pointer; }
    .checkline input { width: auto; }
    .toast {
      position: fixed; bottom: 20px; right: 20px; z-index: 60;
      padding: 10px 16px; border-radius: 12px; font-size: 12.5px;
      background: #18181b; border: 1px solid rgba(255,255,255,0.2); color: #fff;
      box-shadow: 0 12px 30px rgba(0,0,0,0.7);
    }
  </style>
</head>
<body>
  <div class="shell stack" style="gap: 20px;">
    <div class="row">
      <div class="row" style="gap: 12px;">
        <svg viewBox="16 18 272 213" width="26" height="20" fill="#ffffff" aria-hidden="true">
          <path d="M16 18L125.98 115.041L152 18L178.02 115.041L288 18C288 18 282.702 36.957 271.848 61.6117L209.114 231L190.96 163.296C179.106 169.399 166.126 173 152 173C137.874 173 124.894 169.399 113.04 163.296L94.8863 231L32.152 61.6117C21.2977 36.957 16 18 16 18Z"/>
        </svg>
        <div>
          <h1>CrownOS Imager Control Plane</h1>
          <div class="muted">Release validation, channel switching, launcher settings &amp; auth control</div>
        </div>
      </div>
      <div id="authHeaderActions" class="row hidden">
        <span id="sessionBadge" class="badge ok">Authenticated</span>
        <a href="/manifest.json" target="_blank" rel="noopener"><button type="button">View /manifest.json</button></a>
        <button type="button" id="signOutBtn">Sign Out</button>
      </div>
    </div>

    <div id="authCard" class="card stack" style="max-width: 520px; margin: 36px auto; width: 100%;">
      <h2 id="authTitle">Admin Authentication</h2>
      <p id="authSubtitle" class="muted" style="margin: 0;"></p>
      <div class="tabs" style="justify-content: stretch;">
        <button type="button" class="auth-tab active" style="flex:1;" data-auth="bearer">Bearer Token</button>
        <button type="button" class="auth-tab" style="flex:1;" data-auth="cloudflare">Cloudflare Auth</button>
        <button type="button" class="auth-tab" style="flex:1;" data-auth="email">Email Auth</button>
      </div>

      <div id="authPanel-bearer" class="stack">
        <div id="setupBox" class="stack hidden">
          <button type="button" id="initTokensBtn" class="primary">Initialize Admin &amp; Webhook Tokens</button>
        </div>
        <div>
          <label for="tokenInput">Admin Bearer Token</label>
          <input id="tokenInput" type="password" placeholder="crown_adm_..." />
        </div>
        <button type="button" id="loginBtn" class="primary">Sign In with Bearer Token</button>
      </div>

      <div id="authPanel-cloudflare" class="stack hidden">
        <div class="muted" id="cfAuthInfo">Sign in via Cloudflare Zero Trust Access (Google SSO or One-Time Email PIN).</div>
        <button type="button" id="cfAccessLoginBtn" class="primary">Continue with Cloudflare Access</button>
      </div>

      <div id="authPanel-email" class="stack hidden">
        <div>
          <label for="emailAuthInput">Authorized Admin Email</label>
          <input id="emailAuthInput" type="email" placeholder="mrdkydiv@gmail.com" />
        </div>
        <button type="button" id="emailRequestBtn" class="primary">Send Verification Code</button>
        <div id="emailOtpVerifyBox" class="stack hidden">
          <div>
            <label for="emailOtpInput">6-Digit Email Code</label>
            <input id="emailOtpInput" type="text" class="mono" placeholder="123456" />
          </div>
          <button type="button" id="emailVerifyBtn" class="primary">Verify Code &amp; Sign In</button>
        </div>
        <div id="emailAccessRedirectBox" class="stack hidden">
          <div class="muted">Email verified against allowlist. Complete login with Cloudflare Access One-Time PIN:</div>
          <button type="button" id="emailAccessGoBtn" class="primary">Open Cloudflare Access Email PIN</button>
        </div>
      </div>
    </div>

    <div id="revealedTokensBanner" class="card stack hidden" style="border-color: rgba(251, 191, 36, 0.4);">
      <div class="row">
        <h2>Copy Generated Token(s) Now</h2>
        <button type="button" id="dismissRevealedBtn">Dismiss</button>
      </div>
      <div class="muted">Plaintext tokens are shown only once. Store them safely before dismissing.</div>
      <div id="revealedTokensContent" class="stack"></div>
    </div>

    <div id="dashboard" class="stack hidden" style="gap: 18px;">
      <div class="row">
        <div class="tabs">
          <button type="button" class="tab active" data-tab="releases">Releases &amp; GitHub Sync</button>
          <button type="button" class="tab" data-tab="launcher">Launcher Settings</button>
          <button type="button" class="tab" data-tab="tokens">Tokens &amp; Auth</button>
          <button type="button" class="tab" data-tab="revisions">Manifest &amp; Revisions</button>
        </div>
      </div>

      <section id="tab-releases" class="stack" style="gap: 16px;">
        <div class="card stack">
          <div class="row">
            <div>
              <h2>GitHub Release Parser &amp; Validator</h2>
              <div class="muted">Fetches <span class="mono">v*</span> releases from GitHub (ignores <span class="mono">repo-*</span> tags), marks already added builds, and lets you switch channels inline.</div>
            </div>
            <div class="row">
              <button type="button" id="syncGithubBtn" class="primary">Fetch from GitHub Releases</button>
              <button type="button" id="newManualReleaseBtn">Add Manual Release</button>
            </div>
          </div>
          <div id="syncCandidatesWrap" class="stack hidden"></div>
        </div>

        <div id="draftsCard" class="card stack hidden">
          <h2>Pending Webhook Drafts</h2>
          <div id="draftsList" class="stack"></div>
        </div>

        <div id="editorCard" class="card stack hidden">
          <div class="row">
            <h2 id="editorHeading">Validate &amp; Edit Release</h2>
            <button type="button" id="closeEditorBtn">Close</button>
          </div>
          <div class="grid2">
            <div><label>Tag</label><input id="edTag" type="text" placeholder="v0.5.0" /></div>
            <div><label>Display Name</label><input id="edName" type="text" placeholder="CrownOS v0.5.0" /></div>
            <div>
              <label>Channel</label>
              <select id="edChannel">
                <option value="stable">stable</option>
                <option value="beta">beta</option>
                <option value="alpha">alpha</option>
                <option value="testing">testing</option>
              </select>
            </div>
            <div><label>Architecture</label><input id="edArch" type="text" placeholder="x86_64" /></div>
            <div><label>Tags (comma separated)</label><input id="edTags" type="text" placeholder="x86_64, stable" /></div>
            <div><label>Size (bytes)</label><input id="edSize" type="number" min="0" /></div>
          </div>
          <div class="grid2">
            <div><label>Primary ISO URL</label><input id="edIsoUrl" type="text" placeholder="https://download.crownos.org/..." /></div>
            <div><label>Mirror ISO URL</label><input id="edMirrorUrl" type="text" placeholder="https://downloads.sourceforge.net/..." /></div>
          </div>
          <div class="grid2">
            <div><label>SHA-256 Digest (64 hex chars)</label><input id="edSha256" type="text" class="mono" /></div>
            <div><label>GPG Signing Fingerprint (40 hex chars)</label><input id="edGpg" type="text" class="mono" /></div>
          </div>
          <div class="grid2">
            <div><label>Release Date (ISO-8601)</label><input id="edDate" type="text" /></div>
            <div><label>GitHub Release URL</label><input id="edReleaseUrl" type="text" /></div>
          </div>
          <div><label>Highlights</label><textarea id="edHighlights"></textarea></div>
          <div class="row">
            <div class="row" style="gap: 18px;">
              <label class="checkline"><input id="edRecommended" type="checkbox" /> Mark as Recommended</label>
              <label class="checkline"><input id="edDeprecated" type="checkbox" /> Deprecated (hidden from Imager)</label>
            </div>
            <div class="row">
              <button type="button" id="verifyReleaseBtn">Verify Links &amp; Size</button>
              <button type="button" id="saveReleaseBtn" class="primary">Publish Release</button>
            </div>
          </div>
          <div id="verifyResultBox" class="hidden"></div>
        </div>

        <div class="card stack">
          <div class="row">
            <h2>Published Releases</h2>
            <div id="channelFilterTabs" class="tabs"></div>
          </div>
          <div id="releasesList" class="stack"></div>
        </div>
      </section>

      <section id="tab-launcher" class="card stack hidden" style="gap: 16px;">
        <h2>Launcher Settings</h2>
        <div class="grid2">
          <div><label>Minimum App Version</label><input id="setMinVer" type="text" /></div>
          <div><label>Latest App Version</label><input id="setLatestVer" type="text" /></div>
          <div><label>Update Download URL</label><input id="setUpdateUrl" type="text" /></div>
          <div><label>Recommended Release Tag Override</label><input id="setRecTag" type="text" placeholder="Auto (latest stable)" /></div>
        </div>
        <div class="row" style="gap: 20px;">
          <label class="checkline"><input id="setForceUpdate" type="checkbox" /> Force update below minimum version</label>
          <label class="checkline"><input id="setAutoWebhook" type="checkbox" /> Auto-publish incoming GitHub webhook (off = save as draft)</label>
        </div>
        <div>
          <label>Visible Channels in Imager</label>
          <div class="row" style="justify-content: flex-start; gap: 18px;">
            <label class="checkline"><input class="chanCheck" type="checkbox" value="stable" /> stable</label>
            <label class="checkline"><input class="chanCheck" type="checkbox" value="beta" /> beta</label>
            <label class="checkline"><input class="chanCheck" type="checkbox" value="alpha" /> alpha</label>
            <label class="checkline"><input class="chanCheck" type="checkbox" value="testing" /> testing</label>
          </div>
        </div>
        <hr style="border: 0; border-top: 1px solid rgba(255,255,255,0.08); width: 100%;" />
        <h2>Notice Banner</h2>
        <div class="grid2">
          <div>
            <label>Notice Level</label>
            <select id="setNoticeLevel">
              <option value="info">info</option>
              <option value="warning">warning</option>
              <option value="maintenance">maintenance</option>
            </select>
          </div>
          <div><label>Notice Title</label><input id="setNoticeTitle" type="text" /></div>
          <div><label>Link URL (optional)</label><input id="setNoticeLink" type="text" /></div>
        </div>
        <div><label>Notice Message</label><textarea id="setNoticeMsg"></textarea></div>
        <div class="row">
          <div class="row" style="gap: 18px;">
            <label class="checkline"><input id="setNoticeEnabled" type="checkbox" /> Enable notice banner</label>
            <label class="checkline"><input id="setNoticeDismiss" type="checkbox" /> Dismissible</label>
          </div>
          <button type="button" id="saveLauncherBtn" class="primary">Save &amp; Publish Settings</button>
        </div>
        <hr style="border: 0; border-top: 1px solid rgba(255,255,255,0.08); width: 100%;" />
        <div class="row">
          <div>
            <h2>Latest Installer API (<span class="mono">/installer/latest.json</span>)</h2>
            <div class="muted">Public URI and SHA-256 signature endpoint synced from GitHub releases or CI.</div>
          </div>
          <div class="row">
            <a href="/installer/latest.json" target="_blank" rel="noopener"><button type="button">View JSON</button></a>
            <button type="button" id="syncInstallerBtn">Sync Installer from GitHub</button>
          </div>
        </div>
        <div id="installerSummary" class="stack muted"></div>
      </section>

      <section id="tab-tokens" class="stack hidden" style="gap: 16px;">
        <div class="grid2">
          <div class="card stack">
            <div class="row">
              <h2>Admin Bearer Token</h2>
              <span id="adminTokenBadge" class="badge">Active</span>
            </div>
            <div class="muted">Used for CLI calls or Bearer Token login on <span class="mono">/api/admin/*</span>.</div>
            <div id="adminTokenMeta" class="mono muted"></div>
            <button type="button" id="regenAdminBtn" class="danger">Regenerate Admin Token</button>
          </div>
          <div class="card stack">
            <div class="row">
              <h2>Webhook Bearer Token</h2>
              <span id="webhookTokenBadge" class="badge">Active</span>
            </div>
            <div class="muted">Used by GitHub Actions (<span class="mono">IMAGER_WEBHOOK_TOKEN</span>) to call <span class="mono">POST /api/webhook/release</span>.</div>
            <div id="webhookTokenMeta" class="mono muted"></div>
            <button type="button" id="regenWebhookBtn" class="primary">Regenerate Webhook Token</button>
          </div>
        </div>

        <div class="card stack">
          <h2>Cloudflare Access &amp; Email Auth</h2>
          <div class="grid2">
            <div><label>Cloudflare Access Team Domain</label><input id="authTeamDomain" type="text" placeholder="dkydivyansh.cloudflareaccess.com" /></div>
            <div><label>Access Application AUD Tag (optional)</label><input id="authAccessAud" type="text" class="mono" placeholder="Leave blank or paste AUD tag" /></div>
            <div><label>Allowed Admin Emails (comma separated)</label><input id="authAllowedEmails" type="text" placeholder="mrdkydiv@gmail.com, hello@dkydivyansh.com" /></div>
            <div><label>Email OTP From Address</label><input id="authEmailFrom" type="text" placeholder="noreply@dkydivyansh.com" /></div>
          </div>
          <div class="row">
            <div class="row" style="gap: 18px;">
              <label class="checkline"><input id="authCfEnabled" type="checkbox" /> Enable Cloudflare Access Auth</label>
              <label class="checkline"><input id="authEmailEnabled" type="checkbox" /> Enable Email Auth</label>
            </div>
            <button type="button" id="saveAuthBtn" class="primary">Save Auth Settings</button>
          </div>
        </div>

        <div class="card stack">
          <h2>GitHub Actions Step for publish.yml</h2>
          <pre id="workflowSnippet" class="mono"></pre>
        </div>
      </section>

      <section id="tab-revisions" class="stack hidden" style="gap: 16px;">
        <div class="card stack">
          <div class="row">
            <h2>Live Manifest Output (/manifest.json)</h2>
            <button type="button" id="refreshManifestBtn">Refresh</button>
          </div>
          <pre id="manifestPreview" class="mono"></pre>
        </div>
        <div class="card stack">
          <h2>Revision History</h2>
          <div id="revisionsList" class="stack"></div>
        </div>
      </section>
    </div>
  </div>
  <div id="toast" class="toast hidden"></div>

  <script>
    const TOKEN_KEY = "crownos_admin_token";
    const CHANNELS = ["stable", "beta", "alpha", "testing"];
    let adminToken = sessionStorage.getItem(TOKEN_KEY) || "";
    let bootstrapInfo = null;
    let state = null;
    let lastCandidates = null;
    let currentChannelFilter = "all";
    let editingOriginalTag = null;
    let editingDraftIndex = null;

    const $ = (id) => document.getElementById(id);

    function showToast(msg) {
      const el = $("toast");
      el.textContent = msg;
      el.classList.remove("hidden");
      clearTimeout(window.__toastTimer);
      window.__toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
    }

    function esc(str) {
      return String(str ?? "").replace(/[&<>"']/g, (m) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m]));
    }

    function fmtBytes(n) {
      if (!n || n <= 0) return "0 B";
      const gb = n / (1024 ** 3);
      return gb >= 1 ? gb.toFixed(2) + " GB" : (n / (1024 ** 2)).toFixed(1) + " MB";
    }

    function buildChannelSelect(currentChannel) {
      const sel = document.createElement("select");
      sel.className = "inline-select";
      CHANNELS.forEach((ch) => {
        const opt = document.createElement("option");
        opt.value = ch;
        opt.textContent = ch;
        if (ch === currentChannel) opt.selected = true;
        sel.appendChild(opt);
      });
      return sel;
    }

    async function api(path, options = {}) {
      const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
      if (adminToken) headers["Authorization"] = "Bearer " + adminToken;
      const res = await fetch(path, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Request failed (" + res.status + ")");
      return data;
    }

    function revealTokens(entries) {
      const box = $("revealedTokensContent");
      box.innerHTML = "";
      entries.forEach(({ label, token }) => {
        const row = document.createElement("div");
        row.className = "row";
        row.innerHTML = '<div><div class="muted">' + esc(label) + '</div><div class="mono" style="font-size:13px; color:#fff;">' + esc(token) + '</div></div>';
        const btn = document.createElement("button");
        btn.textContent = "Copy";
        btn.onclick = () => { navigator.clipboard.writeText(token); showToast("Copied " + label); };
        row.appendChild(btn);
        box.appendChild(row);
      });
      $("revealedTokensBanner").classList.remove("hidden");
    }

    function setAuthTab(mode) {
      document.querySelectorAll(".auth-tab").forEach((b) => {
        b.classList.toggle("active", b.getAttribute("data-auth") === mode);
      });
      ["bearer", "cloudflare", "email"].forEach((id) => {
        $("authPanel-" + id).classList.toggle("hidden", id !== mode);
      });
    }

    function buildAccessLoginUrl() {
      return location.origin + "/admin";
    }

    async function boot() {
      const params = new URLSearchParams(location.search);
      const cfError = params.get("cf_error");
      if (cfError) {
        setAuthTab("cloudflare");
        if (cfError === "disabled") {
          showToast("Cloudflare Access authentication is disabled in auth settings.");
        } else if (cfError === "unprotected_host") {
          showToast("Add this hostname (" + location.host + ") as a Self-Hosted App in Cloudflare Zero Trust Access.");
        }
        params.delete("cf_error");
        const cleanQuery = params.toString();
        history.replaceState(null, "", location.pathname + (cleanQuery ? "?" + cleanQuery : ""));
      }

      try {
        bootstrapInfo = await api("/api/admin/bootstrap-status");
      } catch {
        setAuthTab("cloudflare");
        $("authSubtitle").textContent = "This endpoint is protected by Cloudflare Access. Continue to /admin to authenticate.";
        return;
      }
      if (!bootstrapInfo.adminInitialized) {
        $("authTitle").textContent = "First-Time Token Setup";
        $("authSubtitle").textContent = "Initialize Admin & Webhook Bearer tokens, or sign in via Cloudflare Access / Email Auth.";
        $("setupBox").classList.remove("hidden");
      } else {
        $("authSubtitle").textContent = "Sign in with Admin Bearer Token, Cloudflare Access, or Authorized Email.";
        $("setupBox").classList.add("hidden");
      }

      if (bootstrapInfo.accessTeamDomain) {
        $("cfAuthInfo").textContent =
          "Team Domain: " + bootstrapInfo.accessTeamDomain + " (supports Google SSO & One-Time Email PIN).";
      }

      if (adminToken || bootstrapInfo.cfAccessSession?.authenticated) {
        try {
          await loadState();
          showDashboard();
        } catch {
          sessionStorage.removeItem(TOKEN_KEY);
          adminToken = "";
        }
      }
    }

    function showDashboard() {
      $("authCard").classList.add("hidden");
      $("dashboard").classList.remove("hidden");
      $("authHeaderActions").classList.remove("hidden");
    }

    async function loadState() {
      state = await api("/api/admin/state");
      renderAll();
    }

    function renderAll() {
      if (!state) return;
      renderSessionBadge();
      renderChannelFilterTabs();
      renderReleases();
      if (lastCandidates) renderSyncCandidates();
      renderDrafts();
      renderLauncher();
      renderTokens();
      renderAuthSettings();
      renderRevisions();
      loadManifestPreview();
    }

    function renderSessionBadge() {
      const s = state.session;
      const el = $("sessionBadge");
      if (!s) return;
      if (s.method === "cloudflare_access") {
        el.textContent = "Cloudflare Auth · " + (s.email || "Access");
      } else if (s.method === "email_otp") {
        el.textContent = "Email Auth · " + (s.email || "Verified");
      } else {
        el.textContent = "Bearer Token";
      }
    }

    function renderChannelFilterTabs() {
      const wrap = $("channelFilterTabs");
      wrap.innerHTML = "";
      const counts = { all: state.releases.length };
      CHANNELS.forEach((ch) => {
        counts[ch] = state.releases.filter((r) => r.channel === ch).length;
      });
      ["all", ...CHANNELS].forEach((ch) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "chan-pill" + (currentChannelFilter === ch ? " active" : "");
        btn.textContent = (ch === "all" ? "All" : ch) + " (" + counts[ch] + ")";
        btn.onclick = () => {
          currentChannelFilter = ch;
          renderChannelFilterTabs();
          renderReleases();
        };
        wrap.appendChild(btn);
      });
    }

    async function switchReleaseChannel(tag, nextChannel) {
      await api("/api/admin/releases/channel", {
        method: "PATCH",
        body: JSON.stringify({ tag, channel: nextChannel }),
      });
      await loadState();
      showToast("Switched " + tag + " to " + nextChannel);
    }

    function renderReleases() {
      const wrap = $("releasesList");
      const items = currentChannelFilter === "all"
        ? state.releases
        : state.releases.filter((r) => r.channel === currentChannelFilter);

      if (!items.length) {
        wrap.innerHTML = state.releases.length
          ? '<div class="muted">No releases in the "' + esc(currentChannelFilter) + '" channel.</div>'
          : '<div class="muted">No releases published yet. Click "Fetch from GitHub Releases" above.</div>';
        return;
      }

      wrap.innerHTML = "";
      items.forEach((rel) => {
        const div = document.createElement("div");
        div.className = "card row";
        const badges = [
          '<span class="badge ok">Already Added</span>',
          '<span class="badge">' + esc(rel.channel) + '</span>',
          rel.recommended ? '<span class="badge amber">Recommended</span>' : "",
          rel.isLatest ? '<span class="badge">Latest</span>' : "",
          rel.deprecated ? '<span class="badge warn">Deprecated</span>' : "",
        ].join(" ");
        div.innerHTML =
          '<div style="min-width:0; flex:1;">' +
            '<div class="row" style="justify-content:flex-start; gap:8px;">' +
              '<strong>' + esc(rel.name) + '</strong>' +
              '<span class="mono muted">' + esc(rel.tag) + '</span>' +
              badges +
            '</div>' +
            '<div class="mono muted" style="margin-top:6px;">' + esc(fmtBytes(rel.sizeBytes)) + ' · SHA256: ' + esc(rel.sha256 ? rel.sha256.slice(0, 16) + "..." : "missing") + '</div>' +
          '</div>';

        const actions = document.createElement("div");
        actions.className = "row";

        const chanSelect = buildChannelSelect(rel.channel);
        chanSelect.title = "Switch published channel";
        chanSelect.onchange = async () => {
          const prev = rel.channel;
          chanSelect.disabled = true;
          try {
            await switchReleaseChannel(rel.tag, chanSelect.value);
          } catch (e) {
            chanSelect.value = prev;
            chanSelect.disabled = false;
            showToast(e.message);
          }
        };

        const editBtn = document.createElement("button");
        editBtn.textContent = "Edit / Verify";
        editBtn.onclick = () => openEditor(rel, rel.tag, null);

        const delBtn = document.createElement("button");
        delBtn.className = "danger";
        delBtn.textContent = "Delete";
        delBtn.onclick = async () => {
          await api("/api/admin/releases/" + encodeURIComponent(rel.tag), { method: "DELETE" });
          await loadState();
          showToast("Deleted " + rel.tag);
        };

        actions.append(chanSelect, editBtn, delBtn);
        div.appendChild(actions);
        wrap.appendChild(div);
      });
    }

    function renderSyncCandidates() {
      const wrap = $("syncCandidatesWrap");
      if (!lastCandidates) return;
      wrap.classList.remove("hidden");
      wrap.innerHTML = "";
      if (!lastCandidates.length) {
        wrap.innerHTML = '<div class="muted">No v* releases found on GitHub.</div>';
        return;
      }

      const publishedMap = new Map((state?.releases || []).map((r) => [r.tag, r]));

      lastCandidates.forEach((cand) => {
        const r = cand.entry;
        const existing = publishedMap.get(r.tag) || null;
        const alreadyAdded = Boolean(existing);
        const activeChannel = existing ? existing.channel : r.channel;

        const card = document.createElement("div");
        card.className = "card row";
        const warns = cand.warnings.map((w) => '<span class="badge warn">' + esc(w) + '</span>').join(" ");
        card.innerHTML =
          '<div style="flex:1; min-width:0;">' +
            '<div class="row" style="justify-content:flex-start; gap:8px;">' +
              '<strong>' + esc(existing?.name || r.name) + '</strong>' +
              '<span class="mono muted">' + esc(r.tag) + '</span>' +
              '<span class="badge">' + esc(activeChannel) + '</span>' +
              (alreadyAdded
                ? '<span class="badge ok">Already Added</span>'
                : '<span class="badge">New</span>') +
            '</div>' +
            '<div class="mono muted" style="margin-top:4px;">' + esc(fmtBytes(r.sizeBytes)) + ' · ' + esc(r.isoUrl || "No ISO URL") + '</div>' +
            (warns ? '<div class="row" style="justify-content:flex-start; margin-top:6px;">' + warns + '</div>' : '') +
          '</div>';

        const actions = document.createElement("div");
        actions.className = "row";

        const chanSelect = buildChannelSelect(activeChannel);
        chanSelect.title = alreadyAdded ? "Switch current published channel" : "Select channel before adding";
        chanSelect.onchange = async () => {
          if (alreadyAdded) {
            const prev = activeChannel;
            chanSelect.disabled = true;
            try {
              await switchReleaseChannel(r.tag, chanSelect.value);
            } catch (e) {
              chanSelect.value = prev;
              chanSelect.disabled = false;
              showToast(e.message);
            }
          } else {
            r.channel = chanSelect.value;
            r.tags = [r.arch || "x86_64", chanSelect.value];
          }
        };

        const editBtn = document.createElement("button");
        editBtn.className = alreadyAdded ? "" : "primary";
        editBtn.textContent = alreadyAdded ? "Edit Published" : "Validate & Edit";
        editBtn.onclick = () => {
          if (existing) {
            openEditor({
              ...existing,
              sha256: existing.sha256 || r.sha256,
              highlights: existing.highlights || r.highlights,
              mirrorUrl: existing.mirrorUrl || r.mirrorUrl,
            }, existing.tag, null);
          } else {
            openEditor({ ...r, channel: chanSelect.value }, null, null);
          }
        };

        actions.append(chanSelect);
        if (!alreadyAdded) {
          const quickBtn = document.createElement("button");
          quickBtn.className = "primary";
          quickBtn.textContent = "Quick Add";
          quickBtn.onclick = async () => {
            try {
              await api("/api/admin/releases", {
                method: "PUT",
                body: JSON.stringify({
                  entry: {
                    ...r,
                    channel: chanSelect.value,
                    tags: [r.arch || "x86_64", chanSelect.value],
                  },
                  originalTag: null,
                  draftIndex: null,
                }),
              });
              await loadState();
              showToast("Added " + r.tag + " (" + chanSelect.value + ")");
            } catch (e) {
              showToast(e.message);
            }
          };
          actions.append(quickBtn);
          editBtn.className = "";
        }
        actions.append(editBtn);

        card.appendChild(actions);
        wrap.appendChild(card);
      });
    }

    function renderDrafts() {
      const card = $("draftsCard");
      const wrap = $("draftsList");
      if (!state.drafts || !state.drafts.length) {
        card.classList.add("hidden");
        return;
      }
      card.classList.remove("hidden");
      wrap.innerHTML = "";
      state.drafts.forEach((d, idx) => {
        const div = document.createElement("div");
        div.className = "card row";
        div.innerHTML = '<div><strong>' + esc(d.name) + '</strong> <span class="mono muted">' + esc(d.tag) + '</span><div class="muted">' + esc(d.isoUrl) + '</div></div>';
        const btn = document.createElement("button");
        btn.className = "primary";
        btn.textContent = "Review & Verify";
        btn.onclick = () => openEditor(d, null, idx);
        div.appendChild(btn);
        wrap.appendChild(div);
      });
    }

    function openEditor(rel, originalTag, draftIndex) {
      editingOriginalTag = originalTag;
      editingDraftIndex = draftIndex;
      $("editorHeading").textContent = originalTag ? "Edit & Verify " + originalTag : "Validate Candidate Release";
      $("edTag").value = rel.tag || "";
      $("edName").value = rel.name || "";
      $("edChannel").value = rel.channel || "stable";
      $("edArch").value = rel.arch || "x86_64";
      $("edTags").value = (rel.tags || []).join(", ");
      $("edSize").value = rel.sizeBytes || 0;
      $("edIsoUrl").value = rel.isoUrl || "";
      $("edMirrorUrl").value = rel.mirrorUrl || "";
      $("edSha256").value = rel.sha256 || "";
      $("edGpg").value = rel.gpgFingerprint || "";
      $("edDate").value = rel.releaseDate || new Date().toISOString();
      $("edReleaseUrl").value = rel.releaseUrl || "";
      $("edHighlights").value = rel.highlights || "";
      $("edRecommended").checked = Boolean(rel.recommended);
      $("edDeprecated").checked = Boolean(rel.deprecated);
      $("verifyResultBox").classList.add("hidden");
      $("editorCard").classList.remove("hidden");
      $("editorCard").scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    function readEditorEntry() {
      const tags = $("edTags").value.split(",").map((s) => s.trim()).filter(Boolean);
      return {
        tag: $("edTag").value.trim(),
        name: $("edName").value.trim(),
        channel: $("edChannel").value,
        arch: $("edArch").value.trim() || "x86_64",
        tags,
        isLatest: false,
        recommended: $("edRecommended").checked,
        deprecated: $("edDeprecated").checked,
        isoUrl: $("edIsoUrl").value.trim(),
        mirrorUrl: $("edMirrorUrl").value.trim(),
        sha256: $("edSha256").value.trim().toLowerCase(),
        gpgFingerprint: $("edGpg").value.trim().toUpperCase(),
        sizeBytes: Number($("edSize").value) || 0,
        releaseDate: $("edDate").value.trim() || new Date().toISOString(),
        releaseUrl: $("edReleaseUrl").value.trim(),
        highlights: $("edHighlights").value.trim(),
      };
    }

    function renderLauncher() {
      const l = state.launcher;
      $("setMinVer").value = l.minAppVersion;
      $("setLatestVer").value = l.latestAppVersion;
      $("setUpdateUrl").value = l.updateUrl;
      $("setRecTag").value = l.recommendedTag || "";
      $("setForceUpdate").checked = Boolean(l.forceUpdate);
      $("setAutoWebhook").checked = Boolean(l.autoPublishWebhook);
      document.querySelectorAll(".chanCheck").forEach((cb) => {
        cb.checked = (l.visibleChannels || []).includes(cb.value);
      });
      $("setNoticeLevel").value = l.notice.level || "info";
      $("setNoticeTitle").value = l.notice.title || "";
      $("setNoticeLink").value = l.notice.linkUrl || "";
      $("setNoticeMsg").value = l.notice.message || "";
      $("setNoticeEnabled").checked = Boolean(l.notice.enabled);
      $("setNoticeDismiss").checked = Boolean(l.notice.dismissible);
      renderInstallerSummary();
    }

    function renderInstallerSummary() {
      const wrap = $("installerSummary");
      const inst = state.installer;
      if (!inst) {
        wrap.innerHTML = '<div class="muted">No installer synced yet. Click "Sync Installer from GitHub" or trigger a release.</div>';
        return;
      }
      const rows = (inst.artifacts || []).map((a) =>
        '<div class="card row" style="padding:12px 14px;">' +
          '<div style="min-width:0; flex:1;">' +
            '<div><strong>' + esc(a.fileName) + '</strong> <span class="badge">' + esc(a.platform + '/' + a.arch + '/' + a.format) + '</span></div>' +
            '<div class="mono muted" style="margin-top:4px; word-break:break-all;">URL: ' + esc(a.url) + '</div>' +
            '<div class="mono muted">SHA-256: ' + esc(a.sha256 || "missing") + '</div>' +
          '</div>' +
        '</div>'
      ).join("");
      wrap.innerHTML =
        '<div class="mono muted">Tag: ' + esc(inst.tag) + ' · Primary URI: ' + esc(inst.installerUrl || "none") + ' · SHA-256: ' + esc(inst.sha256 || "none") + '</div>' +
        rows;
    }

    function renderTokens() {
      const t = state.tokens;
      $("adminTokenBadge").textContent = t.admin.configured ? "Active" : "Unset";
      $("adminTokenMeta").textContent = t.admin.configured
        ? "Hint: " + t.admin.hint + " · Rotated: " + t.admin.rotatedAt
        : "Not initialized";
      $("webhookTokenBadge").textContent = t.webhook.configured ? "Active" : "Unset";
      $("webhookTokenMeta").textContent = t.webhook.configured
        ? "Hint: " + t.webhook.hint + " · Rotated: " + t.webhook.rotatedAt
        : "Click Regenerate Webhook Token to generate one";

      const endpoint = location.origin + "/api/webhook/release";
      $("workflowSnippet").textContent =
        "- name: Notify CrownOS Imager Catalog\\n" +
        "  env:\\n" +
        "    WEBHOOK_TOKEN: $\\{\\{ secrets.IMAGER_WEBHOOK_TOKEN \\}\\}\\n" +
        "  working-directory: out\\n" +
        "  run: |\\n" +
        "    SIZE=$(stat -c%s \\"$ISO\\")\\n" +
        "    SHA=$(awk '{print $1}' SHA256SUMS)\\n" +
        "    curl -fsSL -X POST \\"" + endpoint + "\\" \\\\\\n" +
        "      -H \\"Authorization: Bearer $WEBHOOK_TOKEN\\" \\\\\\n" +
        "      -H \\"Content-Type: application/json\\" \\\\\\n" +
        "      -d \\"{\\\\\\"tag\\\\\\":\\\\\\"$TAG\\\\\\",\\\\\\"name\\\\\\":\\\\\\"CrownOS $TAG\\\\\\",\\\\\\"channel\\\\\\":\\\\\\"stable\\\\\\",\\\\\\"isoUrl\\\\\\":\\\\\\"$ISO_URL\\\\\\",\\\\\\"mirrorUrl\\\\\\":\\\\\\"$MIRROR_URL\\\\\\",\\\\\\"sha256\\\\\\":\\\\\\"$SHA\\\\\\",\\\\\\"gpgFingerprint\\\\\\":\\\\\\"$SIGNING_FINGERPRINT\\\\\\",\\\\\\"sizeBytes\\\\\\":$SIZE}\\"";
    }

    function renderAuthSettings() {
      const a = state.auth;
      if (!a) return;
      $("authTeamDomain").value = a.accessTeamDomain || "";
      $("authAccessAud").value = a.accessAud || "";
      $("authAllowedEmails").value = (a.allowedEmails || []).join(", ");
      $("authEmailFrom").value = a.emailFrom || "";
      $("authCfEnabled").checked = Boolean(a.cloudflareAuthEnabled);
      $("authEmailEnabled").checked = Boolean(a.emailAuthEnabled);
    }

    function renderRevisions() {
      const wrap = $("revisionsList");
      if (!state.revisions.length) {
        wrap.innerHTML = '<div class="muted">No saved revisions yet.</div>';
        return;
      }
      wrap.innerHTML = "";
      state.revisions.forEach((rev) => {
        const row = document.createElement("div");
        row.className = "card row";
        row.innerHTML = '<div><strong>' + esc(rev.reason) + '</strong><div class="mono muted">' + esc(rev.createdAt) + ' · ' + rev.releases.length + ' releases</div></div>';
        const btn = document.createElement("button");
        btn.textContent = "Rollback";
        btn.onclick = async () => {
          await api("/api/admin/rollback", { method: "POST", body: JSON.stringify({ revisionId: rev.id }) });
          await loadState();
          showToast("Rolled back manifest");
        };
        row.appendChild(btn);
        wrap.appendChild(row);
      });
    }

    async function loadManifestPreview() {
      const res = await fetch("/manifest.json");
      const data = await res.json();
      $("manifestPreview").textContent = JSON.stringify(data, null, 2);
    }

    document.querySelectorAll(".auth-tab").forEach((btn) => {
      btn.onclick = () => {
        setAuthTab(btn.getAttribute("data-auth"));
      };
    });

    document.querySelectorAll(".tab").forEach((btn) => {
      btn.onclick = () => {
        document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        const target = btn.getAttribute("data-tab");
        ["releases", "launcher", "tokens", "revisions"].forEach((id) => {
          $("tab-" + id).classList.toggle("hidden", id !== target);
        });
      };
    });

    $("initTokensBtn").onclick = async () => {
      try {
        const res = await api("/api/admin/init", { method: "POST" });
        adminToken = res.adminToken;
        sessionStorage.setItem(TOKEN_KEY, adminToken);
        revealTokens([
          { label: "Admin Bearer Token", token: res.adminToken },
          { label: "Webhook Bearer Token", token: res.webhookToken },
        ]);
        await loadState();
        showDashboard();
      } catch (e) { showToast(e.message); }
    };

    $("loginBtn").onclick = async () => {
      const val = $("tokenInput").value.trim();
      if (!val) return;
      adminToken = val;
      try {
        await loadState();
        sessionStorage.setItem(TOKEN_KEY, adminToken);
        showDashboard();
      } catch (e) {
        adminToken = "";
        showToast(e.message);
      }
    };

    $("cfAccessLoginBtn").onclick = () => {
      if (location.pathname === "/admin") {
        showToast("Cloudflare Access did not protect /admin on this host. Check Zero Trust Destinations or use another auth tab.");
        return;
      }
      location.href = buildAccessLoginUrl();
    };

    $("emailRequestBtn").onclick = async () => {
      const email = $("emailAuthInput").value.trim();
      if (!email) return;
      try {
        const res = await api("/api/admin/auth/email/request", {
          method: "POST",
          body: JSON.stringify({ email }),
        });
        if (res.mode === "direct_otp") {
          $("emailOtpVerifyBox").classList.remove("hidden");
          $("emailAccessRedirectBox").classList.add("hidden");
          showToast("6-digit verification code sent to " + email);
        } else {
          $("emailOtpVerifyBox").classList.add("hidden");
          $("emailAccessRedirectBox").classList.remove("hidden");
          showToast("Email allowlisted — continue with Cloudflare Access PIN");
        }
      } catch (e) { showToast(e.message); }
    };

    $("emailVerifyBtn").onclick = async () => {
      const email = $("emailAuthInput").value.trim();
      const code = $("emailOtpInput").value.trim();
      try {
        const res = await api("/api/admin/auth/email/verify", {
          method: "POST",
          body: JSON.stringify({ email, code }),
        });
        adminToken = res.token;
        sessionStorage.setItem(TOKEN_KEY, adminToken);
        await loadState();
        showDashboard();
      } catch (e) { showToast(e.message); }
    };

    $("emailAccessGoBtn").onclick = () => {
      if (location.pathname === "/admin") {
        showToast("Cloudflare Access did not protect /admin on this host. Check Zero Trust Destinations.");
        return;
      }
      location.href = buildAccessLoginUrl();
    };

    $("signOutBtn").onclick = async () => {
      const wasCfAccess = state?.session?.method === "cloudflare_access";
      try { await api("/api/admin/auth/logout", { method: "POST" }); } catch {}
      sessionStorage.removeItem(TOKEN_KEY);
      adminToken = "";
      if (wasCfAccess) {
        location.href = "/cdn-cgi/access/logout";
      } else {
        location.reload();
      }
    };

    $("dismissRevealedBtn").onclick = () => $("revealedTokensBanner").classList.add("hidden");

    $("syncGithubBtn").onclick = async () => {
      $("syncGithubBtn").disabled = true;
      $("syncGithubBtn").textContent = "Fetching...";
      try {
        const res = await api("/api/admin/sync-github", { method: "POST" });
        lastCandidates = res.candidates;
        renderSyncCandidates();
        showToast("Fetched " + res.candidates.length + " v* release(s) from GitHub");
      } catch (e) { showToast(e.message); }
      finally {
        $("syncGithubBtn").disabled = false;
        $("syncGithubBtn").textContent = "Fetch from GitHub Releases";
      }
    };

    $("newManualReleaseBtn").onclick = () => {
      openEditor({
        tag: "", name: "", channel: "stable", arch: "x86_64", tags: ["x86_64", "stable"],
        isLatest: false, recommended: false, deprecated: false,
        isoUrl: "", mirrorUrl: "", sha256: "", gpgFingerprint: "",
        sizeBytes: 0, releaseDate: new Date().toISOString(), releaseUrl: "", highlights: ""
      }, null, null);
    };

    $("closeEditorBtn").onclick = () => $("editorCard").classList.add("hidden");

    $("verifyReleaseBtn").onclick = async () => {
      const entry = readEditorEntry();
      $("verifyReleaseBtn").disabled = true;
      $("verifyReleaseBtn").textContent = "Verifying...";
      try {
        const res = await api("/api/admin/verify-release", {
          method: "POST",
          body: JSON.stringify({
            isoUrl: entry.isoUrl,
            mirrorUrl: entry.mirrorUrl,
            sha256: entry.sha256,
            gpgFingerprint: entry.gpgFingerprint,
            sizeBytes: entry.sizeBytes,
          }),
        });
        const box = $("verifyResultBox");
        box.classList.remove("hidden");
        const detected = res.isoProbe.contentLength || res.mirrorProbe?.contentLength || null;
        box.innerHTML =
          '<div class="card stack" style="padding:14px;">' +
            '<div class="row">' +
              '<span class="badge ' + (res.isoProbe.ok ? 'amber' : 'warn') + '">ISO URL: HTTP ' + res.isoProbe.status + (res.isoProbe.contentLength ? ' (' + fmtBytes(res.isoProbe.contentLength) + ')' : '') + '</span>' +
              (res.mirrorProbe ? '<span class="badge ' + (res.mirrorProbe.ok ? 'amber' : 'warn') + '">Mirror: HTTP ' + res.mirrorProbe.status + (res.mirrorProbe.contentLength ? ' (' + fmtBytes(res.mirrorProbe.contentLength) + ')' : '') + '</span>' : '') +
              '<span class="badge ' + (res.validSha256 ? 'amber' : 'warn') + '">SHA-256: ' + (res.validSha256 ? 'Valid 64-hex' : 'Invalid') + '</span>' +
              '<span class="badge ' + (res.validGpgFingerprint ? 'amber' : 'warn') + '">GPG Key: ' + (res.validGpgFingerprint ? 'Valid 40-hex' : 'Invalid') + '</span>' +
            '</div>' +
            (detected && detected !== entry.sizeBytes ? '<div class="row"><span class="muted">Detected size: ' + detected + ' bytes</span><button type="button" id="applyDetectedSizeBtn">Use Detected Size</button></div>' : '') +
          '</div>';
        const applyBtn = $("applyDetectedSizeBtn");
        if (applyBtn) applyBtn.onclick = () => { $("edSize").value = detected; showToast("Updated size to " + detected); };
      } catch (e) { showToast(e.message); }
      finally {
        $("verifyReleaseBtn").disabled = false;
        $("verifyReleaseBtn").textContent = "Verify Links & Size";
      }
    };

    $("saveReleaseBtn").onclick = async () => {
      try {
        const entry = readEditorEntry();
        await api("/api/admin/releases", {
          method: "PUT",
          body: JSON.stringify({
            entry,
            originalTag: editingOriginalTag,
            draftIndex: editingDraftIndex,
          }),
        });
        $("editorCard").classList.add("hidden");
        await loadState();
        showToast("Published " + entry.tag);
      } catch (e) { showToast(e.message); }
    };

    $("saveLauncherBtn").onclick = async () => {
      try {
        const channels = Array.from(document.querySelectorAll(".chanCheck"))
          .filter((c) => c.checked)
          .map((c) => c.value);
        await api("/api/admin/launcher", {
          method: "PUT",
          body: JSON.stringify({
            minAppVersion: $("setMinVer").value.trim(),
            latestAppVersion: $("setLatestVer").value.trim(),
            forceUpdate: $("setForceUpdate").checked,
            updateUrl: $("setUpdateUrl").value.trim(),
            recommendedTag: $("setRecTag").value.trim(),
            visibleChannels: channels,
            autoPublishWebhook: $("setAutoWebhook").checked,
            notice: {
              enabled: $("setNoticeEnabled").checked,
              level: $("setNoticeLevel").value,
              title: $("setNoticeTitle").value.trim(),
              message: $("setNoticeMsg").value.trim(),
              linkUrl: $("setNoticeLink").value.trim() || null,
              dismissible: $("setNoticeDismiss").checked,
            },
          }),
        });
        await loadState();
        showToast("Launcher settings published");
      } catch (e) { showToast(e.message); }
    };

    $("saveAuthBtn").onclick = async () => {
      try {
        const allowedEmails = $("authAllowedEmails").value.split(/[\\s,;]+/).filter(Boolean);
        await api("/api/admin/auth", {
          method: "PUT",
          body: JSON.stringify({
            cloudflareAuthEnabled: $("authCfEnabled").checked,
            accessTeamDomain: $("authTeamDomain").value.trim(),
            accessAud: $("authAccessAud").value.trim(),
            emailAuthEnabled: $("authEmailEnabled").checked,
            allowedEmails,
            emailFrom: $("authEmailFrom").value.trim(),
          }),
        });
        await loadState();
        showToast("Auth settings saved");
      } catch (e) { showToast(e.message); }
    };

    $("regenAdminBtn").onclick = async () => {
      try {
        const res = await api("/api/admin/tokens/regenerate", {
          method: "POST",
          body: JSON.stringify({ target: "admin" }),
        });
        adminToken = res.token;
        sessionStorage.setItem(TOKEN_KEY, adminToken);
        revealTokens([{ label: "New Admin Bearer Token", token: res.token }]);
        await loadState();
        showToast("Admin Bearer token regenerated");
      } catch (e) { showToast(e.message); }
    };

    $("regenWebhookBtn").onclick = async () => {
      try {
        const res = await api("/api/admin/tokens/regenerate", {
          method: "POST",
          body: JSON.stringify({ target: "webhook" }),
        });
        revealTokens([{ label: "New Webhook Bearer Token", token: res.token }]);
        await loadState();
        showToast("Webhook Bearer token regenerated");
      } catch (e) { showToast(e.message); }
    };

    $("refreshManifestBtn").onclick = loadManifestPreview;

    $("syncInstallerBtn").onclick = async () => {
      $("syncInstallerBtn").disabled = true;
      $("syncInstallerBtn").textContent = "Syncing...";
      try {
        const res = await api("/api/admin/sync-installer", { method: "POST" });
        await loadState();
        showToast("Synced installer " + (res.installer?.tag || ""));
      } catch (e) { showToast(e.message); }
      finally {
        $("syncInstallerBtn").disabled = false;
        $("syncInstallerBtn").textContent = "Sync Installer from GitHub";
      }
    };

    boot();
  </script>
</body>
</html>
`;
