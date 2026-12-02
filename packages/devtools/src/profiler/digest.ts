import { dedent } from '@ogygia/core/plugin/utils';
import { fix_impact } from './patterns.ts';
import type { ReportJson } from './report.ts';

/** A profiler report: the JSON `/__profiler/page?format=json` answers, and `report_json` builds. */
export type ProfileReport = ReportJson;

type ReportForecast = {
	now_ms: number;
	after_ms: number;
	cpu_ms: number;
	wait_ms: number;
	delete_ms: number;
	cpu_now_ms?: number;
	cpu_after_ms?: number;
	parts: {
		title: string;
		kind: string;
		ms: number;
		wait: boolean;
		after_ms?: number;
		with?: string[];
	}[];
	answers?: {
		after_ms: number;
		wait_ms: number;
		measured?: { ms: number; renders: number; model_ms: number };
	};
	cache?: boolean;
	clamped?: boolean;
	partial?: boolean;
};

type DrillShape = {
	label: string;
	ms: number;
	kind: string;
	at?: string;
	calls?: number;
	alone?: number;
	runs?: [number, number];
	cold?: number;
	split?: {
		calls: number;
		theirs_ms?: number;
		told?: number;
		network_ms: number;
		body_ms: number;
		top?: { name: string; ms: number }[];
	};
	fills?: { key: string; read: boolean }[];
	why?: string[];
	children?: DrillShape[];
};

/** The fields of a report the digest reads, each optional: an older profiler's report lacks some. */
export type DigestReport = {
	target?: { page?: string; request?: string; runs?: number[] };
	dev?: boolean;
	timeline?: { wait_ms?: number } | null;
	forecast?: ReportForecast | null;
	summary?: {
		verdict?: string;
		window_ms?: number;
		busy_ms?: number;
		busy_pct?: number;
		cpu_percent?: number;
		rss_mb?: number;
	};
	findings?: Array<{ severity?: string; code?: string; message?: string }>;
	budget?: Array<{ label?: string; category?: string; ms?: number; pct?: number }>;
	hot_functions?: Array<{
		name?: string;
		label?: string | null;
		file?: string;
		line?: number;
		category?: string;
		self_ms?: number;
		per_call_ms?: number;
		stacks?: Array<{ ms?: number; frames?: string[] }>;
	}>;
	components?: Array<{
		name?: string;
		instances?: number;
		self_ms?: number;
		total_ms?: number;
		alloc_bytes?: number | null;
	}>;
	network?: { count?: number; total_ms?: number; sequential_ms?: number; errors?: number };
	memory?: {
		rss_start_mb?: number;
		rss_end_mb?: number;
		growth_mb?: number;
		allocators?: Array<{ name?: string; category?: string; self_bytes?: number }>;
	};
	links?: { html?: string; json?: string; cpuprofile?: string };
	patterns?: Array<{
		kind?: string;
		title?: string;
		fix?: string;
		evidence?: string;
		save_ms?: number;
		wait?: boolean;
		kept_bytes?: number;
		seed_bytes?: number;
		example?: { before?: string; after?: string };
		sites?: Array<{
			file?: string;
			line?: number;
			module?: string;
			code?: string;
			via?: Array<{
				file?: string;
				line?: number;
				module?: string;
				code?: string;
				in_loop?: boolean;
			}>;
			upstream_cache?: {
				max_age?: number;
				no_store?: boolean;
				no_cache?: boolean;
				private?: boolean;
			};
			rewrite?: { file: string; line: number; before: string; after: string };
		}>;
	}> | null;
	drill?: DrillShape | null;
	shared?: {
		kind: string;
		title: string;
		where: string;
		line: number;
		pages: { page: string; ms: number }[];
		total_ms: number;
	}[];
	since?: {
		prev: string;
		a_ms?: number;
		b_ms?: number;
		same?: boolean;
		moved: Array<{ path: string[]; kind: string; at?: string; d_ms: number; status: string }>;
		order?: { earlier: string; kept_mb: number; requests_between: number };
		fix_check?: { predicted_ms: number; measured_ms: number; verdict: string };
		score?: {
			a: number;
			b: number;
			a_grade: string;
			b_grade: string;
			moved: { label: string; a: number; b: number }[];
		};
	} | null;
	ledger?: Array<{
		file?: string;
		line?: number;
		code?: string;
		cpu_ms?: number;
		lib_ms?: number;
		alloc_bytes?: number;
		gc_ms?: number;
		retained_bytes?: number;
		libs?: Array<{ name?: string; pkg?: string }>;
		merged?: { from: number; callee: string };
	}> | null;
};

