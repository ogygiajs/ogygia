/**
 * THE BOOT'S LINK: the boot helpers, session state and boot features the runtime's lazy chunks (the
 * hydrate core, the router's navigation, interaction replay) use. The boot hands it to each as it
 * imports it (`m.init(link_boot())`), and they never import these modules: a module the boot and a
 * lazy chunk both import is shared, and Kit's client build (`preserveEntrySignatures: 'strict'`)
 * forbids the runtime chunk from exporting it, so the bundler splits every such module into a file
 * of its own (the runtime's boot arrived as nine). `test/runtime-boot-svelte-free.test.ts` pins that
 * no lazy chunk imports a boot module. A place for a feature the build leaves out holds `null`.
 *
 * The link is a list, read by number (`boot_link()[L_PROPS_SIDECAR_OF]`, ./boot-link-index.ts), so
 * no helper's name ships: its places are this tuple's, in order.
 */
import { STALE } from '@ogygia/machine';
import { create_soft_refresh } from './soft-refresh.ts';
import { kit_hydrates_page } from './kit-boot.ts';
import { KitBoot, kit_meta_of } from '../wire-markup.ts';
import { HAS } from 'ogygia:boot';
import type {
	L_KIT_BOOT,
	L_REGISTER_ISLAND_GRAPH,
	L_IS_WARMED_MODULE,
	L_WARM_ISLAND_MODULE,
	L_RUNS_ENTRY,
	L_NOTE_ENTRY_LOCATION,
	L_PARSE_PAGE_DOCUMENT,
	L_VOUCH_PAGE_ANSWER,
	L_REGIONS_IN_SHADOW,
	L_SHEETS_IN_USE,
	L_YIELD_TASK,
	L_ADOPT_RESPONSE,
	L_LOAD_SLOT,
	L_PRIORITY,
	L_FETCH_PRIORITY_OF,
	L_LOAD_DEVALUE,
	L_NEEDS_DEVALUE,
	L_STALE,
	L_SOFT,
	L_SRCSET_CANDIDATES,
	L_REACH,
	L_PARKED_SHEET
} from './boot-link-index.ts';
import { lazy_hooks } from 'ogygia:boot/hooks';
import {
	forms,
	frames,
	interaction,
	lakes,
	morph,
	router,
	wire_classes
} from 'ogygia:boot/feature-code';
import {
	F_FORMS,
	F_FRAMES,
	F_GRAPH,
	F_INTERACTION,
	F_LAKES,
	F_MORPH,
	F_NAV,
	F_ROUTER,
	F_WIRE_CLASSES
} from '../contract/features.ts';
import { ABSOLUTE_URL_SCHEME } from './region-endpoint-url.ts';
import { is_warmed_module, warm_island_module } from './island-warm.ts';
import { register_island_graph } from './island-graph-preload.ts';
import { note_entry_location } from './entry-locations.ts';
import { NEED_ENV, provide_need } from './region-needs.ts';
import { import_again } from './import-again.ts';
import {
	is_deferred,
	ours_on_kit_document,
	region_ssr_truncated,
	runs_entry
} from './region-attrs.ts';
import { props_sidecar_of } from './sidecar.ts';
import {
	init_shadow_registries,
	noscript_ready,
	parse_page_document,
	parse_region_html,
	set_inner_html,
	vouch_page_answer,
	vouch_page_html
} from './html-sink.ts';
import { runtime_session } from './session.ts';
import { regions_in_shadow } from './connected.ts';
import { REACH } from './region-reach.ts';
import { sleep_watch } from './drift-watch.ts';
import { scrolled } from './scrolled.ts';
import { answer_slots, give_answer_slots } from './slot-keep.ts';
import { parked_sheet, sheets_in_use } from './region-sheets.ts';
import { yield_task } from './schedule.ts';
import {
	is_self_owned,
	record_server_body,
	server_body_attributes,
	server_body_child,
	walk_enters
} from './ownership.ts';
import { LoadSlot } from './load-scheduler.ts';
import { adopt_response, server_channel } from './response-mark.ts';
import { fetch_priority_of, PRIORITY } from './load-class.ts';
import { load_devalue, devalue, with_devalue, needs_devalue } from './devalue-lane.ts';
import { OgygiaError, warn } from '../messages/core.ts';
import { wire_codec } from './wire-on-use.ts';
import { srcset_candidates } from '../srcset.ts';
import { VIEW_LINK, type ViewLink } from './view-id.ts';

