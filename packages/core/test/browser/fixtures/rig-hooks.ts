export type AppCode = 'module' | 'mount' | 'effects' | 'render';
/** What the rig does as app code runs (it may throw); for a component's code, what it does once
 *  that component is let go (unmounted). `rerender`, for a component's code: changes a value that
 *  component reads, so it renders again. */
export type OnCall = (code: AppCode, rerender?: () => void) => (() => void) | undefined;
type Rig = {
	gates: Record<string, PromiseWithResolvers<void>>;
	arrivals: Record<string, PromiseWithResolvers<void>>;
	called: OnCall | null;
};

/** What the formal rigs reach into, kept on the page: each `?name` of `rig-entry.ts`, and each entry
 *  the rig's server serves, is its own module instance. */
function rig(): Rig {
	const g = globalThis as { __og_rig?: Rig };
	return (g.__og_rig ??= { gates: {}, arrivals: {}, called: null });
}

/** The gate the entry `rig-entry.ts?<name>` waits on before its own code runs. */
export function rig_gate(name: string): PromiseWithResolvers<void> {
	const gates = rig().gates;
	return (gates[name] ??= Promise.withResolvers<void>());
}

/** Settles once the entry `<name>` the rig's server serves has arrived: its own code started, so
 *  it and every module it imports were downloaded, before it waits on its gate. */
export function rig_arrival(name: string): PromiseWithResolvers<void> {
	const arrivals = rig().arrivals;
	return (arrivals[name] ??= Promise.withResolvers<void>());
}

/** Forgets every gate and arrival the rigs waited on, as a walk ends. */
export function rig_clear(): void {
	const r = rig();
	for (const gates of [r.gates, r.arrivals])
		for (const name of Object.keys(gates)) delete gates[name];
}

/** What runs as the app's code runs (it may throw). */
export function rig_on_call(run: OnCall | null): void {
	rig().called = run;
}

const nothing = (): void => {};

/** Called by the app's code the rig stands in for: the entry's top-level code, `RigProbe`'s
 *  component code, its effects and its later renders. Gives what to call once that component is
 *  unmounted. */
export function rig_called(code: AppCode, rerender?: () => void): () => void {
	return rig().called?.(code, rerender) ?? nothing;
}
