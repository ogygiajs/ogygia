// ── ogygia/naming ─────────────────────────────────────────────────────────
// Names say what kind of thing they are and, in public ones, region not island (#2598).
// Public package entry exports are camelCase (classes and components PascalCase, module constants
// SCREAMING_SNAKE); non-exported functions, `let` bindings and `#` fields are snake_case; module
// `const` tables are SCREAMING_SNAKE (or snake_case for non-constants). Legacy names listed below
// keep their spelling; every other exception from CONTRIBUTING.md's naming table is allowlisted
// with its reason.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseSync } from 'rolldown/utils';
import { ALL_SOURCE, type Context, type Node } from './shared.ts';

const SNAKE = /^_?[a-z][a-z0-9_]*$/;
const CAMEL = /^[a-z][a-zA-Z0-9]*$/;
const PASCAL = /^[A-Z][a-zA-Z0-9]*$/;
const SCREAMING = /^[A-Z][A-Z0-9_]*$/;
const WRAPPER = /^[A-Z][A-Za-z0-9]*__[A-Za-z0-9]+$/;
const OPTION_TYPE = /(Options?|Config|Settings|Preset|Params|Budget)$/;
const ISLAND = /island/i;

type Exemption = { file: string; names: ReadonlySet<string>; reason: string };
type SymbolKind = 'function' | 'let' | 'module-const' | 'private';
type SymbolExemption = {
	file: string;
	kind: SymbolKind;
	names: ReadonlySet<string>;
	reason: string;
};
type OptionKeyExemption = { file: string; type: string; keys: ReadonlySet<string>; reason: string };
type AstNode = { type: string; [key: string]: unknown };

/** Paths whose exported names are dictated by a contract with an outside system. */
const PATH_EXEMPTIONS: readonly { pattern: RegExp; reason: string }[] = [
	{
		pattern: /\/packages\/core\/src\/shims\//,
		reason:
			'Kit-contract names: the $app/* shims and kit-remote/* stubs export the exact names Kit’s modules import (`page`, `navigating`, `base`, `app_dir`, `query_map`, `set_nearest_error_page`), and the $app/navigation surface (`goto`, `invalidateAll`, `beforeNavigate`, …) mirrors Kit’s public API.'
	}
];

