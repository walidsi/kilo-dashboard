// @ts-check

/**
 * @typedef {"light" | "dark"} Theme
 * @typedef {"table" | "cards"} Layout
 * @typedef {"all" | "watchlist"} Scope
 * @typedef {"newest" | "name-asc" | "name-desc" | "context-desc" | "context-asc" | "input-asc" | "input-desc" | "output-asc" | "output-desc" | "providers-desc" | "thinking-desc"} SortKey
 *
 * @typedef {Object} Pricing
 * @property {number | null} input
 * @property {number | null} output
 * @property {number | null} cache_read
 * @property {number | null} cache_write
 * @property {number | null} reasoning
 * @property {number | null} image
 * @property {number | null} web_search
 * @property {number | null} request
 * @property {boolean} variable
 *
 * @typedef {Object} Thinking
 * @property {"levels" | "modes" | "basic" | "none"} kind
 * @property {string[]} levels
 * @property {string[]} effort_levels
 * @property {string[]} modes
 * @property {string[]} variants
 *
 * @typedef {Object} Model
 * @property {string} id
 * @property {string} name
 * @property {string} provider_slug
 * @property {string} provider_label
 * @property {string} description
 * @property {number | null} created
 * @property {number | null} context_length
 * @property {number | null} max_output
 * @property {Pricing} pricing
 * @property {Thinking} thinking
 * @property {boolean} is_free
 * @property {boolean} is_new
 * @property {boolean} is_alias
 * @property {string | null} alias_target
 * @property {string | null} retires_on
 * @property {string | null} expiration_date
 * @property {string[]} input_modalities
 * @property {string[]} output_modalities
 * @property {string[]} capabilities
 * @property {string[]} supported_parameters
 * @property {string[]} inference_providers
 * @property {string[]} routing_models
 * @property {boolean} is_routed
 * @property {boolean} is_moderated
 * @property {boolean} may_train_on_prompts
 * @property {string | null} tokenizer
 * @property {string | null} modality
 * @property {string | null} hugging_face_id
 * @property {string | null} ai_sdk_provider
 * @property {Record<string, unknown>} opencode
 * @property {string} _search
 *
 * @typedef {Object} CatalogSummary
 * @property {number} total_models
 * @property {number} provider_count
 * @property {number} free_count
 * @property {number} reasoning_count
 * @property {number | null} max_context
 * @property {number | null} median_context
 * @property {number | null} max_input_price
 * @property {number | null} min_paid_input_price
 * @property {number} effort_level_count
 * @property {number} mode_count
 * @property {number} routing_count
 * @property {number} alias_count
 *
 * @typedef {Object} Catalog
 * @property {number} schema_version
 * @property {string | null} fetched_at
 * @property {string} source_url
 * @property {Model[]} models
 * @property {CatalogSummary} summary
 * @property {boolean} stale
 * @property {string | null} error
 *
 * @typedef {Object} Filters
 * @property {string} query
 * @property {string[]} providers
 * @property {string[]} thinking
 * @property {string[]} capabilities
 * @property {number} minContext
 * @property {number | null} maxInput
 * @property {number | null} maxOutput
 * @property {SortKey} sort
 * @property {Layout} view
 * @property {number} page
 * @property {12 | 24 | 48} size
 * @property {Scope} scope
 *
 * @typedef {Object} SavedView
 * @property {string} id
 * @property {string} name
 * @property {Omit<Filters, "page">} filters
 * @property {string} createdAt
 * @property {string} updatedAt
 *
 * @typedef {Object} PersistedState
 * @property {number} version
 * @property {Theme | null} theme
 * @property {Layout} view
 * @property {12 | 24 | 48} size
 * @property {string[]} watchlist
 * @property {Record<string, string>} notes
 * @property {string[]} compare
 * @property {SavedView[]} savedViews
 * @property {string} lastQuery
 *
 * @typedef {Object} ToastOptions
 * @property {"info" | "success" | "error"} [tone]
 * @property {string} [title]
 * @property {number} [duration]
 * @property {{label: string, action: () => void}[]} [actions]
 *
 * @typedef {Object} AppState
 * @property {Catalog} catalog
 * @property {Filters} filters
 * @property {PersistedState} prefs
 * @property {Model[]} filtered
 * @property {number} total
 * @property {number} page
 * @property {number} totalPages
 * @property {Model[]} pageItems
 * @property {boolean} loading
 * @property {boolean} refreshing
 * @property {string | null} activePanel
 * @property {string | null} renamingViewId
 * @property {string | null} activeViewId
 * @property {string | null} activeModelId
 * @property {string | null} noteUndoId
 * @property {string | null} noteUndoText
 * @property {{message: string, undo?: () => void, tone?: "info" | "error"} | null} viewsNotice
 * @property {{title: string, message: string, confirmLabel: string, onConfirm: () => void, returnTo: string | null} | null} confirmFlow
 * @property {{title: string, text: string} | null} banner
 * @property {string | null} noteUndoText
 */

export {};
