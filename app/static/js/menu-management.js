const api = async (path, options = {}) => {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    credentials: "same-origin",
    ...options,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = data.detail;
    throw new Error(
      typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
          : `Request failed (${res.status})`
    );
  }
  return data;
};

const CUSTOM_NAV_ICON = `<svg class="nav-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/><path d="M18 15v4M16 17h4"/></svg>`;

const state = {
  items: [],
  dragKey: null,
  orderSaveTimer: null,
  orderSaving: false,
};

const els = {
  list: document.getElementById("mm-list"),
  status: document.getElementById("mm-status"),
  btnNew: document.getElementById("btn-mm-new"),
  btnReset: document.getElementById("btn-mm-reset"),
  modal: document.getElementById("mm-modal"),
  form: document.getElementById("mm-form"),
  formError: document.getElementById("mm-form-error"),
  modalTitle: document.getElementById("mm-modal-title"),
  modalSubtitle: document.getElementById("mm-modal-subtitle"),
  btnClose: document.getElementById("btn-mm-close"),
  btnCancel: document.getElementById("btn-mm-cancel"),
  id: document.getElementById("mm-id"),
  label: document.getElementById("mm-label"),
  href: document.getElementById("mm-href"),
  hrefWrap: document.getElementById("mm-href-wrap"),
  parent: document.getElementById("mm-parent"),
  active: document.getElementById("mm-active"),
};

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function setStatus(message, tone = "") {
  if (!els.status) return;
  els.status.textContent = message || "";
  els.status.classList.toggle("is-ok", tone === "ok");
  els.status.classList.toggle("is-err", tone === "err");
}

function showFormError(message) {
  if (!els.formError) return;
  if (!message) {
    els.formError.hidden = true;
    els.formError.textContent = "";
    return;
  }
  els.formError.hidden = false;
  els.formError.textContent = message;
}

function sortedForDisplay(items) {
  const byKey = Object.fromEntries(items.map((i) => [i.key, i]));
  const byOrder = (a, b) => Number(a.sort_order) - Number(b.sort_order) || a.id - b.id;
  const roots = items
    .filter((i) => !i.parent_key || !byKey[i.parent_key])
    .sort(byOrder);
  const out = [];
  for (const root of roots) {
    out.push(root);
    items
      .filter((i) => i.parent_key === root.key)
      .sort(byOrder)
      .forEach((child) => out.push(child));
  }
  items
    .filter((i) => !out.includes(i))
    .sort(byOrder)
    .forEach((i) => out.push(i));
  return out;
}

function syncStateFromDom() {
  if (!els.list) return;
  const keys = [...els.list.querySelectorAll(".mm-item[data-key]")].map((el) =>
    el.getAttribute("data-key")
  );
  const byKey = Object.fromEntries(state.items.map((i) => [i.key, i]));
  const reordered = [];
  let lastRoot = null;
  keys.forEach((k, index) => {
    const row = byKey[k];
    if (!row) return;
    const el = els.list.querySelector(`.mm-item[data-key="${CSS.escape(k)}"]`);
    const isChild = el?.classList.contains("is-child");
    row.parent_key = isChild && lastRoot ? lastRoot : null;
    if (!row.parent_key) lastRoot = k;
    row.sort_order = index * 10;
    reordered.push(row);
  });
  state.items = reordered;
}

function refreshSidebar() {
  const nav = document.getElementById("sidebar-nav");
  if (!nav) return;

  const iconByKey = {};
  const hrefByKey = {};
  let activeKey =
    nav.querySelector(".nav-item.active")?.getAttribute("data-section") || "";
  nav.querySelectorAll(".nav-item[data-section]").forEach((el) => {
    const key = el.getAttribute("data-section");
    if (!key) return;
    const icon = el.querySelector(".icon");
    if (icon) iconByKey[key] = icon.innerHTML;
    const href = el.getAttribute("href");
    if (href) hrefByKey[key] = href;
  });

  const rows = sortedForDisplay(state.items).filter((item) => item.is_active);
  const byKey = Object.fromEntries(state.items.map((i) => [i.key, i]));
  nav.innerHTML = rows
    .map((item) => {
      const parentKey =
        item.parent_key && byKey[item.parent_key]?.is_active ? item.parent_key : "";
      const href =
        (item.href && String(item.href).trim()) ||
        hrefByKey[item.key] ||
        "/";
      const isActive = item.key === activeKey;
      const iconHtml = iconByKey[item.key] || CUSTOM_NAV_ICON;
      return `<a class="nav-item${isActive ? " active" : ""}${
        parentKey ? " is-sub" : ""
      }" href="${escapeHtml(href)}" data-section="${escapeHtml(item.key)}"${
        parentKey ? ` data-parent="${escapeHtml(parentKey)}"` : ""
      } title="${escapeHtml(item.label)}"><span class="icon" aria-hidden="true">${iconHtml}</span><span class="nav-label">${escapeHtml(
        item.label
      )}</span></a>`;
    })
    .join("");

  if (typeof window.pmInitNavSubmenus === "function") {
    window.pmInitNavSubmenus();
  }
}

