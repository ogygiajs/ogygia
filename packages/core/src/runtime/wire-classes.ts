import { plainFlights } from '@ogygia/machine';
import { wire_loaders, wire_all } from 'ogygia:region';
import { import_again, import_dropped } from './import-again.ts';
import { browser_offline } from './network.ts';
import { class_download_failure, give_up_class, note_class_download } from '../class-downloads.ts';
import { props_sidecar_of } from './sidecar.ts';
import { yield_task } from './schedule.ts';
import { download } from '../policies.ts';
import { OgygiaError } from '../messages/core.ts';
import { OG_WIRE, OGYGIA_PROVIDE, OGYGIA_PROVIDE_PAGE } from '../wire-markup.ts';

const loaders = wire_loaders;
const paths = Object.keys(loaders);
const imports: ReadonlyMap<string, { load?: () => Promise<unknown> }> = new Map(
	paths.map((p) => [p, {}])
);
const loads = plainFlights({
	name: 'wire class',
	run: (path: string) => {
		const slot = imports.get(path)!;
		if (!slot.load) {
			const [load, file, base] = loaders[path]!;
			slot.load = import_again(load, undefined, file, base);
		}
		return yield_task().then(slot.load);
	},
	retry: download
});

function load(path: string): Promise<unknown> {
	if (!loaders[path]) return Promise.resolve();
	return loads.get(path).then(
		() => note_class_download(path, undefined),
		(failure: unknown) => note_class_download(path, failure)
	);
}

function scan(text: string | null | undefined, want: Set<string>): void {
	if (!text) return;
	for (const p of paths) if (!want.has(p) && text.indexOf(`"${p}#`) !== -1) want.add(p);
}

let seed_classes: { doc: Document; want: Set<string> } | null = null;
function classes_in_seeds(doc: Document): Set<string> {
	if (seed_classes?.doc === doc) return seed_classes.want;
	const want = new Set<string>();
	for (const s of doc.querySelectorAll(
		'script[type="application/ogygia-page"], script[type="application/ogygia-remote"]'
	))
		scan(s.textContent, want);
	seed_classes = { doc, want };
	return want;
}
if (typeof document !== 'undefined')
	// oxlint-disable-next-line ogygia/owned-effects -- the module's own cache reset on each page swap, once per module: it lives as long as the document
	document.addEventListener('og:after-swap', () => (seed_classes = null));

/**
 * The classes the seeds of `doc` (a navigation's or a soft refresh's incoming document) hold,
 * loaded before the router reads them (#2289). A class whose module still did not load, after its
 * loads' own tries, is given up (said once, how it failed): the seed then reads with its values
 * missing, never left unread with no wake to read it again.
 */
export async function page_classes_for(doc: Document): Promise<void> {
	if (!paths.length) return;
	const want = classes_in_seeds(doc);
	if (!want.size) return;
	await Promise.all([...want].map(load));
	for (const path of want) {
		const failure = class_download_failure(path);
		if (failure === undefined) continue;
		const verdict = browser_offline() || (await import_dropped(failure)) ? 'dropped' : 'answered';
		if (give_up_class(path, verdict))
			console.error(
				new OgygiaError('transportable_class_missing', { tag: path, failure: verdict }),
				failure
			);
	}
}

/** The loads this island's props, context and page seeds need, or `null` when none (the common
 *  case: an app without transportables, or an island that carries none). */
export function wire_classes_for(region: Element): Promise<unknown> | null {
	if (!paths.length) return null;
	const want = new Set<string>();
	if (wire_all) for (const p of paths) want.add(p);
	else {
		const stamp = props_sidecar_of(region)?.getAttribute(OG_WIRE);
		if (stamp) for (const p of stamp.split(' ')) if (p) want.add(p);
		for (let el = region.parentElement; el; el = el.parentElement)
			if (el.tagName === 'OGYGIA-PROVIDE')
				scan(el.querySelector(`:scope > script[${OGYGIA_PROVIDE}]`)?.textContent, want);
		const doc = region.ownerDocument;
		scan(doc.querySelector(`script[${OGYGIA_PROVIDE_PAGE}]`)?.textContent, want);
		for (const p of classes_in_seeds(doc)) want.add(p);
	}
	if (!want.size) return null;
	const pending: Promise<unknown>[] = [];
	for (const p of want) pending.push(load(p));
	return Promise.all(pending);
}
