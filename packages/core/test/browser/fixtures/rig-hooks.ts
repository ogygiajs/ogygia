// What the formal rigs reach into, shared through the page (each `?name` of `rig-entry.ts` is its
// own module instance): each entry's gate, by name, and the code a mounting `RigProbe` calls.
type How = 'ok' | 'broken';
type Rig = {
	gates: Record<string, PromiseWithResolvers<How>>;
	mounting: (() => void) | null;
};

function rig(): Rig {
	const g = globalThis as { __og_rig?: Rig };
	return (g.__og_rig ??= { gates: {}, mounting: null });
}

/** The gate the entry `rig-entry.ts?<name>` waits on before it evaluates. */
export function rig_gate(name: string): PromiseWithResolvers<How> {
	const gates = rig().gates;
	return (gates[name] ??= Promise.withResolvers<How>());
}

/** What a mounting `RigProbe` runs, in its component's own code (it may throw). */
export function rig_on_mount(run: (() => void) | null): void {
	rig().mounting = run;
}

/** Called by `RigProbe` as it initializes. */
export function rig_mounting(): void {
	rig().mounting?.();
}
