/**
 * RewriteScan (internal/formal/designs/RewriteScan.tla, promises/RewriteScanPromise.tla) on the
 * real `scan`, as the rewrite's pass drives it on a streamed page: one scan state for the response,
 * one `scan` call per chunk, with the match of `rewrite({ match: 'x-' })`. The page writes its
 * markup a piece at a time (a table, a cell in it, text straight in a table, a table's end, a
 * matched element and its end, a comment and its end, a matched element inside a comment) and sends
 * what it wrote as a chunk, in every order the design allows. Each matched element has a name of
 * its own (`<x-a>`, `<x-b>`…), so what the scan says of it is known element by element.
 */
import { always, can, model, notChecked, pick, reaches, state } from 'anumana';
import { matcher, scan, scan_state, type Scanned, type ScanState } from '../../src/scan.ts';

const MAX_PIECES = 7;
const MAX_DEPTH = 3;
const X = matcher('x-');
const NAMES = 'abcdefg';

type Piece =
	| 'table'
	| 'cell'
	| 'cell_end'
	| 'text'
	| 'table_end'
	| 'host'
	| 'host_end'
	| 'comment'
	| 'hidden'
	| 'comment_end';
type Open = 'table' | 'cell' | 'host';
type Said = 'found' | 'refused' | 'split';

/** The markup each piece writes; a matched element's name is filled in. */
const MARKUP: Readonly<Record<Piece, string>> = {
	table: '<table>',
	cell: '<tr><td>',
	cell_end: '</td></tr>',
	text: 'A',
	table_end: '</table>',
	host: '<x-$>',
	host_end: '</x-$>',
	comment: '<!-- ',
	hidden: '<x-$></x-$>',
	comment_end: ' -->'
};

/** A matched element the page wrote, as the browser reads the page, and what the scan said of it. */
interface Host {
	name: string;
	/** written inside a comment */
	hid: boolean;
	/** a doubt reached it: a table whose text the browser moved out was open as it opened, began
	 *  while it was open, or was open as it closed */
	doubted: boolean;
	/** a chunk boundary cut it */
	cut: boolean;
	/** its end tag was written */
	closed: boolean;
	/** its end tag was sent to the scan */
	told: boolean;
	/** written inside a comment an earlier chunk opened */
	carried: boolean;
	said: Said[];
}

/** The page written so far, the real scan reading it chunk by chunk, and what the scan said. */
class ScanWorld {
	#scan: ScanState = scan_state(true);
	/** What was written since the last chunk. Like the design, two runs that differ only in it
	 *  count as one: the page's open elements, comment and hosts say what it did. */
	#unsent = '';
	page = state({
		/** the elements the page has open, outermost first */
		open: [] as Open[],
		comment: false,
		/** the comment's `<!--` went out in an earlier chunk (the design's `scom`) */
		comment_sent: false,
		/** the places in `open` (from 1) of the tables whose text the browser moved out */
		moved: [] as number[],
		hosts: [] as Host[],
		written: 0,
		/** some of it is not sent yet */
		unsent: false,
		/** a chunk said safe for a script ended inside a comment or a matched element */
		unsafe: false,
		/** an element found was not one whole element the page wrote, or had a failure */
		torn: false,
		/** In this step: an element was found after a doubt had begun and ended. */
		found_after_doubt: false,
		/** In this step: an element a doubt reached was refused. */
		doubted_refused: false,
		/** In this step: the chunk sent ended inside a matched element, which the scan said split. */
		split_said: false,
		/** In this step: tags inside a comment an earlier chunk opened were sent, and the scan said
		 *  nothing of them. */
		carried_hidden: false
	});

