(() => {
  const STORAGE_KEY = "pm_sidebar_collapsed";
  const LEGACY_KEY = "pm_sidebar_hidden";
  const shell = document.querySelector(".app-shell");
  const sidebar = document.querySelector(".sidebar");

  function navGroupsStorageKey() {
    const uid = document.body?.dataset?.userId;
    return uid ? `pm_nav_groups_${uid}` : "pm_nav_groups";
  }

  function readNavGroupState() {
    try {
      const raw = localStorage.getItem(navGroupsStorageKey());
      const data = raw ? JSON.parse(raw) : null;
      return data && typeof data === "object" ? data : {};
    } catch (_) {
      return {};
    }
  }

  function writeNavGroupState(state) {
    try {
      localStorage.setItem(navGroupsStorageKey(), JSON.stringify(state || {}));
    } catch (_) {
      /* ignore */
    }
  }

  function initNavSubmenus() {
    const nav = document.getElementById("sidebar-nav");
    if (!nav) return;

    // Clear previous parent markers/carets for a clean rebuild
    nav.querySelectorAll(".nav-item.is-parent").forEach((el) => {
      el.classList.remove("is-parent", "is-expanded");
      el.removeAttribute("aria-expanded");
    });
    nav.querySelectorAll(".nav-caret").forEach((el) => el.remove());

    const parents = new Map();
    nav.querySelectorAll(".nav-item.is-sub[data-parent]").forEach((child) => {
      const parentKey = child.getAttribute("data-parent");
      if (!parentKey) return;
      if (!parents.has(parentKey)) parents.set(parentKey, []);
      parents.get(parentKey).push(child);
    });

    const saved = readNavGroupState();
    const active = nav.querySelector(".nav-item.active");
    const forceOpen = active?.getAttribute("data-parent") || "";

    parents.forEach((children, parentKey) => {
      const parent = nav.querySelector(`.nav-item[data-section="${parentKey}"]`);
      if (!parent || !children.length) return;
      parent.classList.add("is-parent");

      let caret = parent.querySelector(".nav-caret");
      if (!caret) {
        caret = document.createElement("button");
        caret.type = "button";
        caret.className = "nav-caret";
        caret.setAttribute("aria-label", "Tampilkan atau sembunyikan submenu");
        caret.innerHTML =
          '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m9 6 6 6-6 6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        parent.appendChild(caret);
      }

      const expanded =
        forceOpen === parentKey ? true : saved[parentKey] !== false; // default open
      parent.setAttribute("aria-expanded", expanded ? "true" : "false");
      parent.classList.toggle("is-expanded", expanded);
      children.forEach((child) => {
        child.hidden = !expanded;
      });
    });

    if (nav.dataset.submenuWired === "1") return;
    nav.dataset.submenuWired = "1";
    nav.addEventListener("click", (event) => {
      const caret = event.target.closest(".nav-caret");
      if (!caret) return;
      event.preventDefault();
      event.stopPropagation();
      const parent = caret.closest(".nav-item.is-parent");
      if (!parent) return;
      const parentKey = parent.getAttribute("data-section");
      if (!parentKey) return;
      const next = parent.getAttribute("aria-expanded") !== "true";
      parent.setAttribute("aria-expanded", next ? "true" : "false");
      parent.classList.toggle("is-expanded", next);
      nav.querySelectorAll(`.nav-item.is-sub[data-parent="${parentKey}"]`).forEach((child) => {
        child.hidden = !next;
      });
      const state = readNavGroupState();
      state[parentKey] = next;
      writeNavGroupState(state);
    });
  }

  window.pmInitNavSubmenus = initNavSubmenus;

  // Apply saved sidebar menu order/tree (also applied inline in sidebar for first paint)
  (function applySavedNavOrder() {
    const nav = document.getElementById("sidebar-nav");
    if (!nav) return;
    try {
      const uid = document.body?.dataset?.userId;
      const key = uid ? `pm_nav_order_${uid}` : "pm_nav_order";
      const raw = localStorage.getItem(key);
      if (raw) {
        const order = JSON.parse(raw);
        if (Array.isArray(order) && order.length) {
          const map = new Map(
            [...nav.querySelectorAll(".nav-item[data-section]")].map((el) => [
              el.getAttribute("data-section"),
              el,
            ])
          );
          map.forEach((el) => {
            el.classList.remove("is-sub", "is-parent", "is-expanded");
            el.removeAttribute("data-parent");
            el.removeAttribute("aria-expanded");
            el.hidden = false;
          });
          const used = new Set();
          const place = (sectionKey, parentKey) => {
            const el = map.get(sectionKey);
            if (!el || used.has(sectionKey)) return;
            if (parentKey) {
              el.classList.add("is-sub");
              el.setAttribute("data-parent", parentKey);
            }
            nav.appendChild(el);
            used.add(sectionKey);
          };
          order.forEach((node) => {
            if (typeof node === "string") {
              place(node, null);
              return;
            }
            if (!node || typeof node !== "object") return;
            place(node.key, null);
            (node.children || []).forEach((childKey) => place(childKey, node.key));
          });
        }
      }
    } catch (_) {
      /* ignore */
    }
    initNavSubmenus();
  })();

  // Remove old floating / bar toggles from previous version
  document.querySelectorAll(
    "[data-sidebar-toggle='float'], [data-sidebar-toggle='bar'], [data-sidebar-toggle='top'], .sidebar-reopen"
  ).forEach((el) => el.remove());

  if (shell && sidebar) {
    function isCollapsed() {
      return shell.classList.contains("sidebar-collapsed");
    }

    function persist(collapsed) {
      try {
        localStorage.setItem(STORAGE_KEY, collapsed ? "1" : "0");
        localStorage.removeItem(LEGACY_KEY);
      } catch (_) {
        /* ignore */
      }
    }

    function syncButtons(collapsed) {
      document.querySelectorAll("[data-sidebar-toggle]").forEach((btn) => {
        btn.setAttribute("aria-expanded", collapsed ? "false" : "true");
        btn.setAttribute(
          "aria-label",
          collapsed ? "Perbesar sidebar" : "Ciutkan sidebar"
        );
        btn.title = collapsed
          ? "Perbesar sidebar (Ctrl/⌘+B)"
          : "Ciutkan sidebar (Ctrl/⌘+B)";
        const icon = btn.querySelector("[data-sidebar-icon]");
        if (icon) icon.textContent = collapsed ? "›" : "‹";
      });

      document.querySelectorAll(".nav-item").forEach((item) => {
        const label = item.querySelector(".nav-label");
        if (label) item.title = collapsed ? label.textContent.trim() : "";
      });
    }

    function setCollapsed(collapsed) {
      shell.classList.toggle("sidebar-collapsed", Boolean(collapsed));
      document.body.classList.toggle("has-sidebar-collapsed", Boolean(collapsed));
      shell.classList.remove("sidebar-hidden");
      document.body.classList.remove("has-sidebar-hidden");
      persist(Boolean(collapsed));
      syncButtons(Boolean(collapsed));
    }

    function toggle() {
      setCollapsed(!isCollapsed());
    }

    let preferred = false;
    try {
      const modern = localStorage.getItem(STORAGE_KEY);
      if (modern === "1" || modern === "0") {
        preferred = modern === "1";
      } else {
        preferred = localStorage.getItem(LEGACY_KEY) === "1";
      }
    } catch (_) {
      preferred = false;
    }
    setCollapsed(preferred);

    function isMobileNav() {
      return window.matchMedia("(max-width: 768px)").matches;
    }

    function isDrawerOpen() {
      return document.documentElement.classList.contains("sidebar-drawer-open");
    }

    function setDrawerOpen(open) {
      const next = Boolean(open);
      document.documentElement.classList.toggle("sidebar-drawer-open", next);
      document.body.classList.toggle("sidebar-drawer-open", next);
      const backdrop = document.getElementById("sidebar-backdrop");
      if (backdrop) {
        if (next) backdrop.removeAttribute("hidden");
        else backdrop.setAttribute("hidden", "");
        backdrop.setAttribute("aria-hidden", next ? "false" : "true");
      }
      if (sidebar) {
        sidebar.setAttribute("aria-hidden", next ? "false" : "true");
      }
      document.querySelectorAll("[data-sidebar-drawer-toggle]").forEach((btn) => {
        btn.setAttribute("aria-expanded", next ? "true" : "false");
        btn.setAttribute("aria-label", next ? "Tutup menu sidebar" : "Buka menu sidebar");
      });
    }

    function toggleDrawer() {
      setDrawerOpen(!isDrawerOpen());
    }

    document.querySelectorAll("[data-sidebar-drawer-toggle]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleDrawer();
      });
    });

    const backdrop = document.getElementById("sidebar-backdrop");
    if (backdrop) {
      backdrop.addEventListener("click", (e) => {
        e.preventDefault();
        setDrawerOpen(false);
      });
    }

    document.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-sidebar-toggle]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      if (isMobileNav()) {
        setDrawerOpen(false);
        return;
      }
      toggle();
    });

    sidebar.addEventListener("click", (e) => {
      if (!isMobileNav()) return;
      const link = e.target.closest("a.nav-item");
      if (link) setDrawerOpen(false);
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && isDrawerOpen()) {
        setDrawerOpen(false);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        if (isMobileNav()) toggleDrawer();
        else toggle();
      }
    });

    window.addEventListener("resize", () => {
      if (!isMobileNav()) setDrawerOpen(false);
    });

    // Mobile drawer starts closed
    if (isMobileNav()) setDrawerOpen(false);
  }

  // Mobile bottom nav press + pulse animation
  const mobileNav = document.getElementById("mobile-nav");
  if (mobileNav) {
    mobileNav.addEventListener("pointerdown", (e) => {
      const item = e.target.closest(".mobile-nav-item");
      if (!item) return;
      item.classList.add("is-pressed");
    });

    const clearPress = (e) => {
      const item = e.target.closest?.(".mobile-nav-item") || mobileNav.querySelector(".is-pressed");
      if (item) item.classList.remove("is-pressed");
    };

    mobileNav.addEventListener("pointerup", clearPress);
    mobileNav.addEventListener("pointercancel", clearPress);
    mobileNav.addEventListener("pointerleave", clearPress);

    mobileNav.addEventListener("click", (e) => {
      const item = e.target.closest(".mobile-nav-item");
      if (!item) return;
      item.classList.add("pulse");
      window.setTimeout(() => item.classList.remove("pulse"), 450);
    });
  }

  // Create sheet (Project / Sprint / Task / Ticket)
  const createBtn = document.getElementById("btn-create-menu");
  const createSheet = document.getElementById("create-sheet");
  const accountBtn = document.getElementById("btn-account-menu");
  const accountSheet = document.getElementById("account-sheet");

  function closeCreateSheet() {
    if (!createSheet || !createBtn) return;
    createSheet.hidden = true;
    createBtn.setAttribute("aria-expanded", "false");
    createBtn.classList.remove("active");
    document.body.classList.remove("create-sheet-open");
  }

  function closeAccountSheet() {
    if (!accountSheet || !accountBtn) return;
    accountSheet.hidden = true;
    accountBtn.setAttribute("aria-expanded", "false");
    document.body.classList.remove("account-sheet-open");
    if (!window.location.pathname.startsWith("/account")) {
      accountBtn.classList.remove("active");
    }
  }

  if (createBtn && createSheet) {
    const openCreateSheet = () => {
      closeAccountSheet();
      createSheet.hidden = false;
      createBtn.setAttribute("aria-expanded", "true");
      createBtn.classList.add("active", "pulse");
      document.body.classList.add("create-sheet-open");
    };

    createBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (createSheet.hidden) openCreateSheet();
      else closeCreateSheet();
    });

    createSheet.addEventListener("click", (e) => {
      if (e.target.closest("[data-create-close]")) {
        e.preventDefault();
        closeCreateSheet();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !createSheet.hidden) closeCreateSheet();
    });
  }

  // Account sheet (Profil / Ubah Password / Logout)
  if (accountBtn && accountSheet) {
    const openSheet = () => {
      closeCreateSheet();
      accountSheet.hidden = false;
      accountBtn.setAttribute("aria-expanded", "true");
      accountBtn.classList.add("active", "pulse");
      document.body.classList.add("account-sheet-open");
    };

    accountBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (accountSheet.hidden) openSheet();
      else closeAccountSheet();
    });

    accountSheet.addEventListener("click", (e) => {
      if (e.target.closest("[data-account-close]")) {
        e.preventDefault();
        closeAccountSheet();
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !accountSheet.hidden) closeAccountSheet();
    });
  }

  // Topbar avatar dropdown: Profil / Keamanan / Logout
  document.querySelectorAll("[data-user-menu]").forEach((menu) => {
    const toggle = menu.querySelector("[data-user-menu-toggle]");
    const panel = menu.querySelector("[data-user-menu-panel]");
    if (!toggle || !panel) return;

    const closeMenu = () => {
      panel.hidden = true;
      menu.classList.remove("open");
      toggle.setAttribute("aria-expanded", "false");
    };

    const openMenu = () => {
      // close other open menus first
      document.querySelectorAll("[data-user-menu].open").forEach((other) => {
        if (other !== menu) {
          other.classList.remove("open");
          const otherPanel = other.querySelector("[data-user-menu-panel]");
          const otherToggle = other.querySelector("[data-user-menu-toggle]");
          if (otherPanel) otherPanel.hidden = true;
          if (otherToggle) otherToggle.setAttribute("aria-expanded", "false");
        }
      });
      document.querySelectorAll("[data-notif-menu].open").forEach((notif) => {
        notif.classList.remove("open");
        const notifPanel = notif.querySelector("[data-notif-panel]");
        const notifToggle = notif.querySelector("[data-notif-toggle]");
        if (notifPanel) notifPanel.hidden = true;
        if (notifToggle) notifToggle.setAttribute("aria-expanded", "false");
      });
      panel.hidden = false;
      menu.classList.add("open");
      toggle.setAttribute("aria-expanded", "true");
    };

    toggle.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (panel.hidden) openMenu();
      else closeMenu();
    });

    document.addEventListener("click", (e) => {
      if (!menu.contains(e.target)) closeMenu();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMenu();
    });
  });

  document.addEventListener("keydown", (e) => {
    const key = String(e.key || "").toLowerCase();
    if (!(e.ctrlKey || e.metaKey) || key !== "k") return;
    const input = document.getElementById("global-search");
    if (!input) return;
    e.preventDefault();
    input.focus();
    input.select?.();
  });

  // Topbar Divisi workspace selector
  (function initWorkspaceSwitch() {
    const STORAGE_KEY = "pm_workspace_division_id";
    const wrap = document.getElementById("workspace-switch-wrap");
    const btn = document.getElementById("workspace-switch");
    const menu = document.getElementById("workspace-switch-menu");
    const nameEl = document.getElementById("workspace-switch-name");
    const labelEl = document.getElementById("workspace-switch-label");
    const caret = document.getElementById("workspace-switch-caret");
    if (!wrap || !btn || !menu || !nameEl) return;

    function readStoredDivisionId() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw == null || raw === "") return null;
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 ? n : null;
      } catch (_) {
        return null;
      }
    }

    function writeStoredDivisionId(id) {
      try {
        if (id == null || id === "") localStorage.removeItem(STORAGE_KEY);
        else localStorage.setItem(STORAGE_KEY, String(id));
      } catch (_) {
        /* ignore */
      }
    }

    function closeMenu() {
      menu.hidden = true;
      wrap.classList.remove("open");
      btn.setAttribute("aria-expanded", "false");
    }

    function openMenu() {
      if (btn.disabled) return;
      menu.hidden = false;
      wrap.classList.add("open");
      btn.setAttribute("aria-expanded", "true");
    }

    function renderMenu(payload) {
      const divisions = Array.isArray(payload.divisions) ? payload.divisions : [];
      const currentId = payload.division_id;
      const canSwitch = Boolean(payload.can_switch);
      const items = [];
      if (canSwitch) {
        items.push({
          id: "",
          name: "Semua Divisi",
          active: currentId == null,
        });
      }
      for (const d of divisions) {
        items.push({
          id: String(d.id),
          name: d.name || `Divisi #${d.id}`,
          active: currentId != null && Number(currentId) === Number(d.id),
        });
      }
      menu.innerHTML = items
        .map(
          (item) => `
        <button type="button" class="workspace-switch-option${item.active ? " is-active" : ""}" role="option" data-division-id="${item.id}" aria-selected="${item.active ? "true" : "false"}">
          ${item.name}
        </button>`
        )
        .join("");
    }

    function applyPayload(payload) {
      if (labelEl) labelEl.textContent = payload.label || "Divisi";
      nameEl.textContent = payload.current_name || "Semua Divisi";
      btn.title = `${payload.label || "Divisi"}: ${payload.current_name || "Semua Divisi"}`;
      const canSwitch = Boolean(payload.can_switch);
      btn.disabled = !canSwitch;
      btn.classList.toggle("is-locked", !canSwitch);
      if (caret) caret.hidden = !canSwitch;
      renderMenu(payload);
      window.__pmWorkspace = {
        divisionId: payload.division_id == null ? null : Number(payload.division_id),
        canSwitch,
        label: payload.label || "Divisi",
        name: payload.current_name || "Semua Divisi",
      };
      window.dispatchEvent(
        new CustomEvent("pm:workspace-change", {
          detail: { divisionId: window.__pmWorkspace.divisionId },
        })
      );
    }

    async function loadWorkspace() {
      const stored = readStoredDivisionId();
      const qs = stored != null ? `?division_id=${encodeURIComponent(stored)}` : "";
      try {
        const res = await fetch(`/api/dashboard/workspace${qs}`, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const payload = await res.json();
        // Jika stored tidak valid untuk user ini, sinkronkan storage ke hasil resolve.
        if (payload.can_switch) {
          writeStoredDivisionId(payload.division_id);
        } else if (payload.division_id != null) {
          writeStoredDivisionId(payload.division_id);
        }
        applyPayload(payload);
      } catch (_) {
        nameEl.textContent = "Divisi";
      }
    }

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.disabled) return;
      if (menu.hidden) openMenu();
      else closeMenu();
    });

    menu.addEventListener("click", async (e) => {
      const opt = e.target.closest("[data-division-id]");
      if (!opt) return;
      e.preventDefault();
      const raw = opt.getAttribute("data-division-id") || "";
      const nextId = raw ? Number(raw) : null;
      writeStoredDivisionId(nextId);
      closeMenu();
      const qs = nextId != null ? `?division_id=${encodeURIComponent(nextId)}` : "";
      try {
        const res = await fetch(`/api/dashboard/workspace${qs}`, { credentials: "same-origin" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        applyPayload(await res.json());
      } catch (_) {
        /* keep local label; event still fired via applyPayload on success */
      }
    });

    document.addEventListener("click", (e) => {
      if (!wrap.contains(e.target)) closeMenu();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeMenu();
    });

    loadWorkspace();
  })();
})();
