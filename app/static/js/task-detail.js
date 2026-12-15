(() => {
  const page = document.getElementById("task-detail-page");
  if (!page) return;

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

  const STATUS_LABELS = {
    todo: "To Do",
    in_progress: "In Progress",
    review: "Review",
    done: "Done",
  };

  const TASK_ACTIVITY_TYPES = [
    "Analisis",
    "Dokumen",
    "Review & Persetujuan",
    "Koordinasi",
    "Implementasi",
    "Testing & Validasi",
    "Monitoring & Pelaporan",
    "Remidiasi",
    "Lainnya",
  ];
  const DEFAULT_TASK_CATEGORY = "Implementasi";
  const TI_STAGES = ["Backlog", "Dev", "SIT", "UAT", "TO", "Izin", "Release"];
  const IT_WORK_TYPES = new Set([
    "new_development",
    "enhancement",
    "bug_fix",
    "maintenance",
    "infrastructure",
    "security",
  ]);
  const TASK_DOC_ACCEPT = new Set([
    ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx",
    ".png", ".jpg", ".jpeg", ".gif",
  ]);
  const TASK_DOC_MAX = 20;
  const TASK_DOC_MAX_BYTES = 10 * 1024 * 1024;
  const NOTE_FILE_ACCEPT = new Set([
    ".pdf", ".doc", ".docx", ".xls", ".xlsx",
    ".png", ".jpg", ".jpeg", ".gif", ".webp",
  ]);
  const NOTE_FILE_MAX = 5;
  const NOTE_FILE_MAX_BYTES = 10 * 1024 * 1024;

  const state = {
    mode: page.dataset.mode || "edit",
    taskId: Number(page.dataset.taskId || 0) || 0,
    projects: [],
    users: [],
    selectedAssigneeIds: [],
    notes: [],
    noteKind: "problem",
    pendingNoteFiles: [],
    documents: [],
    pendingDocs: [],
    sprintsByProject: {},
  };

  const els = {
    backLink: document.getElementById("task-back-link"),
    bcProject: document.getElementById("bc-project"),
    bcProjectSep: document.getElementById("bc-project-sep"),
    bcCurrent: document.getElementById("bc-current"),
    form: document.getElementById("task-form"),
    formError: document.getElementById("task-form-error"),
    fieldId: document.getElementById("task-id"),
    fieldTitle: document.getElementById("field-task-title"),
    fieldDescription: document.getElementById("field-task-description"),
    fieldProject: document.getElementById("field-task-project"),
    fieldStatus: document.getElementById("field-task-status"),
    fieldCategory: document.getElementById("field-task-category"),
    fieldCategoryWrap: document.getElementById("field-task-category-wrap"),
    fieldTiStage: document.getElementById("field-task-ti-stage"),
    fieldTiStageWrap: document.getElementById("field-task-ti-stage-wrap"),
    fieldPriority: document.getElementById("field-task-priority"),
    fieldSprint: document.getElementById("field-task-sprint"),
    fieldDue: document.getElementById("field-task-due"),
    btnSave: document.getElementById("btn-save-task"),
    btnDelete: document.getElementById("btn-delete-task"),
    assigneeWrap: document.getElementById("assignee-input-wrap"),
    assigneeSearch: document.getElementById("assignee-search"),
    assigneeDropdown: document.getElementById("assignee-dropdown"),
    assigneeOptions: document.getElementById("assignee-options"),
    assigneeChips: document.getElementById("assignee-chips"),
    notesLocked: document.getElementById("task-notes-locked"),
    notesPanel: document.getElementById("task-notes-panel"),
    notesList: document.getElementById("task-notes-list"),
    notesCount: document.getElementById("task-notes-count"),
    notesError: document.getElementById("task-notes-form-error"),
    noteInput: document.getElementById("task-note-input"),
    btnAddNote: document.getElementById("btn-add-note"),
    btnNoteAttach: document.getElementById("btn-note-attach"),
    noteFileInput: document.getElementById("task-note-file-input"),
    notePending: document.getElementById("task-note-pending"),
    docDropzone: document.getElementById("task-doc-dropzone"),
    docInput: document.getElementById("field-task-documents"),
    docList: document.getElementById("task-doc-list"),
    docHint: document.getElementById("task-doc-hint"),
  };

  function escapeHtml(text) {
    return String(text ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  function projectIsTiDelivery(project) {
    const wt = String(project?.work_type || "").trim().toLowerCase();
    return IT_WORK_TYPES.has(wt);
  }

  function setFormError(message) {
    if (!els.formError) return;
    if (!message) {
      els.formError.hidden = true;
      els.formError.textContent = "";
      return;
    }
    els.formError.hidden = false;
    els.formError.textContent = message;
  }

  function setNotesError(message) {
    if (!els.notesError) return;
    if (!message) {
      els.notesError.hidden = true;
      els.notesError.textContent = "";
      return;
    }
    els.notesError.hidden = false;
    els.notesError.textContent = message;
  }

  function setCategorySelect(value) {
    if (!els.fieldCategory) return;
    const next = String(value || "").trim() || DEFAULT_TASK_CATEGORY;
    [...els.fieldCategory.options].forEach((opt) => {
      if (opt.dataset.legacy === "1") opt.remove();
    });
    if (!TASK_ACTIVITY_TYPES.includes(next)) {
      const opt = document.createElement("option");
      opt.value = next;
      opt.textContent = next;
      opt.dataset.legacy = "1";
      els.fieldCategory.appendChild(opt);
    }
    els.fieldCategory.value = next;
  }

  function setTiStageSelect(value) {
    if (!els.fieldTiStage) return;
    const next = String(value || "").trim();
    [...els.fieldTiStage.options].forEach((opt) => {
      if (opt.dataset.legacy === "1") opt.remove();
    });
    if (next && !TI_STAGES.includes(next)) {
      const opt = document.createElement("option");
      opt.value = next;
      opt.textContent = next;
      opt.dataset.legacy = "1";
      els.fieldTiStage.appendChild(opt);
    }
    els.fieldTiStage.value = next;
  }

  function syncActivityFieldsVisibility(task = null) {
    const projectId = Number(els.fieldProject?.value || 0);
    const project = state.projects.find((p) => Number(p.id) === projectId);
    const hasLegacyStage = Boolean(String(task?.ti_stage || "").trim());
    const showTi = projectIsTiDelivery(project) || hasLegacyStage;
    if (els.fieldTiStageWrap) els.fieldTiStageWrap.hidden = !showTi;
    if (els.fieldCategoryWrap) els.fieldCategoryWrap.hidden = showTi;
    if (!showTi && els.fieldTiStage) els.fieldTiStage.value = "";
  }

  function fillProjects() {
    if (!els.fieldProject) return;
    els.fieldProject.innerHTML =
      state.projects
        .map((p) => `<option value="${p.id}">${escapeHtml(p.name)}</option>`)
        .join("") || `<option value="">Tidak ada project</option>`;
  }

  async function loadSprintsForProject(projectId, selectedId = "") {
    if (!els.fieldSprint) return;
    const key = String(projectId || "");
    if (!key) {
      els.fieldSprint.innerHTML = `<option value="">— Tidak di sprint —</option>`;
      return;
    }
    if (!state.sprintsByProject[key]) {
      try {
        state.sprintsByProject[key] = await api(`/api/sprints?project_id=${key}`);
      } catch {
        state.sprintsByProject[key] = [];
      }
    }
    const rows = state.sprintsByProject[key] || [];
    els.fieldSprint.innerHTML =
      `<option value="">— Tidak di sprint —</option>` +
      rows
        .map((s) => `<option value="${s.id}">${escapeHtml(s.name || `Sprint #${s.id}`)}</option>`)
        .join("");
    if (selectedId) els.fieldSprint.value = String(selectedId);
  }

  function userById(id) {
    return state.users.find((u) => Number(u.id) === Number(id));
  }

  function renderAssigneeChips() {
    if (!els.assigneeChips) return;
    els.assigneeChips.innerHTML = state.selectedAssigneeIds
      .map((id) => {
        const user = userById(id);
        const name = user?.name || `User #${id}`;
        return `<span class="assignee-chip" data-user-id="${id}">${escapeHtml(name)}<button type="button" data-remove-assignee="${id}" aria-label="Hapus">×</button></span>`;
      })
      .join("");
  }

  function renderAssigneeOptions(query = "") {
    if (!els.assigneeOptions) return;
    const q = String(query || "").trim().toLowerCase();
    const items = state.users.filter((u) => {
      if (state.selectedAssigneeIds.includes(Number(u.id))) return false;
      if (!q) return true;
      return String(u.name || "").toLowerCase().includes(q) || String(u.email || "").toLowerCase().includes(q);
    });
    if (!items.length) {
      els.assigneeOptions.innerHTML = `<div class="assignee-empty">Tidak ada hasil</div>`;
      return;
    }
    els.assigneeOptions.innerHTML = items
      .slice(0, 40)
      .map(
        (u) =>
          `<button type="button" class="assignee-option" data-add-assignee="${u.id}" role="option">${escapeHtml(u.name || u.email || `User #${u.id}`)}</button>`
      )
      .join("");
  }

  function openAssigneeDropdown() {
    if (!els.assigneeDropdown) return;
    renderAssigneeOptions(els.assigneeSearch?.value || "");
    els.assigneeDropdown.hidden = false;
  }

  function closeAssigneeDropdown() {
    if (els.assigneeDropdown) els.assigneeDropdown.hidden = true;
  }

  function setSelectedAssignees(task) {
    const ids = Array.isArray(task?.assignee_ids)
      ? task.assignee_ids.map(Number).filter((n) => n > 0)
      : task?.assignee_id
        ? [Number(task.assignee_id)]
        : [];
    state.selectedAssigneeIds = [...new Set(ids)];
    renderAssigneeChips();
  }

  function formatNoteTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString("id-ID", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function formatBytes(n) {
    const bytes = Number(n) || 0;
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function renderNoteAttachments(attachments = []) {
    if (!attachments.length) return "";
    const items = attachments
      .map((att) => {
        const url = escapeHtml(att.download_url || "#");
        const name = escapeHtml(att.original_name || "file");
        const size = escapeHtml(formatBytes(att.size_bytes));
        if (att.is_image) {
          return `<a class="task-note-att is-image" href="${url}" target="_blank" rel="noopener">
            <img src="${url}" alt="${name}" loading="lazy" />
            <span>${name}</span>
          </a>`;
        }
        return `<a class="task-note-att" href="${url}" target="_blank" rel="noopener">${name} · ${size}</a>`;
      })
      .join("");
    return `<div class="task-note-atts">${items}</div>`;
  }

  function renderPendingNoteFiles() {
    if (!els.notePending) return;
    if (!state.pendingNoteFiles.length) {
      els.notePending.hidden = true;
      els.notePending.innerHTML = "";
      return;
    }
    els.notePending.hidden = false;
    els.notePending.innerHTML = state.pendingNoteFiles
      .map(
        (file, idx) => `
      <span class="task-note-pending-item">
        <span title="${escapeHtml(file.name)}">${escapeHtml(file.name)}</span>
        <button type="button" data-remove-note-file="${idx}" title="Hapus">×</button>
      </span>`
      )
      .join("");
  }

  function addPendingNoteFiles(fileList) {
    const incoming = [...(fileList || [])];
    for (const file of incoming) {
      const ext = `.${String(file.name || "").split(".").pop()}`.toLowerCase();
      if (!NOTE_FILE_ACCEPT.has(ext)) {
        setNotesError(`Tipe file tidak diizinkan: ${file.name}`);
        continue;
      }
      if (file.size > NOTE_FILE_MAX_BYTES) {
        setNotesError(`File terlalu besar (max 10 MB): ${file.name}`);
        continue;
      }
      if (state.pendingNoteFiles.length >= NOTE_FILE_MAX) {
        setNotesError(`Maksimal ${NOTE_FILE_MAX} file per catatan.`);
        break;
      }
      state.pendingNoteFiles.push(file);
    }
    renderPendingNoteFiles();
  }

  function renderNotes() {
    if (!els.notesList) return;
    const count = state.notes.length;
    if (els.notesCount) els.notesCount.textContent = String(count);
    if (!count) {
      els.notesList.innerHTML = `<div class="task-notes-empty">Belum ada catatan.<br/>Tulis problem/update atau lampirkan file di bawah.</div>`;
      return;
    }
    els.notesList.innerHTML = state.notes
      .map((note) => {
        const body =
          note.body && note.body !== "(Lampiran)"
            ? `<p>${escapeHtml(note.body)}</p>`
            : "";
        return `
      <article class="task-note-item kind-${escapeHtml(note.kind || "problem")}">
        <div class="task-note-meta">
          <span class="task-note-kind">${note.kind === "note" ? "Catatan" : "Problem"}</span>
          <span>${escapeHtml(formatNoteTime(note.created_at))}</span>
          <button type="button" class="task-note-delete" data-delete-note="${note.id}" title="Hapus catatan">×</button>
        </div>
        ${body}
        ${renderNoteAttachments(note.attachments || [])}
      </article>`;
      })
      .join("");
  }

  async function loadNotes(taskId) {
    if (!taskId) {
      state.notes = [];
      renderNotes();
      return;
    }
    try {
      state.notes = await api(`/api/tasks/${taskId}/notes`);
    } catch {
      state.notes = [];
    }
    renderNotes();
  }

  function enableNotes(enabled) {
    if (els.notesLocked) els.notesLocked.hidden = enabled;
    if (els.notesPanel) els.notesPanel.hidden = !enabled;
  }

  function formatDocSize(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  function renderTaskDocuments() {
    if (!els.docList) return;
    const existing = state.documents || [];
    const pending = state.pendingDocs || [];
    if (!existing.length && !pending.length) {
      els.docList.innerHTML = "";
      return;
    }
    els.docList.innerHTML =
      existing
        .map(
          (doc) => `
      <li class="doc-file-item">
        <div class="doc-file-meta">
          <strong>${escapeHtml(doc.original_name || doc.filename || "Dokumen")}</strong>
          <span>${escapeHtml(formatDocSize(doc.size_bytes))}</span>
        </div>
        <div class="doc-file-actions">
          <a class="btn btn-ghost btn-sm" href="${escapeHtml(doc.download_url || `#`)}" target="_blank" rel="noopener">Unduh</a>
          <button type="button" class="btn btn-ghost btn-sm" data-delete-doc="${doc.id}">Hapus</button>
        </div>
      </li>`
        )
        .join("") +
      pending
        .map(
          (file, idx) => `
      <li class="doc-file-item is-pending">
        <div class="doc-file-meta">
          <strong>${escapeHtml(file.name)}</strong>
          <span>${escapeHtml(formatDocSize(file.size))} · pending</span>
        </div>
        <div class="doc-file-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-remove-pending="${idx}">Buang</button>
        </div>
      </li>`
        )
        .join("");
  }

  async function loadTaskDocuments(taskId) {
    if (!taskId) {
      state.documents = [];
      renderTaskDocuments();
      return;
    }
    try {
      state.documents = await api(`/api/tasks/${taskId}/documents`);
    } catch {
      state.documents = [];
    }
    renderTaskDocuments();
  }

  async function uploadTaskDocuments(taskId, files) {
    if (!taskId || !files?.length) return;
    const body = new FormData();
    files.forEach((f) => body.append("files", f));
    const res = await fetch(`/api/tasks/${taskId}/documents`, { method: "POST", body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || "Gagal upload dokumen");
    state.pendingDocs = [];
    await loadTaskDocuments(taskId);
  }

  function queuePendingFiles(fileList) {
    const incoming = [...(fileList || [])];
    for (const file of incoming) {
      const ext = `.${String(file.name || "").split(".").pop()}`.toLowerCase();
      if (!TASK_DOC_ACCEPT.has(ext)) {
        setFormError(`Tipe file tidak diizinkan: ${file.name}`);
        continue;
      }
      if (file.size > TASK_DOC_MAX_BYTES) {
        setFormError(`File terlalu besar (max 10 MB): ${file.name}`);
        continue;
      }
      if (state.documents.length + state.pendingDocs.length >= TASK_DOC_MAX) {
        setFormError("Maksimal 20 dokumen per task.");
        break;
      }
      state.pendingDocs.push(file);
    }
    renderTaskDocuments();
  }

  function updateBreadcrumb(task) {
    const projectId = task?.project_id || els.fieldProject?.value || "";
    const projectName =
      task?.project_name ||
      state.projects.find((p) => String(p.id) === String(projectId))?.name ||
      "";
    const currentTitle =
      (task?.title || els.fieldTitle?.value || "").trim() ||
      (state.mode === "new" ? "Buat Task" : "Detail Task");

    if (els.backLink) {
      els.backLink.href = projectId ? `/tasks?project_id=${projectId}` : "/tasks";
    }
    if (els.bcProject && els.bcProjectSep) {
      if (projectName) {
        els.bcProject.hidden = false;
        els.bcProjectSep.hidden = false;
        els.bcProject.textContent = projectName;
        els.bcProject.href = projectId ? `/projects/${projectId}` : "/tasks";
        els.bcProject.title = projectName;
      } else {
        els.bcProject.hidden = true;
        els.bcProjectSep.hidden = true;
        els.bcProject.textContent = "";
      }
    }
    if (els.bcCurrent) {
      els.bcCurrent.textContent = currentTitle;
      els.bcCurrent.title = currentTitle;
    }
    const appName = (document.title.split("·").pop() || "App").trim();
    document.title = `${currentTitle} · ${appName}`;
  }

  function updateBackLink(projectId) {
    updateBreadcrumb({
      project_id: projectId,
      project_name: state.projects.find((p) => String(p.id) === String(projectId))?.name || "",
      title: els.fieldTitle?.value || "",
    });
  }

  function fillForm(task) {
    els.fieldId.value = String(task.id || "");
    els.fieldTitle.value = task.title || "";
    els.fieldDescription.value = task.description || "";
    els.fieldProject.value = String(task.project_id || "");
    els.fieldStatus.value = task.status || "todo";
    setCategorySelect(task.category || DEFAULT_TASK_CATEGORY);
    setTiStageSelect(task.ti_stage || "");
    els.fieldPriority.value = task.priority || "medium";
    els.fieldDue.value = task.due_date || "";
    setSelectedAssignees(task);
    syncActivityFieldsVisibility(task);
    updateBreadcrumb(task);
    if (els.btnDelete) els.btnDelete.hidden = !task.id;
  }

  function buildPayload() {
    const assigneeIds = [...new Set(state.selectedAssigneeIds.map(Number).filter((n) => n > 0))];
    return {
      title: (els.fieldTitle.value || "").trim(),
      description: (els.fieldDescription.value || "").trim() || null,
      project_id: Number(els.fieldProject.value),
      status: els.fieldStatus.value,
      category: els.fieldCategoryWrap?.hidden
        ? DEFAULT_TASK_CATEGORY
        : ((els.fieldCategory.value || "").trim() || DEFAULT_TASK_CATEGORY),
      ti_stage: els.fieldTiStageWrap?.hidden
        ? null
        : ((els.fieldTiStage?.value || "").trim() || null),
      priority: els.fieldPriority.value,
      sprint_id: els.fieldSprint?.value ? Number(els.fieldSprint.value) : null,
      assignee_ids: assigneeIds,
      assignee_id: assigneeIds[0] || null,
      due_date: els.fieldDue.value || null,
    };
  }

  async function saveTask(event) {
    event.preventDefault();
    setFormError("");
    const payload = buildPayload();
    if (!payload.title || !payload.project_id) {
      setFormError("Title dan Project wajib diisi.");
      return;
    }
    els.btnSave.disabled = true;
    try {
      let saved;
      if (state.taskId) {
        saved = await api(`/api/tasks/${state.taskId}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        if (state.pendingDocs.length) {
          await uploadTaskDocuments(state.taskId, state.pendingDocs);
        }
      } else {
        saved = await api("/api/tasks", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        state.taskId = saved.id;
        state.mode = "edit";
        page.dataset.mode = "edit";
        page.dataset.taskId = String(saved.id);
        if (state.pendingDocs.length) {
          await uploadTaskDocuments(saved.id, state.pendingDocs);
        }
        window.history.replaceState({}, "", `/tasks/${saved.id}`);
        enableNotes(true);
        await loadNotes(saved.id);
      }
      fillForm(saved);
      await loadSprintsForProject(saved.project_id, saved.sprint_id || "");
      if (window.pmNotice) {
        await window.pmNotice({
          title: "Tersimpan",
          message: "Task berhasil disimpan.",
          tone: "success",
        });
      }
    } catch (err) {
      setFormError(err.message || "Gagal menyimpan task.");
    } finally {
      els.btnSave.disabled = false;
    }
  }

  async function deleteTask() {
    if (!state.taskId) return;
    const ok = window.pmConfirm
      ? await window.pmConfirm({
          title: "Hapus task?",
          message: "Task akan dihapus. Tindakan ini tidak bisa dibatalkan.",
          meta: els.fieldTitle.value || `Task #${state.taskId}`,
          tone: "danger",
          icon: "!",
          okText: "Hapus",
          cancelText: "Batal",
        })
      : window.confirm("Hapus task ini?");
    if (!ok) return;
    try {
      await api(`/api/tasks/${state.taskId}`, { method: "DELETE" });
      window.location.href = els.backLink?.href || "/tasks";
    } catch (err) {
      setFormError(err.message || "Gagal menghapus task.");
    }
  }

  async function addNote() {
    if (!state.taskId) {
      setNotesError("Simpan task dulu sebelum menambah catatan.");
      return;
    }
    const body = (els.noteInput?.value || "").trim();
    const files = state.pendingNoteFiles || [];
    if (!body && !files.length) {
      setNotesError("Isi catatan atau lampirkan file.");
      return;
    }
    setNotesError("");
    els.btnAddNote.disabled = true;
    try {
      let note;
      if (files.length) {
        const form = new FormData();
        form.append("body", body);
        form.append("kind", state.noteKind === "note" ? "note" : "problem");
        for (const file of files) form.append("files", file, file.name);
        const res = await fetch(`/api/tasks/${state.taskId}/notes/compose`, {
          method: "POST",
          body: form,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const detail = data.detail;
          const message =
            typeof detail === "string"
              ? detail
              : Array.isArray(detail)
                ? detail.map((d) => d.msg || JSON.stringify(d)).join(", ")
                : data.detail || "Gagal menambah catatan";
          throw new Error(message);
        }
        note = data;
      } else {
        note = await api(`/api/tasks/${state.taskId}/notes`, {
          method: "POST",
          body: JSON.stringify({
            body,
            kind: state.noteKind === "note" ? "note" : "problem",
          }),
        });
      }
      state.notes = [note, ...state.notes];
      if (els.noteInput) els.noteInput.value = "";
      state.pendingNoteFiles = [];
      if (els.noteFileInput) els.noteFileInput.value = "";
      renderPendingNoteFiles();
      renderNotes();
    } catch (err) {
      setNotesError(err.message || "Gagal menambah catatan.");
    } finally {
      els.btnAddNote.disabled = false;
    }
  }

  async function deleteNote(noteId) {
    if (!state.taskId || !noteId) return;
    const ok = window.pmConfirm
      ? await window.pmConfirm({
          title: "Hapus catatan?",
          message: "Catatan ini akan dihapus dari task.",
          tone: "danger",
          icon: "!",
          okText: "Hapus",
          cancelText: "Batal",
        })
      : window.confirm("Hapus catatan ini?");
    if (!ok) return;
    try {
      await api(`/api/tasks/${state.taskId}/notes/${noteId}`, { method: "DELETE" });
      state.notes = state.notes.filter((n) => String(n.id) !== String(noteId));
      renderNotes();
    } catch (err) {
      setNotesError(err.message || "Gagal menghapus catatan.");
    }
  }

  function wireEvents() {
    els.form?.addEventListener("submit", saveTask);
    els.btnDelete?.addEventListener("click", deleteTask);
    els.fieldProject?.addEventListener("change", () => {
      const projectId = els.fieldProject.value;
      delete state.sprintsByProject[String(projectId)];
      loadSprintsForProject(projectId, "");
      syncActivityFieldsVisibility();
      updateBackLink(projectId);
    });
    els.fieldTitle?.addEventListener("input", () => {
      updateBreadcrumb({
        project_id: els.fieldProject?.value,
        title: els.fieldTitle.value,
      });
    });

    els.assigneeWrap?.addEventListener("click", () => {
      els.assigneeSearch?.focus();
      openAssigneeDropdown();
    });
    els.assigneeSearch?.addEventListener("input", () => openAssigneeDropdown());
    els.assigneeSearch?.addEventListener("focus", () => openAssigneeDropdown());
    els.assigneeOptions?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-add-assignee]");
      if (!btn) return;
      const id = Number(btn.dataset.addAssignee);
      if (!id || state.selectedAssigneeIds.includes(id)) return;
      state.selectedAssigneeIds.push(id);
      renderAssigneeChips();
      els.assigneeSearch.value = "";
      openAssigneeDropdown();
    });
    els.assigneeChips?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-assignee]");
      if (!btn) return;
      const id = Number(btn.dataset.removeAssignee);
      state.selectedAssigneeIds = state.selectedAssigneeIds.filter((x) => x !== id);
      renderAssigneeChips();
    });
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#assignee-multiselect")) closeAssigneeDropdown();
    });

    document.querySelectorAll(".note-kind-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.noteKind = btn.dataset.noteKind === "note" ? "note" : "problem";
        document.querySelectorAll(".note-kind-btn").forEach((b) => {
          b.classList.toggle("is-active", b.dataset.noteKind === state.noteKind);
        });
        els.noteInput?.focus();
      });
    });
    els.btnAddNote?.addEventListener("click", addNote);
    els.btnNoteAttach?.addEventListener("click", () => els.noteFileInput?.click());
    els.noteFileInput?.addEventListener("change", (e) => {
      addPendingNoteFiles(e.target.files);
      e.target.value = "";
    });
    els.notePending?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-remove-note-file]");
      if (!btn) return;
      const idx = Number(btn.dataset.removeNoteFile);
      if (Number.isNaN(idx)) return;
      state.pendingNoteFiles.splice(idx, 1);
      renderPendingNoteFiles();
    });
    els.notesList?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-delete-note]");
      if (btn) deleteNote(btn.dataset.deleteNote);
    });
    els.noteInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        addNote();
      }
    });

    els.docDropzone?.addEventListener("click", () => els.docInput?.click());
    els.docDropzone?.addEventListener("dragover", (e) => {
      e.preventDefault();
      els.docDropzone.classList.add("is-dragover");
    });
    els.docDropzone?.addEventListener("dragleave", () => {
      els.docDropzone.classList.remove("is-dragover");
    });
    els.docDropzone?.addEventListener("drop", (e) => {
      e.preventDefault();
      els.docDropzone.classList.remove("is-dragover");
      queuePendingFiles(e.dataTransfer?.files);
    });
    els.docInput?.addEventListener("change", () => {
      queuePendingFiles(els.docInput.files);
      els.docInput.value = "";
    });
    els.docList?.addEventListener("click", async (e) => {
      const pendingBtn = e.target.closest("[data-remove-pending]");
      if (pendingBtn) {
        const idx = Number(pendingBtn.dataset.removePending);
        if (Number.isInteger(idx)) {
          state.pendingDocs.splice(idx, 1);
          renderTaskDocuments();
        }
        return;
      }
      const delBtn = e.target.closest("[data-delete-doc]");
      if (!delBtn || !state.taskId) return;
      try {
        await api(`/api/tasks/${state.taskId}/documents/${delBtn.dataset.deleteDoc}`, {
          method: "DELETE",
        });
        await loadTaskDocuments(state.taskId);
      } catch (err) {
        setFormError(err.message || "Gagal menghapus dokumen.");
      }
    });
  }

  async function boot() {
    wireEvents();
    const [projectsRes, users] = await Promise.all([
      api("/api/projects?page=1&page_size=100"),
      api("/api/team?active_only=true"),
    ]);
    state.projects = Array.isArray(projectsRes) ? projectsRes : projectsRes.items || [];
    state.users = users || [];
    fillProjects();

    if (state.mode === "new" || !state.taskId) {
      const presetProject = page.dataset.presetProjectId || "";
      const presetStatus = page.dataset.presetStatus || "todo";
      fillForm({
        id: "",
        title: "",
        description: "",
        project_id: presetProject || state.projects[0]?.id || "",
        status: presetStatus,
        category: DEFAULT_TASK_CATEGORY,
        ti_stage: "",
        priority: "medium",
        due_date: "",
        assignee_ids: [],
      });
      await loadSprintsForProject(els.fieldProject.value, "");
      enableNotes(false);
      els.fieldTitle?.focus();
      return;
    }

    try {
      const task = await api(`/api/tasks/${state.taskId}`);
      fillForm(task);
      await loadSprintsForProject(task.project_id, task.sprint_id || "");
      await loadTaskDocuments(task.id);
      enableNotes(true);
      await loadNotes(task.id);
    } catch (err) {
      setFormError(err.message || "Gagal memuat task.");
      if (els.bcCurrent) els.bcCurrent.textContent = "Task tidak ditemukan";
    }
  }

  boot().catch((err) => {
    setFormError(err.message || "Gagal memuat halaman task.");
  });
})();