/** Public entry exports that keep their pre-rule spelling; other exports still face the rule. */
const LEGACY_PUBLIC_EXPORTS: readonly Exemption[] = [
	{
		file: 'packages/compiler/src/ids.ts',
		names: new Set(['region_family']),
		reason: "the compiler ids entry keeps region_family's pre-#2598 snake_case name"
	},
	{
		file: 'packages/compiler/src/index.ts',
		names: new Set([
			'__set_build_cache_root',
			'analyze_imports',
			'blank_styles',
			'collect_pattern_names',
			'configure_build_cache',
			'content_css_key',
			'each_free_reference',
			'find_og_calls',
			'free_references',
			'host_key',
			'import_keys_hint',
			'is_island_path',
			'is_js_module',
			'is_kit_page',
			'is_script_request',
			'line_of',
			'literal_of',
			'memory_fs',
			'node_fs',
			'normalize_hydrate_value',
			'normalize_import_keys',
			'normalize_region_value',
			'og_js_regions',
			'og_member',
			'parse_module',
			'parse_region',
			'parse_roots',
			'region_family',
			'scope_bindings',
			'scoped_component_css',
			'split_first_string',
			'strip_id',
			'through_caller',
			'walk_ast'
		]),
		reason:
			'the compiler public helper exports are pre-#2598 snake_case names (parse_module, walk_ast, \u2026) kept for API compatibility'
	},
	{
		file: 'packages/compiler/src/vite/index.ts',
		names: new Set([
			'import_keys_hint',
			'normalize_import_keys',
			'rewrite_lake_import_to_placeholder'
		]),
		reason:
			'the Vite plugin entry re-exports legacy compiler helpers (normalize_import_keys, import_keys_hint, \u2026) under their pre-#2598 names'
	},
	{
		file: 'packages/config/src/macros-typed.ts',
		names: new Set(['import_meta_og_members', 'plugin_macros']),
		reason:
			'the config package entry exports pre-#2598 snake_case helper functions (`import_meta_og_members`, `plugin_macros`) for its configuration API'
	},
	{
		file: 'packages/config/src/sim.ts',
		names: new Set(['sim_params']),
		reason:
			'the config package entry exports pre-#2598 snake_case helper functions (`sim_params`) for its configuration API'
	},
	{
		file: 'packages/config/src/tsdown.ts',
		names: new Set(['inline_markup_names']),
		reason:
			'the config package entry exports pre-#2598 snake_case helper functions (`inline_markup_names`) for its configuration API'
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
		reason:
			'the config package entry exports pre-#2598 snake_case helper functions (`browser_runs`, `firefox_binary`, `package_sources_macros`\u2026) for its configuration API'
	},
	{
		file: 'packages/content/src/markdown/index.ts',
		names: new Set(['diff_markers', 'inline_markers', 'slash_meta']),
		reason:
			'the content markdown entry keeps pre-#2598 snake_case marker/meta helpers (`diff_markers`, `inline_markers`, `slash_meta`) for its existing API'
	},
	{
		file: 'packages/core/src/app.ts',
		names: new Set(['bust_page_cache', 'spa_html_cacheable']),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`bust_page_cache`, `spa_html_cacheable`) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/contract/index.ts',
		names: new Set([
			'attr_spans',
			'code_line',
			'code_link',
			'content_css_key',
			'define_messages',
			'derive_id_salt',
			'dev_or_prerender',
			'encode_parts',
			'endpoint_key',
			'feature_word',
			'find_unscoped',
			'fingerprint_of',
			'hazard_fix',
			'hazard_words',
			'hole_copy_key',
			'hole_copy_of',
			'hydration_hazards',
			'id_dir',
			'is_media_query',
			'is_own_specifier',
			'key_label',
			'key_name',
			'key_of',
			'next_any_tag',
			'on_schedule',
			'on_trigger',
			'parse_trigger',
			'real_posix',
			'secret_has_min_entropy',
			'signature_of',
			'tag_name',
			'unscoped_finding',
			'unscoped_marker'
		]),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`attr_spans`, `code_line`, `code_link`\u2026) for its existing public/internal subpath API'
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
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`add_sink`, `ingest_server_events`, `install_console_sink`\u2026) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/index.ts',
		names: new Set(['og_derived']),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`og_derived`) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/internal-instruments.ts',
		names: new Set([
			'attr_changes',
			'attr_spans',
			'body_end',
			'decode_island_graph',
			'devtools_switched_on',
			'drawn_box',
			'encode_parts',
			'find_unscoped',
			'hazard_fix',
			'hazard_words',
			'head_end',
			'hole_copy_of',
			'html_attrs',
			'hydration_hazards',
			'import_again',
			'is_formatting',
			'is_kit_boot_script',
			'is_marker',
			'kit_answer',
			'kit_meta_of',
			'markup_text',
			'markup_tokens',
			'nearest_attr',
			'next_any_tag',
			'next_open_or_close',
			'next_tag',
			'own_cost',
			'paint_blocker',
			'props_sidecar_of',
			'read_body',
			'read_head',
			'read_head_tag',
			'read_tag',
			'restore_log',
			'switch_in_url',
			'tag_cut',
			'tag_name',
			'templates_open',
			'testing_lean',
			'text_of',
			'tool_fetch',
			'tool_made',
			'unknown_markers',
			'unscoped_finding',
			'unscoped_marker',
			'value_at',
			'visit_attrs',
			'without_comments',
			'without_runtime_marks',
			'without_switch',
			'write_switch'
		]),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`attr_changes`, `attr_spans`, `body_end`\u2026) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/internal-reconcile.ts',
		names: new Set(['morph_children', 'reconcile_body']),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`morph_children`, `reconcile_body`) for its existing public/internal subpath API'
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
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`__og_$`, `__og_boundary`, `__og_store`\u2026) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/internal-server.ts',
		names: new Set([
			'attr_spans',
			'body_end',
			'cached_render',
			'cleanup_failed',
			'compose_resolve_options',
			'current_request',
			'current_request_scope',
			'head_end',
			'html_attrs',
			'is_formatting',
			'is_islands_endpoint',
			'is_kit_boot_script',
			'is_marker',
			'islands_endpoint',
			'kit_answer',
			'kit_meta_of',
			'late_failed',
			'make_region_endpoint',
			'mark_personal',
			'markup_text',
			'markup_tokens',
			'memory_backend',
			'next_any_tag',
			'next_open_or_close',
			'next_tag',
			'note_fragment',
			'note_inline_style',
			'read_body',
			'read_capped',
			'read_head',
			'read_head_tag',
			'read_tag',
			'render_cache_clear',
			'render_cache_key',
			'render_region_html',
			'request_local',
			'request_scope',
			'seal_inline_styles',
			'set_request_stats_sink',
			'stream_note',
			'tag_cut',
			'tag_name',
			'templates_open',
			'text_of',
			'ticket_answer',
			'unknown_markers',
			'value_at',
			'vary_tag',
			'visit_attrs'
		]),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`attr_spans`, `body_end`, `cached_render`\u2026) for its existing public/internal subpath API'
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
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`__og_$`, `__og_boundary`, `__og_source`\u2026) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/messages/index.ts',
		names: new Set(['code_line', 'code_link', 'define_messages', 'dev_or_prerender']),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`code_line`, `code_link`, `define_messages`\u2026) for its existing public/internal subpath API'
	},
	{
		file: 'packages/core/src/plugin/utils.ts',
		names: new Set(['content_css_key']),
		reason:
			'the core entry keeps pre-#2598 snake_case exports (`content_css_key`) for its existing public/internal subpath API'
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
		reason:
			'the devtools entry re-exports pre-#2598 snake_case report/devtools helpers (`add_sink`, `ingest_server_events`, `install_console_sink`\u2026)'
	},
	{
		file: 'packages/devtools/src/profiler/span.ts',
		names: new Set(['set_span_recorder', 'span_recording']),
		reason:
			'the devtools entry re-exports pre-#2598 snake_case report/devtools helpers (`set_span_recorder`, `span_recording`)'
	},
	{
		file: 'packages/devtools/src/report.ts',
		names: new Set(['fix_impact', 'is_dump', 'is_ogp', 'ogp_decode', 'report_json']),
		reason:
			'the devtools entry re-exports pre-#2598 snake_case report/devtools helpers (`fix_impact`, `is_dump`, `is_ogp`\u2026)'
	},
	{
		file: 'packages/federation/src/index.ts',
		names: new Set(['child_traceparent', 'sign_headers', 'verify_signed_request']),
		reason:
			'the federation entry keeps pre-#2598 snake_case peer/sign helpers (`child_traceparent`, `sign_headers`, `verify_signed_request`) for its existing API'
	},
	{
		file: 'packages/federation/src/peer-probe.ts',
		names: new Set(['catalog_of', 'is_names', 'probe_peer']),
		reason:
			'the federation entry keeps pre-#2598 snake_case peer/sign helpers (`catalog_of`, `is_names`, `probe_peer`) for its existing API'
	},
	{
		file: 'packages/image/src/messages.ts',
		names: new Set(['said_each']),
		reason:
			'the public entry packages/image/src/messages.ts keeps these pre-#2598 snake_case export names (`said_each`) for compatibility'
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
		reason:
			'the insights public analysis API exports these snake_case helpers (`analyze_cpu`, `analyze_page`, `analyze_session`\u2026) from before #2598'
	},
	{
		file: 'packages/machine/src/testing.ts',
		names: new Set(['dead_fields']),
		reason: "the machine testing entry keeps dead_fields' pre-#2598 snake_case name"
	},
	{
		file: 'packages/ogygia/src/app.ts',
		names: new Set(['bust_page_cache', 'spa_html_cacheable']),
		reason:
			'`packages/ogygia/src/app.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`bust_page_cache`, `spa_html_cacheable`) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/events.ts',
		names: new Set([
			'add_sink',
			'ingest_server_events',
			'install_console_sink',
			'install_postmessage_sink',
			'install_window_sink',
			'to_trace'
		]),
		reason:
			'`packages/ogygia/src/events.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`add_sink`, `ingest_server_events`, `install_console_sink`\u2026) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/index.ts',
		names: new Set(['og_derived']),
		reason:
			'`packages/ogygia/src/index.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`og_derived`) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal.ts',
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
		reason:
			'`packages/ogygia/src/internal.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`__og_$`, `__og_boundary`, `__og_source`\u2026) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal/compiler-ids.ts',
		names: new Set(['region_family']),
		reason:
			'`packages/ogygia/src/internal/compiler-ids.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`region_family`) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal/compiler.ts',
		names: new Set([
			'__set_build_cache_root',
			'analyze_imports',
			'blank_styles',
			'collect_pattern_names',
			'configure_build_cache',
			'content_css_key',
			'each_free_reference',
			'find_og_calls',
			'free_references',
			'host_key',
			'import_keys_hint',
			'is_island_path',
			'is_js_module',
			'is_kit_page',
			'is_script_request',
			'line_of',
			'literal_of',
			'memory_fs',
			'node_fs',
			'normalize_hydrate_value',
			'normalize_import_keys',
			'normalize_region_value',
			'og_js_regions',
			'og_member',
			'parse_module',
			'parse_region',
			'parse_roots',
			'region_family',
			'scope_bindings',
			'scoped_component_css',
			'split_first_string',
			'strip_id',
			'through_caller',
			'walk_ast'
		]),
		reason:
			'`packages/ogygia/src/internal/compiler.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`__set_build_cache_root`, `analyze_imports`, `blank_styles`\u2026) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal/instruments.ts',
		names: new Set([
			'attr_changes',
			'attr_spans',
			'body_end',
			'decode_island_graph',
			'devtools_switched_on',
			'drawn_box',
			'encode_parts',
			'find_unscoped',
			'hazard_fix',
			'hazard_words',
			'head_end',
			'hole_copy_of',
			'html_attrs',
			'hydration_hazards',
			'import_again',
			'is_formatting',
			'is_kit_boot_script',
			'is_marker',
			'kit_answer',
			'kit_meta_of',
			'markup_text',
			'markup_tokens',
			'nearest_attr',
			'next_any_tag',
			'next_open_or_close',
			'next_tag',
			'own_cost',
			'paint_blocker',
			'props_sidecar_of',
			'read_body',
			'read_head',
			'read_head_tag',
			'read_tag',
			'restore_log',
			'switch_in_url',
			'tag_cut',
			'tag_name',
			'templates_open',
			'testing_lean',
			'text_of',
			'tool_fetch',
			'tool_made',
			'unknown_markers',
			'unscoped_finding',
			'unscoped_marker',
			'value_at',
			'visit_attrs',
			'without_comments',
			'without_runtime_marks',
			'without_switch',
			'write_switch'
		]),
		reason:
			'`packages/ogygia/src/internal/instruments.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`attr_changes`, `attr_spans`, `body_end`\u2026) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal/reconcile.ts',
		names: new Set(['morph_children', 'reconcile_body']),
		reason:
			'`packages/ogygia/src/internal/reconcile.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`morph_children`, `reconcile_body`) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal/register.ts',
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
		reason:
			'`packages/ogygia/src/internal/register.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`__og_$`, `__og_boundary`, `__og_store`\u2026) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/internal/server.ts',
		names: new Set([
			'attr_spans',
			'body_end',
			'cached_render',
			'cleanup_failed',
			'compose_resolve_options',
			'current_request',
			'current_request_scope',
			'head_end',
			'html_attrs',
			'is_formatting',
			'is_islands_endpoint',
			'is_kit_boot_script',
			'is_marker',
			'islands_endpoint',
			'kit_answer',
			'kit_meta_of',
			'late_failed',
			'make_region_endpoint',
			'mark_personal',
			'markup_text',
			'markup_tokens',
			'memory_backend',
			'next_any_tag',
			'next_open_or_close',
			'next_tag',
			'note_fragment',
			'note_inline_style',
			'read_body',
			'read_capped',
			'read_head',
			'read_head_tag',
			'read_tag',
			'render_cache_clear',
			'render_cache_key',
			'render_region_html',
			'request_local',
			'request_scope',
			'seal_inline_styles',
			'set_request_stats_sink',
			'stream_note',
			'tag_cut',
			'tag_name',
			'templates_open',
			'text_of',
			'ticket_answer',
			'unknown_markers',
			'value_at',
			'vary_tag',
			'visit_attrs'
		]),
		reason:
			'`packages/ogygia/src/internal/server.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`attr_spans`, `body_end`, `cached_render`\u2026) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/plugin/utils.ts',
		names: new Set(['content_css_key']),
		reason:
			'`packages/ogygia/src/plugin/utils.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`content_css_key`) through the ogygia barrel'
	},
	{
		file: 'packages/ogygia/src/vite.ts',
		names: new Set([
			'import_keys_hint',
			'normalize_import_keys',
			'rewrite_lake_import_to_placeholder'
		]),
		reason:
			'`packages/ogygia/src/vite.ts` re-exports the pre-#2598 snake_case API of @ogygia/core/@ogygia/compiler (`import_keys_hint`, `normalize_import_keys`, `rewrite_lake_import_to_placeholder`) through the ogygia barrel'
	},
	{
		file: 'packages/postrender/src/backends/cloudflare-kv.ts',
		names: new Set(['kv_refusal']),
		reason:
			'the postrender entry re-exports pre-#2598 snake_case backend/target helpers (`kv_refusal`)'
	},
	{
		file: 'packages/postrender/src/backends/upstash.ts',
		names: new Set(['upstash_runner']),
		reason:
			'the postrender entry re-exports pre-#2598 snake_case backend/target helpers (`upstash_runner`)'
	},
	{
		file: 'packages/postrender/src/backends/valkey.ts',
		names: new Set(['bus_channel', 'valkey_runner']),
		reason:
			'the postrender entry re-exports pre-#2598 snake_case backend/target helpers (`bus_channel`, `valkey_runner`)'
	},
	{
		file: 'packages/postrender/src/targets/akamai.ts',
		names: new Set(['edgegrid_auth', 'edgegrid_timestamp']),
		reason:
			'the postrender entry re-exports pre-#2598 snake_case backend/target helpers (`edgegrid_auth`, `edgegrid_timestamp`)'
	},
	{
		file: 'packages/postrender/src/targets/cloudfront.ts',
		names: new Set(['check_distribution', 'kvs_endpoint', 'xml_blocks', 'xml_text']),
		reason:
			'the postrender entry re-exports pre-#2598 snake_case backend/target helpers (`check_distribution`, `kvs_endpoint`, `xml_blocks`\u2026)'
	},
	{
		file: 'packages/router/src/index.ts',
		names: new Set(['match_path']),
		reason: "the router entry keeps match_path's pre-#2598 snake_case name"
	},
	{
		file: 'packages/tooling/src/cdn/index.ts',
		names: new Set(['read_directives']),
		reason: 'the tooling entry exports pre-#2598 snake_case e2e/CDN helpers (`read_directives`)'
	},
	{
		file: 'packages/tooling/src/e2e/index.ts',
		names: new Set([
			'document_stamp',
			'island_graph',
			'replayed_once',
			'stamp_document',
			'test_fetch',
			'while_open'
		]),
		reason:
			'the tooling entry exports pre-#2598 snake_case e2e/CDN helpers (`document_stamp`, `island_graph`, `replayed_once`\u2026)'
	},
	{
		file: 'packages/tooling/src/vitest/downloads.ts',
		names: new Set(['timeline_full']),
		reason: 'the tooling entry exports pre-#2598 snake_case e2e/CDN helpers (`timeline_full`)'
	},
	{
		file: 'packages/tooling/src/vitest/trace.ts',
		names: new Set(['trace_on_failure']),
		reason: 'the tooling entry exports pre-#2598 snake_case e2e/CDN helpers (`trace_on_failure`)'
	},
	{
		file: 'packages/tsdown-plugin-svelte/src/index.ts',
		names: new Set(['js_specifiers', 'strip_markup_ts']),
		reason:
			'the tsdown plugin entry keeps pre-#2598 snake_case transform helpers (`js_specifiers`, `strip_markup_ts`)'
	},
	{
		file: 'packages/tooling/src/e2e/browsers.ts',
		names: new Set([
			'console_text',
			'needs_attachment_downloads',
			'needs_cdp',
			'needs_js_self_profiling',
			'page_errors',
			'shares_report_links'
		]),
		reason:
			'`packages/tooling/src/e2e/browsers.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`console_text`, `needs_attachment_downloads`, `needs_cdp`\u2026) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/build.ts',
		names: new Set(['assert_e2e_output', 'build_app', 'e2e_output', 'global_build', 'sync_app']),
		reason:
			'`packages/tooling/src/e2e/build.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`assert_e2e_output`, `build_app`, `e2e_output`\u2026) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/config.ts',
		names: new Set(['e2e_browsers']),
		reason:
			'`packages/tooling/src/e2e/config.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`e2e_browsers`) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/downloads.ts',
		names: new Set(['hear_downloads']),
		reason:
			'`packages/tooling/src/e2e/downloads.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`hear_downloads`) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/packed.ts',
		names: new Set(['pack_ogygia', 'use_packed']),
		reason:
			'`packages/tooling/src/e2e/packed.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`pack_ogygia`, `use_packed`) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/routes.ts',
		names: new Set(['test_fetch', 'while_open']),
		reason:
			'`packages/tooling/src/e2e/routes.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`test_fetch`, `while_open`) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/server-log.ts',
		names: new Set([
			'append_server_log',
			'said_rules',
			'server_log',
			'server_log_since',
			'server_log_size'
		]),
		reason:
			'`packages/tooling/src/e2e/server-log.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`append_server_log`, `said_rules`, `server_log`\u2026) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/servers.ts',
		names: new Set(['spawn_server']),
		reason:
			'`packages/tooling/src/e2e/servers.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`spawn_server`) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/sim-observe.ts',
		names: new Set(['calm_actions', 'island_throws_by_design']),
		reason:
			'`packages/tooling/src/e2e/sim-observe.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`calm_actions`, `island_throws_by_design`) are kept for compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/sim-replay.ts',
		names: new Set(['eager_waits_for', 'judge_errors', 'judge_perf', 'perf_watch', 'sim_replay']),
		reason:
			'`packages/tooling/src/e2e/sim-replay.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its pre-#2598 snake_case helpers (`eager_waits_for`, `judge_errors`, `judge_perf`\u2026) are kept for compatibility'
	}
];

