import { createRun, type Run, type StateOf } from '@ogygia/machine';
type S = { idle: {}; armed: {}; fetching: { tries: number }; retrying: { tries: number }; failed: {} };
type Hole = Run<S, typeof steps>;
const steps = {
	idle: ['armed', 'fetching'],
	armed: ['idle', 'fetching'],
	fetching: ['idle', 'retrying', 'failed'],
	retrying: ['idle', 'armed', 'fetching'],
	failed: ['idle', 'armed', 'fetching']
} as const;
const WAIT = 250;
export const hole = $machine<S>()({
	name: 'hole',
	initial: 'idle',
	steps,
	after: { retrying: { ms: WAIT, to: 'fetching' }, failed: { ms: (s) => 10, to: 'idle' } }
});
export class Region {
	#hole: Hole = createRun(hole);
	arm(): boolean { return this.#hole.go('armed'); }
	fetch(again: boolean): boolean { return this.#hole.go(again ? 'retrying' : 'fetching', { tries: 1 }); }
	lost(): boolean { return this.#hole.move('fetching', 'failed'); }
	until() { return this.#hole.wait('failed'); }
	busy(): boolean { return this.#hole?.kind === 'fetching' || 'retrying' !== this.#hole.kind; }
	tries(): number { const s = this.#hole.now; return s.kind === 'fetching' ? s.tries : 0; }
	word(): string { switch (this.#hole.kind) { case 'idle': return 'rest'; case `armed`: return 'set'; default: return 'on'; } }
	open(): boolean { const kind = this.#hole.kind; return kind === 'idle' || kind === 'armed'; }
}
export function told(s: StateOf<S>): boolean { return s.kind !== 'failed'; }
