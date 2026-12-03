// What the formal rigs reach into, shared through the page (each `?name` of `rig-entry.ts` is its
// own module instance): each entry's gate, by name, and what the rig does when the runtime runs the
// app's code (a module's top-level code, a component's code, its effects).
export type AppCode = 'module' | 'mount' | 'effects';
type Rig = {
	gates: Record<string, PromiseWithResolvers<void>>;
	called: ((code: AppCode) => void) | null;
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
export function rig_on_call(run: ((code: AppCode) => void) | null): void {
	rig().called = run;
}

/** Called by the app's code the rig stands in for: the entry's top-level code, `RigProbe`'s
 *  component code and its effects. */
export function rig_called(code: AppCode): void {
	rig().called?.(code);
}