/** Public exports that keep a legacy name saying island; other public names say region. */
const LEGACY_ISLAND_EXPORTS: readonly Exemption[] = [
	{
		file: 'packages/compiler/src/ids.ts',
		names: new Set(['islandVirtualId']),
		reason:
			'`packages/compiler/src/ids.ts` still exports legacy island-named public names (`islandVirtualId`) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/compiler/src/index.ts',
		names: new Set([
			'ISLAND_DIR',
			'is_island_path',
			'islandChunkFileName',
			'islandId',
			'islandPublicUrl',
			'islandVirtualId'
		]),
		reason:
			'`packages/compiler/src/index.ts` still exports legacy island-named public names (`ISLAND_DIR`, `is_island_path`, `islandChunkFileName`\u2026) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/compiler/src/vite/index.ts',
		names: new Set(['islandChunkFileName', 'islandId', 'islandPublicUrl']),
		reason:
			'`packages/compiler/src/vite/index.ts` still exports legacy island-named public names (`islandChunkFileName`, `islandId`, `islandPublicUrl`) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/core/src/contract/index.ts',
		names: new Set(['ISLAND_SHEETS_EXPORT', 'IslandBarrel', 'IslandHazard']),
		reason:
			'`packages/core/src/contract/index.ts` still exports legacy island-named public names (`ISLAND_SHEETS_EXPORT`, `IslandBarrel`, `IslandHazard`) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/core/src/internal-instruments.ts',
		names: new Set(['IslandBarrel', 'IslandHazard', 'OG_PROFILE_ISLANDS', 'decode_island_graph']),
		reason:
			'`packages/core/src/internal-instruments.ts` still exports legacy island-named public names (`IslandBarrel`, `IslandHazard`, `OG_PROFILE_ISLANDS`\u2026) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/core/src/internal-server.ts',
		names: new Set([
			'IslandInteractivity',
			'IslandStat',
			'OG_PROFILE_ISLANDS',
			'is_islands_endpoint',
			'islands_endpoint'
		]),
		reason:
			'`packages/core/src/internal-server.ts` still exports legacy island-named public names (`IslandInteractivity`, `IslandStat`, `OG_PROFILE_ISLANDS`\u2026) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/insights/src/index.ts',
		names: new Set(['IslandBarrel', 'IslandCode', 'IslandHazard', 'IslandRow', 'KeptIsland']),
		reason:
			'`packages/insights/src/index.ts` still exports legacy island-named public names (`IslandBarrel`, `IslandCode`, `IslandHazard`\u2026) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/ogygia/src/internal/compiler-ids.ts',
		names: new Set(['islandVirtualId']),
		reason:
			'`packages/ogygia/src/internal/compiler-ids.ts` re-exports the legacy island-named public exports of @ogygia/core/@ogygia/compiler (`islandVirtualId`); kept for compatibility until the region rename'
	},
	{
		file: 'packages/ogygia/src/internal/compiler.ts',
		names: new Set([
			'ISLAND_DIR',
			'is_island_path',
			'islandChunkFileName',
			'islandId',
			'islandPublicUrl',
			'islandVirtualId'
		]),
		reason:
			'`packages/ogygia/src/internal/compiler.ts` re-exports the legacy island-named public exports of @ogygia/core/@ogygia/compiler (`ISLAND_DIR`, `is_island_path`, `islandChunkFileName`\u2026); kept for compatibility until the region rename'
	},
	{
		file: 'packages/ogygia/src/internal/instruments.ts',
		names: new Set(['IslandBarrel', 'IslandHazard', 'OG_PROFILE_ISLANDS', 'decode_island_graph']),
		reason:
			'`packages/ogygia/src/internal/instruments.ts` re-exports the legacy island-named public exports of @ogygia/core/@ogygia/compiler (`IslandBarrel`, `IslandHazard`, `OG_PROFILE_ISLANDS`\u2026); kept for compatibility until the region rename'
	},
	{
		file: 'packages/ogygia/src/internal/server.ts',
		names: new Set([
			'IslandInteractivity',
			'IslandStat',
			'OG_PROFILE_ISLANDS',
			'is_islands_endpoint',
			'islands_endpoint'
		]),
		reason:
			'`packages/ogygia/src/internal/server.ts` re-exports the legacy island-named public exports of @ogygia/core/@ogygia/compiler (`IslandInteractivity`, `IslandStat`, `OG_PROFILE_ISLANDS`\u2026); kept for compatibility until the region rename'
	},
	{
		file: 'packages/ogygia/src/vite.ts',
		names: new Set(['islandChunkFileName', 'islandId', 'islandPublicUrl']),
		reason:
			'`packages/ogygia/src/vite.ts` re-exports the legacy island-named public exports of @ogygia/core/@ogygia/compiler (`islandChunkFileName`, `islandId`, `islandPublicUrl`); kept for compatibility until the region rename'
	},
	{
		file: 'packages/tooling/src/e2e/index.ts',
		names: new Set(['island_graph']),
		reason:
			'`packages/tooling/src/e2e/index.ts` still exports legacy island-named public names (`island_graph`) from before the region wording (#2598); kept for API compatibility'
	},
	{
		file: 'packages/tooling/src/e2e/re.ts',
		names: new Set(['ISLAND_GRAPH_SCRIPT_G_RE', 'ISLAND_HINT_G_RE']),
		reason:
			'`packages/tooling/src/e2e/re.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its legacy island-named exports (`ISLAND_GRAPH_SCRIPT_G_RE`, `ISLAND_HINT_G_RE`) predate the region wording (#2598)'
	},
	{
		file: 'packages/tooling/src/e2e/sim-observe.ts',
		names: new Set(['ISLAND_THROWS_BY_DESIGN', 'island_throws_by_design']),
		reason:
			'`packages/tooling/src/e2e/sim-observe.ts` is an e2e harness entry behind the tooling `./e2e/*.ts` export; its legacy island-named exports (`ISLAND_THROWS_BY_DESIGN`, `island_throws_by_design`) predate the region wording (#2598)'
	}
];

