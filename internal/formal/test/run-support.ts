import assert from 'node:assert/strict';
import { dedent } from '../../../packages/core/src/contract/dedent.ts';
import { DEADLOCK, MODELS, type Model } from '../src/models.ts';
import { LEAST, check_models as check_at, formal_modules } from '../src/run.ts';

export const MODULES = formal_modules();

/** The modules with one design's text changed by `edit`, which must change it. */
export function edited(design: string, edit: (text: string) => string): Record<string, string> {
	const text = MODULES[design]!;
	const next = edit(text);
	assert.notEqual(next, text, `${design}: the edit changed nothing`);
	return { ...MODULES, [design]: next };
}

export const model = (name: string): Model => MODELS.find((m) => m.name === name)!;

/** The least sizes, with RegionWake's leaves down to one (`small_wake`), for the tests that run it
 *  small: the tests of the least sizes themselves call `check_at`, with the run's own. */
export const SMALL_LEAST = { ...LEAST, RegionWake: { ...LEAST.RegionWake!, MaxLeaves: 1 } };
export const check_models = (
	models: readonly Model[],
	modules: Record<string, string>,
	app_code?: Parameters<typeof check_at>[2]
) => check_at(models, modules, app_code, SMALL_LEAST);

const SMALL_WAKE_STATES = 23709;

/** RegionWake with one leave in all (its rig's size): the app-code checks need no more, and its
 *  run takes a fraction of the model's. */
export const small_wake = (): Model => {
	const wake = model('RegionWake');
	return {
		...wake,
		constants: { ...wake.constants, MaxLeaves: '1' },
		states: SMALL_WAKE_STATES
	};
};

/** `m`, and RegionWake at one leave in all, for a test that asks only whether the design holds. */
export const small = (m: Model): Model => (m.name === 'RegionWake' ? small_wake() : m);

/** A design's `Busy`, made `to` for every one it owes. */
export const busy_is = (to: string) => (text: string) =>
	text.replace(/^Busy\((\w+)\) ==\n?(?:.*\n)(?: {4}.*\n)*/m, `Busy($1) == ${to}\n`);

/** A design, with `added` defined before its app steps. */
export const before_app = (text: string, added: string): string =>
	text.replace(
		/^App ==/m,
		dedent`
			${added}

			App ==
		`
	);

/** A design's app steps, with one more that is always there and changes nothing. */
export const step_that_changes_nothing = (text: string): string =>
	text.replace(
		/^App ==/m,
		dedent`
			App == AppSteps \\/ UNCHANGED vars

			AppSteps ==
		`
	);

/** A design's action `name(h)`, with handler 3 never taking it. */
export const never_for_3 = (name: string) => (text: string) =>
	text.replace(
		new RegExp(`^${name}\\(h\\) ==$`, 'm'),
		dedent`
			${name}(h) ==
			    /\\ h # 3
		`
	);

/** A model of a design written in a test, with no properties of its own. */
export const made = (
	name: string,
	bugs: Model['bugs'] = [],
	liveness: string[] = [],
	states = 0
): Model => ({
	name,
	code: [],
	constants: {},
	states,
	invariants: [],
	properties: [],
	liveness,
	bugs,
	today: [],
	unrigged: 'a design written in a test'
});

/** What the run does differently by model: each field a model sets (an empty list sets nothing),
 *  and each kind of property its planted bugs break. */
export function ways_run(m: Model): string[] {
	const set = Object.entries(m)
		.filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0))
		.map(([k]) => k);
	const breaks = m.bugs.map((b) =>
		b.breaks === DEADLOCK
			? 'breaks: deadlock'
			: m.liveness.includes(b.breaks)
				? 'breaks: liveness'
				: m.properties.includes(b.breaks)
					? 'breaks: property'
					: 'breaks: invariant'
	);
	return [...new Set([...set, ...breaks])].sort();
}

/** For each way the run differs by model, the model with the fewest states that runs it: between
 *  them, every way any model is run, so a check of the runner itself over these is over all of it,
 *  and its cost does not grow with each model added. */
export const EVERY_WAY: readonly Model[] = [
	...new Set(
		MODELS.flatMap(ways_run).map(
			(way) =>
				MODELS.filter((m) => ways_run(m).includes(way)).sort(
					(a, b) => small(a).states - small(b).states
				)[0]!
		)
	)
];

/** `MODELS` in two halves, by place, for a test that runs once per model: two files share the
 *  models between them, and between them they hold every one. */
export const HALVES: readonly [readonly Model[], readonly Model[]] = [
	MODELS.filter((_, i) => i % 2 === 0),
	MODELS.filter((_, i) => i % 2 === 1)
];
