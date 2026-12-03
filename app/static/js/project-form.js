(() => {
  const api = async (path, options = {}) => {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
      ...options,
    });
    if (res.status === 204) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = data.detail;
      const message =
        typeof detail === "string"
          ? detail
          : Array.isArray(detail)
            ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
            : `Request failed (${res.status})`;
      throw new Error(message);
    }
    return data;
  };

  const MAX_DOCS = 3;
  const MAX_DOC_BYTES = 10 * 1024 * 1024;
  const DOC_EXT = new Set([
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".png", ".jpg", ".jpeg", ".gif", ".txt", ".csv", ".zip",
  ]);

  const page = document.getElementById("project-form-page");
  const mode = page?.dataset.mode || "create";
  const projectId = page?.dataset.projectId || "";

  const TOTAL_STEPS = 3;

  const state = {
    users: [],
    selectedPicIds: [],
    suggestions: [],
    highlightIndex: -1,
    picSearch: "",
    pendingDocs: [],
    existingDocs: [],
    defaultOwnership: null,
    step: 1,
  };

  const els = {
    form: document.getElementById("project-form"),
    formError: document.getElementById("form-error"),
    formSteps: document.getElementById("form-steps"),
    btnStepPrev: document.getElementById("btn-step-prev"),
    btnStepNext: document.getElementById("btn-step-next"),
    btnSave: document.getElementById("btn-save-project"),
    developedBy: document.getElementById("field-developed-by"),
    workType: document.getElementById("field-work-type"),
    workCategoryGrid: document.getElementById("work-category-grid"),
    ownerType: document.getElementById("field-owner-type"),
    ownerDivision: document.getElementById("field-owner-division"),
    ownerBidang: document.getElementById("field-owner-bidang"),
    ownershipDivisionLabel: document.getElementById("ownership-division-label"),
    ownershipBidangLabel: document.getElementById("ownership-bidang-label"),
    ownershipHint: document.getElementById("ownership-summary-hint"),
    budgetDisplay: document.getElementById("field-budget"),
    budgetValue: document.getElementById("field-budget-value"),
    negotiationDisplay: document.getElementById("field-negotiation"),
    negotiationValue: document.getElementById("field-negotiation-value"),
    description: document.getElementById("field-description"),
    picWrap: document.getElementById("pic-input-wrap"),
    picDropdown: document.getElementById("pic-dropdown"),
    picSearch: document.getElementById("pic-search"),
    picOptions: document.getElementById("pic-options"),
    picChips: document.getElementById("pic-chips"),
    fieldPic: document.getElementById("field-pic"),
    docDropzone: document.getElementById("doc-dropzone"),
    docInput: document.getElementById("field-documents"),
    docList: document.getElementById("doc-file-list"),
    docUrl: document.getElementById("field-doc-url"),
    docUrlTitle: document.getElementById("field-doc-url-title"),
    btnAddDocUrl: document.getElementById("btn-add-doc-url"),
  };

  let quill = null;
  let pendingDescriptionHtml = "";

  function formatBudgetDisplay(rawDigits) {
    const digits = String(rawDigits || "").replace(/\D/g, "");
    if (!digits) return "";
    return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  }

  function parseBudgetValue(display) {
    const digits = String(display || "").replace(/\D/g, "");
    if (!digits) return null;
    const num = Number(digits);
    return Number.isFinite(num) ? num : null;
  }

  function syncMoneyFromDisplay(displayEl, valueEl) {
    if (!displayEl || !valueEl) return null;
    const digits = String(displayEl.value || "").replace(/\D/g, "");
    displayEl.value = formatBudgetDisplay(digits);
    const value = parseBudgetValue(digits);
    valueEl.value = value == null ? "" : String(value);
    return value;
  }

  function syncBudgetFromDisplay() {
    return syncMoneyFromDisplay(els.budgetDisplay, els.budgetValue);
  }

  function syncNegotiationFromDisplay() {
    return syncMoneyFromDisplay(els.negotiationDisplay, els.negotiationValue);
  }

  function selectedWorkCategories() {
    const checked = els.workCategoryGrid?.querySelector('input[name="work_category"]:checked');
    return checked?.value ? [checked.value] : [];
  }

  function setWorkCategories(values) {
    const chosen = Array.isArray(values) && values.length ? String(values[0]) : "";
    const known = new Set(["business_support", "supporting", "security", "compliance", "contract"]);
    els.workCategoryGrid?.querySelectorAll('input[name="work_category"]').forEach((el) => {
      el.checked = known.has(chosen) && el.value === chosen;
    });
  }

  function setMoneyValue(displayEl, valueEl, value) {
    if (!displayEl || !valueEl) return;
    if (value == null || value === "") {
      displayEl.value = "";
      valueEl.value = "";
      return;
    }
    valueEl.value = String(value);
    displayEl.value = formatBudgetDisplay(String(value));
  }

  function setBudgetValue(value) {
    setMoneyValue(els.budgetDisplay, els.budgetValue, value);
  }

  function setNegotiationValue(value) {
    setMoneyValue(els.negotiationDisplay, els.negotiationValue, value);
  }

  function initQuill(initialHtml = "") {
    const host = document.getElementById("description-editor");
    if (!host || typeof Quill === "undefined") return null;
    const editor = new Quill(host, {
      theme: "snow",
      placeholder: "Tulis deskripsi project…",
      modules: {
        toolbar: [
          [{ header: [1, 2, 3, false] }],
          ["bold", "italic", "underline", "strike"],
          [{ list: "ordered" }, { list: "bullet" }],
          ["link"],
          ["clean"],
        ],
      },
    });
    if (initialHtml) {
      editor.root.innerHTML = initialHtml;
    }
    editor.on("text-change", () => {
      if (els.description) els.description.value = editor.root.innerHTML;
    });
    if (els.description) els.description.value = editor.root.innerHTML;
    return editor;
  }

  function getDescriptionHtml() {
    if (quill) {
      const html = quill.root.innerHTML;
      const text = quill.getText().trim();
      return text ? html : null;
    }
    return (els.description?.value || "").trim() || null;
  }

  function escapeHtml(text) {
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function todayISO() {
    return new Date().toISOString().slice(0, 10);
  }

  function plusDaysISO(days) {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().slice(0, 10);
  }

  function selectedUsers() {
    return state.users.filter((u) => state.selectedPicIds.includes(u.id));
  }

  function availableUsers(query = "") {
    const q = query.trim().toLowerCase();
    return state.users.filter((user) => {
      if (state.selectedPicIds.includes(user.id)) return false;
      if (!q) return true;
      return (
        user.name.toLowerCase().includes(q) ||
        String(user.email || "").toLowerCase().includes(q) ||
        String(user.role || "").toLowerCase().includes(q)
      );
    });
  }

  function syncPicField() {
    els.fieldPic.value = selectedUsers().map((u) => u.name).join(", ");
    els.picSearch.placeholder = state.selectedPicIds.length
      ? "Tambah PIC lain…"
      : "Ketik nama PIC terdaftar…";
    renderPicChips();
  }

  function renderPicChips() {
    els.picChips.innerHTML = selectedUsers()
      .map(
        (user) => `
      <span class="pic-chip">
        <span>${escapeHtml(user.name)}</span>
        <button type="button" data-remove-pic="${user.id}" aria-label="Hapus ${escapeHtml(user.name)}">×</button>
      </span>`
      )
      .join("");
  }

  function positionPicSuggest() {
    if (!els.picDropdown || !els.picWrap || els.picDropdown.hidden) return;
    const rect = els.picWrap.getBoundingClientRect();
    const gap = 6;
    const maxH = 220;
    const spaceBelow = window.innerHeight - rect.bottom - gap - 12;
    const spaceAbove = rect.top - gap - 12;
    const openUp = spaceBelow < 140 && spaceAbove > spaceBelow;
    const height = Math.min(maxH, Math.max(120, openUp ? spaceAbove : spaceBelow));
    els.picDropdown.style.left = `${Math.round(rect.left)}px`;
    els.picDropdown.style.width = `${Math.round(rect.width)}px`;
    els.picDropdown.style.maxHeight = `${Math.round(height)}px`;
    if (openUp) {
      els.picDropdown.style.top = "auto";
      els.picDropdown.style.bottom = `${Math.round(window.innerHeight - rect.top + gap)}px`;
    } else {
      els.picDropdown.style.bottom = "auto";
      els.picDropdown.style.top = `${Math.round(rect.bottom + gap)}px`;
    }
  }

  function renderPicOptions() {
    const q = state.picSearch.trim();
    state.suggestions = q ? availableUsers(q).slice(0, 8) : [];
    if (!q) {
      state.highlightIndex = -1;
      els.picOptions.innerHTML = "";
      return;
    }
    if (!state.suggestions.length) {
      state.highlightIndex = -1;
      els.picOptions.innerHTML = `<div class="pic-empty">Tidak ada nama terdaftar yang cocok dengan “${escapeHtml(q)}”.</div>`;
      return;
    }
    if (state.highlightIndex < 0 || state.highlightIndex >= state.suggestions.length) {
      state.highlightIndex = 0;
    }
    els.picOptions.innerHTML = state.suggestions
      .map(
        (user, index) => `
      <button type="button" class="pic-option${index === state.highlightIndex ? " active" : ""}" role="option" data-pic-id="${user.id}">
        <span>${escapeHtml(user.name)}</span>
        <small>${escapeHtml(user.role || "")}</small>
      </button>`
      )
      .join("");
  }

  function openPicSuggest() {
    const q = (els.picSearch?.value || state.picSearch || "").trim();
    if (!q) {
      closePicDropdown();
      return;
    }
    if (els.picDropdown.parentElement !== document.body) {
      document.body.appendChild(els.picDropdown);
    }
    renderPicOptions();
    els.picDropdown.hidden = false;
    els.picWrap.classList.add("open");
    els.picSearch.setAttribute("aria-expanded", "true");
    positionPicSuggest();
  }

  function closePicDropdown() {
    if (!els.picDropdown) return;
    els.picDropdown.hidden = true;
    els.picWrap?.classList.remove("open");
    els.picSearch?.setAttribute("aria-expanded", "false");
    state.highlightIndex = -1;
    state.suggestions = [];
  }

  function addPic(id) {
    const num = Number(id);
    if (!num || state.selectedPicIds.includes(num)) return;
    state.selectedPicIds.push(num);
    state.picSearch = "";
    els.picSearch.value = "";
    syncPicField();
    closePicDropdown();
  }

  /** Commit typed PIC text into a selection before validate/save. */
  function commitPendingPicSearch() {
    const typed = (els.picSearch?.value || state.picSearch || "").trim().toLowerCase();
    if (!typed) return false;
    const matches = availableUsers(typed);
    const exact = matches.find((u) => String(u.name || "").toLowerCase() === typed);
    const pick = exact || state.suggestions[state.highlightIndex] || matches[0];
    if (!pick) return false;
    addPic(pick.id);
    return true;
  }

  function removePic(id) {
    const num = Number(id);
    state.selectedPicIds = state.selectedPicIds.filter((x) => x !== num);
    syncPicField();
  }

  function setSelectedPicsFromNames(picText) {
    const names = String(picText || "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    state.selectedPicIds = state.users
      .filter((u) => names.includes(String(u.name || "").toLowerCase()))
      .map((u) => u.id);
    syncPicField();
  }

  function formatBytes(n) {
    const size = Number(n) || 0;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(1)} MB`;
  }

  function fileExt(name) {
    const m = String(name || "").toLowerCase().match(/\.[a-z0-9]+$/);
    return m ? m[0] : "";
  }

  function totalDocSlotsUsed() {
    return state.existingDocs.length + state.pendingDocs.length;
  }

  function setDocMode(modeName) {
    const next = modeName === "url" ? "url" : "file";
    document.querySelectorAll("[data-doc-mode]").forEach((btn) => {
      const active = btn.dataset.docMode === next;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll("[data-doc-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.docPanel !== next;
    });
  }

  function renderDocList() {
    if (!els.docList) return;
    const items = [
      ...state.existingDocs.map((d) => ({
        kind: "existing",
        id: d.id,
        name: d.original_name,
        meta: d.kind === "url" ? "URL / Drive" : formatBytes(d.size_bytes),
        url: d.open_url || d.download_url || d.external_url,
        actionLabel: d.kind === "url" ? "Buka" : "Download",
      })),
      ...state.pendingDocs.map((item, idx) => ({
        kind: "pending",
        id: idx,
        name: item.type === "url" ? item.title || item.url : item.file.name,
        meta:
          item.type === "url"
            ? "URL · siap ditambah"
            : `${formatBytes(item.file.size)} · siap diunggah`,
        url: item.type === "url" ? item.url : null,
        actionLabel: item.type === "url" ? "Buka" : null,
      })),
    ];
    if (!items.length) {
      els.docList.hidden = true;
      els.docList.innerHTML = "";
    } else {
      els.docList.hidden = false;
      els.docList.innerHTML = items
        .map(
          (item) => `
        <li class="doc-file-item" data-kind="${item.kind}" data-id="${item.id}">
          <div class="doc-file-meta">
            <strong title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</strong>
            <span>${escapeHtml(item.meta)}</span>
          </div>
          <div class="doc-file-actions">
            ${item.url && item.actionLabel ? `<a href="${escapeHtml(item.url)}" target="_blank" rel="noopener">${item.actionLabel}</a>` : ""}
            <button type="button" class="is-danger" data-remove-doc="${item.kind}:${item.id}">Hapus</button>
          </div>
        </li>`
        )
        .join("");
    }
    els.docDropzone?.classList.toggle("is-full", totalDocSlotsUsed() >= MAX_DOCS);
  }

  function notifyForm(message, { title = "Perhatian", tone = "warn", icon = "!" } = {}) {
    if (window.pmNotice) {
      window.pmNotice({ title, message, tone, icon, okText: "Mengerti" });
      return;
    }
    if (els.formError) {
      els.formError.hidden = false;
      els.formError.textContent = message;
    }
  }

  function addPendingFiles(fileList) {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    const remaining = MAX_DOCS - totalDocSlotsUsed();
    if (remaining <= 0) {
      notifyForm(`Maksimal ${MAX_DOCS} dokumen per project.`, { title: "Batas dokumen" });
      return;
    }
    const accepted = [];
    for (const file of incoming.slice(0, remaining)) {
      const ext = fileExt(file.name);
      if (!DOC_EXT.has(ext)) {
        notifyForm(`Tipe file tidak diizinkan: ${file.name}`, { title: "File tidak valid" });
        continue;
      }
      if (file.size > MAX_DOC_BYTES) {
        notifyForm(`File terlalu besar (maks 10 MB): ${file.name}`, { title: "File terlalu besar" });
        continue;
      }
      accepted.push({ type: "file", file });
    }
    if (accepted.length) {
      if (els.formError) els.formError.hidden = true;
      state.pendingDocs.push(...accepted);
      renderDocList();
    }
    if (els.docInput) els.docInput.value = "";
  }

  function addPendingUrl() {
    const url = (els.docUrl?.value || "").trim();
    const title = (els.docUrlTitle?.value || "").trim();
    if (!url) {
      notifyForm("Isi URL dokumen terlebih dahulu.", { title: "URL dokumen" });
      return;
    }
    if (!/^https?:\/\//i.test(url)) {
      notifyForm("URL harus dimulai dengan http:// atau https://", { title: "URL tidak valid" });
      return;
    }
    if (totalDocSlotsUsed() >= MAX_DOCS) {
      notifyForm(`Maksimal ${MAX_DOCS} dokumen per project.`, { title: "Batas dokumen" });
      return;
    }
    if (els.formError) els.formError.hidden = true;
    state.pendingDocs.push({ type: "url", url, title });
    if (els.docUrl) els.docUrl.value = "";
    if (els.docUrlTitle) els.docUrlTitle.value = "";
    renderDocList();
  }

  async function removeExistingDoc(docId) {
    const id = document.getElementById("project-id").value;
    if (!id) return;
    await api(`/api/projects/${id}/documents/${docId}`, { method: "DELETE" });
    state.existingDocs = state.existingDocs.filter((d) => d.id !== docId);
    renderDocList();
  }

  async function uploadPendingDocs(id) {
    if (!state.pendingDocs.length) return;
    const files = state.pendingDocs.filter((d) => d.type === "file").map((d) => d.file);
    const urls = state.pendingDocs.filter((d) => d.type === "url");
    if (files.length) {
      const body = new FormData();
      files.forEach((file) => body.append("files", file, file.name));
      const res = await fetch(`/api/projects/${id}/documents`, { method: "POST", body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.detail === "string" ? data.detail : `Upload gagal (${res.status})`
        );
      }
    }
    for (const item of urls) {
      await api(`/api/projects/${id}/documents/url`, {
        method: "POST",
        body: JSON.stringify({ url: item.url, title: item.title || null }),
      });
    }
  }

  async function loadUsers() {
    state.users = await api("/api/team?active_only=true");
  }

  async function loadDefaultOwnership() {
    try {
      const me = await api("/api/auth/me");
      state.defaultOwnership = me?.default_ownership || null;
    } catch {
      state.defaultOwnership = null;
    }
  }

  function setOwnershipSummary({
    ownerType = "unassigned",
    divisionId = null,
    bidangId = null,
    divisionName = "",
    bidangName = "",
  } = {}) {
    const kind = ownerType || "unassigned";
    if (els.ownerType) els.ownerType.value = kind;
    if (els.ownerDivision) els.ownerDivision.value = divisionId ? String(divisionId) : "";
    if (els.ownerBidang) els.ownerBidang.value = bidangId ? String(bidangId) : "";

    const hasDivision = Boolean(divisionName || divisionId);
    const hasBidang = Boolean(bidangName || bidangId);
    if (els.ownershipDivisionLabel) {
      els.ownershipDivisionLabel.textContent = divisionName || (hasDivision ? `Divisi #${divisionId}` : "—");
    }
    if (els.ownershipBidangLabel) {
      els.ownershipBidangLabel.textContent = bidangName || (hasBidang ? `Bidang #${bidangId}` : "—");
    }
    if (els.ownershipHint) {
      if (kind === "unassigned" || (!hasDivision && !hasBidang)) {
        els.ownershipHint.hidden = false;
        els.ownershipHint.textContent =
          "Penempatan Divisi/Bidang belum terdaftar pada akun Anda. Lengkapi penempatan user di menu Organisasi/Users, atau hubungi admin.";
      } else {
        els.ownershipHint.hidden = true;
        els.ownershipHint.textContent = "";
      }
    }
  }

  function applyOwnershipToForm(project = null) {
    if (project) {
      setOwnershipSummary({
        ownerType: project.owner_type || "unassigned",
        divisionId: project.owner_division_id || null,
        bidangId: project.owner_bidang_id || null,
        divisionName: project.owner_division_name || "",
        bidangName: project.owner_bidang_name || "",
      });
      return;
    }
    const ownership = state.defaultOwnership || {};
    setOwnershipSummary({
      ownerType: ownership.owner_type || "unassigned",
      divisionId: ownership.owner_division_id || null,
      bidangId: ownership.owner_bidang_id || null,
      divisionName: ownership.owner_division_name || "",
      bidangName: ownership.owner_bidang_name || "",
    });
  }

  function escapeOptionText(value) {
    return String(value || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  async function loadWorkTypeOptions(selectedValue = "") {
    if (!els.workType) return;
    const current = selectedValue || els.workType.value || "";
    let items = [];
    try {
      const data = await api("/api/settings/lookups/work-types");
      items = Array.isArray(data.items) ? data.items : [];
    } catch {
      items = [];
    }
    const options = ['<option value="">Pilih jenis pekerjaan</option>'];
    const seen = new Set();
    items.forEach((item) => {
      const value = String(item.value || "").trim();
      if (!value || seen.has(value)) return;
      seen.add(value);
      const label = String(item.label || value).trim() || value;
      options.push(
        `<option value="${escapeOptionText(value)}">${escapeOptionText(label)}</option>`
      );
    });
    if (current && !seen.has(current)) {
      const fallback = current.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      options.push(
        `<option value="${escapeOptionText(current)}">${escapeOptionText(fallback)}</option>`
      );
    }
    els.workType.innerHTML = options.join("");
    if (current) els.workType.value = current;
  }

  async function populateForm(project = null) {
    state.selectedPicIds = [];
    state.picSearch = "";
    els.picSearch.value = "";
    closePicDropdown();
    state.pendingDocs = [];
    state.existingDocs = [];
    setDocMode("file");

    await loadWorkTypeOptions(project?.work_type || "");

    if (project) {
      document.getElementById("project-id").value = project.id;
      document.getElementById("field-name").value = project.name || "";
      document.getElementById("field-start").value = project.start_date || "";
      document.getElementById("field-end").value = project.end_date || "";
      if (els.developedBy) els.developedBy.value = project.developed_by || "";
      if (els.workType) els.workType.value = project.work_type || "";
      setWorkCategories(project.work_categories || []);
      setBudgetValue(project.budget);
      setNegotiationValue(project.negotiation);
      pendingDescriptionHtml = project.description || "";
      if (els.description) els.description.value = pendingDescriptionHtml;
      if (quill) {
        quill.root.innerHTML = pendingDescriptionHtml;
      }
      setSelectedPicsFromNames(project.pic || "");
      await applyOwnershipToForm(project);
      try {
        const docs = project.documents?.length
          ? project.documents
          : await api(`/api/projects/${project.id}/documents`);
        state.existingDocs = Array.isArray(docs) ? docs : [];
      } catch {
        state.existingDocs = [];
      }
      renderDocList();
    } else {
      document.getElementById("project-id").value = "";
      document.getElementById("field-name").value = "";
      document.getElementById("field-start").value = todayISO();
      document.getElementById("field-end").value = plusDaysISO(90);
      if (els.developedBy) els.developedBy.value = "";
      if (els.workType) els.workType.value = "";
      setWorkCategories([]);
      setBudgetValue(null);
      setNegotiationValue(null);
      pendingDescriptionHtml = "";
      if (els.description) els.description.value = "";
      if (quill) quill.setText("");
      syncPicField();
      await applyOwnershipToForm(null);
      renderDocList();
    }
  }

  function showFormError(message) {
    if (!els.formError) return;
    els.formError.hidden = false;
    els.formError.textContent = message;
  }

  function clearFormError() {
    if (!els.formError) return;
    els.formError.hidden = true;
    els.formError.textContent = "";
  }

  function setStep(step) {
    const next = Math.max(1, Math.min(TOTAL_STEPS, Number(step) || 1));
    state.step = next;
    document.querySelectorAll("[data-step-panel]").forEach((panel) => {
      const n = Number(panel.getAttribute("data-step-panel"));
      const active = n === state.step;
      panel.hidden = !active;
      panel.classList.toggle("is-active", active);
    });
    els.formSteps?.querySelectorAll("[data-step]").forEach((btn) => {
      const n = Number(btn.getAttribute("data-step"));
      btn.classList.toggle("is-active", n === state.step);
      btn.classList.toggle("is-done", n < state.step);
      if (n === state.step) btn.setAttribute("aria-current", "step");
      else btn.removeAttribute("aria-current");
    });
    if (els.btnStepPrev) els.btnStepPrev.hidden = state.step <= 1;
    if (els.btnStepNext) els.btnStepNext.hidden = state.step >= TOTAL_STEPS;
    if (els.btnSave) els.btnSave.hidden = state.step < TOTAL_STEPS;
    clearFormError();
    if (state.step === 2) {
      if (!quill) quill = initQuill(pendingDescriptionHtml || els.description?.value || "");
      else if (pendingDescriptionHtml && !(els.description?.value || "").trim()) {
        quill.root.innerHTML = pendingDescriptionHtml;
        if (els.description) els.description.value = quill.root.innerHTML;
      }
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function validateStep(step) {
    if (step === 1) {
      if (!selectedWorkCategories().length) {
        showFormError("Pilih klasifikasi project.");
        return false;
      }
      return true;
    }
    if (step === 2) {
      const name = document.getElementById("field-name")?.value.trim() || "";
      const developedBy = (els.developedBy?.value || "").trim();
      const workType = (els.workType?.value || "").trim();
      const start = document.getElementById("field-start")?.value || "";
      const end = document.getElementById("field-end")?.value || "";
      const missing = [];
      if (!name) missing.push("nama");
      if (!developedBy) missing.push("dikerjakan oleh");
      if (!workType) missing.push("jenis pekerjaan");
      if (!start || !end) missing.push("tanggal");
      if (missing.length) {
        showFormError(`Lengkapi field wajib: ${missing.join(", ")}.`);
        return false;
      }
      if (end < start) {
        showFormError("Target date must be on or after start date.");
        return false;
      }
      if (mode === "create") {
        const ownerType = (els.ownerType?.value || "unassigned").trim();
        const ownerDivisionId = els.ownerDivision?.value ? Number(els.ownerDivision.value) : null;
        const ownerBidangId = els.ownerBidang?.value ? Number(els.ownerBidang.value) : null;
        if (ownerType === "unassigned" || !ownerDivisionId || !ownerBidangId) {
          showFormError(
            "Kepemilikan Divisi/Bidang belum tersedia dari penempatan akun. Lengkapi penempatan user terlebih dahulu."
          );
          return false;
        }
      }
      return true;
    }
    if (step === 3) {
      if (!state.selectedPicIds.length) commitPendingPicSearch();
      syncPicField();
      if (!els.fieldPic?.value.trim() || !state.selectedPicIds.length) {
        showFormError("Pilih PIC dari daftar user terdaftar (ketik nama lalu klik/Enter).");
        return false;
      }
      return true;
    }
    return true;
  }

  function goNextStep() {
    if (!validateStep(state.step)) return;
    setStep(state.step + 1);
  }

  function goPrevStep() {
    setStep(state.step - 1);
  }

  async function saveProject(event) {
    event.preventDefault();
    clearFormError();
    // Validate all steps before submit (supports jumping via step nav).
    for (let s = 1; s <= TOTAL_STEPS; s += 1) {
      if (!validateStep(s)) {
        setStep(s);
        return;
      }
    }

    const id = document.getElementById("project-id").value;
    const developedBy = (els.developedBy?.value || "").trim();
    const workType = (els.workType?.value || "").trim();
    const workCategories = selectedWorkCategories();
    const budget = syncBudgetFromDisplay();
    const negotiation = syncNegotiationFromDisplay();
    const ownerType = (els.ownerType?.value || "unassigned").trim();
    const ownerDivisionId = els.ownerDivision?.value ? Number(els.ownerDivision.value) : null;
    const ownerBidangId = els.ownerBidang?.value ? Number(els.ownerBidang.value) : null;
    const payload = {
      name: document.getElementById("field-name").value.trim(),
      description: getDescriptionHtml(),
      pic: els.fieldPic.value.trim(),
      start_date: document.getElementById("field-start").value,
      end_date: document.getElementById("field-end").value,
      developed_by: developedBy || null,
      work_type: workType || null,
      work_categories: workCategories,
      rbb_year: null,
      rbb_program_ref: null,
      budget,
      negotiation,
      member_ids: state.selectedPicIds.slice(),
      owner_type: ownerType === "unassigned" ? "unassigned" : "bidang",
      owner_division_id: ownerDivisionId,
      owner_bidang_id: ownerBidangId,
    };

    if (els.btnSave) els.btnSave.disabled = true;
    try {
      const saved = await (id
        ? api(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(payload) })
        : api("/api/projects", { method: "POST", body: JSON.stringify(payload) }));
      if (state.pendingDocs.length) {
        await uploadPendingDocs(saved.id);
      }
      window.location.href = `/projects/${saved.id}`;
    } catch (err) {
      showFormError(err.message || "Failed to save project.");
      if (els.btnSave) els.btnSave.disabled = false;
    }
  }

  function wirePicEvents() {
    els.picWrap.addEventListener("click", (e) => {
      if (e.target.closest("[data-remove-pic]")) return;
      els.picSearch.focus();
    });
    els.picSearch.addEventListener("input", () => {
      state.picSearch = els.picSearch.value;
      state.highlightIndex = 0;
      openPicSuggest();
    });
    els.picSearch.addEventListener("keydown", (e) => {
      if (e.key === "Backspace" && !els.picSearch.value && state.selectedPicIds.length) {
        e.preventDefault();
        removePic(state.selectedPicIds[state.selectedPicIds.length - 1]);
        return;
      }
      if (els.picDropdown.hidden) {
        if (e.key === "ArrowDown" && els.picSearch.value.trim()) {
          e.preventDefault();
          openPicSuggest();
        }
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (!state.suggestions.length) return;
        state.highlightIndex = (state.highlightIndex + 1) % state.suggestions.length;
        renderPicOptions();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        if (!state.suggestions.length) return;
        state.highlightIndex =
          (state.highlightIndex - 1 + state.suggestions.length) % state.suggestions.length;
        renderPicOptions();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const pick = state.suggestions[state.highlightIndex];
        if (pick) addPic(pick.id);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closePicDropdown();
      }
    });
    els.picOptions.addEventListener("mousedown", (e) => {
      const option = e.target.closest("[data-pic-id]");
      if (!option) return;
      e.preventDefault();
      addPic(option.dataset.picId);
    });
    els.picChips.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-pic]");
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      removePic(btn.dataset.removePic);
      els.picSearch.focus();
    });
    document.addEventListener("click", (e) => {
      if (els.picDropdown.hidden) return;
      const box = document.getElementById("pic-multiselect");
      if (box?.contains(e.target) || els.picDropdown.contains(e.target)) return;
      closePicDropdown();
    });
    window.addEventListener("resize", () => positionPicSuggest());
    document.querySelector(".main-content")?.addEventListener(
      "scroll",
      () => {
        if (!els.picDropdown.hidden) positionPicSuggest();
      },
      { passive: true }
    );
  }

  function wireDocEvents() {
    document.querySelectorAll("[data-doc-mode]").forEach((btn) => {
      btn.addEventListener("click", () => setDocMode(btn.dataset.docMode));
    });
    els.btnAddDocUrl?.addEventListener("click", addPendingUrl);
    els.docDropzone?.addEventListener("click", () => {
      if (totalDocSlotsUsed() >= MAX_DOCS) {
        notifyForm(`Maksimal ${MAX_DOCS} dokumen per project.`, { title: "Batas dokumen" });
        return;
      }
      els.docInput?.click();
    });
    ["dragenter", "dragover"].forEach((evt) => {
      els.docDropzone?.addEventListener(evt, (e) => {
        e.preventDefault();
        els.docDropzone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      els.docDropzone?.addEventListener(evt, (e) => {
        e.preventDefault();
        els.docDropzone.classList.remove("dragover");
      });
    });
    els.docDropzone?.addEventListener("drop", (e) => addPendingFiles(e.dataTransfer?.files));
    els.docInput?.addEventListener("change", () => addPendingFiles(els.docInput.files));
    els.docList?.addEventListener("click", async (e) => {
      const btn = e.target.closest("[data-remove-doc]");
      if (!btn) return;
      const [kind, idRaw] = String(btn.dataset.removeDoc || "").split(":");
      if (kind === "pending") {
        state.pendingDocs = state.pendingDocs.filter((_, i) => i !== Number(idRaw));
        renderDocList();
        return;
      }
      if (kind === "existing") {
        try {
          await removeExistingDoc(Number(idRaw));
        } catch (err) {
          els.formError.hidden = false;
          els.formError.textContent = err.message || "Gagal menghapus dokumen.";
        }
      }
    });
  }

  function wireStepEvents() {
    els.btnStepNext?.addEventListener("click", goNextStep);
    els.btnStepPrev?.addEventListener("click", goPrevStep);
    els.formSteps?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-step]");
      if (!btn) return;
      const target = Number(btn.getAttribute("data-step"));
      if (!Number.isFinite(target) || target === state.step) return;
      if (target > state.step) {
        // Hanya boleh maju jika step saat ini valid.
        for (let s = state.step; s < target; s += 1) {
          if (!validateStep(s)) {
            setStep(s);
            return;
          }
        }
      }
      setStep(target);
    });
  }

  async function boot() {
    if (!els.form) return;
    els.form.addEventListener("submit", saveProject);
    wireStepEvents();
    wirePicEvents();
    wireDocEvents();
    els.budgetDisplay?.addEventListener("input", syncBudgetFromDisplay);
    els.budgetDisplay?.addEventListener("blur", syncBudgetFromDisplay);
    els.negotiationDisplay?.addEventListener("input", syncNegotiationFromDisplay);
    els.negotiationDisplay?.addEventListener("blur", syncNegotiationFromDisplay);
    document.getElementById("budget-info-btn")?.addEventListener("click", async () => {
      if (window.pmNotice) {
        await window.pmNotice({
          title: "Informasi Anggaran",
          message:
            "Kolom ini untuk perkiraan anggaran (HPS). Pengisian bersifat opsional dan tidak wajib diisi saat membuat project.",
          tone: "warn",
          icon: "!",
          okText: "Mengerti",
        });
        return;
      }
      window.alert(
        "Kolom ini untuk perkiraan anggaran (HPS). Pengisian bersifat opsional."
      );
    });
    document.getElementById("negotiation-info-btn")?.addEventListener("click", async () => {
      if (window.pmNotice) {
        await window.pmNotice({
          title: "Informasi Negosiasi",
          message:
            "Kolom ini untuk nilai negosiasi (hasil/tawaran). Pengisian bersifat opsional dan tidak wajib diisi saat membuat project.",
          tone: "warn",
          icon: "!",
          okText: "Mengerti",
        });
        return;
      }
      window.alert(
        "Kolom ini untuk nilai negosiasi. Pengisian bersifat opsional."
      );
    });
    await Promise.all([loadUsers(), loadDefaultOwnership()]);

    if (mode === "edit" && projectId) {
      const project = await api(`/api/projects/${projectId}`);
      await populateForm(project);
    } else {
      await populateForm(null);
    }
    setStep(1);
  }

  boot().catch((err) => {
    if (els.formError) {
      els.formError.hidden = false;
      els.formError.textContent = err.message || "Gagal memuat form project.";
    }
  });
})();
