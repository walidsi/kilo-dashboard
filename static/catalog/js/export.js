// @ts-check

/** @typedef {import('./types.js').Catalog} Catalog */
/** @typedef {import('./types.js').Model} Model */

export const CSV_COLUMNS = [
  "id",
  "name",
  "provider",
  "provider_slug",
  "input_usd_per_million_tokens",
  "output_usd_per_million_tokens",
  "cache_read_usd_per_million_tokens",
  "cache_write_usd_per_million_tokens",
  "internal_reasoning_usd_per_million_tokens",
  "image_usd_per_image",
  "web_search_usd_per_search",
  "request_usd_per_request",
  "variable_pricing",
  "thinking_kind",
  "thinking_levels",
  "input_modalities",
  "output_modalities",
  "capabilities",
  "supported_parameters",
  "inference_providers",
  "context_length_tokens",
  "max_output_tokens",
  "is_free",
  "is_new",
  "is_alias",
  "alias_target",
  "is_routed",
  "routing_models",
  "is_moderated",
  "may_train_on_prompts",
  "created_iso",
  "retires_on",
  "expiration_date",
  "description",
  "catalog_source_url",
];

/** @param {Model} model */
export function publicModel(model) {
  const { _search, ...rest } = model;
  return rest;
}

/** @param {unknown} value @returns {string | number} */
function csvCell(value) {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (Array.isArray(value)) {
    return csvCell(value.join(" | "));
  }
  let text = String(value);
  // Spreadsheet apps execute strings beginning with these characters as formulas.
  if (/^[=+\-@\t\r]/.test(text)) {
    text = `'${text}`;
  }
  if (/[",\r\n]/.test(text) || /^\s|\s$/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** @param {Model} model @param {Catalog} catalog @returns {(string | number)[]} */
function csvRow(model, catalog) {
  const pricing = model.pricing;
  const created = model.created ? new Date(model.created * 1000).toISOString() : "";
  return [
    model.id,
    model.name,
    model.provider_label,
    model.provider_slug,
    pricing.input,
    pricing.output,
    pricing.cache_read,
    pricing.cache_write,
    pricing.reasoning,
    pricing.image,
    pricing.web_search,
    pricing.request,
    pricing.variable,
    model.thinking.kind,
    model.thinking.levels,
    model.input_modalities,
    model.output_modalities,
    model.capabilities,
    model.supported_parameters,
    model.inference_providers,
    model.context_length,
    model.max_output,
    model.is_free,
    model.is_new,
    model.is_alias,
    model.alias_target || "",
    model.is_routed,
    model.routing_models,
    model.is_moderated,
    model.may_train_on_prompts,
    created,
    model.retires_on || "",
    model.expiration_date || "",
    model.description,
    catalog.source_url,
  ];
}

/** Spreadsheet-ready CSV. Prices are numeric USD per 1M tokens. @param {Model[]} models @param {Catalog} catalog */
export function toCsv(models, catalog) {
  const lines = [CSV_COLUMNS.join(",")];
  for (const model of models) {
    lines.push(csvRow(model, catalog).map(csvCell).join(","));
  }
  return lines.join("\r\n");
}

/** Full normalized records, including the gateway's opencode thinking metadata. @param {Model[]} models @param {Catalog} catalog */
export function toJson(models, catalog) {
  return JSON.stringify(
    {
      source_url: catalog.source_url,
      catalog_fetched_at: catalog.fetched_at,
      exported_at: new Date().toISOString(),
      count: models.length,
      models: models.map(publicModel),
    },
    null,
    2,
  );
}

/** @param {Model[]} models */
export function toIds(models) {
  return models.map((model) => model.id).join("\n");
}

/** @typedef {"csv" | "json" | "ids"} ExportKind */

/** @param {ExportKind} kind @param {Model[]} models @param {Catalog} catalog */
export function exportText(kind, models, catalog) {
  if (kind === "csv") {
    return toCsv(models, catalog);
  }
  if (kind === "json") {
    return toJson(models, catalog);
  }
  return toIds(models);
}
