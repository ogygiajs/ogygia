// A Buffer is a typed array whose class a runtime writes in JavaScript, so the props walk must know
// it as a built-in even where `Buffer` is not a global (an older Workers compatibility date, Deno).
import { afterEach, expect, it, vi } from 'vitest';
import { Buffer as NodeBuffer } from 'node:buffer';

const BUFFER = Object.getOwnPropertyDescriptor(globalThis, 'Buffer')!;
const LOAD = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule');

afterEach(() => {
	Object.defineProperty(globalThis, 'Buffer', BUFFER);
	if (LOAD) Object.defineProperty(process, 'getBuiltinModule', LOAD);
});

const refuse = (): never => {
	throw new Error('refused');
};

async function fresh_walk(before: () => void = () => {}) {
	vi.resetModules();
	await import('../src/portable-form.ts');
	vi.resetModules();
	before();
	return (await import('../src/portable-form.ts')).map_functions;
}

const no_buffer_global = (): void => {
	delete (globalThis as { Buffer?: unknown }).Buffer;
};

it('a Buffer crosses where no Buffer global exists when the walk first runs', async () => {
	const map_functions = await fresh_walk(no_buffer_global);
	expect(() => map_functions(NodeBuffer.from('hi'), refuse)).not.toThrow();
});

it('a Buffer crosses where neither a Buffer global nor a way to load node:buffer exists', async () => {
	const map_functions = await fresh_walk(() => {
		no_buffer_global();
		Object.defineProperty(process, 'getBuiltinModule', { value: undefined, configurable: true });
	});
	expect(() => map_functions(NodeBuffer.from('hi'), refuse)).not.toThrow();
});

it('a Uint8Array subclass that only takes Buffer’s name is still refused for its method', async () => {
	const map_functions = await fresh_walk();
	class Buffer extends Uint8Array {
		f() {
			return 1;
		}
	}
	expect(() => map_functions(new Buffer(1), refuse)).toThrow(/refused/);
});