provide_need(
	NEED_ENV,
	import_again(() => import('./env-need.ts'))
);

type Lakes = typeof import('./lakes.ts');
type Forms = typeof import('./form-continuity.ts');
type SourceFrames = typeof import('./frames.ts');

/** A place only the page navigation (./router-nav.ts) reads: `null` in a build with neither the
 *  router nor the MPA handle, the two that load it (`F_NAV`, ../contract/features.ts). */
export type Nav<T> = T | null;

/** The navigation's places ({@link Nav}), by their index (./boot-link-index.ts). */
export type NavPlace =
	| typeof L_KIT_BOOT
	| typeof L_REGISTER_ISLAND_GRAPH
	| typeof L_IS_WARMED_MODULE
	| typeof L_WARM_ISLAND_MODULE
	| typeof L_RUNS_ENTRY
	| typeof L_NOTE_ENTRY_LOCATION
	| typeof L_PARSE_PAGE_DOCUMENT
	| typeof L_VOUCH_PAGE_ANSWER
	| typeof L_REGIONS_IN_SHADOW
	| typeof L_SHEETS_IN_USE
	| typeof L_YIELD_TASK
	| typeof L_ADOPT_RESPONSE
	| typeof L_LOAD_SLOT
	| typeof L_PRIORITY
	| typeof L_FETCH_PRIORITY_OF
	| typeof L_LOAD_DEVALUE
	| typeof L_NEEDS_DEVALUE
	| typeof L_STALE
	| typeof L_SOFT
	| typeof L_SRCSET_CANDIDATES
	| typeof L_REACH
	| typeof L_PARKED_SHEET;

