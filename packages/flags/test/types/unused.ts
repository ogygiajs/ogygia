// oxlint-disable eslint/no-unused-vars -- the unused binding is the point: tsc's noUnusedLocals must name it (TS6133)
import { flags, hero } from './app';
import type { RequestEvent } from './api';
export async function f(e: RequestEvent) {
	const { hero: h } = await flags.read(e, { hero });
}
