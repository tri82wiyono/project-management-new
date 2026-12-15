(() => {
  const $ = (id) => document.getElementById(id);

  const tabs = Array.from(document.querySelectorAll(".settings-tab"));
  const panels = {
    identity: $("panel-identity"),
    security: $("panel-security"),
    parameters: $("panel-parameters"),
    menu: $("panel-menu"),
    email: $("panel-email"),
  };

  function activateTab(key) {
    const valid = panels[key] ? key : "identity";
    tabs.forEach((tab) => {
      const active = tab.dataset.tab === valid;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", active ? "true" : "false");
    });
    Object.entries(panels).forEach(([name, panel]) => {
      if (!panel) return;
      const active = name === valid;
      panel.classList.toggle("active", active);
      panel.hidden = !active;
    });
    history.replaceState(null, "", `#${valid}`);
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => activateTab(tab.dataset.tab));
  });

  const hash = (location.hash || "").replace("#", "");
  activateTab(hash === "roles" ? "identity" : hash || "identity");

  function setStatus(el, message, kind) {
    if (!el) return;
    el.textContent = message || "";
    el.classList.remove("ok", "err");
    if (kind) el.classList.add(kind);
  }

  // —— Menu Sidebar order (top-level + one-level submenu) ——
  const navOrderList = $("nav-order-list");
  const navOrderStatus = $("nav-order-status");
  const navOrderReset = $("btn-nav-order-reset");
  const navOrderSave = $("btn-nav-order-save");

  function navOrderStorageKeys() {
    const uid = document.body?.dataset?.userId;
    const keys = ["pm_nav_order"];
    if (uid) keys.unshift(`pm_nav_order_${uid}`);
    return keys;
  }

  function normalizeNavTree(raw) {
    if (!Array.isArray(raw) || !raw.length) return [];
    if (typeof raw[0] === "string") {
      return raw
        .filter((k) => typeof k === "string" && k)
        .map((key) => ({ key, children: [] }));
    }
    const seen = new Set();
    const tree = [];
    raw.forEach((node) => {
      if (!node || typeof node !== "object") return;
      const key = String(node.key || "").trim();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const children = [];
      (Array.isArray(node.children) ? node.children : []).forEach((childKey) => {
        const ck = String(childKey || "").trim();
        if (!ck || seen.has(ck) || ck === key) return;
        seen.add(ck);
        children.push(ck);
      });
      tree.push({ key, children });
    });
    return tree;
  }

  function readLegacyLocalNavTree() {
    for (const key of navOrderStorageKeys()) {
      try {
        const raw = localStorage.getItem(key);
        const tree = normalizeNavTree(raw ? JSON.parse(raw) : null);
        if (tree.length) return tree;
      } catch {
        /* try next */
      }
    }
    return [];
  }

  function clearLegacyLocalNavTree() {
    try {
      navOrderStorageKeys().forEach((key) => localStorage.removeItem(key));
    } catch {
      /* ignore */
    }
  }

  function navItemMap() {
    return new Map(
      [...(navOrderList?.querySelectorAll(".nav-order-item[data-nav-key]") || [])].map((el) => [
        el.dataset.navKey,
        el,
      ])
    );
  }

  function getBlock(item) {
    if (!item) return [];
    const block = [item];
    if (item.dataset.parent) return block;
    let next = item.nextElementSibling;
    while (next && next.dataset.parent === item.dataset.navKey) {
      block.push(next);
      next = next.nextElementSibling;
    }
    return block;
  }

  function syncNavItemChrome(item) {
    if (!item) return;
    const parent = item.dataset.parent || "";
    const isChild = Boolean(parent);
    item.classList.toggle("is-child", isChild);
    item.classList.toggle("is-parent", !isChild && Boolean(item.nextElementSibling?.dataset.parent === item.dataset.navKey));
    const badge = item.querySelector("[data-nav-badge]");
    if (badge) badge.hidden = !isChild;
  }

  function syncAllNavChrome() {
    [...(navOrderList?.querySelectorAll(".nav-order-item") || [])].forEach(syncNavItemChrome);
  }

  function serializeNavTree() {
    const items = [...(navOrderList?.querySelectorAll(".nav-order-item[data-nav-key]") || [])];
    const tree = [];
    let current = null;
    items.forEach((el) => {
      const key = el.dataset.navKey;
      const parent = el.dataset.parent || "";
      if (!parent) {
        current = { key, children: [] };
        tree.push(current);
        return;
      }
      if (current && parent === current.key) {
        current.children.push(key);
        return;
      }
      // Orphan child → promote
      el.dataset.parent = "";
      current = { key, children: [] };
      tree.push(current);
    });
    return tree;
  }

  function applyTreeToList(tree) {
    if (!navOrderList || !tree.length) return;
    const map = navItemMap();
    const used = new Set();
    tree.forEach((node) => {
      const el = map.get(node.key);
      if (!el) return;
      el.dataset.parent = "";
      navOrderList.appendChild(el);
      used.add(node.key);
      (node.children || []).forEach((childKey) => {
        const child = map.get(childKey);
        if (!child) return;
        child.dataset.parent = node.key;
        navOrderList.appendChild(child);
        used.add(childKey);
      });
    });
    // Keep any leftover items (permission-filtered mismatches) as top-level at end
    map.forEach((el, key) => {
      if (used.has(key)) return;
      el.dataset.parent = "";
      navOrderList.appendChild(el);
    });
    syncAllNavChrome();
  }

  function applyTreeToSidebar(tree) {
    const nav = document.getElementById("sidebar-nav");
    if (!nav || !tree.length) return;
    const map = new Map(
      [...nav.querySelectorAll(".nav-item[data-section]")].map((el) => [
        el.getAttribute("data-section"),
        el,
      ])
    );
    const used = new Set();
    tree.forEach((node) => {
      const el = map.get(node.key);
      if (!el) return;
      el.classList.remove("is-sub", "is-parent", "is-expanded");
      el.removeAttribute("data-parent");
      el.removeAttribute("aria-expanded");
      el.hidden = false;
      nav.appendChild(el);
      used.add(node.key);
      (node.children || []).forEach((childKey) => {
        const child = map.get(childKey);
        if (!child) return;
        child.classList.add("is-sub");
        child.classList.remove("is-parent", "is-expanded");
        child.setAttribute("data-parent", node.key);
        child.removeAttribute("aria-expanded");
        child.hidden = false;
        nav.appendChild(child);
        used.add(childKey);
      });
    });
    map.forEach((el, key) => {
      if (used.has(key)) return;
      el.classList.remove("is-sub", "is-parent", "is-expanded");
      el.removeAttribute("data-parent");
      el.removeAttribute("aria-expanded");
      el.hidden = false;
      nav.appendChild(el);
    });
    if (typeof window.pmInitNavSubmenus === "function") {
      window.pmInitNavSubmenus();
    }
  }

  async function saveNavOrderToServer(tree, message) {
    const payload = normalizeNavTree(tree);
    if (!payload.length) {
      setStatus(navOrderStatus, "Tidak ada menu untuk disimpan.", "err");
      return false;
    }
    if (navOrderSave) navOrderSave.disabled = true;
    setStatus(navOrderStatus, "Menyimpan urutan menu ke sistem…");
    try {
      const res = await fetch("/api/settings/nav-order", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const detail = data.detail;
        throw new Error(
          typeof detail === "string"
            ? detail
            : Array.isArray(detail)
              ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
              : "Gagal menyimpan urutan menu"
        );
      }
      const saved = normalizeNavTree(data.items);
      if (!saved.length) {
        throw new Error("Server tidak menyimpan urutan menu. Coba lagi.");
      }
      applyTreeToList(saved);
      applyTreeToSidebar(saved);
      syncAllNavChrome();
      clearLegacyLocalNavTree();
      setStatus(
        navOrderStatus,
        message ||
          `Menu tersimpan untuk semua pengguna (${saved.length} grup). Refresh halaman lain untuk melihat.`,
        "ok"
      );
      return true;
    } catch (err) {
      setStatus(navOrderStatus, err.message || "Gagal menyimpan urutan menu", "err");
      return false;
    } finally {
      if (navOrderSave) navOrderSave.disabled = false;
    }
  }

  function persistNavOrder(message) {
    const tree = serializeNavTree();
    applyTreeToSidebar(tree);
    syncAllNavChrome();
    // Keep local draft until server confirms, so refresh can still migrate.
    try {
      const keys = navOrderStorageKeys();
      localStorage.setItem(keys[0], JSON.stringify(normalizeNavTree(tree)));
    } catch {
      /* ignore */
    }
    saveNavOrderToServer(tree, message);
  }

  async function loadNavOrderFromServer() {
    if (!navOrderList) return;
    setStatus(navOrderStatus, "Memuat urutan menu…");
    try {
      const res = await fetch("/api/settings/nav-order");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal memuat urutan menu");
      let tree = normalizeNavTree(data.items);
      const legacy = readLegacyLocalNavTree();
      if (!tree.length && legacy.length) {
        applyTreeToList(legacy);
        syncAllNavChrome();
        const ok = await saveNavOrderToServer(
          legacy,
          "Urutan menu admin dipindahkan ke pengaturan sistem (berlaku semua user)."
        );
        if (!ok) {
          setStatus(
            navOrderStatus,
            "Menu masih draft lokal. Klik Simpan Menu agar berlaku untuk semua user.",
            "err"
          );
        }
        return;
      }
      if (!tree.length) {
        // Keep current DOM (may already reflect item.parent from server render).
        syncAllNavChrome();
        setStatus(
          navOrderStatus,
          "Belum ada pengaturan sistem. Atur menu lalu klik Simpan Menu.",
          "err"
        );
        return;
      }
      applyTreeToList(tree);
      applyTreeToSidebar(tree);
      clearLegacyLocalNavTree();
      setStatus(navOrderStatus, "Menu sistem aktif untuk semua pengguna.", "ok");
    } catch (err) {
      const legacy = readLegacyLocalNavTree();
      if (legacy.length) {
        applyTreeToList(legacy);
        syncAllNavChrome();
      }
      setStatus(
        navOrderStatus,
        `${err.message || "Gagal memuat urutan menu"}. Klik Simpan Menu untuk menyimpan ke sistem.`,
        "err"
      );
    }
  }

  function promoteChildrenOf(item) {
    if (!item || item.dataset.parent) return;
    const kids = [];
    let next = item.nextElementSibling;
    while (next && next.dataset.parent === item.dataset.navKey) {
      kids.push(next);
      next = next.nextElementSibling;
    }
    kids.forEach((kid) => {
      kid.dataset.parent = "";
    });
  }

  function setAsChild(item, parentItem) {
    if (!navOrderList || !item || !parentItem || item === parentItem) return false;
    if (parentItem.dataset.parent) return false; // only one nesting level
    if (item.dataset.navKey === parentItem.dataset.navKey) return false;

    // Detach children of the dragged item first (flatten), while it is still top-level
    promoteChildrenOf(item);

    // Capture move targets BEFORE mutating parent attr (getBlock depends on it)
    const moving = [item];
    const parentBlock = getBlock(parentItem);
    const ref = parentBlock[parentBlock.length - 1]?.nextElementSibling || null;

    // Move DOM first, then mark hierarchy
    moving.forEach((el) => {
      if (el !== ref) navOrderList.insertBefore(el, ref);
    });
    item.dataset.parent = parentItem.dataset.navKey || "";
    syncNavItemChrome(parentItem);
    syncNavItemChrome(item);
    return true;
  }

  function setAsTopLevel(item, referenceNode = null) {
    if (!item) return;
    item.dataset.parent = "";
    const block = getBlock(item);
    if (referenceNode) {
      block.forEach((el) => {
        if (el !== referenceNode) navOrderList.insertBefore(el, referenceNode);
      });
    }
    syncNavItemChrome(item);
  }

  function previousTopLevel(item) {
    let prev = item?.previousElementSibling || null;
    while (prev && prev.dataset.parent) prev = prev.previousElementSibling;
    return prev;
  }

  function moveNavItem(item, direction) {
    if (!navOrderList || !item) return;
    if (direction === "indent") {
      const parent = previousTopLevel(item);
      if (!parent) {
        setStatus(navOrderStatus, "Tidak ada menu di atasnya untuk dijadikan induk.", "err");
        return;
      }
      if (setAsChild(item, parent)) persistNavOrder(`"${item.querySelector(".nav-order-label")?.textContent || "Menu"}" jadi submenu.`);
      else setStatus(navOrderStatus, "Tidak bisa dijadikan submenu.", "err");
      return;
    }
    if (direction === "outdent") {
      if (!item.dataset.parent) {
        setStatus(navOrderStatus, "Ini sudah menu utama.", "err");
        return;
      }
      const parentKey = item.dataset.parent;
      const parent = [...navOrderList.querySelectorAll(".nav-order-item")].find(
        (el) => el.dataset.navKey === parentKey
      );
      item.dataset.parent = "";
      if (parent) {
        // Place immediately after the parent block
        let anchor = parent.nextElementSibling;
        while (anchor && anchor.dataset.parent === parentKey) anchor = anchor.nextElementSibling;
        navOrderList.insertBefore(item, anchor);
      }
      syncAllNavChrome();
      persistNavOrder("Menu dijadikan menu utama.");
      return;
    }

    const block = getBlock(item);
    if (direction === "up") {
      let prev = block[0].previousElementSibling;
      if (!prev) return;
      if (prev.dataset.parent && prev.dataset.parent === item.dataset.parent) {
        navOrderList.insertBefore(block[0], prev);
        // move rest of block after first
        for (let i = 1; i < block.length; i += 1) {
          navOrderList.insertBefore(block[i], block[i - 1].nextElementSibling);
        }
      } else {
        // jump before previous top-level block
        while (prev?.dataset.parent) prev = prev.previousElementSibling;
        if (!prev) return;
        const prevBlockStart = prev;
        block.forEach((el) => navOrderList.insertBefore(el, prevBlockStart));
      }
      persistNavOrder("Urutan diperbarui.");
      return;
    }
    if (direction === "down") {
      const last = block[block.length - 1];
      let next = last.nextElementSibling;
      if (!next) return;
      if (item.dataset.parent) {
        // among siblings / after next sibling
        const after = next.dataset.parent === item.dataset.parent ? next.nextElementSibling : next;
        block.forEach((el) => navOrderList.insertBefore(el, after));
      } else {
        const nextBlock = getBlock(next.dataset.parent ? previousTopLevel(next) || next : next);
        const after = nextBlock[nextBlock.length - 1]?.nextElementSibling || null;
        block.forEach((el) => navOrderList.insertBefore(el, after));
      }
      persistNavOrder("Urutan diperbarui.");
    }
  }

  if (navOrderList) {
    syncAllNavChrome();
    loadNavOrderFromServer();

    let dragEl = null;
    let dropMode = "before";
    let nestOver = null;

    navOrderList.addEventListener("dragstart", (event) => {
      const handle = event.target.closest(".nav-order-handle");
      if (!handle) {
        event.preventDefault();
        return;
      }
      const item = handle.closest(".nav-order-item");
      if (!item) {
        event.preventDefault();
        return;
      }
      dragEl = item;
      nestOver = null;
      item.classList.add("is-dragging");
      getBlock(item).forEach((el) => el.classList.add("is-dragging-block"));
      event.dataTransfer.effectAllowed = "move";
      try {
        event.dataTransfer.setData("text/plain", item.dataset.navKey || "");
      } catch {
        /* ignore */
      }
    });

    navOrderList.addEventListener("dragend", () => {
      dragEl?.classList.remove("is-dragging");
      navOrderList.querySelectorAll(".is-dragging-block, .is-over, .is-nest").forEach((el) => {
        el.classList.remove("is-dragging-block", "is-over", "is-nest");
      });
      dragEl = null;
      nestOver = null;
      dropMode = "before";
    });

    navOrderList.addEventListener("dragover", (event) => {
      event.preventDefault();
      const over = event.target.closest(".nav-order-item");
      if (!over || !dragEl) return;
      const block = getBlock(dragEl);
      if (block.includes(over)) return;

      const rect = over.getBoundingClientRect();
      const yRatio = (event.clientY - rect.top) / Math.max(rect.height, 1);
      const xRatio = (event.clientX - rect.left) / Math.max(rect.width, 1);
      // Nest when dropping onto the right half of a top-level item
      const nestTarget = !over.dataset.parent && over !== dragEl && xRatio >= 0.4;

      navOrderList.querySelectorAll(".nav-order-item.is-over, .nav-order-item.is-nest").forEach((el) => {
        el.classList.remove("is-over", "is-nest");
      });

      if (nestTarget) {
        dropMode = "into";
        nestOver = over;
        over.classList.add("is-nest");
        return;
      }

      nestOver = null;
      dropMode = yRatio < 0.5 ? "before" : "after";
      over.classList.add("is-over");

      // Reorder only; hierarchy changes happen on drop for nest, else keep/adjust parent
      if (over.dataset.parent) {
        promoteChildrenOf(dragEl);
        dragEl.dataset.parent = over.dataset.parent;
      } else {
        promoteChildrenOf(dragEl);
        dragEl.dataset.parent = "";
      }

      let ref = dropMode === "before" ? over : over.nextElementSibling;
      if (dropMode === "after" && !over.dataset.parent) {
        const overBlock = getBlock(over);
        ref = overBlock[overBlock.length - 1]?.nextElementSibling || null;
      }
      block.forEach((el) => {
        if (el !== ref) navOrderList.insertBefore(el, ref);
      });
      for (let i = 1; i < block.length; i += 1) {
        navOrderList.insertBefore(block[i], block[i - 1].nextElementSibling);
      }
      syncNavItemChrome(dragEl);
    });

    navOrderList.addEventListener("drop", (event) => {
      event.preventDefault();
      const over = nestOver || event.target.closest(".nav-order-item");
      if (dragEl && over && dropMode === "into" && !over.dataset.parent) {
        setAsChild(dragEl, over);
        persistNavOrder("Menu dijadikan submenu.");
        return;
      }
      syncAllNavChrome();
      persistNavOrder("Urutan diperbarui.");
    });

    // Buttons must not start a drag; stop propagation so clicks always work
    navOrderList.addEventListener("pointerdown", (event) => {
      if (event.target.closest(".nav-order-btn")) event.stopPropagation();
    });

    navOrderList.addEventListener("click", (event) => {
      const btn = event.target.closest("[data-nav-move]");
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      const item = btn.closest(".nav-order-item");
      if (!item) return;
      moveNavItem(item, btn.getAttribute("data-nav-move"));
    });

    navOrderSave?.addEventListener("click", () => {
      persistNavOrder("Menu tersimpan untuk semua pengguna. Refresh halaman lain untuk melihat.");
    });

    navOrderReset?.addEventListener("click", () => {
      const items = [...navOrderList.querySelectorAll(".nav-order-item")].sort(
        (a, b) => Number(a.dataset.defaultIndex) - Number(b.dataset.defaultIndex)
      );
      items.forEach((el) => {
        el.dataset.parent = "";
        navOrderList.appendChild(el);
      });
      clearLegacyLocalNavTree();
      const tree = items.map((el) => ({ key: el.dataset.navKey, children: [] }));
      applyTreeToSidebar(tree);
      syncAllNavChrome();
      saveNavOrderToServer(tree, "Urutan dikembalikan ke default untuk semua pengguna.");
    });
  }

  // —— Identity ——
  const identityForm = $("identity-form");
  const identitySaveBtn = $("btn-save-identity");
  const identityStatus = $("identity-save-status");
  const identityFields = {
    app_name: $("identity-app-name"),
    brand_name: $("identity-brand-name"),
    brand_mark: $("identity-brand-mark"),
    brand_tagline: $("identity-brand-tagline"),
    workspace_label: $("identity-workspace-label"),
    workspace_name: $("identity-workspace-name"),
    organization_name: $("identity-organization"),
    support_email: $("identity-support-email"),
    app_url: $("identity-app-url"),
    footer_note: $("identity-footer-note"),
  };

  function fillIdentity(data) {
    Object.entries(identityFields).forEach(([key, el]) => {
      if (el) el.value = data[key] || "";
    });
  }

  async function loadIdentity() {
    setStatus(identityStatus, "Memuat identitas…");
    try {
      const res = await fetch("/api/settings/identity");
      if (!res.ok) throw new Error(await res.text());
      fillIdentity(await res.json());
      setStatus(identityStatus, "");
    } catch (err) {
      setStatus(identityStatus, err.message || "Gagal memuat identitas", "err");
    }
  }

  identityForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    identitySaveBtn.disabled = true;
    setStatus(identityStatus, "Menyimpan…");

    const payload = {};
    Object.entries(identityFields).forEach(([key, el]) => {
      payload[key] = (el.value || "").trim();
    });

    try {
      const res = await fetch("/api/settings/identity", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal menyimpan identitas");
      fillIdentity(data);
      setStatus(
        identityStatus,
        "Identitas aplikasi tersimpan. Muat ulang halaman untuk melihat perubahan di sidebar.",
        "ok"
      );
    } catch (err) {
      setStatus(identityStatus, err.message || "Gagal menyimpan", "err");
    } finally {
      identitySaveBtn.disabled = false;
    }
  });

  // —— SMTP multi-profile ——
  const providerEl = $("smtp-provider");
  const activateEl = $("smtp-activate");
  const activeBadgeEl = $("smtp-active-badge");
  const enabledEl = $("smtp-enabled");
  const hostEl = $("smtp-host");
  const portEl = $("smtp-port");
  const encryptionEl = $("smtp-encryption");
  const usernameEl = $("smtp-username");
  const passwordEl = $("smtp-password");
  const passwordHintEl = $("smtp-password-hint");
  const fromEmailEl = $("smtp-from-email");
  const fromNameEl = $("smtp-from-name");
  const saveStatusEl = $("smtp-save-status");
  const testToEl = $("smtp-test-to");
  const testNameEl = $("smtp-test-name");
  const testTemplateEl = $("smtp-test-template");
  const testStatusEl = $("smtp-test-status");
  const formEl = $("smtp-form");
  const testFormEl = $("smtp-test-form");
  const saveBtn = $("btn-save-smtp");
  const activateBtn = $("btn-activate-smtp");
  const testBtn = $("btn-test-smtp");

  let passwordTouched = false;
  let smtpState = { active_provider: null, profiles: [] };
  let selectedProvider = "zimbra";

  function profileByProvider(provider) {
    return (smtpState.profiles || []).find((p) => p.provider === provider) || null;
  }

  function updateActiveBadge() {
    const active = smtpState.active_provider;
    const label = active === "gmail" ? "Gmail" : active === "zimbra" ? "Zimbra" : "—";
    if (activeBadgeEl) {
      activeBadgeEl.textContent = `Provider aktif: ${label}`;
    }
  }

  function fillSmtpProfile(data) {
    if (!data) return;
    enabledEl.checked = Boolean(data.enabled);
    hostEl.value = data.host || "";
    portEl.value = data.port || 587;
    encryptionEl.value = data.encryption || "starttls";
    // API mengembalikan email ter-mask; jangan isi form dengan mask agar tidak
    // tertimpa ke DB saat Simpan. Kosongkan = pertahankan nilai tersimpan.
    const maskedUser = data.username || "";
    const maskedFrom = data.from_email || "";
    usernameEl.value = "";
    passwordEl.value = "";
    passwordTouched = false;
    fromEmailEl.value = "";
    fromNameEl.value = data.from_name || "";
    activateEl.checked = Boolean(data.is_active);

    const isGmail = data.provider === "gmail";
    passwordHintEl.textContent = data.password_set
      ? isGmail
        ? "App Password Gmail tersimpan. Isi ulang hanya jika ingin mengganti."
        : "Password tersimpan. Ubah field ini hanya jika ingin mengganti/menghapus password."
      : isGmail
        ? "Untuk Gmail: pakai App Password (bukan password login biasa)."
        : "Password saat ini kosong (sesuai akun Zimbra).";

    hostEl.placeholder = isGmail ? "smtp.gmail.com" : "mail.banksumut.co.id";
    usernameEl.placeholder = maskedUser
      ? `Tersimpan: ${maskedUser} — isi ulang hanya jika ganti`
      : isGmail
        ? "tri82.wiyono@gmail.com"
        : "notification@banksumut.co.id";
    fromEmailEl.placeholder = maskedFrom
      ? `Tersimpan: ${maskedFrom} — isi ulang hanya jika ganti`
      : usernameEl.placeholder;
  }

  function normalizeSmtpPayload(data) {
    const raw = data && typeof data === "object" ? data : {};
    let profiles = Array.isArray(raw.profiles) ? raw.profiles : [];

    // Kompatibilitas respons lama (satu objek SMTP tanpa profiles)
    if (!profiles.length && (raw.host || raw.provider)) {
      profiles = [
        {
          provider: raw.provider || "zimbra",
          label: raw.label || (raw.provider === "gmail" ? "Gmail" : "Zimbra"),
          is_active: raw.is_active !== false,
          enabled: raw.enabled !== false,
          host: raw.host || "",
          port: raw.port || 587,
          encryption: raw.encryption || "starttls",
          username: raw.username || "",
          password_set: Boolean(raw.password_set),
          from_email: raw.from_email || "",
          from_name: raw.from_name || "",
        },
      ];
    }

    return {
      active_provider:
        raw.active_provider ||
        profiles.find((p) => p && p.is_active)?.provider ||
        profiles[0]?.provider ||
        null,
      profiles,
    };
  }

  function applySmtpPayload(data) {
    smtpState = normalizeSmtpPayload(data);
    updateActiveBadge();
    const preferred =
      profileByProvider(selectedProvider) ||
      profileByProvider(smtpState.active_provider) ||
      (smtpState.profiles && smtpState.profiles[0]) ||
      null;
    if (preferred) {
      selectedProvider = preferred.provider || "zimbra";
      providerEl.value = selectedProvider;
      fillSmtpProfile(preferred);
    }
  }

  passwordEl.addEventListener("input", () => {
    passwordTouched = true;
  });

  providerEl.addEventListener("change", () => {
    selectedProvider = providerEl.value;
    fillSmtpProfile(profileByProvider(selectedProvider));
    setStatus(saveStatusEl, "");
  });

  async function loadSmtp() {
    setStatus(saveStatusEl, "Memuat konfigurasi…");
    try {
      const res = await fetch("/api/settings/smtp");
      if (!res.ok) throw new Error(await res.text());
      applySmtpPayload(await res.json());
      setStatus(saveStatusEl, "");
    } catch (err) {
      setStatus(saveStatusEl, err.message || "Gagal memuat settings", "err");
    }
  }

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    saveBtn.disabled = true;
    setStatus(saveStatusEl, "Menyimpan…");

    const payload = {
      provider: providerEl.value,
      enabled: enabledEl.checked,
      host: hostEl.value.trim(),
      port: Number(portEl.value) || 587,
      encryption: encryptionEl.value,
      username: usernameEl.value.trim(),
      from_email: fromEmailEl.value.trim(),
      from_name: fromNameEl.value.trim() || "Project Management System",
      activate: Boolean(activateEl.checked),
    };
    if (passwordTouched) {
      payload.password = passwordEl.value;
    }

    try {
      const res = await fetch("/api/settings/smtp", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal menyimpan konfigurasi");
      selectedProvider = payload.provider;
      applySmtpPayload(data);
      setStatus(
        saveStatusEl,
        payload.activate
          ? `Profil ${payload.provider === "gmail" ? "Gmail" : "Zimbra"} tersimpan dan dijadikan aktif.`
          : `Profil ${payload.provider === "gmail" ? "Gmail" : "Zimbra"} tersimpan (profil lain tidak diubah).`,
        "ok"
      );
    } catch (err) {
      setStatus(saveStatusEl, err.message || "Gagal menyimpan", "err");
    } finally {
      saveBtn.disabled = false;
    }
  });

  activateBtn.addEventListener("click", async () => {
    activateBtn.disabled = true;
    setStatus(saveStatusEl, "Mengaktifkan profil…");
    try {
      const res = await fetch("/api/settings/smtp/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: providerEl.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal mengaktifkan profil");
      selectedProvider = providerEl.value;
      applySmtpPayload(data);
      setStatus(
        saveStatusEl,
        `Provider aktif sekarang: ${providerEl.value === "gmail" ? "Gmail" : "Zimbra"}.`,
        "ok"
      );
    } catch (err) {
      setStatus(saveStatusEl, err.message || "Gagal mengaktifkan", "err");
    } finally {
      activateBtn.disabled = false;
    }
  });

  testFormEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    testBtn.disabled = true;
    setStatus(testStatusEl, "Mengirim email uji…");

    try {
      const res = await fetch("/api/settings/smtp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to_email: testToEl.value.trim(),
          template: testTemplateEl.value,
          name: (testNameEl.value || "").trim() || "Pengguna Uji",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal mengirim email uji");
      setStatus(testStatusEl, data.message || "Email uji terkirim.", "ok");
    } catch (err) {
      setStatus(testStatusEl, err.message || "Gagal mengirim email uji", "err");
    } finally {
      testBtn.disabled = false;
    }
  });

  // —— Security ——
  const securityForm = $("security-form");
  const securitySaveBtn = $("btn-save-security");
  const securityStatus = $("security-save-status");
  const securityFields = {
    max_failed_logins: $("security-max-failed"),
    lockout_minutes: $("security-lockout"),
    session_timeout_minutes: $("security-session-timeout"),
  };
  const deviceDetectionEl = $("security-device-detection");

  function fillSecurity(data) {
    Object.entries(securityFields).forEach(([key, el]) => {
      if (!el) return;
      if (data[key] != null) el.value = data[key];
    });
    if (deviceDetectionEl && data.device_detection_enabled != null) {
      deviceDetectionEl.checked = Boolean(data.device_detection_enabled);
    }
  }

  async function loadSecurity() {
    if (!securityForm) return;
    setStatus(securityStatus, "Memuat keamanan…");
    try {
      const res = await fetch("/api/settings/security");
      if (!res.ok) throw new Error(await res.text());
      fillSecurity(await res.json());
      setStatus(securityStatus, "");
    } catch (err) {
      setStatus(securityStatus, err.message || "Gagal memuat keamanan", "err");
    }
  }

  securityForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    securitySaveBtn.disabled = true;
    setStatus(securityStatus, "Menyimpan…");
    const payload = {
      max_failed_logins: Number(securityFields.max_failed_logins.value) || 6,
      lockout_minutes: Number(securityFields.lockout_minutes.value) || 30,
      session_timeout_minutes: Number(securityFields.session_timeout_minutes.value) || 480,
      device_detection_enabled: deviceDetectionEl ? Boolean(deviceDetectionEl.checked) : true,
    };
    try {
      const res = await fetch("/api/settings/security", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal menyimpan keamanan");
      fillSecurity(data);
      setStatus(
        securityStatus,
        "Pengaturan keamanan tersimpan. Timeout sesi berlaku untuk login berikutnya / sisa sesi aktif.",
        "ok"
      );
    } catch (err) {
      setStatus(securityStatus, err.message || "Gagal menyimpan", "err");
    } finally {
      securitySaveBtn.disabled = false;
    }
  });

  // —— Parameter: Jenis Pekerjaan ——
  const workTypeList = $("work-type-param-list");
  const workTypeStatus = $("work-type-save-status");
  const workTypeAddBtn = $("btn-work-type-add");
  const workTypeModal = $("work-type-modal");
  const workTypeForm = $("work-type-form");
  const workTypeFormLabel = $("work-type-form-label");
  const workTypeFormValue = $("work-type-form-value");
  const workTypeFormActive = $("work-type-form-active");
  const workTypeFormIdx = $("work-type-edit-idx");
  const workTypeFormError = $("work-type-form-error");
  const workTypeModalTitle = $("work-type-modal-title");
  const workTypeModalDesc = $("work-type-modal-desc");
  const workTypeFormSaveBtn = $("btn-work-type-form-save");
  let workTypeItems = [];
  let workTypeSaving = false;

  function slugifyWorkType(label) {
    return String(label || "")
      .trim()
      .toLowerCase()
      .replace(/[-\s]+/g, "_")
      .replace(/[^a-z0-9_]+/g, "")
      .replace(/_+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 40);
  }

  function escapeHtml(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function uniqueWorkTypeValue(base, skipIdx = -1) {
    let value = slugifyWorkType(base) || `item_${workTypeItems.length + 1}`;
    const used = new Set(
      workTypeItems
        .map((item, idx) => (idx === skipIdx ? null : item.value))
        .filter(Boolean)
    );
    if (!used.has(value)) return value;
    let n = 2;
    let candidate = value;
    while (used.has(candidate)) {
      const suffix = `_${n}`;
      candidate = `${value.slice(0, Math.max(1, 40 - suffix.length))}${suffix}`;
      n += 1;
    }
    return candidate;
  }

  function renderWorkTypes() {
    if (!workTypeList) return;
    if (!workTypeItems.length) {
      workTypeList.innerHTML = `
        <tr>
          <td colspan="5"><p class="param-empty">Belum ada data. Klik Tambah untuk membuat jenis pekerjaan.</p></td>
        </tr>`;
      return;
    }
    workTypeList.innerHTML = workTypeItems
      .map((item, idx) => {
        const active = item.is_active !== false;
        return `
          <tr data-idx="${idx}">
            <td>${idx + 1}</td>
            <td>${escapeHtml(item.label || "")}</td>
            <td><code class="param-code">${escapeHtml(item.value || "")}</code></td>
            <td>
              <span class="param-badge ${active ? "is-active" : "is-inactive"}">
                ${active ? "Aktif" : "Nonaktif"}
              </span>
            </td>
            <td class="param-col-actions">
              <div class="param-row-actions">
                <button type="button" class="param-action param-action-edit" data-action="edit">Edit</button>
                <button type="button" class="param-action param-action-delete" data-action="remove">Hapus</button>
                <button type="button" class="param-action param-action-order" data-action="up" title="Naikkan" aria-label="Naikkan" ${idx === 0 ? "disabled" : ""}>↑</button>
                <button type="button" class="param-action param-action-order" data-action="down" title="Turunkan" aria-label="Turunkan" ${idx === workTypeItems.length - 1 ? "disabled" : ""}>↓</button>
              </div>
            </td>
          </tr>`;
      })
      .join("");
  }

  function openWorkTypeModal(mode, idx = -1) {
    if (!workTypeModal || !workTypeForm) return;
    const editing = mode === "edit" && idx >= 0 && workTypeItems[idx];
    if (workTypeModalTitle) {
      workTypeModalTitle.textContent = editing ? "Edit Jenis Pekerjaan" : "Tambah Jenis Pekerjaan";
    }
    if (workTypeModalDesc) {
      workTypeModalDesc.textContent = editing
        ? "Ubah label atau status opsi dropdown."
        : "Isi label yang akan tampil di form project.";
    }
    if (workTypeFormIdx) workTypeFormIdx.value = editing ? String(idx) : "";
    if (workTypeFormLabel) workTypeFormLabel.value = editing ? workTypeItems[idx].label || "" : "";
    if (workTypeFormValue) {
      workTypeFormValue.value = editing ? workTypeItems[idx].value || "" : "";
      workTypeFormValue.placeholder = editing ? "kode tersimpan" : "otomatis dari label";
    }
    if (workTypeFormActive) {
      workTypeFormActive.checked = editing ? workTypeItems[idx].is_active !== false : true;
    }
    setStatus(workTypeFormError, "");
    workTypeModal.hidden = false;
    document.body.classList.add("modal-open");
    workTypeFormLabel?.focus();
  }

  function closeWorkTypeModal() {
    if (!workTypeModal) return;
    workTypeModal.hidden = true;
    document.body.classList.remove("modal-open");
    setStatus(workTypeFormError, "");
    workTypeForm?.reset();
    if (workTypeFormIdx) workTypeFormIdx.value = "";
    if (workTypeFormActive) workTypeFormActive.checked = true;
  }

  async function persistWorkTypes(successMessage) {
    if (!workTypeItems.length) {
      setStatus(workTypeStatus, "Minimal satu jenis pekerjaan diperlukan", "err");
      return false;
    }
    if (workTypeSaving) return false;
    workTypeSaving = true;
    setStatus(workTypeStatus, "Menyimpan…");
    try {
      const res = await fetch("/api/settings/parameters/work-types", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: workTypeItems }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal menyimpan parameter");
      workTypeItems = Array.isArray(data.items)
        ? data.items.map((item) => ({
            value: item.value,
            label: item.label,
            is_active: item.is_active !== false,
          }))
        : workTypeItems;
      renderWorkTypes();
      setStatus(workTypeStatus, successMessage || "Tersimpan.", "ok");
      return true;
    } catch (err) {
      setStatus(workTypeStatus, err.message || "Gagal menyimpan", "err");
      return false;
    } finally {
      workTypeSaving = false;
    }
  }

  workTypeList?.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-action]");
    if (!btn || !workTypeList.contains(btn) || workTypeSaving) return;
    const row = btn.closest("tr[data-idx]");
    const idx = Number(row?.dataset.idx);
    if (!Number.isFinite(idx) || !workTypeItems[idx]) return;
    const action = btn.dataset.action;
    if (action === "edit") {
      openWorkTypeModal("edit", idx);
      return;
    }
    if (action === "remove") {
      const label = workTypeItems[idx].label || workTypeItems[idx].value;
      const confirmed = window.pmConfirm
        ? await window.pmConfirm({
            title: "Hapus jenis pekerjaan?",
            message:
              "Opsi ini akan dihapus dari parameter. Project lama yang memakai nilai ini tetap tersimpan.",
            meta: label,
            tone: "danger",
            icon: "!",
            okText: "Hapus",
            cancelText: "Batal",
          })
        : window.confirm(`Hapus jenis pekerjaan “${label}”?`);
      if (!confirmed) return;
      const snapshot = workTypeItems.slice();
      workTypeItems.splice(idx, 1);
      renderWorkTypes();
      const ok = await persistWorkTypes("Jenis pekerjaan dihapus.");
      if (!ok) {
        workTypeItems = snapshot;
        renderWorkTypes();
      }
      return;
    }
    if (action === "up" && idx > 0) {
      const snapshot = workTypeItems.slice();
      const tmp = workTypeItems[idx - 1];
      workTypeItems[idx - 1] = workTypeItems[idx];
      workTypeItems[idx] = tmp;
      renderWorkTypes();
      const ok = await persistWorkTypes("Urutan diperbarui.");
      if (!ok) {
        workTypeItems = snapshot;
        renderWorkTypes();
      }
      return;
    }
    if (action === "down" && idx < workTypeItems.length - 1) {
      const snapshot = workTypeItems.slice();
      const tmp = workTypeItems[idx + 1];
      workTypeItems[idx + 1] = workTypeItems[idx];
      workTypeItems[idx] = tmp;
      renderWorkTypes();
      const ok = await persistWorkTypes("Urutan diperbarui.");
      if (!ok) {
        workTypeItems = snapshot;
        renderWorkTypes();
      }
    }
  });

  workTypeAddBtn?.addEventListener("click", () => openWorkTypeModal("add"));
  $("btn-work-type-modal-close")?.addEventListener("click", closeWorkTypeModal);
  $("btn-work-type-modal-cancel")?.addEventListener("click", closeWorkTypeModal);
  workTypeModal?.addEventListener("click", (event) => {
    if (event.target === workTypeModal) closeWorkTypeModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && workTypeModal && !workTypeModal.hidden) {
      closeWorkTypeModal();
    }
  });

  workTypeForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const label = (workTypeFormLabel?.value || "").trim();
    if (!label) {
      setStatus(workTypeFormError, "Label wajib diisi", "err");
      workTypeFormLabel?.focus();
      return;
    }
    const editRaw = workTypeFormIdx?.value ?? "";
    const editIdx = editRaw === "" ? -1 : Number(editRaw);
    const editing = Number.isFinite(editIdx) && editIdx >= 0 && workTypeItems[editIdx];
    const manualValue = slugifyWorkType(workTypeFormValue?.value || "");
    const value = editing
      ? manualValue || workTypeItems[editIdx].value
      : uniqueWorkTypeValue(manualValue || label);
    if (!value) {
      setStatus(workTypeFormError, "Kode tidak valid", "err");
      return;
    }
    const duplicate = workTypeItems.some(
      (item, idx) => item.value === value && (!editing || idx !== editIdx)
    );
    if (duplicate) {
      setStatus(workTypeFormError, "Kode sudah dipakai jenis lain", "err");
      return;
    }
    const nextItem = {
      value,
      label,
      is_active: workTypeFormActive ? Boolean(workTypeFormActive.checked) : true,
    };
    const snapshot = workTypeItems.slice();
    if (editing) {
      workTypeItems[editIdx] = nextItem;
    } else {
      workTypeItems.push(nextItem);
    }
    if (workTypeFormSaveBtn) workTypeFormSaveBtn.disabled = true;
    setStatus(workTypeFormError, "Menyimpan…");
    const ok = await persistWorkTypes(
      editing ? "Jenis pekerjaan diperbarui." : "Jenis pekerjaan ditambahkan."
    );
    if (workTypeFormSaveBtn) workTypeFormSaveBtn.disabled = false;
    if (!ok) {
      workTypeItems = snapshot;
      renderWorkTypes();
      setStatus(workTypeFormError, workTypeStatus?.textContent || "Gagal menyimpan", "err");
      return;
    }
    closeWorkTypeModal();
  });

  async function loadWorkTypes() {
    if (!workTypeList) return;
    setStatus(workTypeStatus, "Memuat parameter…");
    try {
      const res = await fetch("/api/settings/parameters/work-types");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || "Gagal memuat parameter");
      workTypeItems = Array.isArray(data.items)
        ? data.items.map((item) => ({
            value: item.value,
            label: item.label,
            is_active: item.is_active !== false,
          }))
        : [];
      renderWorkTypes();
      setStatus(workTypeStatus, "");
    } catch (err) {
      setStatus(workTypeStatus, err.message || "Gagal memuat parameter", "err");
    }
  }

  loadIdentity();
  loadSecurity();
  loadWorkTypes();
  loadSmtp();
})();
