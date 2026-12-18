// @ts-check

export const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh", "max"];
export const LEVEL_ORDER = ["instant", "thinking", "none", ...EFFORT_ORDER, "basic", "no-reasoning"];

export const LEVEL_LABELS = {
  instant: "Instant",
  thinking: "Thinking",
  none: "None / off",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  basic: "Basic reasoning",
  "no-reasoning": "No reasoning",
};

export const CAPABILITY_LABELS = {
  free: "Free",
  reasoning: "Reasoning",
  vision: "Vision",
  pdf: "PDF input",
  audio_input: "Audio input",
  video_input: "Video input",
  image_output: "Image output",
  audio_output: "Audio output",
  video_output: "Video output",
  tools: "Tool calling",
  structured: "Structured output",
};

export const SIGNAL_CAPABILITIES = ["vision", "tools", "pdf", "image_output", "audio_input", "structured"];

export const MODALITY_LABELS = {
  text: "Text",
  image: "Image",
  pdf: "PDF",
  file: "File",
  audio: "Audio",
  video: "Video",
};

const PRICE_LABELS = {
  input: ["Input", "prompt", "per 1M tokens"],
  output: ["Output", "completion", "per 1M tokens"],
  cache_read: ["Cache read", "input_cache_read", "per 1M tokens"],
  cache_write: ["Cache write", "input_cache_write", "per 1M tokens"],
  reasoning: ["Internal reasoning", "internal_reasoning", "per 1M tokens"],
  image: ["Image", "image", "per image"],
  web_search: ["Web search", "web_search", "per search"],
  request: ["Request", "request", "per request"],
};

/** @type {Record<string, string>} */
const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escape untrusted API text before placing it into an HTML template. */
export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

export function formatLevel(value) {
  if (!value) {
    return "Unknown";
  }
  return LEVEL_LABELS[value] || String(value).replace(/[_-]+/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());
}

export function modalityLabel(value) {
  return MODALITY_LABELS[value] || formatLevel(value);
}

export function effortMeter(thinking) {
  const levels = thinking.effort_levels || [];
  const enabled = levels.filter((level) => level !== "none");
  if (!enabled.length) {
    return 0;
  }
  const strongest = enabled[enabled.length - 1];
  const index = EFFORT_ORDER.indexOf(strongest);
  return index < 0 ? 1 : index + 1;
}

/** A compact, truthful summary of the gateway's thinking metadata. */
export function thinkingSummary(thinking) {
  const effort = thinking.effort_levels || [];
  const enabled = effort.filter((level) => level !== "none");
  const modes = thinking.modes || [];
  const canTurnOff = (thinking.levels || []).includes("none");

  if (thinking.kind === "levels") {
    let label = "Reasoning ready";
    if (enabled.length === 1) {
      label = formatLevel(enabled[0]);
    } else if (enabled.length > 1) {
      label = `${enabled.length} effort levels`;
    } else if (canTurnOff) {
      label = "Optional reasoning";
    }
    return {
      kind: "levels",
      chart: "meter",
      filled: effortMeter(thinking),
      label,
      title: enabled.length
        ? `Published thinking levels: ${enabled.map(formatLevel).join(", ")}${canTurnOff ? ". Includes an off option." : ""}`
        : "Reasoning is supported, but no named effort levels are published.",
    };
  }
  if (thinking.kind === "modes") {
    return {
      kind: "modes",
      chart: "pips",
      filled: modes.length,
      label: modes.length ? modes.map(formatLevel).join(" · ") : "Reasoning",
      title: modes.length ? `Published modes: ${modes.map(formatLevel).join(", ")}` : "Reasoning modes are published as variants.",
    };
  }
  if (thinking.kind === "basic") {
    return {
      kind: "basic",
      chart: "pips",
      filled: 1,
      label: "Reasoning ready",
      title: "Supports reasoning parameters without named effort levels.",
    };
  }
  return {
    kind: "none",
    chart: "none",
    filled: 0,
    label: "No reasoning",
    title: "No reasoning parameters or thinking variants are published.",
  };
}

export function thinkingKeysForModel(model) {
  const keys = new Set(model.thinking.levels || []);
  if (model.thinking.kind === "basic") {
    keys.add("basic");
  }
  if (model.thinking.kind === "none") {
    keys.add("no-reasoning");
  }
  return keys;
}

export function formatTokens(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) {
    return "—";
  }
  if (number >= 1_000_000_000) {
    return `${trimFixed(number / 1_000_000_000, 2)}B`;
  }
  if (number >= 1_000_000) {
    const scaled = number / 1_000_000;
    const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
    return `${trimFixed(scaled, digits)}M`;
  }
  if (number >= 1_000) {
    return `${trimFixed(number / 1_000, 1)}K`;
  }
  return String(Math.round(number));
}

