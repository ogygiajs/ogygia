/**
 * The CloudFront Functions code, as functions whose source text the generator emits (§8.3):
 * CloudFront takes one file with no imports, so each function here reads only its arguments, the
 * others here by name, and the names the generator's preamble declares (`CFG`, `KVS`, `HASH`).
 * Tests run the emitted text against the TypeScript walk, key and record (one behaviour, two
 * spellings, checked equal).
 *
 * @packageDocumentation
 */
/* oxlint-disable ogygia/ports -- this code runs inside CloudFront Functions, whose Date is the platform's fixed per-run clock */
/* oxlint-disable ogygia/no-silent-failures -- a KVS read or value that fails is a cold node here: the walk stops and the page is private at CloudFront, which the record's depth shows */
/* oxlint-disable ogygia/one-hash -- the CloudFront code imports nothing, so the og-fresh entry's FNV-1a is written out here, checked against the TypeScript walk */
/* oxlint-disable ogygia/no-string-concat, no-nested-ternary, typescript/no-deprecated -- emitted as CloudFront code, kept short in bytes; `unescape` measures UTF-8 where TextEncoder is not known to exist */

declare const CFG: {
	readonly app: string;
	readonly maxWalk: number;
	readonly strip: readonly string[];
	readonly routes: readonly (readonly [source: string, group: string])[];
	readonly programs: Readonly<
		Record<string, (p: unknown, key: string, now: number) => string | undefined>
	>;
	readonly entries: Readonly<
		Record<string, (c: string | undefined, e: string, r: number, now: number) => string | undefined>
	>;
	readonly logBytes: number;
};
declare const KVS: { get(key: string): Promise<string> } | null;
declare const HASH: (s: string) => string;

type Hdrs = Record<string, { value: string } | undefined>;
type Qs = Record<string, { value: string; multiValue?: { value: string }[] } | undefined>;

export function og_enc(s: string): string {
	return encodeURIComponent(s).replace(/;/g, '%3B');
}