/** Internal names that keep their pre-rule spelling, by file and kind. */
const LEGACY_SYMBOLS: readonly SymbolExemption[] = [
	{
		file: 'packages/compiler/src/fouc-css.ts',
		kind: 'function',
		names: new Set(['extractRawStyleBodies']),
		reason:
			'non-exported helper functions (`extractRawStyleBodies`) in `packages/compiler/src/fouc-css.ts` use camelCase names from before #2598'
	},
	{
		file: 'packages/compiler/src/region/transform.ts',
		kind: 'let',
		names: new Set(['DEFAULT_NORMALIZED']),
		reason:
			'pre-#2598 `let` bindings (`DEFAULT_NORMALIZED`) in `packages/compiler/src/region/transform.ts` use camelCase names'
	},
	{
		file: 'packages/compiler/src/region/transform.ts',
		kind: 'private',
		names: new Set(['#regionKey', '#wakeKey']),
		reason:
			'pre-#2598 private `#` fields/methods (`#regionKey`, `#wakeKey`) in `packages/compiler/src/region/transform.ts` use camelCase names'
	},
	{
		file: 'packages/compiler/src/transportables.ts',
		kind: 'function',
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
		reason:
			'non-exported helper functions (`classHasWireMember`, `exportedWireClasses`, `exportedWireClassesFromBody`\u2026) in `packages/compiler/src/transportables.ts` use camelCase names from before #2598'
	},
	{
		file: 'packages/compiler/src/vite/index.ts',
		kind: 'let',
		names: new Set(['libDir']),
		reason:
			'`libDir` is a shared producer/consumer key on the transform `ctx` (CONTRIBUTING.md naming exceptions)'
	},
	{
		file: 'packages/config/src/sim.ts',
		kind: 'module-const',
		names: new Set(['__OGYGIA_SIM_ENV__']),
		reason: '`__OGYGIA_SIM_ENV__` is a simulator build-time replacement global'
	},
	{
		file: 'packages/content/src/blocks.ts',
		kind: 'let',
		names: new Set(['Blocks']),
		reason:
			'pre-#2598 `let` bindings (`Blocks`) in `packages/content/src/blocks.ts` use camelCase names'
	},
	{
		file: 'packages/content/src/collection-base.ts',
		kind: 'private',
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
		reason:
			'pre-#2598 private `#` fields/methods (`#backlinkFrom`, `#backlinkIndex`, `#entryFrom`\u2026) in `packages/content/src/collection-base.ts` use camelCase names'
	},
	{
		file: 'packages/content/src/site/components/Search.svelte',
		kind: 'let',
		names: new Set(['Palette']),
		reason:
			'pre-#2598 `let` bindings (`Palette`) in `packages/content/src/site/components/Search.svelte` use camelCase names'
	},
	{
		file: 'packages/content/src/site/components/SearchPalette.svelte',
		kind: 'function',
		names: new Set(['searchField']),
		reason:
			'non-exported helper functions (`searchField`) in `packages/content/src/site/components/SearchPalette.svelte` use camelCase names from before #2598'
	},
	{
		file: 'packages/content/src/site/components/ShellBar.svelte',
		kind: 'function',
		names: new Set(['openMenu', 'openSearch']),
		reason:
			'non-exported helper functions (`openMenu`, `openSearch`) in `packages/content/src/site/components/ShellBar.svelte` use camelCase names from before #2598'
	},
	{
		file: 'packages/content/src/site/site.ts',
		kind: 'private',
		names: new Set(['#deriveCtx', '#prevNext']),
		reason:
			'pre-#2598 private `#` fields/methods (`#deriveCtx`, `#prevNext`) in `packages/content/src/site/site.ts` use camelCase names'
	},
	{
		file: 'packages/content/src/source.ts',
		kind: 'function',
		names: new Set(['defaultGlobIds', 'isRawSource']),
		reason:
			'non-exported helper functions (`defaultGlobIds`, `isRawSource`) in `packages/content/src/source.ts` use camelCase names from before #2598'
	},
	{
		file: 'packages/content/src/source.ts',
		kind: 'module-const',
		names: new Set(['filePathOf', 'stripExt']),
		reason: '`filePathOf` and `stripExt` are module-private helper functions from before #2598'
	},
	{
		file: 'packages/core/src/LateIsland.svelte',
		kind: 'let',
		names: new Set(['Component']),
		reason:
			'pre-#2598 `let` bindings (`Component`) in `packages/core/src/LateIsland.svelte` use camelCase names'
	},
	{
		file: 'packages/core/src/app-base.ts',
		kind: 'module-const',
		names: new Set(['__SVELTEKIT_PATHS_BASE__']),
		reason:
			"`__SVELTEKIT_PATHS_BASE__` is Kit's injected global name, mirroring the platform contract"
	},
	{
		file: 'packages/core/src/region.ts',
		kind: 'function',
		names: new Set(['isBinding']),
		reason:
			'non-exported helper functions (`isBinding`) in `packages/core/src/region.ts` use camelCase names from before #2598'
	},
	{
		file: 'packages/core/src/runtime/frame-nav.ts',
		kind: 'function',
		names: new Set(['sigOf']),
		reason:
			'non-exported helper functions (`sigOf`) in `packages/core/src/runtime/frame-nav.ts` use camelCase names from before #2598'
	},
	{
		file: 'packages/core/src/runtime/router-nav.ts',
		kind: 'module-const',
		names: new Set(['KitBoot']),
		reason: '`KitBoot` is a legacy adapter object name from before #2598'
	},
	{
		file: 'packages/core/src/runtime/viewport.ts',
		kind: 'let',
		names: new Set(['T']),
		reason:
			'pre-#2598 `let` bindings (`T`) in `packages/core/src/runtime/viewport.ts` use camelCase names'
	},
	{
		file: 'packages/core/src/server/rate-limit.ts',
		kind: 'private',
		names: new Set(['#windowMs']),
		reason:
			'pre-#2598 private `#` fields/methods (`#windowMs`) in `packages/core/src/server/rate-limit.ts` use camelCase names'
	},
	{
		file: 'packages/core/src/shims/kit-remote/paths-internal-stub.ts',
		kind: 'module-const',
		names: new Set([
			'__SVELTEKIT_APP_DIR__',
			'__SVELTEKIT_PATHS_ASSETS__',
			'__SVELTEKIT_PATHS_BASE__'
		]),
		reason:
			"`__SVELTEKIT_APP_DIR__`, `__SVELTEKIT_PATHS_BASE__` and `__SVELTEKIT_PATHS_ASSETS__` are Kit's injected global names"
	},
	{
		file: 'packages/devtools/src/devtools/Devtools.svelte',
		kind: 'let',
		names: new Set([
			'launchHover',
			'launchLift',
			'launchPos',
			'launchWrap',
			'winPos',
			'winResizeOff',
			'winSize'
		]),
		reason:
			'pre-#2598 `let` bindings (`launchHover`, `launchLift`, `launchPos`\u2026) in `packages/devtools/src/devtools/Devtools.svelte` use camelCase names'
	},
	{
		file: 'packages/devtools/src/devtools/PageTab.svelte',
		kind: 'let',
		names: new Set(['wrapW']),
		reason:
			'pre-#2598 `let` bindings (`wrapW`) in `packages/devtools/src/devtools/PageTab.svelte` use camelCase names'
	},
	{
		file: 'packages/devtools/src/devtools/SessionTab.svelte',
		kind: 'let',
		names: new Set(['tlW']),
		reason:
			'pre-#2598 `let` bindings (`tlW`) in `packages/devtools/src/devtools/SessionTab.svelte` use camelCase names'
	},
	{
		file: 'packages/devtools/src/devtools/TimelineTab.svelte',
		kind: 'let',
		names: new Set(['wrapW']),
		reason:
			'pre-#2598 `let` bindings (`wrapW`) in `packages/devtools/src/devtools/TimelineTab.svelte` use camelCase names'
	},
	{
		file: 'packages/devtools/src/devtools/profiler-base.ts',
		kind: 'module-const',
		names: new Set(['__OGYGIA_PROFILER_BASE__']),
		reason: '`__OGYGIA_PROFILER_BASE__` is a profiler build-time replacement global'
	},
	{
		file: 'packages/devtools/src/devtools/testing-script.ts',
		kind: 'module-const',
		names: new Set(['__og_engine_t0']),
		reason: "`__og_engine_t0` is the testing engine's injected start-time global"
	},
	{
		file: 'packages/devtools/src/profiler/amondin.ts',
		kind: 'let',
		names: new Set(['C']),
		reason:
			'pre-#2598 `let` bindings (`C`) in `packages/devtools/src/profiler/amondin.ts` use camelCase names'
	},
	{
		file: 'packages/devtools/src/profiler/index.ts',
		kind: 'let',
		names: new Set(['ogpB64']),
		reason:
			'pre-#2598 `let` bindings (`ogpB64`) in `packages/devtools/src/profiler/index.ts` use camelCase names'
	},
	{
		file: 'packages/devtools/src/profiler/storage/postgres.ts',
		kind: 'private',
		names: new Set(['#R', '#V']),
		reason:
			'pre-#2598 private `#` fields/methods (`#R`, `#V`) in `packages/devtools/src/profiler/storage/postgres.ts` use camelCase names'
	},
	{
		file: 'packages/devtools/src/profiler/storage/redis.ts',
		kind: 'private',
		names: new Set(['#R', '#RZ', '#V', '#VZ']),
		reason:
			'pre-#2598 private `#` fields/methods (`#R`, `#RZ`, `#V`\u2026) in `packages/devtools/src/profiler/storage/redis.ts` use camelCase names'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Flame.svelte',
		kind: 'function',
		names: new Set(['onClick', 'onMove']),
		reason:
			'non-exported helper functions (`onClick`, `onMove`) in `packages/devtools/src/profiler/ui/Flame.svelte` use camelCase names from before #2598'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Flame.svelte',
		kind: 'let',
		names: new Set(['resizeTick']),
		reason:
			'pre-#2598 `let` bindings (`resizeTick`) in `packages/devtools/src/profiler/ui/Flame.svelte` use camelCase names'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Treemap.svelte',
		kind: 'function',
		names: new Set(['onClick', 'onMove', 'zoomOut']),
		reason:
			'non-exported helper functions (`onClick`, `onMove`, `zoomOut`) in `packages/devtools/src/profiler/ui/Treemap.svelte` use camelCase names from before #2598'
	},
	{
		file: 'packages/devtools/src/profiler/ui/Treemap.svelte',
		kind: 'let',
		names: new Set(['resizeTick', 'rowSum']),
		reason:
			'pre-#2598 `let` bindings (`resizeTick`, `rowSum`) in `packages/devtools/src/profiler/ui/Treemap.svelte` use camelCase names'
	},
	{
		file: 'packages/devtools/src/profiler/ui/UploadForm.svelte',
		kind: 'function',
		names: new Set(['onFile']),
		reason:
			'non-exported helper functions (`onFile`) in `packages/devtools/src/profiler/ui/UploadForm.svelte` use camelCase names from before #2598'
	},
	{
		file: 'packages/devtools/src/profiler/ui/UploadForm.svelte',
		kind: 'let',
		names: new Set(['fileInput']),
		reason:
			'pre-#2598 `let` bindings (`fileInput`) in `packages/devtools/src/profiler/ui/UploadForm.svelte` use camelCase names'
	},
	{
		file: 'packages/image/src/server.ts',
		kind: 'let',
		names: new Set(['DISK']),
		reason:
			'pre-#2598 `let` bindings (`DISK`) in `packages/image/src/server.ts` use camelCase names'
	},
	{
		file: 'packages/postrender/src/views.ts',
		kind: 'module-const',
		names: new Set(['decodeURIComponent_safe']),
		reason:
			'`decodeURIComponent_safe` wraps the platform decodeURIComponent name and predates #2598'
	},
	{
		file: 'packages/rewrite/src/pass.ts',
		kind: 'module-const',
		names: new Set(['__OGYGIA_RULES__']),
		reason: '`__OGYGIA_RULES__` is the rules build-time replacement global'
	}
];

