/* Kilo Model Atlas — progressive enhancement over a server-rendered Django page. */
(() => {
  "use strict";

  const root = document.documentElement;
  const form = document.getElementById("filter-form");
  const results = document.getElementById("results");
  const searchInput = form?.querySelector("[data-search]");
  const dialog = document.getElementById("model-dialog");
  const dialogBody = document.getElementById("dialog-body");
  const copyStatus = document.getElementById("copy-status");

  /* ------------------------------------------------------------- theme */

  const themeToggle = document.getElementById("theme-toggle");
  const darkQuery = window.matchMedia("(prefers-color-scheme: dark)");

  function resolvedTheme() {
    return root.dataset.theme || (darkQuery.matches ? "dark" : "light");
  }

  function syncTheme() {
    const current = resolvedTheme();
    root.dataset.themeResolved = current;
    if (themeToggle) {
      const next = current === "dark" ? "light" : "dark";
      const label = `Switch to ${next} theme`;
      themeToggle.setAttribute("aria-label", label);
      themeToggle.title = label;
    }
  }

  themeToggle?.addEventListener("click", () => {
    const next = resolvedTheme() === "dark" ? "light" : "dark";
    root.dataset.theme = next;
    try {
      localStorage.setItem("atlas-theme", next);
    } catch (error) {
      /* storage can be blocked — the toggle still works for this page */
    }
    syncTheme();
  });

  darkQuery.addEventListener?.("change", syncTheme);
  syncTheme();

  /* ------------------------------------------------------ toolbar height */

  const toolbar = document.querySelector(".toolbar");

  function syncToolbarHeight() {
    if (!toolbar) return;
    root.style.setProperty("--toolbar-h", `${Math.round(toolbar.getBoundingClientRect().height)}px`);
  }

  if (toolbar) {
    if ("ResizeObserver" in window) {
      new ResizeObserver(syncToolbarHeight).observe(toolbar);
    }
    window.addEventListener("resize", syncToolbarHeight);
    syncToolbarHeight();
  }

  /* ---------------------------------------------------- live filtering */

  let controller = null;
  let debounceTimer = null;

  function formParams() {
    const params = new URLSearchParams();
    const data = new FormData(form);
    for (const [key, value] of data.entries()) {
      const text = String(value).trim();
      if (text === "") continue;
      if (key === "min_context" && text === "0") continue;
      if (key === "sort" && text === "name") continue;
      params.append(key, text);
    }
    return params;
  }

  function urlForParams(params) {
    const query = params.toString();
    return query ? `${location.pathname}?${query}` : location.pathname;
  }

  async function updateResults() {
    if (!form || !results) return;
    clearTimeout(debounceTimer);
    const url = urlForParams(formParams());

    controller?.abort();
    const ownController = new AbortController();
    controller = ownController;

    results.classList.add("is-loading");
    results.setAttribute("aria-busy", "true");

    try {
      const response = await fetch(url, {
        headers: { "X-Atlas-Partial": "1" },
        signal: ownController.signal,
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      results.innerHTML = html;
      history.replaceState(null, "", url);
    } catch (error) {
      if (error.name === "AbortError") return;
      window.location.assign(url);
    } finally {
      if (controller === ownController) {
        results.classList.remove("is-loading");
        results.removeAttribute("aria-busy");
        syncToolbarHeight();
      }
    }
  }

  if (form) {
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      updateResults();
    });

    form.addEventListener("change", (event) => {
      if (event.target.matches('select[name], input[type="checkbox"][name]')) {
        updateResults();
      }
    });

    searchInput?.addEventListener("input", () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(updateResults, 240);
    });

    searchInput?.addEventListener("search", () => {
      clearTimeout(debounceTimer);
      updateResults();
    });
  }

  /* ------------------------------------------------ dialog & spec sheet */

  const panelCache = new Map();
  let dialogRequest = 0;

  function panelUrlForId(id) {
    const base = document.body.dataset.panelBase || "";
    const encoded = id.split("/").map(encodeURIComponent).join("/");
    return base.replace("__MODEL_ID__", encoded);
  }

  async function openModel(url, id, { updateHash = true } = {}) {
    if (!dialog || !dialogBody) return;
    if (!dialog.open) dialog.showModal();

    const requestId = ++dialogRequest;
    if (updateHash && id) {
      history.replaceState(null, "", `${location.pathname}${location.search}#model=${encodeURIComponent(id)}`);
    }

    const cached = panelCache.get(url);
    if (cached) {
      dialogBody.innerHTML = cached;
      dialogBody.scrollTop = 0;
      return;
    }

    dialogBody.innerHTML = '<p class="dialog-loading">Loading spec…</p>';
    try {
      const response = await fetch(url, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const html = await response.text();
      panelCache.set(url, html);
      if (requestId !== dialogRequest) return;
      dialogBody.innerHTML = html;
      dialogBody.scrollTop = 0;
    } catch (error) {
      if (requestId !== dialogRequest) return;
      dialogBody.innerHTML = '<p class="dialog-loading">Could not load this model spec. Close the dialog and try again.</p>';
    }
  }

  dialog?.addEventListener("close", () => {
    dialogRequest += 1;
    if (location.hash.startsWith("#model=")) {
      history.replaceState(null, "", `${location.pathname}${location.search}`);
    }
  });

  document.addEventListener("click", (event) => {
    if (event.target.closest?.("[data-close-dialog]")) {
      dialog?.close();
    }
  });

  // Backdrop light-dismiss for browsers without <dialog closedby="any">.
  if (dialog && !("closedBy" in HTMLDialogElement.prototype)) {
    const isOutside = (event, element) => {
      const rect = element.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener("pointerdown", (event) => {
      pressedOutside = isOutside(event, dialog);
    });
    dialog.addEventListener("pointerup", (event) => {
      if (pressedOutside && isOutside(event, dialog)) dialog.close();
    });
  }

  function applyParamsToForm(params) {
    if (!form) return;
    for (const element of form.elements) {
      if (!element.name) continue;
      if (element.type === "checkbox") {
        element.checked = params.get(element.name) === "1";
      } else if (element.tagName === "SELECT") {
        const wanted = params.has(element.name) ? params.get(element.name) : element.options[0]?.value ?? "";
        element.value = [...element.options].some((option) => option.value === wanted)
          ? wanted
          : element.options[0]?.value ?? "";
      } else {
        element.value = params.get(element.name) ?? "";
      }
    }
  }

  results?.addEventListener("click", (event) => {
    const filterLink = event.target.closest("a.filter-chip, a.filter-clear");
    if (filterLink && form) {
      event.preventDefault();
      const params = new URLSearchParams(new URL(filterLink.href, location.href).search);
      applyParamsToForm(params);
      updateResults();
      return;
    }

    const sortLink = event.target.closest("a[data-sort]");
    if (sortLink) {
      event.preventDefault();
      const sortSelect = form?.querySelector('select[name="sort"]');
      if (sortSelect) {
        sortSelect.value = sortLink.dataset.sort;
        updateResults();
      } else {
        location.assign(sortLink.href);
      }
      return;
    }

    const openLink = event.target.closest("[data-open-model]");
    if (openLink) {
      event.preventDefault();
      const row = openLink.closest("tr[data-model-id]");
      openModel(openLink.href, openLink.dataset.modelId || row?.dataset.modelId || "");
      return;
    }

    if (event.target.closest("a, button, input, select, label")) return;
    const row = event.target.closest("tr[data-panel-url]");
    if (row) {
      openModel(row.dataset.panelUrl, row.dataset.modelId || "");
    }
  });

  function openFromHash() {
    if (!location.hash.startsWith("#model=")) return;
    let id;
    try {
      id = decodeURIComponent(location.hash.slice("#model=".length));
    } catch (error) {
      return;
    }
    if (!id) return;
    openModel(panelUrlForId(id), id, { updateHash: false });
  }

  openFromHash();

  /* -------------------------------------------------------------- copy */

  const copyTimers = new WeakMap();
  let statusTimer = null;

  function legacyCopy(text) {
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    try {
      return document.execCommand("copy");
    } catch (error) {
      return false;
    } finally {
      field.remove();
    }
  }

  async function writeClipboard(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      /* permission denied or insecure context — try the legacy path */
    }
    return legacyCopy(text);
  }

  function showToast(text) {
    const stack = document.getElementById("toast-stack");
    if (!stack) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("role", "status");
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    const close = document.createElement("button");
    close.className = "toast-close";
    close.type = "button";
    close.setAttribute("aria-label", "Dismiss notification");
    close.textContent = "×";
    close.addEventListener("click", () => toast.remove());
    toast.append(paragraph, close);
    stack.append(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  function announce(button, ok, message) {
    if (button) {
      clearTimeout(copyTimers.get(button));
      button.removeAttribute("data-copied");
      button.removeAttribute("data-failed");
      void button.offsetWidth;
      button.setAttribute(ok ? "data-copied" : "data-failed", "");
      copyTimers.set(
        button,
        setTimeout(() => {
          button.removeAttribute("data-copied");
          button.removeAttribute("data-failed");
        }, 1800)
      );
      const popover = button.closest("[popover]");
      if (popover) {
        if (ok && typeof popover.hidePopover === "function") popover.hidePopover();
        showToast(ok ? `${message} copied` : "Copy failed — try again");
      }
    }
    if (copyStatus) {
      clearTimeout(statusTimer);
      const text = `${message}${ok ? " — copied" : " — copy failed"}`;
      copyStatus.textContent = "";
      statusTimer = setTimeout(() => {
        copyStatus.textContent = text;
      }, 30);
      setTimeout(() => {
        if (copyStatus.textContent === text) copyStatus.textContent = "";
      }, 2600);
    }
  }

  async function copyText(text, button, message = "Copied") {
    if (!text) return;
    const ok = await writeClipboard(text);
    announce(button, ok, message);
  }

  function currentModels() {
    const node = document.getElementById("models-data");
    if (!node) return [];
    try {
      return JSON.parse(node.textContent || "[]");
    } catch (error) {
      return [];
    }
  }

  function csvCell(value) {
    if (value === null || value === undefined) return "";
    const text = Array.isArray(value) ? value.join("|") : String(value);
    if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  function markdownCell(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
  }

  function money(value) {
    return value === null || value === undefined ? "—" : Number(value).toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
  }

  function buildCopy(format) {
    const models = currentModels();
    const count = models.length;

    if (format === "ids") {
      return { text: models.map((model) => model.id).join("\n"), message: `${count} model IDs` };
    }

    if (format === "json") {
      return { text: JSON.stringify(models, null, 2), message: `${count} models as JSON` };
    }

    if (format === "csv") {
      const headers = [
        "id", "name", "provider", "context_length", "max_output_tokens",
        "prompt_per_million_usd", "completion_per_million_usd", "free",
        "reasoning", "thinking_levels", "input_modalities", "output_modalities",
        "alias_target", "description",
      ];
      const lines = [headers.join(",")];
      for (const model of models) {
        lines.push(
          [
            model.id, model.name, model.provider, model.context_length,
            model.max_output_tokens, model.prompt_per_million_usd,
            model.completion_per_million_usd, model.free, model.reasoning,
            model.thinking_levels, model.input_modalities, model.output_modalities,
            model.alias_target || "", model.description,
          ].map(csvCell).join(",")
        );
      }
      return { text: lines.join("\n"), message: `${count} models as CSV` };
    }

    if (format === "markdown") {
      const lines = [
        "| Model | ID | Provider | Context | In $/1M | Out $/1M | Reasoning | Modalities |",
        "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ];
      for (const model of models) {
        const reasoning = (model.thinking_levels || []).join(", ") || (model.reasoning ? "toggle" : "—");
        lines.push(
          `| ${markdownCell(model.name)} | ${markdownCell(model.id)} | ${markdownCell(model.provider)} | ${model.context_length} | $${money(model.prompt_per_million_usd)} | $${money(model.completion_per_million_usd)} | ${markdownCell(reasoning)} | ${markdownCell((model.input_modalities || []).join(", "))} |`
        );
      }
      return { text: lines.join("\n"), message: `${count} models as Markdown` };
    }

    return { text: "", message: "Nothing to copy" };
  }

  document.addEventListener("click", (event) => {
    const copyAttr = event.target.closest?.("[data-copy]");
    if (copyAttr) {
      event.preventDefault();
      copyText(copyAttr.getAttribute("data-copy"), copyAttr, "Model ID");
      return;
    }

    const copyTarget = event.target.closest?.("[data-copy-target]");
    if (copyTarget) {
      event.preventDefault();
      const target = document.getElementById(copyTarget.getAttribute("data-copy-target"));
      if (target) copyText(target.textContent, copyTarget, "Raw JSON");
      return;
    }

    const formatButton = event.target.closest?.("[data-copy-format]");
    if (formatButton) {
      event.preventDefault();
      const { text, message } = buildCopy(formatButton.getAttribute("data-copy-format"));
      copyText(text, formatButton, message);
    }
  });

  /* ------------------------------------------------------ refresh button */

  const refreshForm = document.querySelector(".refresh-form");
  refreshForm?.addEventListener("submit", () => {
    const button = refreshForm.querySelector("[data-refresh]");
    if (button) {
      button.disabled = true;
      button.textContent = "Syncing…";
    }
  });

  /* --------------------------------------------------------------- toasts */

  document.querySelectorAll(".toast").forEach((toast) => {
    const dismiss = () => toast.remove();
    toast.querySelector("[data-dismiss]")?.addEventListener("click", dismiss);
    setTimeout(dismiss, 7000);
  });

  /* ------------------------------------------------------ keyboard focus */

  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
    if (dialog?.open) return;
    const target = event.target;
    const typing =
      target instanceof HTMLElement &&
      (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
    if (typing) return;
    if (searchInput) {
      event.preventDefault();
      searchInput.focus();
      searchInput.select();
    }
  });
})();