function renderList() {
  if (!els.list) return;
  const rows = sortedForDisplay(state.items);
  if (!rows.length) {
    els.list.innerHTML = `<li class="mm-item"><div class="mm-main"><strong>Belum ada menu</strong></div></li>`;
    return;
  }
  els.list.innerHTML = rows
    .map((item, index) => {
      const parent = item.parent_key
        ? state.items.find((x) => x.key === item.parent_key)
        : null;
      const badges = [
        item.is_system ? `<span class="mm-badge is-system">Sistem</span>` : `<span class="mm-badge">Custom</span>`,
        item.parent_key ? `<span class="mm-badge is-sub">Submenu</span>` : "",
        item.is_active ? "" : `<span class="mm-badge is-off">Nonaktif</span>`,
      ]
        .filter(Boolean)
        .join("");
      const canUp = index > 0;
      const canDown = index < rows.length - 1;
      return `
      <li class="mm-item${item.parent_key ? " is-child" : ""}${item.is_active ? "" : " is-inactive"}"
          data-key="${escapeHtml(item.key)}" data-id="${item.id}" draggable="false">
        <span class="mm-handle" draggable="true" title="Seret">⋮⋮</span>
        <div class="mm-main">
          <strong>${escapeHtml(item.label)}</strong>
          <small>${escapeHtml(item.href || "—")}${
            parent ? ` · di bawah ${escapeHtml(parent.label)}` : ""
          }</small>
          <span class="mm-badges">${badges}</span>
        </div>
        <div class="mm-actions">
          <span class="mm-order-btns" title="Order">
            <button type="button" class="btn btn-ghost mm-icon-btn mm-move" data-move="up" data-key="${escapeHtml(
              item.key
            )}" ${canUp ? "" : "disabled"} title="Naikkan" aria-label="Naikkan">↑</button>
            <button type="button" class="btn btn-ghost mm-icon-btn mm-move" data-move="down" data-key="${escapeHtml(
              item.key
            )}" ${canDown ? "" : "disabled"} title="Turunkan" aria-label="Turunkan">↓</button>
          </span>
          <button type="button" class="btn btn-ghost mm-icon-btn" data-edit="${item.id}" title="Edit" aria-label="Edit">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 20h4.2L19 9.2 14.8 5 4 15.8V20z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M13.2 6.6l4.2 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>
          </button>
          <button type="button" class="btn btn-ghost mm-icon-btn" data-toggle="${item.id}" title="${
            item.is_active ? "Nonaktifkan" : "Aktifkan"
          }" aria-label="${item.is_active ? "Nonaktifkan" : "Aktifkan"}">
            ${
              item.is_active
                ? `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3v10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8.2 7.2a6.2 6.2 0 1 0 7.6 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`
                : `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3v8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M8.2 8.5a6.2 6.2 0 1 0 7.6 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M5 5l14 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`
            }
          </button>
          ${
            item.is_system
              ? ""
              : `<button type="button" class="btn btn-ghost mm-icon-btn is-danger" data-delete="${item.id}" title="Hapus" aria-label="Hapus">
            <svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M5 7h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M9 7V5.8A1.8 1.8 0 0 1 10.8 4h2.4A1.8 1.8 0 0 1 15 5.8V7M7.5 7l.8 12.2A1.8 1.8 0 0 0 10.1 21h3.8a1.8 1.8 0 0 0 1.8-1.8L16.5 7" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>
          </button>`
          }
        </div>
      </li>`;
    })
    .join("");
}

function fillParentOptions(selected = "", excludeKey = "") {
  if (!els.parent) return;
  const roots = state.items.filter((i) => !i.parent_key && i.key !== excludeKey);
  els.parent.innerHTML =
    `<option value="">— Menu utama —</option>` +
    roots
      .map(
        (i) =>
          `<option value="${escapeHtml(i.key)}"${
            i.key === selected ? " selected" : ""
          }>${escapeHtml(i.label)}</option>`
      )
      .join("");
}

function openModal(edit = null) {
  if (!els.modal) return;
  showFormError("");
  els.id.value = edit?.id || "";
  els.label.value = edit?.label || "";
  els.href.value = edit?.href || "";
  els.active.checked = edit ? Boolean(edit.is_active) : true;
  const isSystem = Boolean(edit?.is_system);
  if (els.hrefWrap) els.hrefWrap.hidden = isSystem;
  els.href.required = !isSystem;
  fillParentOptions(edit?.parent_key || "", edit?.key || "");
  if (els.modalTitle) {
    els.modalTitle.textContent = edit
      ? isSystem
        ? "Edit Menu Sistem"
        : "Edit Menu Custom"
      : "Menu Custom";
  }
  if (els.modalSubtitle) {
    els.modalSubtitle.textContent = isSystem
      ? "Label, parent, dan status bisa diubah. Path mengikuti sistem."
      : "Tambah atau ubah tautan sidebar.";
  }
  els.modal.hidden = false;
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => {
    try {
      els.label?.focus();
    } catch (_) {
      /* ignore */
    }
  });
}