const SEV_ICON: Record<string, string> = {
	critical: '❌',
	error: '❌',
	warn: '⚠️',
	warning: '⚠️',
	info: 'ℹ️',
	good: '✅'
};
const FRAME_AT_RE = / \(.*\)$/;
const LATER_MS_RE = /\(([\d.]+) ms later\)/;
const DEV_NOISE: ReadonlySet<string> = new Set(['vite', '.vite', 'rolldown', 'esbuild']);
const DRILL_KIND: Record<string, string> = {
	cpu: 'CPU',
	wait: 'waiting',
	gap: 'nothing recorded',
	lane: 'load file'
};

const median = (xs: number[]): number => {
	if (!xs.length) return 0;
	const s = [...xs].sort((a, b) => a - b);
	const m = Math.floor(s.length / 2);
	return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const base = (p?: string) => (p ? p.split('?')[0].split('/').pop() || p : '');

const kb_or_mb = (b: number) =>
	b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;

/** The plan: one ordered list of changes, each a place to edit and what it is worth per render. */
export function render_plan(r: DigestReport): string {
	const n = Math.max(1, r.target?.runs?.length ?? 1);
	type Step = { value: number; text: string; key?: string };
	const steps: Step[] = [];
	const first_sentence = (s = '') => {
		const dot = s.indexOf('. ');
		return dot === -1 ? s : s.slice(0, dot + 1);
	};
	const gone_at = new Set<string>();
	const place = (p: string) => (p.startsWith('src/') ? p.slice(4) : p);
	const all_lines = (d: DrillShape) => {
		if (d.at) gone_at.add(place(d.at));
		for (const c of d.children ?? []) all_lines(c);
	};
	const note = (d: DrillShape) => {
		if (d.fills?.length && d.fills.every((f) => !f.read)) return all_lines(d);
		for (const c of d.children ?? []) note(c);
	};
	if (r.drill) note(r.drill);
	const gone = (x: { file?: string; line?: number }) => gone_at.has(place(`${x.file}:${x.line}`));
	for (const p of r.patterns ?? []) {
		if (p.sites?.length && p.sites.every((x) => gone(x) || (!!x.via?.length && x.via.every(gone))))
			continue;
		const s = p.sites?.[0];
		const at = s?.via?.find((v) => v.in_loop) ?? (p.wait ? s?.via?.[0] : undefined) ?? s;
		let where = '';
		if (at?.file)
			where = at.module ? `${at.module} (built ${at.file}:${at.line})` : `${at.file}:${at.line}`;
		const per_render_ms = (p.save_ms ?? 0) / (p.wait ? 1 : n);
		let worth = `~${Math.round(per_render_ms * 10) / 10}ms per render`;
		if (p.kept_bytes) worth = `keeps ${kb_or_mb(p.kept_bytes)} alive per render`;
		else if (p.seed_bytes) worth = `ships ${kb_or_mb(p.seed_bytes)} per page view`;
		if (!p.kept_bytes && !p.seed_bytes && (p.save_ms ?? 0) <= 0) continue;
		let value = per_render_ms;
		if ((p.kept_bytes ?? 0) >= 8 * 1024 * 1024 || p.seed_bytes) value = Infinity;
		else if (p.kept_bytes) value = 0.5;
		steps.push({
			value,
			key: p.title ?? p.kind,
			text: `**${p.title ?? p.kind}** — ${where ? `\`${where}\` · ` : ''}${worth}. ${first_sentence(p.fix)}`
		});
	}
	const unread: { label: string; ms: number; keys: string[]; at?: string; line?: boolean }[] = [];
	const walk = (d: DrillShape) => {
		if (d.fills?.length && d.fills.every((f) => !f.read)) {
			const first_line = (m: DrillShape): string | undefined => {
				for (const c of m.children ?? []) {
					const at = c.kind === 'line' && c.at ? c.at : first_line(c);
					if (at) return at;
				}
				return undefined;
			};
			const at = d.at ?? first_line(d);
			unread.push({
				label: d.label,
				ms: d.ms,
				keys: d.fills.map((f) => f.key),
				...(at ? { at } : {}),
				...(d.kind === 'line' || (!d.at && at) ? { line: true } : {})
			});
			return;
		}
		for (const c of d.children ?? []) walk(c);
	};
	if (r.drill) walk(r.drill);
	const by_keys = new Map<string, (typeof unread)[number]>();
	for (const u of [...unread].sort((a, b) => b.ms - a.ms)) {
		const k = u.keys.join(', ');
		const had = by_keys.get(k);
		if (!had) by_keys.set(k, { ...u });
		else {
			had.ms += u.ms;
			if (u.line && u.at && !had.line) {
				had.at = u.at;
				had.line = true;
			}
		}
	}
	for (const u of [...by_keys.values()].filter((x) => x.ms >= 1)) {
		steps.push({
			value: u.ms,
			key: `unread:${u.keys.join(', ')}`,
			text: `**Delete work for data nothing reads** — ${u.label}${u.at ? ` (\`${u.at}\`)` : ''} builds only ${u.keys.join(', ')}: ~${Math.round(u.ms * 10) / 10}ms per render. Drop it from the load, or the key with it.`
		});
	}
	const chain = (r.findings ?? []).find(
		(f) => f.code === 'parent-chain' && (f.message ?? '').includes('never needed the layout')
	);
	if (chain) {
		const ms = Number((chain.message ?? '').match(LATER_MS_RE)?.[1] ?? 0);
		steps.push({ value: ms, text: `**Move \`await parent()\` down** — ${chain.message}` });
	}
	if (!steps.length) return '';
	const parts = r.forecast?.parts ?? [];
	if (parts.length) {
		const key_of = (p: (typeof parts)[number]) =>
			p.kind === 'unread-work' ? `unread:${p.title.slice(p.title.indexOf('(') + 1, -1)}` : p.title;
		const rank = new Map(parts.map((p, i) => [key_of(p), i]));
		const covered = new Set(
			parts.flatMap((p) =>
				(p.with ?? []).map((w) =>
					w.startsWith('Delete work for data nothing reads (')
						? `unread:${w.slice(w.indexOf('(') + 1, -1)}`
						: w
				)
			)
		);
		const kept: Step[] = [];
		for (const s of steps) {
			const i = s.key === undefined ? undefined : rank.get(s.key);
			if (i === undefined) {
				if (s.key !== undefined && covered.has(s.key)) continue;
				kept.push({ ...s, value: s.value === Infinity ? Infinity : -1 / (1 + s.value) });
				continue;
			}
			const p = parts[i];
			const also = p.with?.length ? ` Also covers: ${p.with.join('; ')}.` : '';
			const after =
				p.after_ms !== undefined
					? ` → ~${Math.round(p.after_ms)}ms per render after this and the steps above.`
					: '';
			kept.push({ ...s, value: 1e9 - i, text: `${s.text}${also}${after}` });
		}
		steps.length = 0;
		steps.push(...kept);
	}
	return steps
		.sort((a, b) => b.value - a.value)
		.slice(0, 8)
		.map((s, i) => `${i + 1}. ${s.text}`)
		.join('\n');
}