	constructor() {
		state(this.#code_view.bind(this), 'scan state');
	}

	write(): void {
		this.#new_step();
		if (this.page.written >= MAX_PIECES) return;
		const legal = this.#legal();
		if (legal.length === 0) return;
		const piece = pick(...(legal as [Piece, ...Piece[]]));
		this.page.written++;
		this.#apply(piece);
		if (pick('kept', 'sent') === 'sent') this.#send();
	}

	/** The page sends what it wrote since the last chunk, and the scan reads it (or holds it
	 *  unread). */
	#send(): void {
		const chunk = this.#unsent;
		this.#unsent = '';
		this.page.unsent = false;
		const out = scan(chunk, X, this.#scan, false);
		const open = this.#open_host();
		if (open !== undefined) open.cut = true;
		this.#hear(chunk, out);
		if (out.safe && (this.page.comment || open !== undefined)) this.page.unsafe = true;
		if (open?.said.includes('split') === true) this.page.split_said = true;
		for (const h of this.page.hosts) this.#tell(h);
		if (this.page.comment) this.page.comment_sent = true;
	}

	found(): boolean {
		return this.page.hosts.every(ScanWorld.#found_unless_doubted);
	}

	never_sure_and_wrong(): boolean {
		return this.page.hosts.every(ScanWorld.#doubted_not_found);
	}

	said_split(): boolean {
		return this.page.hosts.every(ScanWorld.#split_iff_cut);
	}

	hidden(): boolean {
		return this.page.hosts.every(ScanWorld.#hidden_unsaid);
	}

	safe(): boolean {
		return !this.page.unsafe;
	}

	whole(): boolean {
		return !this.page.torn;
	}

	found_after_doubt(): boolean {
		return this.page.found_after_doubt;
	}

	doubted_refused(): boolean {
		return this.page.doubted_refused;
	}

	split_said(): boolean {
		return this.page.split_said;
	}

	carried_hidden(): boolean {
		return this.page.carried_hidden;
	}

	/** What the scan keeps between chunks, as the rig compares it with the design: its open
	 *  elements, the doubt on them, the matched element it holds open, and whether it holds chunks
	 *  unread or a comment to carry (not their text, as the design does not). */
	#code_view(): unknown {
		const s = this.#scan;
		const names: string[] = [];
		for (let i = 0; i < s.elements.height; i++) names.push(s.elements.name_at(i));
		return [names, s.elements.doubt, s.open, s.pending.length > 0, s.carry !== ''];
	}

	/** The witnesses of `reaches` say what happened in this step only. */
	#new_step(): void {
		this.page.found_after_doubt = false;
		this.page.doubted_refused = false;
		this.page.split_said = false;
		this.page.carried_hidden = false;
	}

	/** The pieces the page may write next, as the design allows. */
	#legal(): Piece[] {
		const p = this.page;
		const top = p.open.at(-1) ?? 'body';
		const room = p.open.length < MAX_DEPTH;
		const host_open = p.open.includes('host');
		if (p.comment) return ['hidden', 'comment_end'];
		const out: Piece[] = [];
		if (top !== 'table' && room) out.push('table');
		if (top === 'table' && room) out.push('cell');
		if (top === 'cell') out.push('cell_end');
		if (top === 'table') out.push('text', 'table_end');
		if (!host_open && top !== 'table' && room) out.push('host');
		if (top === 'host') out.push('host_end');
		if (!host_open) out.push('comment');
		return out;
	}

	#apply(piece: Piece): void {
		const p = this.page;
		const h = p.hosts.length;
		const name =
			piece === 'host' || piece === 'hidden' ? NAMES[h]! : (this.#open_host()?.name ?? '');
		this.#unsent += MARKUP[piece].replaceAll('$', name);
		p.unsent = true;
		if (piece === 'table' || piece === 'cell') p.open.push(piece);
		else if (piece === 'cell_end') p.open.pop();
		else if (piece === 'text') this.#text();
		else if (piece === 'table_end') this.#table_end();
		else if (piece === 'host') this.#host(name);
		else if (piece === 'host_end') this.#host_end();
		else if (piece === 'comment') p.comment = true;
		else if (piece === 'hidden') this.#hidden(name);
		else this.#comment_end();
	}

	#text(): void {
		const p = this.page;
		if (!p.moved.includes(p.open.length)) p.moved.push(p.open.length);
		const open = this.#open_host();
		if (open !== undefined) open.doubted = true;
	}

	#table_end(): void {
		const p = this.page;
		const at = p.open.length;
		p.open.pop();
		p.moved = p.moved.filter(ScanWorld.#not.bind(undefined, at));
	}

	#host(name: string): void {
		const p = this.page;
		p.open.push('host');
		p.hosts.push(this.#new_host(name, false));
	}

	#host_end(): void {
		const p = this.page;
		p.open.pop();
		const h = p.hosts.at(-1)!;
		h.closed = true;
		if (p.moved.length > 0) h.doubted = true;
	}

