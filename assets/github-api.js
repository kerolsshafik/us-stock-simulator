(function (global) {
  const DEFAULT_OWNER = "kerolsshafik";
  const DEFAULT_REPO = "us-stock-simulator";
  const DEFAULT_BRANCH = "main";
  const SESSION_KEY = "stockpro_session";

  function detectDefaults() {
    const host = global.location.hostname || "";
    const parts = (global.location.pathname || "/").split("/").filter(Boolean);
    if (host.endsWith(".github.io")) {
      return {
        owner: host.split(".")[0] || DEFAULT_OWNER,
        repo: parts[0] || DEFAULT_REPO,
        branch: DEFAULT_BRANCH
      };
    }
    return {
      owner: DEFAULT_OWNER,
      repo: DEFAULT_REPO,
      branch: DEFAULT_BRANCH
    };
  }

  function getConfig() {
    const detected = detectDefaults();
    return {
      owner: (localStorage.getItem("gh_owner") || detected.owner).trim(),
      repo: (localStorage.getItem("gh_repo") || detected.repo).trim(),
      branch: (localStorage.getItem("gh_branch") || detected.branch).trim(),
      token: (localStorage.getItem("gh_token") || "").trim()
    };
  }

  function saveConfig({ owner, repo, branch, token }) {
    if (owner !== undefined) localStorage.setItem("gh_owner", owner.trim());
    if (repo !== undefined) localStorage.setItem("gh_repo", repo.trim());
    if (branch !== undefined) localStorage.setItem("gh_branch", branch.trim() || DEFAULT_BRANCH);
    if (token !== undefined) localStorage.setItem("gh_token", token.trim());
  }

  function encodeBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  function decodeBase64Utf8(b64) {
    const clean = b64.replace(/\s/g, "");
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }

  async function sha256(text) {
    const data = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(hashBuffer))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");
  }

  async function readRepoJson(filePath, options = {}) {
    const { preferApi = true, useLocalOverride = false } = options;
    const cfg = getConfig();

    if (useLocalOverride) {
      const previewRaw = localStorage.getItem("local_preview_" + filePath);
      if (previewRaw) {
        return { data: JSON.parse(previewRaw), sha: null, source: "local-preview" };
      }
    }

    const cooldownUntil = Number(localStorage.getItem("gh_api_cooldown_until") || 0);
    if (preferApi && cfg.owner && cfg.repo && Date.now() > cooldownUntil) {
      const url = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${filePath}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`;
      const headers = { Accept: "application/vnd.github+json" };
      if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;

      try {
        const res = await fetch(url, { headers });
        if (res.ok) {
          const payload = await res.json();
          const data = JSON.parse(decodeBase64Utf8(payload.content));
          localStorage.setItem("local_cache_" + filePath, JSON.stringify(data));
          return { data, sha: payload.sha, source: "github-api" };
        }
        if (res.status === 403 || res.status === 429) {
          localStorage.setItem("gh_api_cooldown_until", String(Date.now() + 10 * 60 * 1000));
        }
      } catch (_) {
        // Fallback to local relative file below
      }
    }

    try {
      const relRes = await fetch(`./${filePath}?t=${Date.now()}`);
      if (relRes.ok) {
        const data = await relRes.json();
        localStorage.setItem("local_cache_" + filePath, JSON.stringify(data));
        return { data, sha: null, source: "relative-file" };
      }
    } catch (_) {}

    const cachedRaw = localStorage.getItem("local_cache_" + filePath);
    if (cachedRaw) {
      return { data: JSON.parse(cachedRaw), sha: null, source: "local-cache" };
    }
    throw new Error(`تعذر قراءة الملف ${filePath}`);
  }

  async function writeRepoJson(filePath, dataObj, commitMessage, knownSha = null) {
    const cfg = getConfig();
    if (!cfg.owner || !cfg.repo) {
      throw new Error("يرجى تحديد اسم المستخدم واسم الـ Repository أولاً.");
    }
    if (!cfg.token) {
      throw new Error("يرجى إدخال GitHub Personal Access Token في إعدادات GitHub لحفظ التغييرات على السيرفر.");
    }

    const endpoint = `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${filePath}`;
    const headers = {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${cfg.token}`,
      "Content-Type": "application/json"
    };

    let sha = knownSha;
    if (!sha) {
      const checkRes = await fetch(`${endpoint}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`, { headers });
      if (checkRes.ok) {
        const existing = await checkRes.json();
        sha = existing.sha;
      }
    }

    const body = {
      message: commitMessage,
      content: encodeBase64Utf8(JSON.stringify(dataObj, null, 2) + "\n"),
      branch: cfg.branch
    };
    if (sha) body.sha = sha;

    let res = await fetch(endpoint, {
      method: "PUT",
      headers,
      body: JSON.stringify(body)
    });

    // Retry once if SHA changed remotely
    if (res.status === 409) {
      const fresh = await fetch(`${endpoint}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`, { headers });
      if (fresh.ok) {
        const freshData = await fresh.json();
        body.sha = freshData.sha;
        res = await fetch(endpoint, {
          method: "PUT",
          headers,
          body: JSON.stringify(body)
        });
      }
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.message || `خطأ GitHub (${res.status})`);
    }

    const result = await res.json();
    return { data: dataObj, sha: result.content.sha };
  }

  async function getClientIp() {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 2500);
      const res = await fetch("https://api.ipify.org?format=json", { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json();
      return data && data.ip ? String(data.ip) : null;
    } catch (_) {
      return null;
    }
  }

  async function getDeviceFingerprint() {
    const raw = [
      navigator.userAgent || "",
      navigator.language || "",
      `${screen.width}x${screen.height}`,
      Intl.DateTimeFormat().resolvedOptions().timeZone || ""
    ].join("|");
    return sha256(raw);
  }

  function getSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function setSession(user, boundIp = null, deviceHash = "") {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        name: user.name,
        email: user.email,
        role: user.role || "trader",
        permissions: Array.isArray(user.permissions) ? user.permissions : ["trade", "profile"],
        auth_token: user.auth_token || "",
        bound_ip: boundIp,
        device_hash: deviceHash
      })
    );
  }

  function clearSession() {
    localStorage.removeItem(SESSION_KEY);
  }

  async function requireAuth(requiredPermission = null) {
    const session = getSession();
    if (!session || !session.email || !session.auth_token) {
      global.location.href = "login.html";
      return null;
    }

    try {
      const currentDevice = await getDeviceFingerprint();
      if (session.device_hash && session.device_hash !== currentDevice) {
        clearSession();
        global.location.href = "login.html?reason=device";
        return null;
      }

      if (session.bound_ip) {
        const currentIp = await getClientIp();
        if (currentIp && currentIp !== session.bound_ip) {
          clearSession();
          global.location.href = "login.html?reason=ip";
          return null;
        }
      }

      const { data: users } = await readRepoJson("users.json", {
        preferApi: true,
        useLocalOverride: true
      });
      const matched = (users || []).find(
        u =>
          String(u.email).toLowerCase() === String(session.email).toLowerCase() &&
          u.auth_token &&
          u.auth_token === session.auth_token
      );

      if (!matched) {
        clearSession();
        global.location.href = "login.html";
        return null;
      }

      setSession(matched, session.bound_ip || null, session.device_hash || currentDevice);
      const perms = Array.isArray(matched.permissions) ? matched.permissions : [];
      if (requiredPermission && !perms.includes(requiredPermission)) {
        const mainEl = document.querySelector("main");
        if (mainEl) {
          mainEl.innerHTML = `
            <div class="container-narrow">
              <div class="card" style="text-align:center">
                <h2 style="margin:0 0 8px;color:var(--down)">غير مصرح لك بالوصول</h2>
                <p style="color:var(--muted);font-size:14px;margin-bottom:16px">
                  حسابك الحالي (${escapeHtml(matched.role || "trader")}) لا يملك صلاحية فتح هذه الصفحة.
                </p>
                <a class="btn" href="index.html">العودة إلى منصة التداول</a>
              </div>
            </div>`;
        }
        return null;
      }
      return matched;
    } catch (_) {
      clearSession();
      global.location.href = "login.html";
      return null;
    }
  }

  function renderNavbar(activePage) {
    const header = document.getElementById("app-navbar");
    if (!header) return;
    const session = getSession();
    const perms = Array.isArray(session?.permissions) ? session.permissions : [];
    const links = session
      ? [
          { id: "index", href: "index.html", label: "منصة التداول", show: perms.includes("trade") },
          { id: "admin", href: "admin.html", label: "استوديو المؤشر (Admin)", show: perms.includes("admin") },
          { id: "profile", href: "profile.html", label: "حسابي وكلمة السر", show: perms.includes("profile") }
        ].filter(l => l.show)
      : [];

    const navHtml = links
      .map(
        l =>
          `<a class="nav-link ${activePage === l.id ? "active" : ""}" href="${l.href}">${l.label}</a>`
      )
      .join("");

    const userHtml = session
      ? `<div class="user-pill">
           <span>${escapeHtml(session.name)}</span>
           <a class="nav-link" style="padding:3px 8px;color:#fca5a5" href="#" id="navLogoutBtn">خروج</a>
         </div>`
      : `<a class="nav-link ${activePage === "login" ? "active" : ""}" href="login.html">تسجيل الدخول</a>`;

    header.innerHTML = `
      <div class="topbar-inner">
        <a class="brand" href="index.html">
          <span class="brand-badge ltr">shams</span>
          <span>محفظة shams للتداول الإلكتروني</span>
        </a>
        <div class="nav-links">
          ${navHtml}
          ${userHtml}
        </div>
      </div>`;

    const logoutBtn = document.getElementById("navLogoutBtn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", e => {
        e.preventDefault();
        clearSession();
        global.location.href = "login.html";
      });
    }

    if (!document.getElementById("app-footer")) {
      const footer = document.createElement("footer");
      footer.id = "app-footer";
      footer.className = "site-footer";
      footer.innerText = "محفظة shams للتداول الإلكتروني — هذا الموقع للاستخدام التجريبي فقط لا غير.";
      document.body.appendChild(footer);
    }
  }

  const EMAILJS_CONFIG = {
    serviceId: "service_hlwfrcc",
    templateId: "template_f0q1o9y",
    publicKey: "p09yCRvpb1XLmQ1uU"
  };

  async function sendEmail({ toEmail, toName, message, newPassword = "" }) {
    const res = await fetch("https://api.emailjs.com/api/v1.0/email/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        service_id: EMAILJS_CONFIG.serviceId,
        template_id: EMAILJS_CONFIG.templateId,
        user_id: EMAILJS_CONFIG.publicKey,
        template_params: {
          to_email: toEmail,
          to_name: toName || toEmail,
          email: toEmail,
          name: toName || toEmail,
          new_password: newPassword,
          password: newPassword,
          message
        }
      })
    });
    return { ok: res.ok, status: res.status };
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  global.StockGitHub = {
    getConfig,
    saveConfig,
    readRepoJson,
    writeRepoJson,
    sha256,
    getClientIp,
    getDeviceFingerprint,
    getSession,
    setSession,
    clearSession,
    requireAuth,
    renderNavbar,
    sendEmail,
    escapeHtml
  };
})(window);