/** Option keys that keep their pre-rule spelling, by file and type. */
const LEGACY_OPTION_KEYS: readonly OptionKeyExemption[] = [
	{
		file: 'packages/barrels/src/options.ts',
		type: 'NormalizedOptions',
		keys: new Set(['follow_packages', 'importer_exclude', 'importer_include']),
		reason:
			'`NormalizedOptions` is the internal normalized barrels option shape whose fields importer_include/importer_exclude/follow_packages are snake_case'
	},
	{
		file: 'packages/compiler/src/kit.ts',
		type: 'KitConfig',
		keys: new Set(['inline_style_threshold']),
		reason:
			'`KitConfig` is the internal read Kit config with the snake_case field inline_style_threshold'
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
		reason:
			'`ResolvedOgygiaConfig` is the internal resolved Vite options shape with snake_case fields (rate_limit, session_cookie, \u2026)'
	},
	{
		file: 'packages/content/src/markdown/document.ts',
		type: 'DocumentOptions',
		keys: new Set(['code_ids', 'heading_ids']),
		reason:
			'`DocumentOptions` is an internal markdown document render options type with snake_case fields (heading_ids, code_ids)'
	},
	{
		file: 'packages/core/src/context-registry.ts',
		type: 'SetContextOptions',
		keys: new Set(['islands']),
		reason:
			'`SetContextOptions.islands` is the existing public setContext granularity marker; kept for API compatibility (#2598)'
	},
	{
		file: 'packages/core/src/runtime/concurrency.ts',
		type: 'GateOptions',
		keys: new Set(['deadline_ms']),
		reason:
			'`GateOptions` is an internal concurrency gate options type with the snake_case field deadline_ms'
	},
	{
		file: 'packages/core/src/server/capability-lifetime.ts',
		type: 'LifetimeSettings',
		keys: new Set(['region_ttl', 'renew_window']),
		reason:
			'`LifetimeSettings` is an internal capability lifetime settings type with snake_case fields (region_ttl, renew_window)'
	},
	{
		file: 'packages/core/src/server/vary-store.ts',
		type: 'StoresOptions',
		keys: new Set(['owner_scope', 'wait_until']),
		reason:
			'`StoresOptions` is an internal vary store options type with snake_case fields (owner_scope, wait_until)'
	},
	{
		file: 'packages/devtools/src/build/profiler-maps.ts',
		type: 'FillOptions',
		keys: new Set(['left_out']),
		reason:
			'`FillOptions` is an internal profiler-maps fill options type with the snake_case field left_out'
	},
	{
		file: 'packages/devtools/src/profiler/standalone.ts',
		type: 'StandaloneOptions',
		keys: new Set(['max_bytes', 'page_url']),
		reason:
			'`StandaloneOptions` is an internal profiler standalone options type with snake_case fields (page_url, max_bytes)'
	},
	{
		file: 'packages/insights/src/page-assets.ts',
		type: 'WeighOptions',
		keys: new Set(['budget_ms', 'contents_of', 'fetch_url', 'max_files', 'page_url']),
		reason:
			'`WeighOptions` is an internal insights page-assets weigh options type with snake_case fields (budget_ms, fetch_url, \u2026)'
	},
	{
		file: 'packages/postrender/src/deploy.ts',
		type: 'DeployOptions',
		keys: new Set(['max_value_bytes']),
		reason:
			'`DeployOptions` is an internal postrender deploy options type with the snake_case field max_value_bytes'
	},
	{
		file: 'packages/postrender/src/page-backend.ts',
		type: 'PageBackendOptions',
		keys: new Set(['build_tag']),
		reason:
			'`PageBackendOptions` is an internal postrender page backend options type with the snake_case field build_tag'
	},
	{
		file: 'packages/testing/src/index.ts',
		type: 'Budget',
		keys: new Set(['islandWakeMs']),
		reason:
			'`Budget.islandWakeMs` is the existing public budget option measuring island wake time; kept for API compatibility (#2598)'
	},
	{
		file: 'packages/testing/src/index.ts',
		type: 'OgygiaOptions',
		keys: new Set(['islandKey']),
		reason:
			'`OgygiaOptions.islandKey` is the existing public testing option naming the island-instance attribute; kept for API compatibility (#2598)'
	},
	{
		file: 'packages/tooling/src/cdn/cache.ts',
		type: 'CdnOptions',
		keys: new Set(['drop_stored', 'purge_delay']),
		reason:
			'`CdnOptions` is an internal tooling CDN options type with snake_case fields (purge_delay, drop_stored)'
	},
	{
		file: 'packages/tooling/src/e2e/servers.ts',
		type: 'SpawnServerOptions',
		keys: new Set(['timeout_ms']),
		reason:
			'`SpawnServerOptions` is an internal e2e server options type with the snake_case field timeout_ms'
	}
];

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