export type BootLink = [
	kit_hydrates_page: typeof import('./kit-boot.ts').kit_hydrates_page,
	KitBoot: Nav<{ document_has(doc: ParentNode): boolean }>,
	ABSOLUTE_URL_SCHEME: RegExp,
	register_island_graph: Nav<typeof import('./island-graph-preload.ts').register_island_graph>,
	is_warmed_module: Nav<typeof import('./island-warm.ts').is_warmed_module>,
	warm_island_module: Nav<typeof import('./island-warm.ts').warm_island_module>,
	runs_entry: Nav<typeof import('./region-attrs.ts').runs_entry>,
	note_entry_location: Nav<typeof import('./entry-locations.ts').note_entry_location>,
	props_sidecar_of: typeof import('./sidecar.ts').props_sidecar_of,
	parse_region_html: typeof import('./html-sink.ts').parse_region_html,
	parse_page_document: Nav<typeof import('./html-sink.ts').parse_page_document>,
	init_shadow_registries: typeof import('./html-sink.ts').init_shadow_registries,
	set_inner_html: typeof import('./html-sink.ts').set_inner_html,
	vouch_page_answer: Nav<typeof import('./html-sink.ts').vouch_page_answer>,
	vouch_page_html: typeof import('./html-sink.ts').vouch_page_html,
	runtime_session: typeof import('./session.ts').runtime_session,
	regions_in_shadow: Nav<typeof import('./connected.ts').regions_in_shadow>,
	sheets_in_use: Nav<typeof import('./region-sheets.ts').sheets_in_use>,
	yield_task: Nav<typeof import('./schedule.ts').yield_task>,
	hooks: import('../contract/runtime-hooks.ts').LazyHooks | 0,
	/** DOM ownership (./ownership.ts): which children Svelte's walk enters, and self-owned elements */
	walk_enters: typeof import('./ownership.ts').walk_enters,
	is_self_owned: typeof import('./ownership.ts').is_self_owned,
	/** `<body>`'s two owners (./ownership.ts): the router's record of what the server sent it */
	record_server_body: typeof import('./ownership.ts').record_server_body,
	server_body_attributes: typeof import('./ownership.ts').server_body_attributes,
	server_body_child: typeof import('./ownership.ts').server_body_child,
	/** a document's side channels, the server's own only (./response-mark.ts, RESPONSE-MARK) */
	server_channel: typeof import('./response-mark.ts').server_channel,
	/** the kept runtime script takes the next response's mark and code origins (./response-mark.ts) */
	adopt_response: Nav<typeof import('./response-mark.ts').adopt_response>,
	/** the load scheduler's queue (./load-scheduler.ts), and a load class as a flight priority and
	 *  as a fetch priority (./load-class.ts) */
	LoadSlot: Nav<typeof import('./load-scheduler.ts').LoadSlot>,
	PRIORITY: Nav<typeof import('./load-class.ts').PRIORITY>,
	fetch_priority_of: Nav<typeof import('./load-class.ts').fetch_priority_of>,
	/** devalue, loaded when a page needs it (./devalue-lane.ts) */
	load_devalue: Nav<typeof import('./devalue-lane.ts').load_devalue>,
	devalue: typeof import('./devalue-lane.ts').devalue,
	with_devalue: typeof import('./devalue-lane.ts').with_devalue,
	needs_devalue: Nav<typeof import('./devalue-lane.ts').needs_devalue>,
	/** the runtime's messages (../messages/core.ts), as a lazy chunk throws and logs them (../messages/lazy.ts) */
	OgygiaError: typeof import('../messages/core.ts').OgygiaError,
	warn: typeof import('../messages/core.ts').warn,
	/** what a machine's task answers once its visit is left (`@ogygia/machine`, which the boot runs on) */
	STALE: Nav<typeof import('@ogygia/machine').STALE>,
	/** the page's soft refresh (./soft-refresh.ts): `invalidateAll`, with the router or without it */
	soft: Nav<import('./soft-refresh.ts').SoftRefresh>,
	is_deferred: typeof import('./region-attrs.ts').is_deferred,
	ours_on_kit_document: typeof import('./region-attrs.ts').ours_on_kit_document,
	region_ssr_truncated: typeof import('./region-attrs.ts').region_ssr_truncated | null,
	morph: typeof import('./morph.ts').morph_children | null,
	sync_attributes: typeof import('./morph.ts').sync_attributes | null,
	lake_hold: Lakes['hold'] | null,
	lake_release: Lakes['release'] | null,
	lake_settle_in: Lakes['settle_in'] | null,
	forms_snapshot: Forms['snapshot_forms'] | null,
	forms_restore: Forms['arm_form_restore'] | null,
	frames_subscribe: SourceFrames['subscribe'] | null,
	frames_peek: SourceFrames['peek'] | null,
	frames_ticket: SourceFrames['ticket'] | null,
	frames_stream: SourceFrames['stream'] | null,
	router_on: 0 | 1,
	jump_to_hash: typeof import('./router.ts').jump_to_hash | null,
	fragment_target: typeof import('./fragment.ts').fragment_target | null,
	resolve_address: typeof import('./interaction.ts').resolve_address | null,
	wire_codec: typeof import('./wire-on-use.ts').wire_codec,
	srcset_candidates: Nav<typeof import('../srcset.ts').srcset_candidates>,
	page_classes_for: typeof import('./wire-classes.ts').page_classes_for | null,
	page_values_ready: typeof import('./wire-classes.ts').page_values_ready | null,
	page_value_reviver: typeof import('./wire-classes.ts').page_value_reviver | null,
	page_applied: typeof import('./wire-classes.ts').page_applied | null,
	page_text_ready: typeof import('./wire-classes.ts').page_text_ready | null,
	reach: Nav<typeof import('./region-reach.ts').REACH>,
	sleep_watch: typeof import('./drift-watch.ts').sleep_watch,
	scrolled: typeof import('./scrolled.ts').scrolled,
	answer_slots: typeof import('./slot-keep.ts').answer_slots,
	give_answer_slots: typeof import('./slot-keep.ts').give_answer_slots,
	noscript_ready: typeof import('./html-sink.ts').noscript_ready,
	parked_sheet: Nav<typeof import('./region-sheets.ts').parked_sheet>,
	view?: ViewLink
];

/** The boot's link as the page navigation reads it: its own places filled (./lazy-link.ts `nav_link`). */
export type NavLink = {
	[K in keyof BootLink]: K extends `${NavPlace}` ? NonNullable<BootLink[K]> : BootLink[K];
};

const KIT_PAGES = typeof __OGYGIA_KIT_PAGES__ !== 'undefined' ? __OGYGIA_KIT_PAGES__ : true;
const FORMS_ON =
	typeof __OGYGIA_CONTINUITY_FORMS__ !== 'undefined' ? __OGYGIA_CONTINUITY_FORMS__ : true;
const KIT_META = { document_has: (doc: ParentNode): boolean => kit_meta_of(doc) === true };
const no_kit = (): boolean => false;
const no_graph: typeof register_island_graph = () => {};
const kit_boot = (): { document_has(doc: ParentNode): boolean } => (KIT_PAGES ? KitBoot : KIT_META);
const graph_reader = (): typeof register_island_graph =>
	HAS & F_GRAPH ? register_island_graph : no_graph;

