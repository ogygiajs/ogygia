import { expect, test } from 'vitest';
import { server } from 'vitest/browser';
import { MarkupCursor, OpenElements } from '@ogygia/core/internal/instruments';
import {
	ORACLE_CORPUS,
	ORACLE_POINT_PIECES,
	ORACLE_REOPEN_PIECES,
	engine_read,
	letters_of,
	oracle_cases
} from '@ogygia/config/html-fuzz/browser';
import { Context, matcher, scan, scan_state } from '../../src/scan.ts';
import { restored_ids } from '../../src/reversible.ts';

const MARK_RE = /[\s/]og-h(?=[\s/>=])/i;
const X_CARD = matcher(['x-card']);
/** where the engines read each input: `<!doctype html><body>` and then the input */
const BODY: readonly string[] = ['html', 'body'];
const IN_BODY = new Context('body', new Context('html', Context.NONE));

type ModelMarks = { contested: string } | { marks: string[]; ids: number[] };

function model_marks(html: string): ModelMarks {
	const marks: string[] = [];
	for (const at = new MarkupCursor(html, new OpenElements(BODY)); at.next();) {
		if (at.contested) return { contested: at.open.contested };
		if (at.kind !== 1 || at.open.ignored) continue;
		if (MARK_RE.test(html.slice(at.start, at.end)))
			marks.push(
				at.space === false ? (at.name === 'image' ? 'img' : at.name) : `${at.space}:${at.name}`
			);
	}
	return { marks: marks.sort(), ids: [...restored_ids(html, BODY)].sort((a, b) => a - b) };
}

type ModelCard = { failed: true } | { failed: false; holds: string | null };

function model_card(html: string): ModelCard {
	const r = scan(html, X_CARD, scan_state(true, IN_BODY), false, true);
	const span = r.spans.find((s) => s.name === 'x-card');
	if (span)
		return span.failed === null
			? { failed: false, holds: letters_of(html.slice(span.start, span.end)) }
			: { failed: true };
	if (r.refused.some((x) => x.name === 'x-card') || r.split?.name === 'x-card')
		return { failed: true };
	return { failed: false, holds: null };
}

const list = (xs: readonly (string | number)[]): string => `[${xs.join(',')}]`;
const held = (text: string | null): string => (text === null ? 'no element' : JSON.stringify(text));

function disagreements(html: string): string[] {
	const out: string[] = [];
	const engine = engine_read(html, ['x-card']);
	const marks = model_marks(html);
	if (!('contested' in marks)) {
		if (marks.marks.join(' ') !== engine.marks.join(' '))
			out.push(`marks: model ${list(marks.marks)}, ${server.browser} ${list(engine.marks)}`);
		if (marks.ids.join(' ') !== engine.ids.join(' '))
			out.push(`restored ids: model ${list(marks.ids)}, ${server.browser} ${list(engine.ids)}`);
	}
	let card: ModelCard;
	try {
		card = model_card(html);
	} catch (e) {
		return [...out, `scan threw: ${String(e)}`];
	}
	const built = engine.texts['x-card'];
	if (!card.failed && card.holds !== built)
		out.push(`x-card holds: model ${held(card.holds)}, ${server.browser} ${held(built)}`);
	return out.map((d) => `${JSON.stringify(html)}: ${d}`);
}

test.each(ORACLE_CORPUS)(
	'a hand-found input the engines read one way is read that way by the model, or it is contested: %s',
	(html) => {
		expect(disagreements(html)).toEqual([]);
	}
);

function seeded(cases: string[]): void {
	const found: string[] = [];
	let n = 0;
	for (const html of cases) {
		n++;
		found.push(...disagreements(html));
	}
	expect(n).toBeGreaterThan(0);
	expect({ inputs: n, wrong: found.length, first: found.slice(0, 20) }).toEqual({
		inputs: n,
		wrong: 0,
		first: []
	});
}

test('seeded inputs around select, forms, adoption and foreign content: where the model is sure, it reads what this engine reads', () => {
	seeded(oracle_cases());
}, 120_000);

test('seeded inputs around svg and math integration points and formatting reopened after </p>: where the model is sure, it reads what this engine reads', () => {
	seeded(oracle_cases(undefined, undefined, ORACLE_POINT_PIECES));
}, 120_000);

test('seeded inputs around formatting elements the browser opens again: where the model is sure, it reads what this engine reads', () => {
	seeded(oracle_cases(undefined, undefined, ORACLE_REOPEN_PIECES));
}, 120_000);
