/**
 * KIT'S ENV BEFORE A PRERENDERED PAGE'S CODE (KIT-PUBLIC-ENV). A prerendered page's HTML is the
 * build's, so beside the build's env the server writes its marked ask for the deployed one
 * (server/env-seed.ts). Kit's patched `$app/env/public` reads its env as it first runs
 * (runtime/kit-env.ts), so on the page that asks, every import of app code the runtime starts waits
 * for Kit's `_app/env.js` ({@link app_code}): until it is in, or failed, or `ENV_WAIT_MS` passed
 * (said with `kit_env_missing`), or the page was left. A page that asks for nothing waits for
 * nothing. A navigation has the next page's env in before it swaps it in, so only the page the
 * document loaded with is ever held. The wait is the document's, one machine:
 *
 *   unasked ─ loading ─ served          late: env.js failed, or its time passed. No page waits again;
 *               │ ╲        │            an env.js that comes after all is `served` for the pages after
 *             holding ─── late
 *
 * `holding`: the open page asked, and its code waits for `until`. The env itself is never here: the
 * reader loads it and keeps it. The `kit-env` feature: in a boot only when the app's client code can
 * import `$app/env/public`.
 *
 * @packageDocumentation
 */
import { clock, STALE, type MachineGraph } from '@ogygia/machine';
import * as fsm from '@ogygia/machine';
import { server_channel } from './response-mark.ts';
import { runtime_session } from './session.ts';
import { warn } from '../messages/core.ts';
import { KIT_ENV_SERVED_TYPE } from '../kit-env-served.ts';
import type { KitEnvReaderModule as Reader } from '../contract/virtual-modules.ts';

const SERVED_SELECTOR = `script[type="${KIT_ENV_SERVED_TYPE}"]`;
const ENV_SELECTOR = 'script[type="application/ogygia-env"]';

/** The most time a document's pages wait for `env.js`, from the first ask. A server that hangs costs
 *  a page the deployed values, never its islands. */
export const ENV_WAIT_MS = 10_000;

type States = {
	unasked: {};
	loading: { ends: number };
	holding: { ends: number; until: Promise<unknown> };
	served: { was_late: boolean };
	late: { said: boolean };
};
const left = (s: { ends: number }): number => Math.max(0, s.ends - clock.mono());
const unsaid = () => ({ said: false });
const definition = $machine<States>()({
	name: 'kit-env',
	initial: 'unasked',
	steps: {
		unasked: ['loading'],
		loading: ['holding', 'served', 'late'],
		holding: ['loading', 'served', 'late'],
		served: [],
		late: ['late', 'served']
	},
	after: {
		loading: { ms: left, to: 'late', data: unsaid },
		holding: { ms: left, to: 'late', data: unsaid }
	}
});
const run = fsm.createRun(definition);

/** The wait's machine as data (test/machine-steps.test.ts holds each step to where it is taken). */
export function kit_env_graph(): MachineGraph {
	return fsm.graph(definition);
}

let reader: Reader | null = null;

function load(): void {
	import('ogygia:boot/kit-env')
		.then((module) => {
			reader = module;
			const read = module.env_read();
			if (read === 'unread' || read === 'built')
				return module.load_env().catch(() => module.load_env());
		})
		.then(
			() => {
				if (run.kind !== 'served') run.go('served', { was_late: run.kind === 'late' });
			},
			// oxlint-disable-next-line ogygia/no-silent-failures -- said with kit_env_missing by the page that asked (`page_env`); a prefetch's failure is nobody's yet
			() => {
				if (run.kind === 'loading' || run.kind === 'holding') run.go('late', unsaid());
			}
		);
}

function say_unserved(): void {
	const s = run.now;
	if (s.kind !== 'late' || s.said) return;
	run.go('late', { said: true });
	if (reader === null || reader.tell_unserved()) warn('kit_env_missing', { why: 'unserved' });
}

/**
 * What `doc` (the open page, or a fetched one) needs before its code runs: `null`, nothing; a
 * promise, its `env.js`, true once it is in and false when it is not waited for any more; `false`,
 * another document, since Kit's env module of this one already ran, runs once, and read another env
 * than `doc` would give it. `say`: the page is the open one, or the one a navigation goes to, so a
 * failure is said. A fetched page's preload of the file goes: the reader asks for it here, and one
 * put into the document after that is used by nobody.
 */
export function page_env(doc: Document, say: boolean): Promise<boolean> | null | false {
	const ask = server_channel(doc, SERVED_SELECTOR);
	const preload = ask?.previousElementSibling;
	if (doc !== document && preload?.localName === 'link') preload.remove();
	const read = reader === null ? 'unread' : reader.env_read();
	const s = run.now;
	if (read === 'none') return false;
	if (read === 'built') {
		if (ask ? s.kind === 'served' && s.was_late : server_channel(doc, ENV_SELECTOR)) return false;
	}
	if (ask === null || read === 'current' || s.kind === 'served') return null;
	if (s.kind === 'unasked') run.go('loading', { ends: clock.mono() + ENV_WAIT_MS });
	if (s.kind === 'unasked' || s.kind === 'late') load();
	return run.wait('late').then(() => {
		if (say) say_unserved();
		return run.kind === 'served';
	});
}

/** The open page's app code waits for the env it asks for, until it is in, given up, or the page is
 *  left (the boot does this before anything loads). */
export function hold_open_page(): void {
	const env = page_env(document, true);
	const s = run.now;
	if (!env || s.kind !== 'loading') return;
	const until = runtime_session.visit.scope
		.task(() => env)
		.then((in_time) => {
			if (in_time === STALE && run.kind === 'holding') run.go('loading', { ends: s.ends });
		});
	run.go('holding', { ends: s.ends, until });
}

/** The open page's code is held. */
export function holding(): boolean {
	return run.kind === 'holding';
}

/** Runs `load`, an import that can reach app code, once the open page's env is in. Every such import
 *  the runtime starts goes through here (test/app-code-door.test.ts). */
export function app_code<T>(load: () => Promise<T>): Promise<T> {
	const s = run.now;
	return s.kind === 'holding' ? s.until.then(load) : load();
}
