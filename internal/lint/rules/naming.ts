// ── ogygia/naming ─────────────────────────────────────────────────────────
// Names say what kind of thing they are and, in public ones, region not island (#2598).
// Public package entry exports are camelCase (classes and components PascalCase, module constants
// SCREAMING_SNAKE); non-exported functions, `let` bindings and `#` fields are snake_case; module
// `const` tables are SCREAMING_SNAKE (or snake_case for non-constants). Legacy names listed below
// keep their spelling; every other exception from CONTRIBUTING.md's naming table is allowlisted
// with its reason.

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const SNAKE = /^_?[a-z][a-z0-9_]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
const PASCAL = /^[A-Z][a-zA-Z0-9]*$/;
const SCREAMING = /^[A-Z][A-Z0-9_]*$/;
const WRAPPER = /^[A-Z][A-Za-z0-9]*__[A-Za-z0-9]+$/;
const OPTION_TYPE = /(Options?|Config|Settings|Preset|Params|Budget)$/;
const ISLAND = /island/i;

type Exemption = { file: string; names: ReadonlySet<string>; reason: string };
type OptionKeyExemption = { file: string; type: string; keys: ReadonlySet<string>; reason: string };

/** Paths whose exported names are dictated by a contract with an outside system. */
const PATH_EXEMPTIONS: readonly { pattern: RegExp; reason: string }[] = [
	{
		pattern: /\/packages\/core\/src\/shims\//,
		reason:
			'Kit-contract names: the $app/* shims and kit-remote/* stubs export the exact names Kit’s modules import (`page`, `navigating`, `base`, `app_dir`, `query_map`, `set_nearest_error_page`).'
	},
	{
		pattern: /\/packages\/core\/src\/shims\/app-navigation\.ts$/,
		reason:
			'The $app/navigation surface (`goto`, `invalidateAll`, `beforeNavigate`, …) mirrors Kit’s public API and stays camelCase.'
	}
];

