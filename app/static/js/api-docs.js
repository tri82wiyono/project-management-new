(() => {
  const statusEl = document.getElementById("api-docs-copy-status");
  const promptEl = document.getElementById("cursor-prompt-text");
  const dashPromptEl = document.getElementById("cursor-dash-prompt-text");
  const navPromptEl = document.getElementById("cursor-nav-prompt-text");
  const workflowPromptEl = document.getElementById("cursor-workflow-prompt-text");

  function flash(message, ok = true) {
    if (!statusEl) return;
    statusEl.hidden = false;
    statusEl.textContent = message;
    statusEl.style.color = ok ? "#15803d" : "#b91c1c";
    window.clearTimeout(flash._t);
    flash._t = window.setTimeout(() => {
      statusEl.hidden = true;
    }, 2500);
  }

  async function copyText(text) {
    if (!text) throw new Error("Kosong");
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }

  async function copySpecFromButton(btn, label) {
    const url = btn?.getAttribute("data-spec-url");
    if (!url) throw new Error("URL spek tidak ada");
    const res = await fetch(url, { credentials: "same-origin" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await copyText(await res.text());
    flash(`${label} disalin. Tempel ke Cursor.`);
  }

  document.getElementById("btn-copy-spec")?.addEventListener("click", async (event) => {
    try {
      await copySpecFromButton(event.currentTarget, "Spek Auth");
    } catch (err) {
      flash(err.message || "Gagal menyalin spek auth", false);
    }
  });

  document.getElementById("btn-copy-dash-spec")?.addEventListener("click", async (event) => {
    try {
      await copySpecFromButton(event.currentTarget, "Spek Dashboard");
    } catch (err) {
      flash(err.message || "Gagal menyalin spek dashboard", false);
    }
  });

  document.getElementById("btn-copy-nav-spec")?.addEventListener("click", async (event) => {
    try {
      await copySpecFromButton(event.currentTarget, "Spek Nav");
    } catch (err) {
      flash(err.message || "Gagal menyalin spek nav", false);
    }
  });

  document.getElementById("btn-copy-prompt")?.addEventListener("click", async () => {
    try {
      await copyText((promptEl?.textContent || "").trim());
      flash("Prompt Auth disalin.");
    } catch (err) {
      flash(err.message || "Gagal menyalin prompt", false);
    }
  });

  document.getElementById("btn-copy-dash-prompt")?.addEventListener("click", async () => {
    try {
      await copyText((dashPromptEl?.textContent || "").trim());
      flash("Prompt Dashboard disalin.");
    } catch (err) {
      flash(err.message || "Gagal menyalin prompt dashboard", false);
    }
  });

  document.getElementById("btn-copy-nav-prompt")?.addEventListener("click", async () => {
    try {
      await copyText((navPromptEl?.textContent || "").trim());
      flash("Prompt Nav disalin.");
    } catch (err) {
      flash(err.message || "Gagal menyalin prompt nav", false);
    }
  });

  document.getElementById("btn-copy-workflow-spec")?.addEventListener("click", async (event) => {
    try {
      await copySpecFromButton(event.currentTarget, "Spek Workflow");
    } catch (err) {
      flash(err.message || "Gagal menyalin spek workflow", false);
    }
  });

  document.getElementById("btn-copy-workflow-prompt")?.addEventListener("click", async () => {
    try {
      await copyText((workflowPromptEl?.textContent || "").trim());
      flash("Prompt Workflow disalin.");
    } catch (err) {
      flash(err.message || "Gagal menyalin prompt workflow", false);
    }
  });
})();