/** A lazy chunk, as the boot imports it: it takes the boot's link (./lazy-link.ts `init`). */
export type LazyChunk = { init(link: BootLink): void };
const VIEWS = typeof __OGYGIA_VIEWS__ !== 'undefined' ? __OGYGIA_VIEWS__ : false;

let made: BootLink | null = null;

/** `chunk`, handed the boot's link: every import of a lazy chunk the boot makes ends here. */
export function linked<T extends LazyChunk>(chunk: T): T {
	chunk.init(link_boot());
	return chunk;
}

/** The boot's link (made on first ask, then the same list): what the boot hands each lazy chunk it
 *  imports. A test that imports a lazy module without booting hands it this too. */
export function link_boot(): BootLink {
	if (VIEWS && made === null) (made = make_boot_link()).push(VIEW_LINK);
	return (made ??= make_boot_link());
}

/** A boot link, made from the build's word as it stands (its soft refresh a new machine): the boot
 *  makes one ({@link link_boot}). */
export function make_boot_link(): BootLink {
	return [
		KIT_PAGES ? kit_hydrates_page : no_kit,
		HAS & F_NAV ? kit_boot() : null,
		ABSOLUTE_URL_SCHEME,
		HAS & F_NAV ? graph_reader() : null,
		HAS & F_NAV ? is_warmed_module : null,
		HAS & F_NAV ? warm_island_module : null,
		HAS & F_NAV ? runs_entry : null,
		HAS & F_NAV ? note_entry_location : null,
		props_sidecar_of,
		parse_region_html,
		HAS & F_NAV ? parse_page_document : null,
		init_shadow_registries,
		set_inner_html,
		HAS & F_NAV ? vouch_page_answer : null,
		vouch_page_html,
		runtime_session,
		HAS & F_NAV ? regions_in_shadow : null,
		HAS & F_NAV ? sheets_in_use : null,
		HAS & F_NAV ? yield_task : null,
		lazy_hooks,
		walk_enters,
		is_self_owned,
		record_server_body,
		server_body_attributes,
		server_body_child,
		server_channel,
		HAS & F_NAV ? adopt_response : null,
		HAS & F_NAV ? LoadSlot : null,
		HAS & F_NAV ? PRIORITY : null,
		HAS & F_NAV ? fetch_priority_of : null,
		HAS & F_NAV ? load_devalue : null,
		devalue,
		with_devalue,
		HAS & F_NAV ? needs_devalue : null,
		OgygiaError,
		warn,
		HAS & F_NAV ? STALE : null,
		HAS & F_NAV ? create_soft_refresh() : null,
		is_deferred,
		KIT_PAGES ? ours_on_kit_document : no_kit,
		import.meta.env.DEV ? region_ssr_truncated : null,
		HAS & F_MORPH ? morph.morph_children : null,
		HAS & F_MORPH ? morph.sync_attributes : null,
		HAS & F_LAKES ? lakes.hold : null,
		HAS & F_LAKES ? lakes.release : null,
		HAS & F_LAKES ? lakes.settle_in : null,
		HAS & F_FORMS && FORMS_ON ? forms.snapshot_forms : null,
		HAS & F_FORMS && FORMS_ON ? forms.arm_form_restore : null,
		HAS & F_FRAMES ? (frames as unknown as SourceFrames).subscribe : null,
		HAS & F_FRAMES ? (frames as unknown as SourceFrames).peek : null,
		HAS & F_FRAMES ? frames.ticket : null,
		HAS & F_FRAMES ? (frames as unknown as SourceFrames).stream : null,
		HAS & F_ROUTER ? 1 : 0,
		HAS & F_ROUTER ? router.jump_to_hash : null,
		HAS & F_ROUTER ? router.fragment_target : null,
		HAS & F_INTERACTION ? interaction.resolve_address : null,
		wire_codec,
		HAS & F_NAV ? srcset_candidates : null,
		HAS & F_WIRE_CLASSES ? wire_classes.page_classes_for : null,
		HAS & F_WIRE_CLASSES ? wire_classes.page_values_ready : null,
		HAS & F_WIRE_CLASSES ? wire_classes.page_value_reviver : null,
		HAS & F_WIRE_CLASSES ? wire_classes.page_applied : null,
		HAS & F_WIRE_CLASSES ? wire_classes.page_text_ready : null,
		HAS & F_NAV ? REACH : null,
		sleep_watch,
		scrolled,
		answer_slots,
		give_answer_slots,
		noscript_ready,
		HAS & F_NAV ? parked_sheet : null
	];
}