function ast_name(node: unknown): string | undefined {
	if (!node || typeof node !== 'object') return undefined;
	const n = node as { type?: string; name?: unknown; value?: unknown };
	if (n.type === 'Identifier' && typeof n.name === 'string') return n.name;
	if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
	return undefined;
}

function rel_file(file: string): string {
	const at = file.lastIndexOf('/packages/');
	if (at !== -1) return file.slice(at + 1);
	if (file.startsWith('packages/')) return file;
	return file;
}

function matches_file(file: string, expected: string): boolean {
	const rel = rel_file(file);
	return rel === expected || rel.endsWith(`/${expected}`);
}

function exempts(list: readonly Exemption[], file: string, name: string): boolean {
	return list.some((entry) => matches_file(file, entry.file) && entry.names.has(name));
}

function symbol_exempted(file: string, kind: SymbolKind, name: string): boolean {
	return LEGACY_SYMBOLS.some(
		(entry) => entry.kind === kind && matches_file(file, entry.file) && entry.names.has(name)
	);
}

function option_key_exempted(file: string, type: string, key: string): boolean {
	return LEGACY_OPTION_KEYS.some(
		(entry) => entry.type === type && matches_file(file, entry.file) && entry.keys.has(key)
	);
}

type Manifest = { name?: string; exports?: unknown };

