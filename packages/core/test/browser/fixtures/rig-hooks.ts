// What the formal rigs reach into, shared through the page (each `?name` of `rig-entry.ts`, and each
// entry the rig's server serves, is its own module instance): each entry's gate, by name, and what
// the rig does when the runtime runs the app's code (a module's top-level code, a component's code,
// its effects, a later render of it).
export type AppCode = 'module' | 'mount' | 'effects' | 'render';
/** What the rig does as app code runs (it may throw); for a component's code, what it does once
 *  that component is let go (unmounted). `rerender`, for a component's code: changes a value that
 *  component reads, so it renders again. */
export type OnCall = (code: AppCode, rerender?: () => void) => (() => void) | undefined;
type Rig = {
	gates: Record<string, PromiseWithResolvers<void>>;
	called: OnCall | null;
};

function rig(): Rig {
	const g = globalThis as { __og_rig?: Rig };
	return (g.__og_rig ??= { gates: {}, called: null });
}

/** The gate the entry `rig-entry.ts?<name>` waits on before its own code runs. */
export function rig_gate(name: string): PromiseWithResolvers<void> {
	const gates = rig().gates;
	return (gates[name] ??= Promise.withResolvers<void>());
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
