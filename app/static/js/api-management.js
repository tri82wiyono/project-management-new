(() => {
  const els = {
    statusPill: document.getElementById("api-status-pill"),
    baseUrl: document.getElementById("api-base-url"),
    form: document.getElementById("api-settings-form"),
    enabled: document.getElementById("field-api-enabled"),
    accessTtl: document.getElementById("field-access-ttl"),
    refreshTtl: document.getElementById("field-refresh-ttl"),
    err: document.getElementById("api-settings-error"),
    ok: document.getElementById("api-settings-ok"),
    endpointsBody: document.getElementById("api-endpoints-body"),
    statusNote: document.getElementById("api-status-note"),
    sessionsBody: document.getElementById("api-sessions-body"),
    sessionsCount: document.getElementById("api-sessions-count"),
    btnRefresh: document.getElementById("btn-refresh-sessions"),
    btnRevokeAll: document.getElementById("btn-revoke-all"),
  };

  function escapeHtml(text) {
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function formatWhen(value) {
    if (!value) return "—";
    try {
      return new Date(value).toLocaleString("id-ID", {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
    } catch {
      return String(value);
    }
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data.detail;
      const message =
        typeof detail === "string"
          ? detail
          : Array.isArray(detail)
            ? detail.map((d) => d.msg || JSON.stringify(d)).join("; ")
            : data.message || `Request gagal (${res.status})`;
      throw new Error(message);
    }
    return data;
  }

  function renderSettings(settings = {}) {
    const on = Boolean(settings.enabled);
    if (els.enabled) els.enabled.checked = on;
    if (els.accessTtl) els.accessTtl.value = settings.jwt_access_ttl_minutes ?? 30;
    if (els.refreshTtl) els.refreshTtl.value = settings.jwt_refresh_ttl_days ?? 30;
    if (els.statusPill) {
      els.statusPill.textContent = on ? "Mobile API aktif" : "Mobile API nonaktif";
      els.statusPill.className = `api-mgmt-pill ${on ? "is-on" : "is-off"}`;
    }
    if (els.baseUrl) els.baseUrl.textContent = settings.app_url || window.location.origin;
  }

  function renderEndpoints(items = []) {
    if (!els.endpointsBody) return;
    if (!items.length) {
      els.endpointsBody.innerHTML = `<tr><td colspan="4" class="muted">Tidak ada data.</td></tr>`;
      return;
    }
    els.endpointsBody.innerHTML = items
      .map(
        (item) => `<tr>
        <td><span class="api-mgmt-method">${escapeHtml(item.method)}</span></td>
        <td><code>${escapeHtml(item.path)}</code></td>
        <td>${item.auth === true ? "Bearer" : item.auth === false ? "—" : escapeHtml(String(item.auth))}</td>
        <td>${escapeHtml(item.note || "")}</td>
      </tr>`
      )
      .join("");
  }

  function renderSessions(items = [], stats = {}) {
    if (els.sessionsCount) {
      els.sessionsCount.textContent = `${stats.active_sessions ?? items.length} sesi aktif`;
    }
    if (!els.sessionsBody) return;
    if (!items.length) {
      els.sessionsBody.innerHTML = `<tr><td colspan="5" class="muted">Belum ada sesi refresh aktif.</td></tr>`;
      return;
    }
    els.sessionsBody.innerHTML = items
      .map((item) => {
        const name = escapeHtml(item.user_name || "—");
        const email = escapeHtml(item.user_email || "");
        return `<tr data-id="${item.id}">
          <td><strong>${name}</strong><div class="muted">${email}</div></td>
          <td>${escapeHtml(item.device_label || "Android")}</td>
          <td>${escapeHtml(formatWhen(item.created_at))}</td>
          <td>${escapeHtml(formatWhen(item.expires_at))}</td>
          <td><button type="button" class="btn btn-ghost is-danger" data-revoke="${item.id}">Cabut</button></td>
        </tr>`;
      })
      .join("");
  }

  async function loadOverview() {
    const data = await api("/api/api-management/overview");
    renderSettings(data.settings || {});
    renderEndpoints(data.endpoints || []);
    if (els.statusNote) {
      const note = (data.status_note || "").trim();
      els.statusNote.hidden = !note;
      els.statusNote.textContent = note;
    }
    if (els.sessionsCount) {
      els.sessionsCount.textContent = `${data.stats?.active_sessions ?? 0} sesi aktif`;
    }
  }

  async function loadSessions() {
    const data = await api("/api/api-management/sessions?active_only=true&limit=100");
    renderSessions(data.items || []);
  }

  async function init() {
    try {
      await loadOverview();
      await loadSessions();
    } catch (err) {
      if (els.err) {
        els.err.hidden = false;
        els.err.textContent = err.message || "Gagal memuat API Management";
      }
    }
  }

  els.form?.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (els.err) els.err.hidden = true;
    if (els.ok) els.ok.hidden = true;
    try {
      const payload = {
        enabled: Boolean(els.enabled?.checked),
        jwt_access_ttl_minutes: Number(els.accessTtl?.value || 30),
        jwt_refresh_ttl_days: Number(els.refreshTtl?.value || 30),
      };
      const data = await api("/api/api-management/settings", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      renderSettings(data.settings || payload);
      if (els.ok) {
        els.ok.hidden = false;
        els.ok.textContent = "Pengaturan disimpan.";
      }
    } catch (err) {
      if (els.err) {
        els.err.hidden = false;
        els.err.textContent = err.message || "Gagal menyimpan";
      }
    }
  });

  els.btnRefresh?.addEventListener("click", () => {
    loadSessions().catch(console.error);
  });

  els.btnRevokeAll?.addEventListener("click", async () => {
    const ok = window.pmConfirm
      ? await window.pmConfirm({
          title: "Cabut semua sesi mobile?",
          message: "Semua refresh token Android aktif akan dicabut. User harus login ulang di app.",
          tone: "danger",
          okText: "Cabut semua",
          cancelText: "Batal",
        })
      : window.confirm("Cabut semua sesi mobile?");
    if (!ok) return;
    await api("/api/api-management/sessions/revoke-all", { method: "POST", body: "{}" });
    await loadSessions();
    await loadOverview();
  });

  els.sessionsBody?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-revoke]");
    if (!btn) return;
    const id = btn.getAttribute("data-revoke");
    await api(`/api/api-management/sessions/${id}/revoke`, { method: "POST", body: "{}" });
    await loadSessions();
    await loadOverview();
  });

  init();
})();