/** The slow patterns as an agent reads them: what, where (with the code and the caller lines), the
 *  fix. */
export function render_patterns(r: DigestReport): string {
	const n = Math.max(1, r.target?.runs?.length ?? 1);
	const per = (p: { save_ms?: number; wait?: boolean }) =>
		Math.round(((p.save_ms ?? 0) / (p.wait ? 1 : n)) * 100) / 100;
	return (r.patterns ?? [])
		.slice(0, 8)
		.map((p, i) => {
			const sites = (p.sites ?? [])
				.slice(0, 4)
				.map((s) => {
					const via = (s.via ?? [])
						.slice(0, 3)
						.map(
							(v) =>
								`\n      ← called from ${v.file}:${v.line}${v.in_loop ? ' (in a loop)' : ''}: \`${v.code ?? ''}\``
						)
						.join('');
					const uc = s.upstream_cache;
					let said = '';
					if (uc?.no_store) said = ' (the service says no-store: check before caching)';
					else if (uc?.no_cache)
						said =
							' (the service says revalidate every reuse: cache only with a check, e.g. its ETag)';
					else if (uc?.max_age)
						said = ` (the service allows caching ${uc.max_age}s${uc.private ? ', per user' : ''})`;
					else if (uc?.private) said = ' (the service marks it private: per user only)';
					const rw = s.rewrite
						? `\n${dedent`
							      Change at ${s.rewrite.file}:${s.rewrite.line}, replace:
							\`\`\`
							${s.rewrite.before}
							\`\`\`
							      with:
							\`\`\`
							${s.rewrite.after}
							\`\`\`
						`}`
						: '';
					const loc = s.module ? `${s.module} (built ${s.file}:${s.line})` : `${s.file}:${s.line}`;
					return `\n   - ${loc}: \`${s.code ?? ''}\`${said}${via}${rw}`;
				})
				.join('');
			const whole = p.kind === 'same-document' || p.kind === 'almost-same-document';
			let saved_what = '';
			if (whole) saved_what = ' (the whole render, from a cache)';
			else if (p.wait) saved_what = ' of waiting';
			const save = p.save_ms ? ` — saves ~${per(p)}ms${saved_what} per render` : '';
			const example = p.example?.after
				? `\n   Example: \`${p.example.before ?? ''}\` → \`${(p.example.after ?? '').split('\n').join(' ')}\``
				: '';
			return dedent`
				${i + 1}. **${p.title}**${save}
				   ${p.evidence ?? ''}${sites}
				   Fix: ${p.fix ?? ''}${example}
			`;
		})
		.join('\n');
}

