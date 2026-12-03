(() => {
  const els = {
    simLoginForm: document.getElementById("sim-login-form"),
    simEmail: document.getElementById("sim-email"),
    simPassword: document.getElementById("sim-password"),
    simDevice: document.getElementById("sim-device"),
    simAccess: document.getElementById("sim-access"),
    simRefresh: document.getElementById("sim-refresh"),
    simExpires: document.getElementById("sim-expires"),
    simTokenPill: document.getElementById("sim-token-pill"),
    simResponse: document.getElementById("sim-response"),
    simResponseMeta: document.getElementById("sim-response-meta"),
    simMethod: document.getElementById("sim-method"),
    simPath: document.getElementById("sim-path"),
    simBody: document.getElementById("sim-body"),
    btnSimLogout: document.getElementById("btn-sim-logout"),
    btnSimMe: document.getElementById("btn-sim-me"),
    btnSimRefreshToken: document.getElementById("btn-sim-refresh-token"),
    btnSimDashboard: document.getElementById("btn-sim-dashboard"),
    btnSimProjects: document.getElementById("btn-sim-projects"),
    btnSimTasks: document.getElementById("btn-sim-tasks"),
    btnSimAccount: document.getElementById("btn-sim-account"),
    btnSimTickets: document.getElementById("btn-sim-tickets"),
    btnSimSend: document.getElementById("btn-sim-send"),
  };

  const STORAGE_KEY = "pm_api_sim_tokens";

  const simState = {
    accessToken: "",
    refreshToken: "",
    expiresIn: null,
  };

  function loadStoredTokens() {
    try {
      const raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      simState.accessToken = data.accessToken || "";
      simState.refreshToken = data.refreshToken || "";
      simState.expiresIn = data.expiresIn ?? null;
    } catch {
      /* ignore */
    }
  }

  function persistTokens() {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          accessToken: simState.accessToken,
          refreshToken: simState.refreshToken,
          expiresIn: simState.expiresIn,
        })
      );
    } catch {
      /* ignore */
    }
  }

  function setSimTokens({ accessToken = "", refreshToken = "", expiresIn = null } = {}) {
    simState.accessToken = accessToken || "";
    simState.refreshToken = refreshToken || "";
    simState.expiresIn = expiresIn;
    persistTokens();
    if (els.simAccess) els.simAccess.value = simState.accessToken;
    if (els.simRefresh) els.simRefresh.value = simState.refreshToken;
    if (els.simExpires) {
      els.simExpires.textContent =
        simState.expiresIn != null ? `expires_in: ${simState.expiresIn} detik` : "expires_in: —";
    }
    const loggedIn = Boolean(simState.accessToken);
    if (els.simTokenPill) {
      els.simTokenPill.textContent = loggedIn ? "JWT aktif" : "Belum login JWT";
      els.simTokenPill.className = `api-mgmt-pill ${loggedIn ? "is-on" : ""}`;
    }
    [
      els.btnSimLogout,
      els.btnSimMe,
      els.btnSimRefreshToken,
      els.btnSimDashboard,
      els.btnSimProjects,
      els.btnSimTasks,
      els.btnSimAccount,
      els.btnSimTickets,
    ].forEach((btn) => {
      if (btn) btn.disabled = !loggedIn;
    });
  }

  function showSimResponse(meta, payload) {
    if (els.simResponseMeta) els.simResponseMeta.textContent = meta;
    if (els.simResponse) {
      els.simResponse.textContent =
        typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
    }
  }

  async function simFetch(path, { method = "GET", body = null, useBearer = true } = {}) {
    const headers = { "Content-Type": "application/json" };
    if (useBearer && simState.accessToken) {
      headers.Authorization = `Bearer ${simState.accessToken}`;
    }
    const started = performance.now();
    const res = await fetch(path, {
      method,
      headers,
      body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      // Intentionally omit credentials so this mimics Android JWT (not web session).
    });
    const text = await res.text();
    let data;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    const ms = Math.round(performance.now() - started);
    showSimResponse(`${method} ${path} · HTTP ${res.status} · ${ms} ms`, data);
    if (!res.ok) {
      const detail = data.detail;
      throw new Error(
        typeof detail === "string" ? detail : data.message || `HTTP ${res.status}`
      );
    }
    return data;
  }

  els.simLoginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      const data = await simFetch("/api/mobile/auth/login", {
        method: "POST",
        useBearer: false,
        body: {
          email: els.simEmail?.value?.trim() || "",
          password: els.simPassword?.value || "",
          device_label: els.simDevice?.value?.trim() || "API Simulator",
        },
      });
      setSimTokens({
        accessToken: data.access_token || "",
        refreshToken: data.refresh_token || "",
        expiresIn: data.expires_in ?? null,
      });
    } catch (err) {
      showSimResponse("Login gagal", { error: err.message || String(err) });
    }
  });

  els.btnSimLogout?.addEventListener("click", async () => {
    try {
      if (simState.refreshToken) {
        await simFetch("/api/mobile/auth/logout", {
          method: "POST",
          useBearer: false,
          body: { refresh_token: simState.refreshToken },
        });
      }
    } catch (err) {
      showSimResponse("Logout", { warning: err.message || String(err) });
    } finally {
      setSimTokens();
    }
  });

  els.btnSimMe?.addEventListener("click", async () => {
    try {
      await simFetch("/api/mobile/auth/me");
    } catch {
      /* response already shown */
    }
  });

  els.btnSimRefreshToken?.addEventListener("click", async () => {
    try {
      const data = await simFetch("/api/mobile/auth/refresh", {
        method: "POST",
        useBearer: false,
        body: {
          refresh_token: simState.refreshToken,
          device_label: els.simDevice?.value?.trim() || "API Simulator",
        },
      });
      setSimTokens({
        accessToken: data.access_token || "",
        refreshToken: data.refresh_token || "",
        expiresIn: data.expires_in ?? null,
      });
    } catch {
      /* response already shown */
    }
  });

  els.btnSimDashboard?.addEventListener("click", async () => {
    try {
      await simFetch("/api/mobile/dashboard/home");
    } catch {
      /* response already shown */
    }
  });

  els.btnSimProjects?.addEventListener("click", async () => {
    try {
      await simFetch("/api/mobile/projects?page=1&page_size=10");
    } catch {
      /* response already shown */
    }
  });

  els.btnSimTasks?.addEventListener("click", async () => {
    try {
      await simFetch("/api/mobile/tasks");
    } catch {
      /* response already shown */
    }
  });

  els.btnSimAccount?.addEventListener("click", async () => {
    try {
      await simFetch("/api/mobile/account");
    } catch {
      /* response already shown */
    }
  });

  els.btnSimTickets?.addEventListener("click", async () => {
    try {
      await simFetch("/api/mobile/tickets?page=1&page_size=5");
    } catch {
      /* response already shown */
    }
  });

  els.btnSimSend?.addEventListener("click", async () => {
    const method = (els.simMethod?.value || "GET").toUpperCase();
    let path = (els.simPath?.value || "").trim() || "/api/mobile/auth/me";
    if (!path.startsWith("/")) path = `/${path}`;
    let body = null;
    if (["POST", "PUT", "PATCH"].includes(method)) {
      const raw = (els.simBody?.value || "").trim();
      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          showSimResponse("Body JSON tidak valid", { error: "Periksa format JSON" });
          return;
        }
      } else {
        body = {};
      }
    }
    const needsAuth = !(
      path.startsWith("/api/mobile/auth/login") ||
      path.startsWith("/api/mobile/auth/refresh") ||
      (path.startsWith("/api/mobile/auth/logout") && !simState.accessToken)
    );
    try {
      const data = await simFetch(path, { method, body, useBearer: needsAuth });
      if (
        path.startsWith("/api/mobile/auth/login") ||
        path.startsWith("/api/mobile/auth/refresh")
      ) {
        setSimTokens({
          accessToken: data.access_token || simState.accessToken,
          refreshToken: data.refresh_token || simState.refreshToken,
          expiresIn: data.expires_in ?? simState.expiresIn,
        });
      }
    } catch {
      /* response already shown */
    }
  });

  loadStoredTokens();
  setSimTokens({
    accessToken: simState.accessToken,
    refreshToken: simState.refreshToken,
    expiresIn: simState.expiresIn,
  });
})();
