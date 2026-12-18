// @ts-check

import {
  CAPABILITY_LABELS,
  esc,
  formatDateOnly,
  formatExact,
  formatLevel,
  formatReleaseDate,
  formatTokens,
  formatUsd,
  icon,
  modalityIcon,
  modalityLabel,
  priceCell,
  priceFields,
  providerTile,
  thinkingSummary,
} from "./utils.js";
import { MAX_NOTE, describeFilters } from "./catalog.js";
import { modelBadges, thinkingVisual } from "./render-results.js";

/** @typedef {import('./types.js').AppState} AppState */
/** @typedef {import('./types.js').Model} Model */

/** @param {string} id */
function byId(id) {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error(`Missing required dashboard element #${id}`);
  }
  return node;
}

/** @param {string} id @returns {Model | undefined} */
function findModel(state, id) {
  return state.catalog.models.find((model) => model.id === id);
}

/** @param {Model} model @param {boolean} [large] */
export function thinkingDetail(model, large = true) {
  const thinking = model.thinking;
  const summary = thinkingSummary(thinking);
  const enabled = (thinking.effort_levels || []).filter((level) => level !== "none");
  const peak = enabled.length ? enabled[enabled.length - 1] : null;
  let description = "";
  /** @type {string[]} */
  let chips = [];

  if (thinking.kind === "levels") {
    description = enabled.length
      ? `The gateway publishes ${enabled.length} named effort ${enabled.length === 1 ? "level" : "levels"}${(thinking.levels || []).includes("none") ? ", plus an off option" : ""}. Use the exact level names when configuring a request.`
      : "Reasoning is supported, but the gateway does not publish named effort levels for this model.";
    chips = thinking.levels || [];
  } else if (thinking.kind === "modes") {
    description = "This model exposes named operating modes rather than numeric effort levels.";
    chips = thinking.modes || [];
  } else if (thinking.kind === "basic") {
    description = "The gateway lists reasoning parameters for this model, but does not publish named thinking levels.";
    chips = ["basic"];
  } else {
    description = "The gateway does not publish reasoning parameters or thinking variants for this model.";
    chips = [];
  }

  const chipHtml = chips.map((key) => {
    const label = key === "basic" ? "Reasoning supported" : formatLevel(key);
    let tone = "is-on";
    if (key === "none" || key === "basic") {
      tone = key === "basic" ? "is-on" : "";
    } else if (key === peak) {
      tone = "is-peak";
    }
    return `<span class="mode-chip${tone ? ` ${tone}` : ""}">${esc(label)}</span>`;
  }).join("");

  return `<div class="thinking-dossier">
      ${summary.kind === "none" ? "" : thinkingVisual(thinking, large)}
      <div class="thinking-dossier-copy">
        <strong>${esc(summary.label)}</strong>
        <span>${esc(description)}</span>
      </div>
    </div>${chipHtml ? `<div class="chip-line">${chipHtml}</div>` : ""}`;
}

/** @param {Model} model */
function pricingTable(model) {
  const rows = priceFields().map(({ field, label, source, unit }) => {
    const pricing = model.pricing;
    const value = pricing[/** @type {keyof typeof pricing} */ (field)];
    let cell = "Not published";
    let cls = "price-unset";
    if ((field === "input" || field === "output") && pricing.variable) {
      cell = "Variable";
    } else if (typeof value === "number") {
      cell = formatUsd(value);
      cls = value === 0 ? "price-free" : "";
    }
    return `<tr>
      <th scope="row">${esc(label)}<small>${esc(unit)}</small></th>
      <td class="${cls}">${esc(cell)}</td>
    </tr>`;
  }).join("");
  return `<table class="price-table"><tbody>${rows}</tbody></table>`;
}

/** @param {string[]} items @param {string} [emptyText] @param {boolean} [accent] */
function chipLine(items, emptyText = "Not published by the gateway.", accent = false) {
  if (!items.length) {
    return `<p class="dossier-note">${esc(emptyText)}</p>`;
  }
  return `<div class="chip-line">${items.map((item) => `<span class="param-chip${accent ? " is-accent" : ""}">${esc(item)}</span>`).join("")}</div>`;
}