	#hidden(name: string): void {
		const p = this.page;
		const h = this.#new_host(name, true);
		h.closed = true;
		h.carried = p.comment_sent;
		p.hosts.push(h);
	}

	#comment_end(): void {
		this.page.comment = false;
		this.page.comment_sent = false;
	}

	#new_host(name: string, hid: boolean): Host {
		const p = this.page;
		return {
			name,
			hid,
			doubted: p.moved.length > 0,
			cut: false,
			closed: false,
			told: false,
			carried: false,
			said: []
		};
	}

	#open_host(): Host | undefined {
		return this.page.open.includes('host') ? this.page.hosts.at(-1) : undefined;
	}

	/** What the scan said of each matched element in `chunk`. */
	#hear(chunk: string, out: Scanned): void {
		for (const s of out.spans) {
			const html = chunk.slice(s.start, s.end);
			const tag = s.name;
			if (s.failed !== null || !html.startsWith(`<${tag}>`) || !html.endsWith(`</${tag}>`))
				this.page.torn = true;
			this.#say(tag, 'found');
		}
		for (const r of out.refused) this.#say(r.name, 'refused');
		for (const s of out.splits) this.#say(s.name, 'split');
	}

	#say(tag: string, said: Said): void {
		const h = this.page.hosts.find(ScanWorld.#named.bind(undefined, tag.slice(2)));
		if (h === undefined) {
			this.page.torn = true;
			return;
		}
		if (h.said.includes(said)) return;
		h.said.push(said);
		if (said === 'found' && !h.doubted && this.#scan.elements.doubts > 0)
			this.page.found_after_doubt = true;
		if (said === 'refused' && h.doubted && !h.cut) this.page.doubted_refused = true;
	}

	/** `h`'s end tag went out in this chunk, if it is closed and had not gone out before. */
	#tell(h: Host): void {
		if (!h.closed || h.told) return;
		h.told = true;
		if (h.carried && h.said.length === 0) this.page.carried_hidden = true;
	}

	static #named(this: void, name: string, h: Host): boolean {
		return h.name === name;
	}

	static #not(this: void, at: number, place: number): boolean {
		return place !== at;
	}

	static #found_unless_doubted(this: void, h: Host): boolean {
		return !h.told || h.doubted || h.cut || h.hid || h.said.includes('found');
	}

	static #doubted_not_found(this: void, h: Host): boolean {
		return !h.doubted || !h.said.includes('found');
	}

	static #split_iff_cut(this: void, h: Host): boolean {
		const split = h.said.includes('split');
		return split === h.cut && (!split || h.said.length === 1);
	}

	static #hidden_unsaid(this: void, h: Host): boolean {
		return !h.hid || h.said.length === 0;
	}
}

function setup(): void {
	const w = new ScanWorld();
	can('the page writes a piece of markup, and may send what it wrote as a chunk', w.write.bind(w));
	always(
		'a matched element is found unless a doubt covers it, a chunk cuts it or a comment holds it',
		w.found.bind(w)
	);
	always(
		'a matched element a doubt reaches is never found: never sure and wrong',
		w.never_sure_and_wrong.bind(w)
	);
	always(
		'an element a chunk boundary cuts is said split, and nothing else of it is said',
		w.said_split.bind(w)
	);
	always('tags inside a comment are not elements: nothing is said of them', w.hidden.bind(w));
	always(
		'a chunk said safe for a script ends outside every comment and matched element',
		w.safe.bind(w)
	);
	always('each element found is one whole matched element the page wrote', w.whole.bind(w));
	reaches(
		'a matched element after a table the browser moved text out of has closed is found',
		w.found_after_doubt.bind(w)
	);
	reaches('a matched element a doubt reaches is refused', w.doubted_refused.bind(w));
	reaches('a chunk ends inside a matched element, which is said split', w.split_said.bind(w));
	reaches(
		'tags inside a comment an earlier chunk opened are sent, and nothing is said of them',
		w.carried_hidden.bind(w)
	);
	notChecked(
		'chunks cut inside a tag or a comment’s text (packages/rewrite/test/scan-cuts-fuzz.test.ts cuts pages anywhere)',
		'a table straight in a table and the other steps the walk is unsure of for ever, raw text, svg, math and templates, and a match test that throws',
		`more than ${MAX_PIECES} pieces, or elements nested more than ${MAX_DEPTH} deep`
	);
}

model('rewrite scan', { steps: MAX_PIECES }, setup);