const manifest_cache = new Map<string, Manifest | null>();

function manifest_of(dir: string): Manifest | null {
	const file = path.join(dir, 'package.json');
	if (manifest_cache.has(file)) return manifest_cache.get(file)!;
	let value: Manifest | null;
	try {
		value = JSON.parse(readFileSync(file, 'utf8')) as Manifest;
	} catch {
		value = null;
	}
	manifest_cache.set(file, value);
	return value;
}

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

function leaves(value: unknown): string[] {
	const targets: string[] = [];
	export_targets(value, targets);
	return targets;
}

function targets_for_entry(exports_: unknown, subpath: string): string[] {
	if (exports_ === undefined || exports_ === null) return [];
	if (typeof exports_ === 'string' || Array.isArray(exports_)) {
		return subpath === '.' ? leaves(exports_) : [];
	}
	const map = exports_ as Record<string, unknown>;
	const keys = Object.keys(map);
	if (!keys.some((key) => key.startsWith('.'))) {
		return subpath === '.' ? leaves(map) : [];
	}
	if (subpath in map) return leaves(map[subpath]);
	for (const [key, value] of Object.entries(map)) {
		const star = key.indexOf('*');
		if (star < 0) continue;
		const head = key.slice(0, star);
		const tail = key.slice(star + 1);
		if (subpath.startsWith(head) && subpath.endsWith(tail)) {
			const hole = subpath.slice(head.length, subpath.length - tail.length);
			return leaves(value).map((target) => target.replaceAll('*', hole));
		}
	}
	return [];
}

function source_files_for_entry(dir: string, exports_: unknown, subpath: string): string[] {
	const files = new Set<string>();
	for (const target of targets_for_entry(exports_, subpath)) {
		const source = source_of(dir, target);
		if (source) files.add(source);
	}
	return [...files];
}

type PackageInfo = {
	dir: string;
	workspace: boolean;
	entries: Set<string>;
	entry_patterns: RegExp[];
	bad_exports: string[];
};