/** @param {string[]} modalities */
function modalityLine(modalities) {
  if (!modalities.length) {
    return "Not published";
  }
  return modalities.map((item) => `<span class="signal-chip">${icon(modalityIcon(item), "icon")}${esc(modalityLabel(item))}</span>`).join(" ");
}

/** @param {Model} model */
function safeHuggingFaceUrl(model) {
  const id = model.hugging_face_id;
  if (!id || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id)) {
    return null;
  }
  return `https://huggingface.co/${encodeURIComponent(id.split("/")[0])}/${encodeURIComponent(id.split("/")[1])}`;
}

/** Build the full dossier markup for a single model. @param {AppState} state @param {Model} model */
export function modelDossierHtml(state, model) {
  const watched = state.prefs.watchlist.includes(model.id);
  const compared = state.prefs.compare.includes(model.id);
  const note = state.prefs.notes[model.id] || "";
  const input = priceCell(model, "input");
  const output = priceCell(model, "output");
  const hfUrl = safeHuggingFaceUrl(model);
  const accentParams = new Set(["reasoning", "reasoning_effort", "include_reasoning", "tools", "tool_choice", "structured_outputs", "response_format"]);
  const paramsHtml = model.supported_parameters.length
    ? `<div class="chip-line">${model.supported_parameters.map((param) => `<span class="param-chip${accentParams.has(param) ? " is-accent" : ""}">${esc(param)}</span>`).join("")}</div>`
    : '<p class="dossier-note">No supported parameters were published for this model.</p>';
  const providersHtml = model.inference_providers.length
    ? `<div class="chip-line">${model.inference_providers.map((provider) => `<span class="param-chip">${esc(provider)}</span>`).join("")}</div>`
    : '<p class="dossier-note">The gateway has not listed inference providers for this model.</p>';
  const routingHtml = model.routing_models.length
    ? `<section class="dossier-section">
        <h3 class="dossier-section-title">Routed models <span>${model.routing_models.length} candidates</span></h3>
        ${chipLine(model.routing_models, "", true)}
      </section>`
    : "";
  const modalityHtml = model.input_modalities.length || model.output_modalities.length
    ? `<div class="chip-line" aria-label="Input modalities">${modalityLine(model.input_modalities)}</div>
       <div class="chip-line" aria-label="Output modalities">${modalityLine(model.output_modalities)}</div>`
    : '<p class="dossier-note">Modalities were not published for this model.</p>';
  const capabilitiesHtml = model.capabilities.length
    ? `<div class="chip-line">${model.capabilities.map((key) => `<span class="mode-chip${key === "free" || key === "reasoning" ? " is-peak" : " is-on"}">${esc(CAPABILITY_LABELS[key] || key)}</span>`).join("")}</div>`
    : '<p class="dossier-note">No capability flags were published for this model.</p>';

  const metaRows = [
    ["Provider", model.provider_label],
    ["Released", formatReleaseDate(model.created)],
    ["Retires on", model.retires_on ? formatDateOnly(model.retires_on) : "Not scheduled"],
    ["Expiration", model.expiration_date ? formatDateOnly(model.expiration_date) : "Not scheduled"],
    ["Alias target", model.alias_target || "Not an alias"],
    ["SDK provider", model.ai_sdk_provider || "Not specified"],
    ["Tokenizer", model.tokenizer || "Not specified"],
    ["Moderation", model.is_moderated ? "Moderated" : "Not moderated"],
    ["Prompt training", model.may_train_on_prompts ? "May train on prompts" : "Does not train on prompts"],
  ];
  if (hfUrl) {
    metaRows.push(["Model card", `<a href="${esc(hfUrl)}" target="_blank" rel="noopener noreferrer">Hugging Face ${icon("i-external-link", "icon icon-tiny")}</a>`]);
  }
  const metaHtml = metaRows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${label === "Model card" ? value : esc(value)}</dd></div>`).join("");

  return `<div class="dossier">
    <div class="dossier-top">
      ${providerTile(model, "provider-tile-lg")}
      <div class="dossier-top-copy">
        <p class="dossier-provider">${esc(model.provider_label)}</p>
        <h2 id="model-dialog-title">${esc(model.name)}</h2>
        <div class="dossier-badges">${modelBadges(model)}${model.is_moderated ? '<span class="badge">Moderated</span>' : ""}</div>
        <div class="dossier-id">
          <code>${esc(model.id)}</code>
          <button class="copy-id-labelled" type="button" data-action="copy-id" data-id="${esc(model.id)}">${icon("i-copy")}<span>Copy ID</span></button>
        </div>
      </div>
    </div>
    <p class="dossier-desc">${esc(model.description || "The gateway does not provide a description for this model.")}</p>
    <div class="dossier-actions">
      <button class="btn btn-secondary btn-sm" type="button" data-action="toggle-watch" data-id="${esc(model.id)}" aria-pressed="${watched}">${icon("i-star")}<span>${watched ? "On your watchlist" : "Add to watchlist"}</span></button>
      <button class="btn btn-secondary btn-sm" type="button" data-action="toggle-compare" data-id="${esc(model.id)}" aria-pressed="${compared}">${icon("i-columns-3")}<span>${compared ? "In comparison" : "Add to compare"}</span></button>
      <button class="btn btn-secondary btn-sm" type="button" data-action="copy-model-json" data-id="${esc(model.id)}">${icon("i-braces")}<span>Copy JSON</span></button>
    </div>
    <dl class="dossier-metrics">
      <div class="dossier-metric"><dt>Context window</dt><dd>${formatTokens(model.context_length)}<small>${model.context_length ? `${formatExact(model.context_length)} tokens` : "not published"}</small></dd></div>
      <div class="dossier-metric"><dt>Max output</dt><dd>${formatTokens(model.max_output)}<small>${model.max_output ? `${formatExact(model.max_output)} tokens` : "not published"}</small></dd></div>
      <div class="dossier-metric"><dt>Input price</dt><dd>${esc(input.text)}<small>${input.text === "Variable" ? "see gateway pricing" : "per 1M tokens"}</small></dd></div>
      <div class="dossier-metric"><dt>Output price</dt><dd>${esc(output.text)}<small>${output.text === "Variable" ? "see gateway pricing" : "per 1M tokens"}</small></dd></div>
    </dl>
    <section class="dossier-section" aria-labelledby="thinking-heading">
      <h3 class="dossier-section-title" id="thinking-heading">Thinking level <span>from gateway metadata</span></h3>
      ${thinkingDetail(model)}
    </section>
    <section class="dossier-section" aria-labelledby="pricing-heading">
      <h3 class="dossier-section-title" id="pricing-heading">Pricing <span>USD · token prices per 1M</span></h3>
      ${pricingTable(model)}
      <p class="dossier-note">Token prices are per 1,000,000 tokens unless marked per use. Image, search and request charges are listed as published by the gateway. Variable pricing means no fixed amount is published.</p>
    </section>
    <section class="dossier-section" aria-labelledby="capabilities-heading">
      <h3 class="dossier-section-title" id="capabilities-heading">Capabilities &amp; modalities <span>what this model accepts and returns</span></h3>
      ${capabilitiesHtml}
      <p class="dossier-note">Modalities in → out</p>
      <div class="dossier-modalities">${modalityHtml}</div>
    </section>
    <section class="dossier-section" aria-labelledby="providers-heading">
      <h3 class="dossier-section-title" id="providers-heading">Inference providers <span>${model.inference_providers.length ? `${model.inference_providers.length} listed` : "none listed"}</span></h3>
      ${providersHtml}
    </section>
    ${routingHtml}
    <section class="dossier-section" aria-labelledby="parameters-heading">
      <h3 class="dossier-section-title" id="parameters-heading">Supported parameters <span>${model.supported_parameters.length} listed</span></h3>
      ${paramsHtml}
    </section>
    <section class="dossier-section" aria-labelledby="details-heading">
      <h3 class="dossier-section-title" id="details-heading">Gateway record <span>last published by Kilo</span></h3>
      <dl class="dossier-meta">${metaHtml}</dl>
    </section>
    <div class="note-box">
      <div class="note-box-head">
        <label for="note-input">Your notes</label>
        <span id="note-counter">${note.length} / ${MAX_NOTE}</span>
      </div>
      <textarea id="note-input" maxlength="${MAX_NOTE}" placeholder="Why does this model matter to you? e.g. Best for long-document summaries. Check latency before shipping." aria-describedby="note-status">${esc(note)}</textarea>
      <div class="note-foot">
        <div class="inline-status-actions note-feedback">
          <p id="note-status" class="note-status" role="status" aria-live="polite">${note ? "Saved in this browser." : "Stored locally in this browser."}</p>
          <button class="text-button" id="note-undo" type="button" data-action="note-undo" hidden>Undo</button>
        </div>
        <button class="btn btn-primary btn-sm" id="save-note-button" type="button" data-action="save-note">${icon("i-check")}<span>Save note</span></button>
      </div>
    </div>
  </div>`;
}

/** @param {AppState} state */
export function renderModelDialog(state) {
  const model = state.activeModelId ? findModel(state, state.activeModelId) : undefined;
  if (!model) {
    return;
  }
  const body = byId("model-dialog-body");
  body.innerHTML = modelDossierHtml(state, model);
  byId("model-dialog-kicker").textContent = `${model.provider_label} / ${model.id}`;
  body.scrollTop = 0;
}

/** @param {AppState} state */
export function renderCompareTray(state) {
  const tray = byId("compare-tray");
  const models = state.prefs.compare.map((id) => findModel(state, id)).filter((model) => Boolean(model));
  tray.hidden = models.length === 0;
  document.body.classList.toggle("has-compare-tray", models.length > 0);
  if (!models.length) {
    return;
  }
  const modelHtml = models.map((model) => `<span class="tray-chip">${providerTile(model)}<span class="tray-chip-name">${esc(model.name)}</span><button type="button" data-action="toggle-compare" data-id="${esc(model.id)}" aria-label="Remove ${esc(model.name)} from comparison">${icon("i-x")}</button></span>`).join("");
  byId("compare-tray-models").innerHTML = modelHtml;
  byId("compare-tray-count").textContent = String(models.length);
  const open = tray.querySelector('[data-action="open-compare"]');
  open?.setAttribute("aria-label", `Compare ${models.length} selected ${models.length === 1 ? "model" : "models"}`);
}

/** @param {Model} model @param {string} field */
function comparePriceCell(model, field) {
  const price = priceCell(model, field);
  return { text: price.text, value: price.className === "price-variable" ? null : model.pricing[/** @type {"input" | "output"} */ (field)] };
}

/** @param {(number | null)[]} values @param {"low" | "high"} mode */
function bestOf(values, mode) {
  const valid = values.filter((value) => typeof value === "number" && Number.isFinite(value));
  if (valid.length < 2) {
    return null;
  }
  return mode === "low" ? Math.min(...valid) : Math.max(...valid);
}

/** @param {string} text @param {number | null} value @param {number | null} best @param {string} bestLabel */
function numericCell(text, value, best, bestLabel) {
  const isBest = value !== null && best !== null && value === best;
  return `<span class="compare-value">${esc(text)}</span>${isBest ? `<span class="compare-best">${esc(bestLabel)}</span>` : ""}`;
}

/** @param {AppState} state */
export function renderCompareDialog(state) {
  const body = byId("compare-dialog-body");
  const models = state.prefs.compare.map((id) => findModel(state, id)).filter((model) => Boolean(model));
  const footerClear = document.querySelector('#compare-dialog [data-action="clear-compare"]');
  if (footerClear instanceof HTMLButtonElement) {
    footerClear.disabled = models.length === 0;
  }
  if (models.length < 2) {
    const nothing = models.length === 0;
    body.innerHTML = `<div class="compare-empty">
      <div class="compare-empty-inner">
        <div class="empty-mark">${icon("i-columns-3")}</div>
        <h3>${nothing ? "Nothing to compare yet." : "A comparison needs a second opinion."}</h3>
        <p>${nothing ? "Add up to four models from the catalog and compare their pricing, context windows and capabilities side by side." : "Pick at least two models to see them side by side. You can add up to four."}</p>
        <button class="btn btn-primary btn-sm" type="button" data-action="close-dialog" data-dialog="compare-dialog">${icon("i-database")}<span>Pick from the catalog</span></button>
      </div>
    </div>`;
    return;
  }

  const headerCells = models.map((model) => `<th scope="col">
    <div class="compare-head-cell">
      <div class="compare-head-top">
        ${providerTile(model)}
        <div class="compare-head-actions">
          <button class="icon-button icon-button-xs" type="button" data-action="copy-id" data-id="${esc(model.id)}" aria-label="Copy model ID ${esc(model.id)}" title="Copy ID">${icon("i-copy")}</button>
          <button class="icon-button icon-button-xs" type="button" data-action="toggle-compare" data-id="${esc(model.id)}" aria-label="Remove ${esc(model.name)} from comparison" title="Remove">${icon("i-x")}</button>
        </div>
      </div>
      <p class="compare-provider">${esc(model.provider_label)}</p>
      <button class="compare-head-name" type="button" data-action="open-model-from-compare" data-id="${esc(model.id)}">${esc(model.name)}</button>
      <code class="compare-id">${esc(model.id)}</code>
    </div>
  </th>`).join("");

  const inputs = models.map((model) => comparePriceCell(model, "input"));
  const outputs = models.map((model) => comparePriceCell(model, "output"));
  const caches = models.map((model) => ({ value: model.pricing.cache_read, text: priceCell(model, "cache_read").text }));
  const best = {
    input: bestOf(inputs.map((item) => item.value), "low"),
    output: bestOf(outputs.map((item) => item.value), "low"),
    cache: bestOf(caches.map((item) => item.value), "low"),
    context: bestOf(models.map((model) => model.context_length), "high"),
    maxOutput: bestOf(models.map((model) => model.max_output), "high"),
    providers: bestOf(models.map((model) => model.inference_providers.length), "high"),
  };
  const row = (label, cells) => `<tr><th scope="row">${esc(label)}</th>${Array.isArray(cells) ? cells.join("") : cells}</tr>`;
  const textCells = (values) => values.map((value) => `<td>${value}</td>`).join("");
  const yesNo = (boolean) => `<span class="compare-text">${boolean ? "Yes" : "No"}</span>`;
  const labelCell = (model) => `<span class="compare-value">${esc(thinkingSummary(model.thinking).label)}</span>`;
  const modality = (model, direction) => {
    const values = direction === "input" ? model.input_modalities : model.output_modalities;
    return values.length ? values.map(modalityLabel).join(" · ") : "—";
  };

  const rows = [
    row("Input / 1M tokens", inputs.map((item, index) => `<td>${numericCell(item.text, item.value, best.input, "Lowest")}</td>`)),
    row("Output / 1M tokens", outputs.map((item, index) => `<td>${numericCell(item.text, item.value, best.output, "Lowest")}</td>`)),
    row("Cache read / 1M", caches.map((item) => `<td>${numericCell(item.text, item.value, best.cache, "Lowest")}</td>`)),
    row("Context window", models.map((model) => `<td>${numericCell(formatTokens(model.context_length), model.context_length, best.context, "Widest")}</td>`)),
    row("Max output", models.map((model) => `<td>${numericCell(formatTokens(model.max_output), model.max_output, best.maxOutput, "Longest")}</td>`)),
    row("Thinking", textCells(models.map(labelCell))),
    row("Input modalities", textCells(models.map((model) => `<span class="compare-text">${esc(modality(model, "input"))}</span>`))),
    row("Output modalities", textCells(models.map((model) => `<span class="compare-text">${esc(modality(model, "output"))}</span>`))),
    row("Tool calling", textCells(models.map((model) => yesNo(model.capabilities.includes("tools"))))),
    row("Structured output", textCells(models.map((model) => yesNo(model.capabilities.includes("structured"))))),
    row("Free to use", textCells(models.map((model) => yesNo(model.is_free)))),
    row("Inference providers", models.map((model) => `<td>${numericCell(`${model.inference_providers.length} listed`, model.inference_providers.length, best.providers, "Most")}</td>`)),
    row("Released", textCells(models.map((model) => `<span class="compare-value">${esc(formatReleaseDate(model.created))}</span>`))),
  ];

  body.innerHTML = `<div class="compare-scroll">
    <table class="compare-table" aria-label="Model comparison">
      <thead><tr><th scope="col"><span class="mono-label">Attribute</span></th>${headerCells}</tr></thead>
      <tbody>${rows.join("")}</tbody>
    </table>
  </div>`;
}

/** @param {AppState} state */
export function renderViewsNotice(state) {
  const status = byId("views-inline-status");
  const notice = state.viewsNotice;
  status.hidden = !notice;
  status.classList.toggle("is-error", Boolean(notice && notice.tone === "error"));
  if (!notice) {
    status.innerHTML = "";
    return;
  }
  status.innerHTML = `<span>${esc(notice.message)}</span>
    <div class="inline-status-actions">
      ${notice.undo ? '<button class="btn btn-ghost btn-sm" type="button" data-action="views-notice-undo">Undo</button>' : ""}
      <button class="icon-button icon-button-xs" type="button" data-action="dismiss-views-notice" aria-label="Dismiss message">${icon("i-x")}</button>
    </div>`;
}

/** @param {AppState} state */
export function renderViewsDialog(state) {
  renderViewsNotice(state);
  const body = byId("views-dialog-body");
  if (!state.prefs.savedViews.length) {
    const canSave = Boolean(state.filters.query || state.filters.providers.length || state.filters.thinking.length || state.filters.capabilities.length || state.filters.minContext || state.filters.maxInput !== null || state.filters.maxOutput !== null || state.filters.scope === "watchlist");
    body.innerHTML = `<div class="views-empty">
      <div class="empty-mark">${icon("i-bookmark")}</div>
      <h3>No saved views yet.</h3>
      <p>Dial in a search or filter combination you want to come back to, then choose <strong>Save view</strong>. Your shortlists stay in this browser.</p>
      <button class="btn btn-primary btn-sm" type="button" data-action="open-save-view" data-from="views"${canSave ? "" : " disabled"}>${icon("i-plus")}<span>Save current filters</span></button>
      ${canSave ? "" : '<p class="field-hint">Add a search or filter first, then save it as a view.</p>'}
    </div>
    <div class="views-tip">${icon("i-info")}<span>Try something like “vision models under $1 input” or a watchlist scope. Saved views are local to this browser.</span></div>`;
    return;
  }
  const list = state.prefs.savedViews.map((view) => {
    if (state.renamingViewId === view.id) {
      return `<li class="view-item" data-view-id="${esc(view.id)}">
        <form class="view-rename-form" data-form="rename-view" data-id="${esc(view.id)}" novalidate>
          <div class="view-rename-row">
            <label class="visually-hidden" for="rename-view-input-${esc(view.id)}">Rename view</label>
            <input id="rename-view-input-${esc(view.id)}" type="text" maxlength="40" autocomplete="off" value="${esc(view.name)}" aria-invalid="false">
            <button class="btn btn-primary btn-sm" type="submit">Save</button>
            <button class="btn btn-secondary btn-sm" type="button" data-action="cancel-rename-view">Cancel</button>
          </div>
          <p class="field-error" id="rename-view-error-${esc(view.id)}" role="alert" hidden></p>
        </form>
      </li>`;
    }
    const applied = state.activeViewId === view.id;
    return `<li class="view-item" data-view-id="${esc(view.id)}">
      <div class="view-item-main">
        <div class="view-item-copy">
          <div class="view-name-line">
            <h3 class="view-name">${esc(view.name)}</h3>
            ${applied ? '<span class="badge badge-accent">Applied</span>' : ""}
          </div>
          <p class="view-summary">${esc(describeFilters(view.filters, state.catalog))}</p>
        </div>
        <div class="view-item-actions">
          <button class="btn btn-secondary btn-sm" type="button" data-action="apply-view" data-id="${esc(view.id)}">Apply</button>
          <button class="view-action" type="button" data-action="start-rename-view" data-id="${esc(view.id)}" aria-label="Rename view ${esc(view.name)}" title="Rename">${icon("i-pencil")}</button>
          <button class="view-action is-danger" type="button" data-action="request-delete-view" data-id="${esc(view.id)}" aria-label="Delete view ${esc(view.name)}" title="Delete">${icon("i-trash-2")}</button>
        </div>
      </div>
    </li>`;
  }).join("");
  body.innerHTML = `<ul class="views-list" aria-label="Saved views">${list}</ul>
    <div class="views-tip">${icon("i-info")}<span>Applying a view replaces your current search, filters, sort and layout. Your watchlist, notes and comparison are kept.</span></div>`;
}