function trimFixed(value, digits) {
  return value.toFixed(digits).replace(/\.?0+$/, "");
}

export function formatExact(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) {
    return "—";
  }
  return new Intl.NumberFormat("en-US").format(number);
}

export function formatUsd(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) {
    return "—";
  }
  const number = Number(value);
  if (number === 0) {
    return "$0";
  }
  if (number < 0) {
    return "—";
  }
  if (number >= 1) {
    return `$${number.toFixed(2)}`;
  }
  if (number >= 0.01) {
    return `$${trimFixed(number, 4)}`;
  }
  return `$${trimFixed(number, 6)}`;
}

export function formatRawPrice(value) {
  if (value === null || value === undefined) {
    return "";
  }
  return String(value);
}

export function priceCell(model, field) {
  const pricing = model.pricing || {};
  if ((field === "input" || field === "output") && pricing.variable) {
    return { text: "Variable", className: "price-variable" };
  }
  const value = pricing[field];
  if (value === null || value === undefined) {
    return { text: "—", className: "price-unset" };
  }
  return { text: formatUsd(value), className: value === 0 ? "price-free" : "" };
}

export function formatUtcStamp(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "not yet loaded";
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "UTC",
  }).formatToParts(date);
  const take = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${take("month")} ${take("day")}, ${take("year")} · ${take("hour")}:${take("minute")} UTC`;
}

export function formatLocalStamp(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "Not available";
  }
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function formatRelative(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const seconds = Math.max(0, Math.round((Date.now() - date.getTime()) / 1000));
  if (seconds < 45) {
    return "just now";
  }
  if (seconds < 3600) {
    return `${Math.round(seconds / 60)} min ago`;
  }
  if (seconds < 86400) {
    return `${Math.round(seconds / 3600)} hr ago`;
  }
  return `${Math.round(seconds / 86400)} days ago`;
}

export function formatReleaseDate(epochSeconds) {
  const date = new Date(Number(epochSeconds) * 1000);
  if (!epochSeconds || Number.isNaN(date.getTime())) {
    return "—";
  }
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

export function formatDateOnly(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) {
    return value || "—";
  }
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) {
    return value;
  }
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(date);
}

export function priceFields() {
  return Object.entries(PRICE_LABELS).map(([field, [label, source, unit]]) => ({ field, label, source, unit }));
}

export function providerVariant(slug) {
  let hash = 0;
  for (let index = 0; index < slug.length; index += 1) {
    hash = (hash * 31 + slug.charCodeAt(index)) % 997;
  }
  return hash % 5;
}

export function providerTile(model, size = "") {
  const label = model.provider_label || model.provider_slug || "Other";
  const words = label.split(/[\s.]+/).filter(Boolean);
  let initials = "";
  if (words.length >= 2) {
    initials = `${words[0][0]}${words[1][0]}`;
  } else {
    initials = label.length > 1 ? `${label[0]}${label[label.length - 1]}` : label.slice(0, 2);
  }
  return `<span class="provider-tile${size ? ` ${size}` : ""}" data-variant="${providerVariant(model.provider_slug)}" aria-hidden="true">${esc(initials.toUpperCase())}</span>`;
}

export function modalityIcon(modality) {
  if (modality === "image") {
    return "i-image";
  }
  if (modality === "audio") {
    return "i-audio-lines";
  }
  if (modality === "video") {
    return "i-video";
  }
  return "i-file-text";
}

export function icon(name, className = "icon") {
  return `<svg class="${className}" aria-hidden="true"><use href="#${esc(name)}"></use></svg>`;
}

export function isEditableTarget(target) {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}

export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function uniqueId(prefix) {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === "function") {
    return `${prefix}-${globalThis.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

export function debounce(fn, wait) {
  let timer = 0;
  function debounced(...args) {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), wait);
  }
  debounced.cancel = () => window.clearTimeout(timer);
  return debounced;
}

/** Clipboard with a local-file/older-browser fallback. */
export async function copyToClipboard(text) {
  const previousFocus = document.activeElement;
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Permission can be denied in embedded views; try the selection fallback.
    }
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    textarea.remove();
    if (previousFocus instanceof HTMLElement) {
      previousFocus.focus({ preventScroll: true });
    }
    return ok;
  } catch {
    return false;
  }
}

export function downloadText(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => window.URL.revokeObjectURL(url), 1200);
}

export function isoDateForFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