/** One render's time as an indented tree, to the line (four levels below the render: phase, load
 *  file, who, line), each row with what it waits on and what it feeds. */
export function render_drill(root: DrillShape): string {
	const out: string[] = [];
	const walk = (n: DrillShape, depth: number) => {
		let alone: string;
		if (n.alone === undefined) alone = '';
		else if (n.alone < 0.05) alone = ', always beside other calls';
		else if (n.alone >= n.ms - 0.05) alone = ', alone';
		else alone = `, ${n.alone}ms alone`;
		const spread =
			(n.runs
				? `, ${n.kind === 'wait' ? 'calls took ' : ''}${n.runs[0]}–${n.runs[1]}ms over renders`
				: '') + (n.cold !== undefined ? `, ${n.cold}ms cold` : '');
		const kind = DRILL_KIND[n.kind]
			? ` [${DRILL_KIND[n.kind]}${n.calls && n.calls > 1 ? `, ${n.calls} ${n.kind === 'cpu' ? 'renders' : 'calls'}` : ''}${alone}${spread}]`
			: '';
		const at = n.at && n.kind !== 'line' && n.kind !== 'lane' ? ` @ ${n.at}` : '';
		const why = n.why?.length ? ` — ${n.why.join(', ')}` : '';
		const all_unread = !!n.fills?.length && n.fills.every((f) => !f.read);
		const fills = n.fills?.length
			? ` → ${n.fills.map((f) => (f.read || all_unread ? f.key : `${f.key} (unread)`)).join(', ')}${all_unread ? ' (NOTHING READS IT)' : ''}`
			: '';
		const sp = n.split;
		const per = (ms: number) => Math.round((ms / (sp?.calls || 1)) * 10) / 10;
		const split = sp
			? ` {${sp.calls > 1 ? 'each call' : 'the call'}: ${
					sp.theirs_ms !== undefined
						? `${per(sp.theirs_ms)}ms their side${sp.top ? ` (${sp.top.map((t) => `${t.name} ${per(t.ms)}`).join(', ')})` : ''}${sp.told && sp.told < sp.calls ? ` on ${sp.told} of ${sp.calls}` : ''}, ${per(sp.network_ms)}ms network & the rest`
						: `${per(sp.network_ms)}ms until headers`
				}, ${per(sp.body_ms)}ms body}`
			: '';
		const from =
			n.kind === 'line' && n.children?.length
				? ` ← called from ${n.children.map((c) => `${c.at ?? c.label} (${c.ms}ms)`).join(', ')}`
				: '';
		out.push(
			`${'  '.repeat(depth)}- ${n.kind === 'line' ? (n.at ?? n.label) : n.label}: ${n.ms}ms${kind}${at}${split}${from}${fills}${why}`
		);
		if (depth < 3 && n.kind !== 'line' && n.kind !== 'more')
			for (const c of n.children ?? []) walk(c, depth + 1);
	};
	for (const c of root.children ?? []) walk(c, 0);
	return out.join('\n');
}