function closeModal() {
  if (!els.modal) return;
  els.modal.hidden = true;
  document.body.classList.remove("modal-open");
  els.form?.reset();
  showFormError("");
}

async function loadMenus() {
  const data = await api("/api/menu-management");
  state.items = data.items || [];
  renderList();
  refreshSidebar();
}

function collectOrderPayloadFromDom() {
  const rows = [...(els.list?.querySelectorAll(".mm-item[data-key]") || [])];
  const payload = [];
  let lastRoot = null;
  rows.forEach((el, index) => {
    const key = el.getAttribute("data-key");
    if (!key) return;
    const isChild = el.classList.contains("is-child");
    if (isChild && lastRoot) {
      payload.push({ key, parent_key: lastRoot, sort_order: index * 10 });
    } else {
      payload.push({ key, parent_key: null, sort_order: index * 10 });
      lastRoot = key;
    }
  });
  return payload;
}

function moveMenuInDom(key, direction) {
  const item = els.list?.querySelector(`.mm-item[data-key="${CSS.escape(key)}"]`);
  if (!item || !els.list) return false;
  if (direction === "up") {
    const prev = item.previousElementSibling;
    if (!prev) return false;
    els.list.insertBefore(item, prev);
  } else {
    const next = item.nextElementSibling;
    if (!next) return false;
    els.list.insertBefore(next, item);
  }
  syncStateFromDom();
  renderList();
  refreshSidebar();
  scheduleSaveOrder();
  return true;
}

async function saveOrder() {
  const payload = collectOrderPayloadFromDom();
  if (!payload.length) return;
  state.orderSaving = true;
  setStatus("Menyimpan…");
  try {
    const data = await api("/api/menu-management/reorder", {
      method: "PUT",
      body: JSON.stringify({ items: payload }),
    });
    state.items = data.items || [];
    renderList();
    refreshSidebar();
    setStatus("Urutan tersimpan.", "ok");
  } catch (err) {
    setStatus(err.message || "Gagal menyimpan urutan", "err");
    try {
      await loadMenus();
    } catch (_) {
      /* ignore */
    }
  } finally {
    state.orderSaving = false;
  }
}

function scheduleSaveOrder() {
  clearTimeout(state.orderSaveTimer);
  setStatus("Menyimpan…");
  state.orderSaveTimer = setTimeout(() => {
    saveOrder().catch(console.error);
  }, 280);
}