function escape_regex(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function wildcard_source_pattern(dir: string, target: string): RegExp | null {
	const rel = target.replace(/^\.\//, '');
	if (!/^(?:src|dist)\//.test(rel) || !rel.includes('*')) return null;
	const stem = rel.replace(/^dist\//, 'src/').replace(/\.d\.ts$|\.(?:[cm]?[jt]s|tsx|svelte)$/, '');
	const parts = stem.split('*').map(escape_regex).join('[^/]+');
	const root = path.resolve(dir).replaceAll('\\', '/');
	return new RegExp(`^${escape_regex(root)}/${parts}\\.(?:ts|tsx|js|svelte)$`);
}

const package_cache = new Map<string, PackageInfo | null>();

function package_of(file: string): PackageInfo | null {
	const absolute = path.resolve(file);
	let dir = path.dirname(absolute);
	for (;;) {
		const manifest = path.join(dir, 'package.json');
		if (existsSync(manifest)) {
			if (package_cache.has(manifest)) return package_cache.get(manifest)!;
			let info: PackageInfo | null;
			const json = manifest_of(dir);
			if (!json) {
				info = null;
			} else {
				const entries = new Set<string>();
				const entry_patterns: RegExp[] = [];
				const bad_exports: string[] = [];
				const exports_ = json.exports;
				const add_target = (target: string): void => {
					if (target.includes('*')) {
						const pattern = wildcard_source_pattern(dir, target);
						if (pattern) entry_patterns.push(pattern);
						return;
					}
					const source = source_of(dir, target);
					if (source) entries.add(source);
				};
				if (exports_ && typeof exports_ === 'object' && !Array.isArray(exports_)) {
					for (const [key, value] of Object.entries(exports_)) {
						const targets = leaves(value);
						for (const target of targets) add_target(target);
						if (ISLAND.test(key) || targets.some((target) => ISLAND.test(target)))
							bad_exports.push(key);
					}
				} else if (typeof exports_ === 'string') {
					add_target(exports_);
					if (ISLAND.test(exports_)) bad_exports.push(exports_);
				} else {
					const single = source_of(dir, './src/index.ts');
					if (single) entries.add(single);
				}
				const name = json.name ?? '';
				const workspace = name === 'ogygia' || name.startsWith('@ogygia/');
				info = { dir, workspace, entries, entry_patterns, bad_exports };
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
	if (info.entries.size === 0 && info.entry_patterns.length === 0) return true;
	const absolute = path.resolve(file).replaceAll('\\', '/');
	return (
		info.entries.has(absolute) || info.entry_patterns.some((pattern) => pattern.test(absolute))
	);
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

const workspace_cache = new Map<string, Map<string, string>>();

function workspace_packages(packages_dir: string): Map<string, string> {
	if (workspace_cache.has(packages_dir)) return workspace_cache.get(packages_dir)!;
	const map = new Map<string, string>();
	try {
		for (const entry of readdirSync(packages_dir, { withFileTypes: true })) {
			if (!entry.isDirectory()) continue;
			const dir = path.join(packages_dir, entry.name);
			const manifest = manifest_of(dir);
			if (manifest?.name) map.set(manifest.name, dir);
		}
	} catch {
		// (no packages directory on this path: only relative re-exports resolve)
	}
	workspace_cache.set(packages_dir, map);
	return map;
}

function resolve_module(from: string, specifier: string): string | null {
	if (specifier.startsWith('.')) {
		const base = path.resolve(path.dirname(from), specifier);
		const candidates = [base];
		if (/\.[cm]?js$/.test(base)) {
			const stem = base.replace(/\.[cm]?js$/, '');
			candidates.push(`${stem}.ts`, `${stem}.tsx`);
		}
		candidates.push(
			`${base}.ts`,
			`${base}.tsx`,
			`${base}.js`,
			path.join(base, 'index.ts'),
			path.join(base, 'index.js')
		);
		for (const candidate of candidates) {
			try {
				if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
			} catch {
				// (a broken candidate is not a module)
			}
		}
		return null;
	}
	const rel = rel_file(from);
	const at = rel.indexOf('packages/');
	if (at === -1) return null;
	const root = from.slice(0, from.length - rel.length);
	const packages_dir = path.join(root, 'packages');
	const map = workspace_packages(packages_dir);
	for (const name of [...map.keys()].sort((a, b) => b.length - a.length)) {
		if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
		const dir = map.get(name)!;
		const subpath = specifier === name ? '.' : `.${specifier.slice(name.length)}`;
		const manifest = manifest_of(dir);
		if (!manifest) return null;
		const files = source_files_for_entry(dir, manifest.exports, subpath);
		if (files.length > 0) return files[0]!;
		const fallback = source_of(dir, './src/index.ts');
		return subpath === '.' && fallback ? fallback : null;
	}
	return null;
}

type Exported = { name: string; kind: string; init: Node | null };

function push_pattern_ids(node: AstNode | null | undefined, out: string[]): void {
	if (!node) return;
	switch (node.type) {
		case 'Identifier':
			if (typeof node.name === 'string') out.push(node.name);
			return;
		case 'ObjectPattern':
			for (const prop of (node.properties as AstNode[] | undefined) ?? []) {
				if (prop.type === 'RestElement') push_pattern_ids(prop.argument as AstNode, out);
				else push_pattern_ids(prop.value as AstNode, out);
			}
			return;
		case 'ArrayPattern':
			for (const element of (node.elements as (AstNode | null)[] | undefined) ?? [])
				push_pattern_ids(element, out);
			return;
		case 'RestElement':
			push_pattern_ids(node.argument as AstNode, out);
			return;
		case 'AssignmentPattern':
			push_pattern_ids(node.left as AstNode, out);
	}
}

function names_of(file: string, seen: Set<string>): Exported[] {
	if (seen.has(file) || !existsSync(file)) return [];
	seen.add(file);
	let program: AstNode;
	try {
		program = parseSync(file, readFileSync(file, 'utf8')).program as unknown as AstNode;
	} catch {
		return [];
	}
	const out: Exported[] = [];
	const add = (name: string | undefined, kind: string, init: Node | null = null): void => {
		if (!name || name === 'default') return;
		out.push({ name, kind, init });
	};
	for (const statement of (program.body as AstNode[] | undefined) ?? []) {
		if (statement.type === 'ExportNamedDeclaration') {
			const declaration = statement.declaration as AstNode | null;
			if (declaration?.type === 'VariableDeclaration') {
				for (const declarator of (declaration.declarations as AstNode[] | undefined) ?? []) {
					const names: string[] = [];
					push_pattern_ids(declarator.id as AstNode, names);
					for (const name of names) add(name, 'variable', (declarator.init as Node | null) ?? null);
				}
			} else if (declaration?.id) {
				const name = ast_name(declaration.id);
				const kind =
					declaration.type === 'ClassDeclaration'
						? 'class'
						: declaration.type === 'FunctionDeclaration'
							? 'function'
							: 'type';
				add(name, kind);
			}
			for (const specifier of (statement.specifiers as AstNode[] | undefined) ?? [])
				add(ast_name(specifier.exported), 'specifier');
		} else if (statement.type === 'ExportAllDeclaration') {
			if (statement.exported) {
				add(ast_name(statement.exported), 'specifier');
				continue;
			}
			const source = (statement.source as { value?: unknown } | undefined)?.value;
			if (typeof source !== 'string') continue;
			const target = resolve_module(file, source);
			if (target) out.push(...names_of(target, seen));
		}
	}
	return out;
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
		const checked_public = public_entry && !file_exempt;
		const report = (node: Node, message: string): void => {
			context.report({ node, message });
		};

		const check_exported = (name: string, node: Node, kind: string, init?: Node | null): void => {
			if (name === 'default' || !checked_public) return;
			const problems: string[] = [];
			if (!exempts(LEGACY_PUBLIC_EXPORTS, file, name)) {
				let ok: boolean;
				if (kind === 'class') ok = PASCAL.test(name) || WRAPPER.test(name);
				else if (kind === 'variable')
					ok =
						CAMEL.test(name) ||
						SCREAMING.test(name) ||
						(PASCAL.test(name) && class_like_init(init));
				else
					ok = CAMEL.test(name) || PASCAL.test(name) || SCREAMING.test(name) || WRAPPER.test(name);
				if (!ok)
					problems.push(
						MESSAGE_CASE(
							name,
							kind === 'class'
								? 'PascalCase'
								: kind === 'variable'
									? 'camelCase or SCREAMING_SNAKE_CASE'
									: 'camelCase or PascalCase'
						)
					);
			}
			if (ISLAND.test(name) && !exempts(LEGACY_ISLAND_EXPORTS, file, name))
				problems.push(MESSAGE_ISLAND(name, 'a public name'));
			if (problems.length > 0) report(node, problems.join(' '));
		};

		const check_option_type = (node: Node): void => {
			const name = (node.id as { name?: string } | undefined)?.name;
			if (!name || !OPTION_TYPE.test(name)) return;
			const keys: { key: string; node: Node }[] = [];
			option_property_keys((node.body ?? node.typeAnnotation) as Node, keys);
			for (const { key, node: key_node } of keys) {
				const problems: string[] = [];
				if (!option_key_exempted(file, name, key) && !CAMEL.test(key))
					problems.push(MESSAGE_CASE(key, 'camelCase'));
				if (ISLAND.test(key) && !option_key_exempted(file, name, key))
					problems.push(MESSAGE_ISLAND(key, 'an option key'));
				if (problems.length > 0) report(key_node, problems.join(' '));
			}
		};

		const export_declaration = (declaration: Node): void => {
			const kind =
				declaration.type === 'ClassDeclaration'
					? 'class'
					: declaration.type === 'FunctionDeclaration'
						? 'function'
						: declaration.type === 'VariableDeclaration'
							? 'variable'
							: 'type';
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
					const component = base.slice(0, -'.svelte'.length);
					if (!PASCAL.test(component)) report(program, MESSAGE_CASE(component, 'PascalCase'));
				}
				if (info) {
					for (const entry of info.bad_exports) report(program, MESSAGE_PACKAGE_EXPORTS(entry));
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
			ExportAllDeclaration(node: Node) {
				if (!checked_public) return;
				const exported = node.exported as Node | undefined;
				if (exported) {
					const name = ast_name(exported);
					if (name !== undefined) check_exported(name, exported, 'specifier');
					return;
				}
				const source = (node.source as { value?: unknown } | undefined)?.value;
				if (typeof source !== 'string') return;
				const target = resolve_module(file, source);
				if (!target) return;
				const seen_names = new Set<string>();
				for (const entry of names_of(target, new Set())) {
					if (seen_names.has(entry.name)) continue;
					seen_names.add(entry.name);
					check_exported(entry.name, node, entry.kind, entry.init);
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
				if (name === undefined || SNAKE.test(name)) return;
				if (symbol_exempted(file, 'function', name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'snake_case'));
			},
			FunctionExpression(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined || SNAKE.test(name)) return;
				if (symbol_exempted(file, 'function', name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'snake_case'));
			},
			ClassDeclaration(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined || PASCAL.test(name) || WRAPPER.test(name)) return;
				report(node.id as Node, MESSAGE_CASE(name, 'PascalCase'));
			},
			ClassExpression(node: Node) {
				if (is_exported_declaration(node)) return;
				const name = (node.id as Node | null | undefined)?.name as string | undefined;
				if (name === undefined || PASCAL.test(name) || WRAPPER.test(name)) return;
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
						if (symbol_exempted(file, 'module-const', name)) continue;
						report(id, MESSAGE_CASE(name, 'SCREAMING_SNAKE_CASE or snake_case'));
					} else {
						if (exported || SNAKE.test(name)) continue;
						if (symbol_exempted(file, 'let', name)) continue;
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
			if (symbol_exempted(file, 'private', `#${name}`)) return;
			report(key, MESSAGE_CASE(`#${name}`, 'snake_case'));
		}
	}
};