export function og_store_key(path: string): string {
	return path
		.replace(/%(?![0-9a-f]{2})/gi, '%25')
		.replace(/["#<>?`{}]|[^!-~]+/gu, (c) => encodeURIComponent(c))
		.replace(/%([0-9a-f]{2})/gi, (e, h) => {
			const c = String.fromCharCode(parseInt(h, 16));
			return /^[A-Za-z0-9\-._~]$/.test(c) ? c : e.toUpperCase();
		});
}

export function og_stripped(name: string): boolean {
	for (const p of CFG.strip)
		if (p.endsWith('*') ? name.startsWith(p.slice(0, -1)) : name === p) return true;
	return false;
}

export function og_resource(path: string, qs: Qs): string {
	const pairs: [string, string][] = [];
	for (const k in qs) {
		if (og_stripped(k)) {
			delete qs[k];
			continue;
		}
		const q = qs[k]!;
		const vals = q.multiValue ? q.multiValue.map((m) => m.value) : [q.value];
		for (const v of vals) pairs.push([k, v]);
	}
	pairs.sort((a, b) => (a[0] === b[0] ? 0 : a[0] < b[0] ? -1 : 1));
	const base = og_store_key(path);
	if (!pairs.length) return base;
	return `${base}?${pairs.map((p) => `${encodeURIComponent(p[0])}=${encodeURIComponent(p[1])}`).join('&')}`;
}

export function og_key(
	kind: string,
	resource: string,
	walk: [string, string][],
	hashes: string[]
): string {
	let k = `${kind}.${og_enc(resource)}`;
	for (let i = 0; i < walk.length; i++)
		k += `&${og_enc(walk[i]![0])};x${hashes[i]}=${og_enc(walk[i]![1])}`;
	return k;
}

export function og_bound(full: string): string {
	return full.length <= 1000 ? full : `${full[0]}.~${HASH(full).slice(0, 22)}`;
}

export function og_bound_to(key: string, max: number): string {
	if (unescape(encodeURIComponent(key)).length <= max) return key;
	return `${key.slice(0, Math.max(0, Math.floor((max - 48) / 4)))}#${HASH(key)}`;
}

export function og_cookie(h: Hdrs, name: string): string | undefined {
	const c = h.cookie ? h.cookie.value : '';
	for (const part of c.split(';')) {
		const eq = part.indexOf('=');
		if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
	}
	return undefined;
}

/** One member (`og-vary`), or 'leaf', as the KVS holds it; null when unreadable. */
export function og_member(
	s: string
): { name: string; sources: Record<string, unknown>[]; hash: string } | null {
	const parts: string[] = [];
	let cur = '';
	let quoted = false;
	for (let i = 0; i < s.length; i++) {
		const ch = s[i]!;
		if (ch === '\\' && quoted) {
			cur += s[++i];
			continue;
		}
		if (ch === '"') quoted = !quoted;
		if (ch === ';' && !quoted) {
			parts.push(cur);
			cur = '';
		} else cur += ch;
	}
	parts.push(cur);
	const str = (v: string): string => (v[0] === '"' ? v.slice(1, -1) : v);
	const name = str(parts[0]!.trim());
	const sources: Record<string, unknown>[] = [];
	let hash = '';
	for (let i = 1; i < parts.length; i++) {
		const eq = parts[i]!.indexOf('=');
		const k = parts[i]!.slice(0, eq).trim();
		const v = parts[i]!.slice(eq + 1);
		const next = (key: string): string | undefined => {
			const n = parts[i + 1];
			if (n !== undefined && n.slice(0, n.indexOf('=')).trim() === key) {
				i++;
				return n.slice(n.indexOf('=') + 1);
			}
			return undefined;
		};
		if (k === 'c') sources.push({ cookie: str(v) });
		else if (k === 'h') sources.push({ header: str(v) });
		else if (k === 'e') sources.push({ cookie: str(v), entry: name, revision: Number(next('r')) });
		else if (k === 'p') {
			const program = JSON.parse(Buffer.from(v.slice(1, -1), 'base64').toString('utf8'));
			const key = str(next('k') ?? '""');
			const m = next('m');
			const mc = m === undefined ? undefined : next('mc');
			const mv = mc === undefined ? undefined : next('mv');
			sources.push({
				pure: program,
				key,
				mc: mc === undefined ? undefined : str(mc),
				mv: mv === undefined ? undefined : str(mv)
			});
		} else if (k === 'x') hash = str(v);
		else return null;
	}
	return hash ? { name, sources, hash } : null;
}

export function og_route(path: string): string | null {
	for (const r of CFG.routes) if (new RegExp(r[0]).test(path)) return r[1];
	return null;
}

/** The walk (§7.3) over the KVS: the per-resource key, then the route key, per step. */
export async function og_walk(
	host: string,
	path: string,
	resource: string,
	h: Hdrs,
	now: number
): Promise<{
	walk: [string, string][];
	hashes: string[];
	vid: string | null;
	entry: boolean;
	bypass: boolean;
}> {
	const walk: [string, string][] = [];
	const hashes: string[] = [];
	let vid: string | null = null;
	let entry = false;
	const out = (bypass: boolean) => ({ walk, hashes, vid, entry, bypass });
	const fresh = og_cookie(h, 'og-fresh');
	if (fresh && fresh.split('.').indexOf(HASH_FNV(`${host}\0${og_store_key(path)}`)) >= 0)
		return out(true);
	if (KVS === null) return out(false);
	const b = await KVS.get(`${CFG.app}.b`).catch(() => null);
	if (b === null) return out(false);
	const group = og_route(path);
	for (let step = 0; step < CFG.maxWalk; step++) {
		const p_head = `${CFG.app}.n.${b}.p.`;
		const r_head = `${CFG.app}.n.${b}.r.`;
		let v = await KVS.get(
			p_head + og_bound_to(`${host}\0${og_key('n', resource, walk, hashes)}`, 512 - p_head.length)
		).catch(() => null);
		if (v === null && group !== null)
			v = await KVS.get(
				r_head +
					og_bound_to(`${host}\0${group}\0${og_key('n', '', walk, hashes)}`, 512 - r_head.length)
			).catch(() => null);
		if (v === null || v === 'leaf') return out(false);
		let node: ReturnType<typeof og_member> = null;
		try {
			node = og_member(v);
		} catch {
			node = null;
		}
		if (node === null) return out(false);
		let value: string | undefined;
		for (const s of node.sources) {
			if ('entry' in s) {
				const read = CFG.entries[s.cookie as string];
				const got = read
					? read(og_cookie(h, s.cookie as string), s.entry as string, s.revision as number, now)
					: undefined;
				if (got !== undefined) {
					entry = true;
					value = got;
					break;
				}
				continue;
			}
			if ('pure' in s) {
				const run = CFG.programs[(s.pure as { kind: string }).kind];
				if (!run) break;
				let key = og_cookie(h, s.key as string) ?? '';
				if (s.key === 'og-vid') {
					const consent =
						s.mc === undefined ||
						(og_cookie(h, s.mc as string) !== undefined &&
							(s.mv === undefined || og_cookie(h, s.mc as string) === s.mv));
					if (!consent || !/^[A-Za-z0-9_-]{8,64}$/.test(key)) key = '';
					if (key !== '') vid = key;
				}
				value = run(s.pure, key, now);
				break;
			}
			value =
				'cookie' in s
					? (og_cookie(h, s.cookie as string) ?? '')
					: (h[(s.header as string).toLowerCase()]?.value ?? '');
			break;
		}
		if (value === undefined) return out(false);
		walk.push([node.name, value]);
		hashes.push(node.hash);
	}
	return out(false);
}

/** FNV-1a 32 over UTF-16 units, base 36: the `og-fresh` entry of a resource. */
export function HASH_FNV(s: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
	return (h >>> 0).toString(36);
}

/** The record (§17.9): `rid`, `kind`, `depth`, `vid`, `p`, `a`, `t`, `key`, dropped in order. */
export function og_record(
	f: {
		rid: string;
		depth: number;
		vid: string | null;
		p: string | null;
		a: string | null;
		key: string;
	},
	max: number
): string {
	let key: string | null = f.key;
	let p = f.p;
	let a = f.a;
	let t = false;
	const build = () => {
		const out = ['og1', `rid=${encodeURIComponent(f.rid)}`, 'kind=page', `depth=${f.depth}`];
		if (f.vid !== null) out.push(`vid=${encodeURIComponent(f.vid)}`);
		if (p !== null) out.push(`p=${encodeURIComponent(p)}`);
		if (a !== null) out.push(`a=${encodeURIComponent(a)}`);
		if (t) out.push('t=1');
		if (key !== null) out.push(`key=${encodeURIComponent(key)}`);
		return out.join('&');
	};
	let s = build();
	if (s.length > max) {
		key = null;
		s = build();
	}
	if (s.length > max && p !== null) {
		p = null;
		t = true;
		s = build();
	}
	if (s.length > max && a !== null) {
		a = null;
		t = true;
		s = build();
	}
	return s.length > max ? s.slice(0, max).replace(/%[0-9A-F]?$/, '') : s;
}

export async function og_viewer_request(
	event: {
		request: { uri: string; headers: Hdrs; querystring: Qs };
		context: { requestId: string };
	},
	log: (s: string) => void
): Promise<unknown> {
	const r = event.request;
	for (const k in r.headers) if (k.indexOf('og-') === 0) delete r.headers[k];
	const host = r.headers.host ? r.headers.host.value : '';
	const resource = og_resource(r.uri, r.querystring);
	const now = Date.now();
	const w = await og_walk(host, r.uri, resource, r.headers, now);
	const key = w.bypass ? '!' : og_bound(og_key('l', resource, w.walk, w.hashes));
	r.headers['og-key'] = { value: key };
	r.headers['og-rid'] = { value: event.context.requestId };
	r.headers['og-strip'] = { value: CFG.strip.join(',') };
	const purpose = r.headers['sec-purpose'];
	log(
		og_record(
			{
				rid: event.context.requestId,
				depth: w.walk.length,
				vid: w.vid,
				p: purpose ? purpose.value : null,
				a: w.entry ? (og_cookie(r.headers, 'og-a') ?? null) : null,
				key
			},
			CFG.logBytes
		)
	);
	return r;
}

export function og_viewer_response(event: {
	request: { headers: Hdrs };
	response: { headers: Hdrs };
}): unknown {
	const res = event.response;
	const h = res.headers;
	const granted = h['og-key-granted'] ? h['og-key-granted'].value : null;
	const sent = event.request.headers['og-key'] ? event.request.headers['og-key'].value : null;
	const vary = h.vary ? h.vary.value : '';
	const keyed = sent === '!' || /(^|,)\s*og-key\s*(,|$)/i.test(vary);
	for (const k in h) if (k.indexOf('og-') === 0) delete h[k];
	const rest = vary
		.split(',')
		.map((v) => v.trim())
		.filter((v) => v && v.toLowerCase() !== 'og-key');
	if (rest.length) h.vary = { value: rest.join(', ') };
	else delete h.vary;
	// @why a CloudFront viewer-response function may not see the og-key its viewer-request set, unverifiable (§22) (test: test/comments-a-cloudfront-edge.test.ts › a CloudFront viewer response that sees no og-key on its request leaves a granted answer's cache-control alone)
	if (granted !== null && sent !== null && granted !== sent)
		h['cache-control'] = { value: 'no-store' };
	else if (keyed) h['cache-control'] = { value: 'private, max-age=0' };
	return res;
}