async function saveForm(event) {
  event.preventDefault();
  showFormError("");
  const id = Number(els.id.value || 0);
  const current = id ? state.items.find((i) => i.id === id) : null;
  const isSystem = Boolean(current?.is_system);
  const body = {
    label: els.label.value.trim(),
    parent_key: els.parent.value || null,
    clear_parent: !els.parent.value,
    is_active: Boolean(els.active.checked),
  };
  if (!body.label) {
    showFormError("Label wajib diisi");
    els.label.focus();
    return;
  }
  if (!isSystem) {
    body.href = els.href.value.trim();
    if (!body.href) {
      showFormError("Href / path wajib diisi");
      els.href.focus();
      return;
    }
    body.permissions = [];
    body.icon_key = "custom";
  }
  const saveBtn = document.getElementById("btn-mm-save");
  if (saveBtn) saveBtn.disabled = true;
  try {
    if (id) {
      await api(`/api/menu-management/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
    } else {
      await api("/api/menu-management", {
        method: "POST",
        body: JSON.stringify(body),
      });
    }
    closeModal();
    await loadMenus();
    setStatus("Menu tersimpan.", "ok");
  } catch (err) {
    showFormError(err.message || "Gagal menyimpan");
  } finally {
    if (saveBtn) saveBtn.disabled = false;
  }
}

function bindDrag() {
  if (!els.list) return;
  els.list.addEventListener("dragstart", (e) => {
    const handle = e.target.closest(".mm-handle");
    if (!handle) return;
    const item = handle.closest(".mm-item");
    if (!item) return;
    state.dragKey = item.getAttribute("data-key");
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("text/plain", state.dragKey || "");
  });
  els.list.addEventListener("dragover", (e) => {
    e.preventDefault();
    const over = e.target.closest(".mm-item");
    els.list.querySelectorAll(".mm-item.is-over, .mm-item.is-nest").forEach((el) => {
      el.classList.remove("is-over", "is-nest");
    });
    if (!over || over.getAttribute("data-key") === state.dragKey) return;
    const rect = over.getBoundingClientRect();
    const nest = e.clientX - rect.left > rect.width * 0.45 && !over.classList.contains("is-child");
    over.classList.add(nest ? "is-nest" : "is-over");
  });
  els.list.addEventListener("drop", (e) => {
    e.preventDefault();
    const over = e.target.closest(".mm-item");
    const dragKey = state.dragKey || e.dataTransfer.getData("text/plain");
    els.list.querySelectorAll(".mm-item.is-over, .mm-item.is-nest").forEach((el) => {
      el.classList.remove("is-over", "is-nest");
    });
    if (!over || !dragKey) return;
    const dragEl = els.list.querySelector(`.mm-item[data-key="${CSS.escape(dragKey)}"]`);
    if (!dragEl || dragEl === over) return;
    const rect = over.getBoundingClientRect();
    const nest = e.clientX - rect.left > rect.width * 0.45 && !over.classList.contains("is-child");
    if (nest) {
      dragEl.classList.add("is-child");
      over.after(dragEl);
    } else {
      dragEl.classList.remove("is-child");
      over.before(dragEl);
    }
    state.dragKey = null;
    syncStateFromDom();
    renderList();
    refreshSidebar();
    scheduleSaveOrder();
  });
  els.list.addEventListener("dragend", () => {
    state.dragKey = null;
    els.list.querySelectorAll(".mm-item.is-over, .mm-item.is-nest").forEach((el) => {
      el.classList.remove("is-over", "is-nest");
    });
  });
}

function bindEvents() {
  els.btnNew?.addEventListener("click", () => openModal(null));
  els.btnClose?.addEventListener("click", closeModal);
  els.btnCancel?.addEventListener("click", closeModal);
  els.modal?.addEventListener("click", (e) => {
    if (e.target === els.modal) closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && els.modal && !els.modal.hidden) closeModal();
  });
  els.form?.addEventListener("submit", saveForm);
  els.btnReset?.addEventListener("click", async () => {
    const ok = window.pmConfirm
      ? await window.pmConfirm({
          title: "Reset menu sistem?",
          message: "Label/urutan menu sistem kembali ke default. Menu custom tetap ada.",
          tone: "danger",
          okText: "Reset",
          cancelText: "Batal",
        })
      : window.confirm("Reset menu sistem ke default?");
    if (!ok) return;
    try {
      const data = await api("/api/menu-management/reset", { method: "POST", body: "{}" });
      state.items = data.items || [];
      renderList();
      refreshSidebar();
      setStatus("Menu sistem di-reset.", "ok");
    } catch (err) {
      setStatus(err.message || "Gagal reset", "err");
    }
  });
  els.list?.addEventListener("click", async (e) => {
    const moveBtn = e.target.closest("[data-move]");
    if (moveBtn) {
      const key = moveBtn.getAttribute("data-key");
      const direction = moveBtn.getAttribute("data-move");
      if (key && direction) moveMenuInDom(key, direction);
      return;
    }
    const editId = e.target.closest("[data-edit]")?.getAttribute("data-edit");
    if (editId) {
      const item = state.items.find((i) => String(i.id) === String(editId));
      if (item) openModal(item);
      return;
    }
    const toggleId = e.target.closest("[data-toggle]")?.getAttribute("data-toggle");
    if (toggleId) {
      const item = state.items.find((i) => String(i.id) === String(toggleId));
      if (!item) return;
      try {
        await api(`/api/menu-management/${item.id}`, {
          method: "PATCH",
          body: JSON.stringify({ is_active: !item.is_active }),
        });
        await loadMenus();
        setStatus("Status menu diperbarui.", "ok");
      } catch (err) {
        setStatus(err.message || "Gagal mengubah status", "err");
      }
      return;
    }
    const deleteId = e.target.closest("[data-delete]")?.getAttribute("data-delete");
    if (deleteId) {
      const ok = window.pmConfirm
        ? await window.pmConfirm({
            title: "Hapus menu custom?",
            message: "Menu akan dihapus permanen dari sidebar.",
            tone: "danger",
            okText: "Hapus",
            cancelText: "Batal",
          })
        : window.confirm("Hapus menu custom ini?");
      if (!ok) return;
      try {
        await api(`/api/menu-management/${deleteId}`, { method: "DELETE" });
        await loadMenus();
        setStatus("Menu dihapus.", "ok");
      } catch (err) {
        setStatus(err.message || "Gagal menghapus", "err");
      }
    }
  });
  bindDrag();
}

async function init() {
  bindEvents();
  try {
    await loadMenus();
  } catch (err) {
    setStatus(err.message || "Gagal memuat menu", "err");
  }
}

init();