/** The ledger as an agent reads it: one line of code per row, with every cost on it, per render. */
export function render_ledger(r: DigestReport): string {
	const n = Math.max(1, r.target?.runs?.length ?? 1);
	const ms = (x: number) => Math.round((x / n) * 100) / 100;
	return (r.ledger ?? [])
		.slice(0, 10)
		.map((l) => {
			const costs: string[] = [];
			if (l.cpu_ms) costs.push(`${ms(l.cpu_ms)}ms CPU`);
			if (l.lib_ms)
				costs.push(
					`${ms(l.lib_ms)}ms inside ${
						(l.libs ?? [])
							.map((x) => x.name)
							.slice(0, 2)
							.join(', ') || 'libraries'
					}`
				);
			if (l.alloc_bytes) costs.push(`${kb_or_mb(l.alloc_bytes / n)} allocated`);
			if (l.gc_ms) costs.push(`${ms(l.gc_ms)}ms GC`);
			if (l.retained_bytes) costs.push(`${kb_or_mb(l.retained_bytes)} kept`);
			if (l.merged)
				costs.push(`CPU moved here from line ${l.merged.from} (V8 had inlined ${l.merged.callee})`);
			return `- ${l.file}:${l.line} — ${costs.join(', ')}${l.code ? `\n  \`${l.code}\`` : ''}`;
		})
		.join('\n');
}

/**
 * A profiler report as an agent reads it, in Markdown: the plan (each change, where to edit it and
 * what it is worth per render, in the forecast's order), what changed since the last profile, the
 * slow patterns with their code, one render's time down to the line, the costliest lines, the
 * findings, where the time went, the hottest functions and components, network and memory. Every
 * number is one render's worth.
 *
 * ```ts
 * import { profileDigest, profilePage } from '@ogygia/devtools/report';
 * console.log(profileDigest(await profilePage('http://localhost:4173/cart')));
 * ```
 *
 * A report's `links`, when it has them, are printed as they are: `profilePage` makes them full URLs.
 */
export function profileDigest(report: ProfileReport): string {
	const r = report as unknown as DigestReport;
	const target = r.target?.page ?? r.target?.request ?? '(unknown)';
	const runs = r.target?.runs ?? [];
	const s = r.summary ?? {};
	const n = Math.max(1, runs.length);
	const per = (ms: number | undefined) => Math.round(((ms ?? 0) / n) * 100) / 100;
	const run_list = runs.length ? ` (runs: ${runs.join(', ')})` : '';
	const busy =
		s.busy_ms != null
			? ` · CPU busy ${per(s.busy_ms)}ms per render (${s.busy_pct}% of the window)`
			: '';
	const rss = s.rss_mb != null ? ` · RSS ${s.rss_mb} MB` : '';
	const head = dedent`
		# SSR profile — ${target}${runs.length ? ` · ${runs.length} run(s)` : ''}

		**${s.verdict ?? 'profiled'}** · render p50 ~${median(runs).toFixed(2)}ms${run_list}${busy}${rss}
	`;

	const prof_overhead = (r.budget ?? []).find((b) => b.category === 'profiler');
	const dev_note = r.dev
		? `\n\n> ⚠️ DEV build${prof_overhead ? ` — ${prof_overhead.pct}% of the window is profiler/instrument overhead` : ''}. Timings are indicative; profile a PROD build (\`vite build && vite preview\`) for real cost.`
		: '';

	const findings = (r.findings ?? [])
		.map((f) => `- ${SEV_ICON[f.severity ?? 'info'] ?? '•'} ${f.message ?? f.code ?? ''}`)
		.join('\n');

	const is_noise = (b: { label?: string; category?: string }) =>
		b.category === 'profiler' || (r.dev === true && DEV_NOISE.has((b.label ?? '').toLowerCase()));
	const kept = (r.budget ?? []).filter((b) => !is_noise(b));
	const kept_total = kept.reduce((sum, b) => sum + (b.ms ?? 0), 0) || 1;
	const budget = kept
		.slice(0, 8)
		.map((b) => `- ${b.label}: ${per(b.ms)}ms (${(((b.ms ?? 0) / kept_total) * 100).toFixed(1)}%)`)
		.join('\n');
	const budget_title = r.dev
		? 'Where the time went (per render; Vite + profiler overhead excluded; % of remaining app time)'
		: 'Where the time went (per render, profiler overhead excluded)';

	const hot = (r.hot_functions ?? [])
		.filter((h) => h.category !== 'profiler')
		.sort((a, b) => (b.self_ms ?? 0) - (a.self_ms ?? 0))
		.slice(0, 8)
		.map((h, i) => {
			const top = h.stacks?.[0];
			const via = top?.frames?.length
				? `\n   ← ${top.frames
						.slice(0, 5)
						.map((f) => f.replace(FRAME_AT_RE, ''))
						.join(' ← ')}${top.frames.length > 5 ? ' ← …' : ''}`
				: '';
			return `${i + 1}. ${h.label ? `fn \`${h.label}\`` : h.name} — ${per(h.self_ms)}ms self${h.category ? ` [${h.category}]` : ''}${h.file ? ` · ${base(h.file)}${h.line ? `:${h.line}` : ''}` : ''}${via}`;
		})
		.join('\n');

	const comps = (r.components ?? [])
		.sort((a, b) => (b.self_ms ?? 0) - (a.self_ms ?? 0))
		.slice(0, 10)
		.map(
			(c) =>
				`- ${c.name} ×${c.instances ?? 1} — ${per(c.self_ms)}ms self${c.alloc_bytes ? `, ${Math.round(c.alloc_bytes / 1024)} KB alloc` : ''}`
		)
		.join('\n');

	const net = r.network;
	const net_line = net
		? `${net.count ?? 0} call(s)${net.total_ms ? `, ${net.total_ms}ms total` : ''}${net.errors ? `, ${net.errors} error(s)` : ''}`
		: 'n/a';
	const mem = r.memory;
	const mem_line = mem ? `RSS ${mem.rss_start_mb}→${mem.rss_end_mb} MB (+${mem.growth_mb})` : 'n/a';

	const links = r.links
		? `\n\nFull report: ${r.links.html}${r.links.json ? ` · JSON: ${r.links.json}` : ''}${r.links.cpuprofile ? ` · .cpuprofile: ${r.links.cpuprofile}` : ''}`
		: '';

	const fc = r.forecast;
	const impact = fc
		? undefined
		: fix_impact(
				(r.patterns ?? []).map((p) => ({ save_ms: p.save_ms ?? 0, wait: p.wait })),
				median(runs),
				runs.length || 1,
				r.timeline?.wait_ms
			);
	const covered = (fc?.parts ?? []).filter((p) => p.with?.length);
	let forecast_line = '';
	if (fc && fc.now_ms > fc.after_ms)
		forecast_line = `Doing all of it: ~${Math.round(fc.now_ms)}ms → ~${Math.round(fc.after_ms)}ms per render (−${Math.round(((fc.now_ms - fc.after_ms) / fc.now_ms) * 100)}%: ${[fc.cpu_ms ? `${fc.cpu_ms}ms CPU` : '', fc.wait_ms ? `${fc.wait_ms}ms waiting` : '', fc.delete_ms ? `${fc.delete_ms}ms of work for unread data` : ''].filter(Boolean).join(', ')}).${covered.length ? ` Counted once: ${covered.map((p) => `"${p.title}" covers ${p.with!.map((w) => `"${w}"`).join(', ')}`).join('; ')}.` : ''}${fc.answers ? ` Keeping the services' answers between renders too (a freshness decision: only where a slightly stale answer is fine): ~${Math.round(fc.answers.after_ms)}ms${fc.answers.measured ? ` (measured: the page rendered in ${Math.round(fc.answers.measured.ms)}ms with those answers served from memory, then the other fixes taken off)` : ''}.` : ''}${fc.cpu_now_ms && fc.cpu_after_ms && fc.cpu_after_ms < fc.cpu_now_ms * 0.9 ? ` Capacity: main-thread CPU ${Math.round(fc.cpu_now_ms)}ms → ~${Math.round(fc.cpu_after_ms)}ms a render after the CPU fixes, so one core serves ~${Math.round(1000 / fc.cpu_now_ms)} → ~${Math.round(1000 / fc.cpu_after_ms)} renders a second (waiting fixes cut latency, not this).` : ''}${fc.cache ? ' A cached copy of the whole document is a separate lever, not counted.' : ''}${fc.clamped ? ' (The savings claimed more waiting or CPU than the render had: held at what it used.)' : ''}${fc.partial ? ' Built without sourcemaps: fewer lines seen, so fewer fixes counted; the real time after them is likely lower.' : ''}\n`;
	else if (impact)
		forecast_line = `Fixing all of these takes ~${Math.round(impact.render_ms - impact.after_ms)}ms off the ${Math.round(impact.render_ms)}ms render (${impact.pct}%).\n`;
	const patterns = forecast_line + render_patterns(r);
	const ledger = render_ledger(r);
	const plan = render_plan(r);
	const sn = r.since;
	let since = '';
	if (sn?.order)
		since = `Run order skews this: both ran on one server after renders that kept ${sn.order.kept_mb} MB alive each; restart between profiles to compare.`;
	else if (sn?.same)
		since = `No real change since the last profile (${sn.a_ms} → ${sn.b_ms}ms, within the runs' own spread).`;
	else if (sn)
		since = `${sn.b_ms !== undefined && sn.a_ms !== undefined ? `${sn.b_ms - sn.a_ms > 0 ? '+' : ''}${Math.round((sn.b_ms - sn.a_ms) * 10) / 10}ms since the last profile (${sn.a_ms} → ${sn.b_ms}ms)` : 'Since the last profile'}${sn.moved.length ? `, mostly:\n${sn.moved.map((m) => `- ${m.status} ${m.path[m.path.length - 1]}${m.at && m.kind !== 'line' ? ` @ ${m.at}` : ''}: ${m.d_ms > 0 ? '+' : ''}${m.d_ms}ms`).join('\n')}` : '.'}${sn.fix_check ? `\nThe fixed patterns promised ~${sn.fix_check.predicted_ms}ms; the render moved ${sn.fix_check.measured_ms}ms (${sn.fix_check.verdict}).` : ''}`;
	const score =
		sn?.score && sn.score.a !== sn.score.b
			? `\nScore ${sn.score.a} → ${sn.score.b} (${sn.score.a_grade} → ${sn.score.b_grade})${sn.score.moved.length ? `: ${sn.score.moved.map((m) => `${m.label} ${m.a} → ${m.b}`).join(', ')}` : ''}.`
			: '';
	const shared = r.shared?.length
		? `\n\n${dedent`
			## These fixes make other pages faster too
			${r.shared
				.map(
					(f) =>
						`- \`${f.where}:${f.line}\` (${f.title}): ${f.pages.map((p) => `${p.page} ~${Math.round(p.ms * 10) / 10}ms`).join(', ')}; ~${Math.round(f.total_ms * 10) / 10}ms per render in all`
				)
				.join('\n')}
		`}`
		: '';
	return [
		head,
		dev_note,
		since
			? `\n\n${dedent`
			## Since your last profile of this page
			${since}${score}
		`}`
			: '',
		plan
			? `\n\n${dedent`
				## Do this, in order (each: where to edit, and what it is worth)
				${fc ? forecast_line : ''}${plan}
			`}`
			: '',
		shared,
		patterns
			? `\n\n${dedent`
				## Slow patterns (fix these first)
				${plan && fc ? render_patterns(r) : patterns}
			`}`
			: '',
		r.drill
			? `\n\n${dedent`
				## Where one render went (${r.drill.ms}ms, down to the line; every level adds up)
				${render_drill(r.drill)}
			`}`
			: '',
		ledger
			? `\n\n${dedent`
			## The exact lines (your code, costliest first, per render)
			${ledger}
		`}`
			: '',
		findings
			? `\n\n${dedent`
			## Findings
			${findings}
		`}`
			: '',
		budget
			? `\n\n${dedent`
			## ${budget_title}
			${budget}
		`}`
			: '',
		hot
			? `\n\n${dedent`
			## Hottest functions (self ms per render)
			${hot}
		`}`
			: '',
		comps
			? `\n\n${dedent`
				## Components (self ms per render; ×N = renders of it in one page render)
				${comps}
			`}`
			: '',
		`\n\n## Network: ${net_line}  ·  Memory: ${mem_line}`,
		links
	].join('');
}
