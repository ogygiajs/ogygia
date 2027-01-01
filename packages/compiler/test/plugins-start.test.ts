/**
 * The test starter, `startPlugin`: it registers its plugin's shared hooks for the rest of the
 * process, so it has its own file (the shared-hook tests in plugins.test.ts start with none).
 */
import { describe, it, expect } from 'vitest';
import { defineServer } from '../../core/src/plugin/index.ts';
import { ask } from '../../core/src/plugin/hooks.ts';
import { startPlugin } from '../../core/src/plugin/testing.ts';

describe('startPlugin — a server realm without a server', () => {
	it('runs setup, registers shared hooks, and hands out request contexts', async () => {
		const calls: string[] = [];
		const server = defineServer<{ greeting: string }, { n: number }>({
			setup(app) {
				calls.push(`setup:${app.name}:${app.options.greeting}`);
			},
			state: () => ({ n: 1 }),
			request(ctx) {
				calls.push(`request:${ctx.path}:${ctx.state.n}`);
				ctx.perVisitor('test');
			},
			lastBuild: () => 'from-test'
		});
		const { app, ctx } = startPlugin(server, { name: 'test', options: { greeting: 'hi' } });
		const request = new Request('http://x/page');
		await server.request?.(ctx(request));
		expect(calls).toEqual(['setup:test:hi', 'request:/page:1']);
		expect(app.facts(request).reads.perVisitor).toBe('test');
		expect(await ask.lastBuild('v')).toBe('from-test');
	});
});