/** Public entry exports that predate the rule; other exports in the same file still face it. */
const LEGACY_PUBLIC_NAMES: readonly Exemption[] = [
	{
		file: 'packages/compiler/src/ids.ts',
		names: new Set(['region_family']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/compiler/src/index.ts',
		names: new Set([
			'__set_build_cache_root',
			'analyze_imports',
			'blank_styles',
			'configure_build_cache',
			'content_css_key',
			'find_og_calls',
			'host_key',
			'is_js_module',
			'is_kit_page',
			'is_script_request',
			'line_of',
			'literal_of',
			'memory_fs',
			'node_fs',
			'og_js_regions',
			'og_member',
			'parse_module',
			'parse_region',
			'parse_roots',
			'split_first_string',
			'strip_id',
			'walk_ast'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/compiler/src/vite/index.ts',
		names: new Set([
			'import_keys_hint',
			'normalize_import_keys',
			'rewrite_lake_import_to_placeholder'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/config/src/macros-typed.ts',
		names: new Set(['import_meta_og_members', 'plugin_macros']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/config/src/sim.ts',
		names: new Set(['sim_params']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/config/src/tsdown.ts',
		names: new Set(['inline_markup_names']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/config/src/vitest.ts',
		names: new Set([
			'browser_runs',
			'firefox_binary',
			'package_sources_macros',
			'playwright_run',
			'sim_define',
			'stub_aliases',
			'test_browsers'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/content/src/markdown/index.ts',
		names: new Set(['diff_markers', 'inline_markers', 'slash_meta']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/app.ts',
		names: new Set(['bust_page_cache', 'spa_html_cacheable']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/contract/index.ts',
		names: new Set([
			'attr_spans',
			'derive_id_salt',
			'next_any_tag',
			'secret_has_min_entropy',
			'tag_name'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/events/index.ts',
		names: new Set([
			'add_sink',
			'ingest_server_events',
			'install_console_sink',
			'install_postmessage_sink',
			'install_window_sink',
			'to_trace'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/index.ts',
		names: new Set(['og_derived']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/internal-instruments.ts',
		names: new Set([
			'attr_changes',
			'devtools_switched_on',
			'drawn_box',
			'encode_parts',
			'find_unscoped',
			'hazard_fix',
			'hazard_words',
			'hole_copy_of',
			'hydration_hazards',
			'import_again',
			'nearest_attr',
			'own_cost',
			'paint_blocker',
			'props_sidecar_of',
			'restore_log',
			'switch_in_url',
			'testing_lean',
			'tool_fetch',
			'tool_made',
			'unscoped_finding',
			'unscoped_marker',
			'without_comments',
			'without_runtime_marks',
			'without_switch',
			'write_switch'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/internal-reconcile.ts',
		names: new Set(['morph_children', 'reconcile_body']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/internal-register.ts',
		names: new Set([
			'__og_$',
			'__og_boundary',
			'__og_store',
			'__register_transportable',
			'lazy_router_css',
			'register_router_css',
			'register_router_css_keys',
			'register_router_css_paths'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/internal-server.ts',
		names: new Set([
			'cached_render',
			'cleanup_failed',
			'compose_resolve_options',
			'current_request',
			'current_request_scope',
			'late_failed',
			'make_region_endpoint',
			'mark_personal',
			'memory_backend',
			'note_fragment',
			'note_inline_style',
			'read_capped',
			'render_cache_clear',
			'render_cache_key',
			'render_region_html',
			'request_local',
			'request_scope',
			'seal_inline_styles',
			'set_request_stats_sink',
			'stream_note',
			'ticket_answer',
			'vary_tag'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/internal.ts',
		names: new Set([
			'__og_$',
			'__og_boundary',
			'__og_source',
			'__og_store',
			'__register_fn',
			'__register_store_factory',
			'__register_transportable',
			'configure_boundary',
			'mark_store',
			'og_entry_hydrate',
			'og_entry_unmount',
			'og_html_region',
			'og_portable',
			'prebaked_region'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/messages/index.ts',
		names: new Set(['code_line', 'code_link', 'define_messages', 'dev_or_prerender']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/core/src/plugin/utils.ts',
		names: new Set(['content_css_key']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/devtools/src/devtools/index.ts',
		names: new Set([
			'add_sink',
			'ingest_server_events',
			'install_console_sink',
			'install_devtools_ui',
			'install_postmessage_sink',
			'install_window_sink',
			'to_trace'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/devtools/src/profiler/span.ts',
		names: new Set(['set_span_recorder', 'span_recording']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/devtools/src/report.ts',
		names: new Set(['fix_impact', 'is_dump', 'is_ogp', 'ogp_decode', 'report_json']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/federation/src/index.ts',
		names: new Set(['child_traceparent', 'sign_headers', 'verify_signed_request']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/federation/src/peer-probe.ts',
		names: new Set(['catalog_of', 'is_names', 'probe_peer']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/image/src/messages.ts',
		names: new Set(['said_each']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/insights/src/index.ts',
		names: new Set([
			'analyze_cpu',
			'analyze_page',
			'analyze_session',
			'apply_attr_rules',
			'assets_diff',
			'barrel_left_fix',
			'barrel_left_words',
			'browser_of',
			'defer_keys',
			'dev_compile_ms',
			'devtools_switched_on',
			'dynamic_imports',
			'engine_of',
			'explain_held_open',
			'first_difference',
			'fp_compare',
			'hazard_fix',
			'hazard_words',
			'hole_segments',
			'html_diff',
			'hydration_hazards',
			'inline_threshold_tune',
			'is_trace',
			'late_found',
			'lcp_font',
			'lcp_rivals',
			'prebundled_names',
			'runtime_scripts',
			'session_timeline',
			'static_imports',
			'switch_in_url',
			'testing_lean',
			'vital_parts',
			'vitals_moved',
			'weigh_assets',
			'without_switch',
			'write_switch'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/machine/src/testing.ts',
		names: new Set(['dead_fields']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/postrender/src/backends/cloudflare-kv.ts',
		names: new Set(['kv_refusal']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/postrender/src/backends/upstash.ts',
		names: new Set(['upstash_runner']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/postrender/src/backends/valkey.ts',
		names: new Set(['bus_channel', 'valkey_runner']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/postrender/src/targets/akamai.ts',
		names: new Set(['edgegrid_auth', 'edgegrid_timestamp']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/postrender/src/targets/cloudfront.ts',
		names: new Set(['check_distribution', 'kvs_endpoint', 'xml_blocks', 'xml_text']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/router/src/index.ts',
		names: new Set(['match_path']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/tooling/src/cdn/index.ts',
		names: new Set(['read_directives']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/index.ts',
		names: new Set([
			'document_stamp',
			'replayed_once',
			'stamp_document',
			'test_fetch',
			'while_open'
		]),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/tooling/src/vitest/downloads.ts',
		names: new Set(['timeline_full']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/tooling/src/vitest/trace.ts',
		names: new Set(['trace_on_failure']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	},
	{
		file: 'packages/tsdown-plugin-svelte/src/index.ts',
		names: new Set(['js_specifiers', 'strip_markup_ts']),
		reason: 'public entry export predates #2598; kept for public API compatibility'
	}
];

/** Legacy public names that still say island; kept for compatibility. */
const LEGACY_ISLAND_NAMES: ReadonlySet<string> = new Set([
	'ClientIslandStat',
	'DEFAULT_ISLANDS_ENDPOINT',
	'ISLAND_DEPS_INLINE_TOKEN',
	'ISLAND_DIR',
	'ISLAND_GRAPH_SCRIPT_G_RE',
	'ISLAND_HINT_G_RE',
	'ISLAND_SHEETS_EXPORT',
	'ISLAND_THROWS_BY_DESIGN',
	'IslandBarrel',
	'IslandBytes',
	'IslandCode',
	'IslandDescriptor',
	'IslandFilesDiff',
	'IslandGraph',
	'IslandGraphWire',
	'IslandHandle',
	'IslandHazard',
	'IslandHydration',
	'IslandInteractivity',
	'IslandInteractivityFacts',
	'IslandMeta',
	'IslandModule',
	'IslandRow',
	'IslandSession',
	'IslandStat',
	'IslandWindow',
	'IslandWire',
	'IslandsEndpoint',
	'KeptIsland',
	'L_REGISTER_ISLAND_GRAPH',
	'L_WARM_ISLAND_MODULE',
	'LateIslandWait',
	'LedgerIsland',
	'LeftoverIsland',
	'OG_PROFILE_ISLANDS',
	'PageIsland',
	'SVELTE_DEV_ISLAND_ENTRIES',
	'SkippedIsland',
	'SlimIsland',
	'VisitIsland',
	'add_island_sheets',
	'claim_kit_island',
	'collectIslandDepModulepreloads',
	'configure_islands_endpoint',
	'decode_island_graph',
	'decode_island_locations',
	'emit_island_deps_handoff',
	'encode_island_graph',
	'group_islands',
	'hydrate_island',
	'is_island_path',
	'is_islands_endpoint',
	'islandChunkFileName',
	'islandDepsHandoffPath',
	'islandId',
	'islandPublicUrl',
	'islandVirtualId',
	'island_deps_module',
	'island_entry_of',
	'island_entry_source',
	'island_files_diff',
	'island_graph',
	'island_graph_script',
	'island_host_loaded',
	'island_host_renamer',
	'island_id',
	'island_imports',
	'island_js_bytes',
	'island_js_unique',
	'island_ledger',
	'island_module_url',
	'island_name',
	'island_region',
	'island_row',
	'island_rows',
	'island_rows_of',
	'island_sheets',
	'island_sourcemaps_plugin',
	'island_subgraph_bytes',
	'island_throws_by_design',
	'island_vpaths_affected_by_file',
	'island_wrapper_client_source',
	'island_wrapper_source',
	'islands_endpoint',
	'late_island_keys',
	'late_island_pattern',
	'leftover_island_gone',
	'leftover_island_seen',
	'make_wake_island',
	'needs_island_entry_full_reload',
	'preload_island_graph',
	'record_island_head',
	'register_island_graph',
	'reset_island_graph',
	'reset_island_warms',
	'reset_islands_endpoint',
	'rewrite_island_sourcemap_sources',
	'server_island_ids',
	'skipped_islands',
	'skipped_islands_report',
	'wake_island',
	'warm_island_module'
]);

/** Other legacy identifiers, by file and kind, with one reason each. */
const LEGACY_SYMBOLS: readonly Exemption[] = [
	{
		file: 'packages/barrels/src/options.ts',
		names: new Set(['follow_packages', 'importer_exclude', 'importer_include']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/compiler/src/fouc-css.ts',
		names: new Set(['extractRawStyleBodies']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		names: new Set(['inline_style_threshold']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/compiler/src/region/transform.ts',
		names: new Set(['#regionKey', '#wakeKey', 'DEFAULT_NORMALIZED']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/compiler/src/transportables.ts',
		names: new Set([
			'classHasWireMember',
			'exportedWireClasses',
			'exportedWireClassesFromBody',
			'isSymbolRef',
			'isWireMacroCall',
			'isWireSymbolKey',
			'moduleScriptOf',
			'registrationBlock'
		]),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/compiler/src/vite/index.ts',
		names: new Set(['libDir']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/compiler/src/vite/options.ts',
		names: new Set([
			'continuity_forms',
			'rate_limit',
			'region_ttl',
			'renew_window',
			'router_enabled',
			'router_view_transitions',
			'server_delta',
			'session_cookie'
		]),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/config/src/sim.ts',
		names: new Set(['__OGYGIA_SIM_ENV__']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/blocks.ts',
		names: new Set(['Blocks']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/collection-base.ts',
		names: new Set([
			'#backlinkFrom',
			'#backlinkIndex',
			'#entryFrom',
			'#hasGraph',
			'#normalizeRef',
			'#relationNames',
			'#relationsDef',
			'#relationsResolved',
			'#reloadIds',
			'#resolveRelations'
		]),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/markdown/document.ts',
		names: new Set(['code_ids', 'heading_ids']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/site/components/Search.svelte',
		names: new Set(['Palette']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/site/components/SearchPalette.svelte',
		names: new Set(['searchField']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/site/components/ShellBar.svelte',
		names: new Set(['openMenu', 'openSearch']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/site/site.ts',
		names: new Set(['#deriveCtx', '#prevNext']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/content/src/source.ts',
		names: new Set(['defaultGlobIds', 'filePathOf', 'isRawSource', 'stripExt']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/LateIsland.svelte',
		names: new Set(['Component']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/app-base.ts',
		names: new Set(['__SVELTEKIT_PATHS_BASE__']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/region.ts',
		names: new Set(['isBinding']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/runtime/concurrency.ts',
		names: new Set(['deadline_ms']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/runtime/frame-nav.ts',
		names: new Set(['sigOf']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/runtime/router-nav.ts',
		names: new Set(['KitBoot']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/runtime/viewport.ts',
		names: new Set(['T']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/server/capability-lifetime.ts',
		names: new Set(['region_ttl', 'renew_window']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/server/rate-limit.ts',
		names: new Set(['#windowMs']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/server/vary-store.ts',
		names: new Set(['owner_scope', 'wait_until']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/core/src/shims/kit-remote/paths-internal-stub.ts',
		names: new Set([
			'__SVELTEKIT_APP_DIR__',
			'__SVELTEKIT_PATHS_ASSETS__',
			'__SVELTEKIT_PATHS_BASE__'
		]),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/build/profiler-maps.ts',
		names: new Set(['left_out']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/devtools/Devtools.svelte',
		names: new Set([
			'launchHover',
			'launchLift',
			'launchPos',
			'launchWrap',
			'winPos',
			'winResizeOff',
			'winSize'
		]),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/devtools/PageTab.svelte',
		names: new Set(['wrapW']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/devtools/SessionTab.svelte',
		names: new Set(['tlW']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/devtools/TimelineTab.svelte',
		names: new Set(['wrapW']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/devtools/profiler-base.ts',
		names: new Set(['__OGYGIA_PROFILER_BASE__']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/devtools/testing-script.ts',
		names: new Set(['__og_engine_t0']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/amondin.ts',
		names: new Set(['C']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/index.ts',
		names: new Set(['ogpB64']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/standalone.ts',
		names: new Set(['max_bytes', 'page_url']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/storage/postgres.ts',
		names: new Set(['#R', '#V']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/storage/redis.ts',
		names: new Set(['#R', '#RZ', '#V', '#VZ']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Flame.svelte',
		names: new Set(['onClick', 'onMove', 'resizeTick']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Treemap.svelte',
		names: new Set(['onClick', 'onMove', 'resizeTick', 'rowSum', 'zoomOut']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/devtools/src/profiler/ui/UploadForm.svelte',
		names: new Set(['fileInput', 'onFile']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/image/src/server.ts',
		names: new Set(['DISK']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/insights/src/page-assets.ts',
		names: new Set(['budget_ms', 'contents_of', 'fetch_url', 'max_files', 'page_url']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/postrender/src/deploy.ts',
		names: new Set(['max_value_bytes']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/postrender/src/page-backend.ts',
		names: new Set(['build_tag']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/postrender/src/views.ts',
		names: new Set(['decodeURIComponent_safe']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/rewrite/src/pass.ts',
		names: new Set(['__OGYGIA_RULES__']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/tooling/src/cdn/cache.ts',
		names: new Set(['drop_stored', 'purge_delay']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	},
	{
		file: 'packages/tooling/src/e2e/servers.ts',
		names: new Set(['timeout_ms']),
		reason: 'internal name predates #2598; kept so the rule does not edit existing source'
	}
];

/** Legacy option keys, by file, type and key, with one reason each. */
const LEGACY_OPTION_KEYS: readonly OptionKeyExemption[] = [
	{
		file: 'packages/barrels/src/options.ts',
		type: 'NormalizedOptions',
		keys: new Set(['follow_packages', 'importer_exclude', 'importer_include']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		type: 'KitConfig',
		keys: new Set(['inline_style_threshold']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/compiler/src/vite/options.ts',
		type: 'ResolvedOgygiaConfig',
		keys: new Set([
			'continuity_forms',
			'rate_limit',
			'region_ttl',
			'renew_window',
			'router_enabled',
			'router_view_transitions',
			'server_delta',
			'session_cookie'
		]),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/content/src/markdown/document.ts',
		type: 'DocumentOptions',
		keys: new Set(['code_ids', 'heading_ids']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/core/src/context-registry.ts',
		type: 'SetContextOptions',
		keys: new Set(['islands']),
		reason: 'legacy option key predates #2598; kept for compatibility'
	},
	{
		file: 'packages/core/src/runtime/concurrency.ts',
		type: 'GateOptions',
		keys: new Set(['deadline_ms']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/core/src/server/capability-lifetime.ts',
		type: 'LifetimeSettings',
		keys: new Set(['region_ttl', 'renew_window']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/core/src/server/vary-store.ts',
		type: 'StoresOptions',
		keys: new Set(['owner_scope', 'wait_until']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/devtools/src/build/profiler-maps.ts',
		type: 'FillOptions',
		keys: new Set(['left_out']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/devtools/src/profiler/standalone.ts',
		type: 'StandaloneOptions',
		keys: new Set(['max_bytes', 'page_url']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/insights/src/page-assets.ts',
		type: 'WeighOptions',
		keys: new Set(['budget_ms', 'contents_of', 'fetch_url', 'max_files', 'page_url']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/postrender/src/deploy.ts',
		type: 'DeployOptions',
		keys: new Set(['max_value_bytes']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/postrender/src/page-backend.ts',
		type: 'PageBackendOptions',
		keys: new Set(['build_tag']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/testing/src/index.ts',
		type: 'Budget',
		keys: new Set(['islandWakeMs']),
		reason: 'legacy option key predates #2598; kept for compatibility'
	},
	{
		file: 'packages/testing/src/index.ts',
		type: 'OgygiaOptions',
		keys: new Set(['islandKey']),
		reason: 'legacy option key predates #2598; kept for compatibility'
	},
	{
		file: 'packages/tooling/src/cdn/cache.ts',
		type: 'CdnOptions',
		keys: new Set(['drop_stored', 'purge_delay']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	},
	{
		file: 'packages/tooling/src/e2e/servers.ts',
		type: 'SpawnServerOptions',
		keys: new Set(['timeout_ms']),
		reason: 'internal resolved options use snake_case keys predating #2598'
	}
];

/** Legacy package.json `exports` entries that say island (none today). */
const LEGACY_PACKAGE_EXPORTS: ReadonlyMap<string, string> = new Map();

const WRAPPERS: ReadonlySet<string> = new Set([
	'ParenthesizedExpression',
	'TSAsExpression',
	'TSSatisfiesExpression',
	'TSNonNullExpression',
	'TSTypeAssertion',
	'TSInstantiationExpression'
]);

function unwrap(node: Node | null | undefined): Node | null | undefined {
	let current = node;
	while (current && WRAPPERS.has(current.type)) current = current.expression as Node;
	return current;
}

function identifier_name(node: Node | null | undefined): string | undefined {
	const n = unwrap(node);
	if (n?.type === 'Identifier') return (n as { name?: string }).name;
	if (n?.type === 'PrivateIdentifier') return (n as { name?: string }).name;
	return undefined;
}

function rel_file(file: string): string {
	const at = file.lastIndexOf('/packages/');
	if (at !== -1) return file.slice(at + 1);
	if (file.startsWith('packages/')) return file;
	return file;
}

function symbol_exempted(file: string, name: string): boolean {
	return LEGACY_SYMBOLS.some(
		(entry) =>
			(rel_file(file) === entry.file || rel_file(file).endsWith(`/${entry.file}`)) &&
			entry.names.has(name)
	);
}

function option_key_exempted(file: string, type: string, key: string): boolean {
	return LEGACY_OPTION_KEYS.some(
		(entry) =>
			entry.type === type &&
			(rel_file(file) === entry.file || rel_file(file).endsWith(`/${entry.file}`)) &&
			entry.keys.has(key)
	);
}

type PackageInfo = {
	dir: string;
	workspace: boolean;
	entries: Set<string>;
	bad_exports: { entry: string; key: string }[];
};

const package_cache = new Map<string, PackageInfo | null>();

function source_of(dir: string, target: string): string | null {
	const rel = target.replace(/^\.\//, '');
	if (!/^(?:src|dist)\//.test(rel)) return null;
	const stem = rel.replace(/^dist\//, 'src/').replace(/\.d\.ts$|\.(?:[cm]?[jt]s|svelte)$/, '');
	const candidates = [
		`${stem}.ts`,
		`${stem}.tsx`,
		`${stem}.js`,
		`${stem}.svelte`,
		`${stem}/index.ts`
	];
	for (const candidate of candidates) {
		const full = path.join(dir, candidate);
		if (existsSync(full)) return path.resolve(full).replaceAll('\\', '/');
	}
	return null;
}

function export_targets(value: unknown, into: string[]): void {
	if (typeof value === 'string') into.push(value);
	else if (Array.isArray(value)) for (const item of value) export_targets(item, into);
	else if (value && typeof value === 'object')
		for (const item of Object.values(value)) export_targets(item, into);
}

function package_of(file: string): PackageInfo | null {
	const absolute = path.resolve(file);
	let dir = path.dirname(absolute);
	for (;;) {
		const manifest = path.join(dir, 'package.json');
		if (existsSync(manifest)) {
			if (package_cache.has(manifest)) return package_cache.get(manifest)!;
			let info: PackageInfo | null;
			try {
				const json = JSON.parse(readFileSync(manifest, 'utf8')) as {
					name?: string;
					exports?: unknown;
				};
				const entries = new Set<string>();
				const bad_exports: { entry: string; key: string }[] = [];
				const exports = json.exports;
				if (exports && typeof exports === 'object' && !Array.isArray(exports)) {
					for (const [key, value] of Object.entries(exports)) {
						const targets: string[] = [];
						export_targets(value, targets);
						for (const target of targets) {
							const source = source_of(dir, target);
							if (source) entries.add(source);
						}
						const says_island = ISLAND.test(key) || targets.some((target) => ISLAND.test(target));
						if (says_island) bad_exports.push({ entry: key, key });
					}
				} else if (typeof exports === 'string') {
					if (ISLAND.test(exports)) bad_exports.push({ entry: '.', key: exports });
				}
				const name = json.name ?? '';
				const workspace = name === 'ogygia' || name.startsWith('@ogygia/');
				info = { dir, workspace, entries, bad_exports };
			} catch {
				info = null;
			}
			package_cache.set(manifest, info);
			return info;
		}
		const up = path.dirname(dir);
		if (up === dir) break;
		dir = up;
	}
	return null;
}

function is_public_entry(file: string, info: PackageInfo | null): boolean {
	if (!info) return true;
	if (!info.workspace) return true;
	if (info.entries.size === 0) return true;
	return info.entries.has(path.resolve(file).replaceAll('\\', '/'));
}

function class_like_init(init: Node | null | undefined): boolean {
	const n = unwrap(init);
	if (!n) return false;
	return (
		n.type === 'ClassExpression' ||
		n.type === 'FunctionExpression' ||
		n.type === 'Identifier' ||
		n.type === 'MemberExpression'
	);
}

function pattern_identifiers(node: Node | null | undefined, into: Node[]): void {
	if (!node) return;
	switch (node.type) {
		case 'Identifier':
			into.push(node);
			return;
		case 'ObjectPattern':
			for (const prop of node.properties as Node[])
				pattern_identifiers(
					(prop.type === 'RestElement' ? prop.argument : prop.value) as Node,
					into
				);
			return;
		case 'ArrayPattern':
			for (const element of node.elements as (Node | null)[]) pattern_identifiers(element, into);
			return;
		case 'RestElement':
			pattern_identifiers(node.argument as Node, into);
			return;
		case 'AssignmentPattern':
			pattern_identifiers(node.left as Node, into);
	}
}

function option_property_keys(node: Node, into: { key: string; node: Node }[]): void {
	const visit = (n: Node | null | undefined): void => {
		if (!n || typeof n !== 'object') return;
		if (Array.isArray(n)) {
			for (const item of n) visit(item as Node);
			return;
		}
		if (n.type === 'TSPropertySignature') {
			const key = n.key as Node | undefined;
			const name = identifier_name(key) ?? (key as { value?: unknown } | undefined)?.value;
			if (typeof name === 'string' && key) into.push({ key: name, node: key });
		}
		for (const [name, value] of Object.entries(n)) {
			if (
				name === 'parent' ||
				name === 'loc' ||
				name === 'range' ||
				name === 'start' ||
				name === 'end' ||
				name === 'type'
			)
				continue;
			if (Array.isArray(value)) {
				for (const item of value)
					if (item && typeof (item as Node).type === 'string') visit(item as Node);
			} else if (value && typeof value === 'object' && typeof (value as Node).type === 'string') {
				visit(value as Node);
			}
		}
	};
	visit(node);
}

const MESSAGE_CASE = (name: string, expected: string): string =>
	`${name} is not ${expected}: name it ${expected} (CONTRIBUTING.md naming table, #2598).`;
const MESSAGE_ISLAND = (name: string, where: string): string =>
	`${name} says island: ${where} says region, never island (#2598).`;
const MESSAGE_PACKAGE_EXPORTS = (entry: string): string =>
	`package.json exports entry ${entry} says island: public names say region, never island (#2598).`;

function is_exported_declaration(node: Node | undefined): boolean {
	const parent = node?.parent as Node | undefined;
	return parent?.type === 'ExportNamedDeclaration' || parent?.type === 'ExportDefaultDeclaration';
}

export const naming = {
	meta: {
		type: 'problem',
		docs: {
			description:
				'Public names are camelCase (PascalCase for classes and components), internals snake_case, module constants SCREAMING_SNAKE, and public names say region, never island.'
		}
	},
	create(context: Context) {
		const file = (context.filename ?? context.getFilename?.() ?? '').replaceAll('\\', '/');
		if (!ALL_SOURCE.test(file)) return {};
		const info = package_of(file);
		const public_entry = is_public_entry(file, info);
		const file_exempt = PATH_EXEMPTIONS.some((entry) => entry.pattern.test(file));
		const public_name_exempt = (name: string): boolean =>
			LEGACY_PUBLIC_NAMES.some(
				(entry) =>
					(rel_file(file) === entry.file || rel_file(file).endsWith(`/${entry.file}`)) &&
					entry.names.has(name)
			);
		const report = (node: Node, message: string): void => {
			context.report({ node, message });
		};

		const check_exported = (name: string, node: Node, kind: string, init?: Node | null): void => {
			if (name === 'default') return;
			if (ISLAND.test(name)) {
				if (!LEGACY_ISLAND_NAMES.has(name)) report(node, MESSAGE_ISLAND(name, 'a public name'));
				return;
			}
			if (!public_entry || file_exempt || public_name_exempt(name)) return;
			if (kind === 'class') {
				if (PASCAL.test(name) || WRAPPER.test(name)) return;
				report(node, MESSAGE_CASE(name, 'PascalCase'));
				return;
			}
			if (kind === 'variable') {
				if (CAMEL.test(name) || SCREAMING.test(name)) return;
				if (PASCAL.test(name) && class_like_init(init)) return;
				report(node, MESSAGE_CASE(name, 'camelCase or SCREAMING_SNAKE_CASE'));
				return;
			}
			if (CAMEL.test(name) || PASCAL.test(name) || SCREAMING.test(name) || WRAPPER.test(name))
				return;
			report(node, MESSAGE_CASE(name, 'camelCase or PascalCase'));
		};

		const check_option_type = (node: Node): void => {
			const name = (node.id as { name?: string } | undefined)?.name;
			if (!name || !OPTION_TYPE.test(name)) return;
			const keys: { key: string; node: Node }[] = [];
			option_property_keys((node.body ?? node.typeAnnotation) as Node, keys);
			for (const { key, node: key_node } of keys) {
				if (ISLAND.test(key)) {
					if (!option_key_exempted(file, name, key))
						report(key_node, MESSAGE_ISLAND(key, 'an option key'));
					continue;
				}
				if (CAMEL.test(key)) continue;
				if (option_key_exempted(file, name, key)) continue;
				report(key_node, MESSAGE_CASE(key, 'camelCase'));
			}
		};

		const export_declaration = (declaration: Node, kind_override?: string): void => {
			const kind =
				kind_override ??
				(declaration.type === 'ClassDeclaration'
					? 'class'
					: declaration.type === 'FunctionDeclaration'
						? 'function'
						: declaration.type === 'VariableDeclaration'
							? 'variable'
							: 'type');
			if (declaration.type === 'VariableDeclaration') {
				for (const declarator of declaration.declarations as Node[]) {
					const id = declarator.id as Node;
					if (id.type === 'Identifier') {
						const name = (id as { name?: string }).name;
						if (name !== undefined) check_exported(name, id, kind, declarator.init as Node | null);
					} else {
						const identifiers: Node[] = [];
						pattern_identifiers(id, identifiers);
						for (const ident of identifiers) {
							const name = (ident as { name?: string }).name;
							if (name !== undefined) check_exported(name, ident, kind);
						}
					}
				}
				return;
			}
			const id = declaration.id as Node | undefined;
			const name = id ? (id as { name?: string }).name : (declaration as { name?: string }).name;
			if (name && id) check_exported(name, id, kind);
		};

		return {
			Program(program: Node) {
				const base = path.basename(file);
				if (file.endsWith('.svelte') && !base.startsWith('+')) {
					const component = base.replace(/\.svelte$/, '');
					if (!PASCAL.test(component)) {
						report(program, MESSAGE_CASE(component, 'PascalCase'));
					}
				}
				if (info) {
					for (const bad of info.bad_exports) {
						if (LEGACY_PACKAGE_EXPORTS.has(bad.entry)) continue;
						report(program, MESSAGE_PACKAGE_EXPORTS(bad.entry));
					}
				}
			},
			ExportNamedDeclaration(node: Node) {
				const declaration = node.declaration as Node | null;
				if (declaration) export_declaration(declaration);
				for (const specifier of (node.specifiers as Node[] | undefined) ?? []) {
					const exported =
						(specifier as { exported?: Node }).exported ?? (specifier as { local?: Node }).local;
					const name = identifier_name(exported);
					if (name !== undefined)
						check_exported(name, (exported ?? specifier) as Node, 'specifier');
				}
			},
			ExportDefaultDeclaration(node: Node) {
				const declaration = node.declaration as Node | undefined;
				if (!declaration) return;
				const kind =
					declaration.type === 'ClassDeclaration'
						? 'class'
						: declaration.type === 'FunctionDeclaration'
							? 'function'
							: 'type';
				const id = declaration.id as Node | undefined;
				const name = id ? (id as { name?: string }).name : (declaration as { name?: string }).name;
				if (name && id) check_exported(name, id, kind);
			},
			FunctionDeclaration(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined) return;
				if (SNAKE.test(name)) return;
				if (symbol_exempted(file, name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'snake_case'));
			},
			FunctionExpression(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined || SNAKE.test(name)) return;
				if (symbol_exempted(file, name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'snake_case'));
			},
			ClassDeclaration(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined) return;
				if (PASCAL.test(name) || WRAPPER.test(name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'PascalCase'));
			},
			ClassExpression(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined) return;
				if (PASCAL.test(name) || WRAPPER.test(name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'PascalCase'));
			},
			VariableDeclaration(node: Node) {
				const kind = node.kind as string;
				const top_level =
					(node.parent as Node | undefined)?.type === 'Program' || is_exported_declaration(node);
				const exported = is_exported_declaration(node);
				for (const declarator of node.declarations as Node[]) {
					const id = declarator.id as Node;
					if (id.type !== 'Identifier') continue;
					const name = id.name as string;
					if (kind === 'const') {
						if (!top_level || exported || file.endsWith('.svelte')) continue;
						if (SCREAMING.test(name) || SNAKE.test(name)) continue;
						if (PASCAL.test(name) && class_like_init(declarator.init as Node | null)) continue;
						if (symbol_exempted(file, name)) continue;
						report(id, MESSAGE_CASE(name, 'SCREAMING_SNAKE_CASE or snake_case'));
					} else {
						if (exported) continue;
						if (SNAKE.test(name)) continue;
						if (symbol_exempted(file, name)) continue;
						report(id, MESSAGE_CASE(name, 'snake_case'));
					}
				}
			},
			PropertyDefinition: private_field,
			MethodDefinition: private_field,
			AccessorProperty: private_field,
			TSInterfaceDeclaration: check_option_type,
			TSTypeAliasDeclaration: check_option_type
		};

		function private_field(node: Node): void {
			const key = node.key as Node | undefined;
			if (key?.type !== 'PrivateIdentifier') return;
			const name = String((key as { name?: string }).name ?? '').replace(/^#/, '');
			if (!name || SNAKE.test(name)) return;
			if (symbol_exempted(file, `#${name}`)) return;
			report(key, MESSAGE_CASE(`#${name}`, 'snake_case'));
		}
	}
};
