import { describe, expect, it } from 'vitest';
import type { Request, Route } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { REPO } from '../src/e2e/paths.ts';
import { test_fetch, while_open } from '../src/e2e/routes.ts';

const route = {} as Route;
const request = {} as Request;

const throwing = (message: string) =>
	while_open(async () => {
		throw new Error(message);
	});

describe('while_open', () => {
	it.each([
		'apiResponse.text: Response has been disposed',
		'apiResponse.body: Response has been disposed',
		'route.fulfill: Fetch response has been disposed',
		'route.fetch: Target page, context or browser has been closed',
		'apiRequestContext.fetch: Request context disposed.',
		'route.fetch: Test ended.',
		'route.fetch: Test timeout of 30000ms exceeded.'
	])('a handler whose request is gone ends quietly: %s', async (message) => {
		await expect(throwing(message)(route, request)).resolves.toBeUndefined();
	});

	it.each([
		'route.fetch: net::ERR_CONNECTION_REFUSED',
		'Route is already handled!',
		"Cannot read properties of undefined (reading 'includes')",
		'a test said Response has been disposed in its own words'
	])('any other error still fails the test: %s', async (message) => {
		await expect(throwing(message)(route, request)).rejects.toThrow(message);
	});

	it('a thrown value that is not an Error still fails the test', async () => {
		const handler = while_open(async () => {
			// oxlint-disable-next-line no-throw-literal -- the case under test: a handler that throws a non-Error
			throw 'apiResponse.text: Response has been disposed';
		});
		await expect(handler(route, request)).rejects.toBe(
			'apiResponse.text: Response has been disposed'
		);
	});

	it('a handler that ends normally is awaited, and its route and request reach it', async () => {
		const seen: unknown[] = [];
		await while_open(async (r, q) => void seen.push(r, q))(route, request);
		expect(seen).toEqual([route, request]);
	});
});

/** A route whose `fetch` throws each of `errors` in turn, then answers. */
function resetting(method: string, ...errors: string[]) {
	let asked = 0;
	const answer = {} as Awaited<ReturnType<Route['fetch']>>;
	const r = {
		request: () => ({ method: () => method }),
		fetch: async () => {
			const e = errors[asked++];
			if (e !== undefined) throw new Error(e);
			return answer;
		}
	} as unknown as Route;
	return { r, answer, asked: () => asked };
}

describe('test_fetch', () => {
	it.each(['route.fetch: socket hang up', 'route.fetch: read ECONNRESET'])(
		"a test's own read whose connection resets is asked again once, as the page never saw it (#2929): %s",
		async (message) => {
			const { r, answer, asked } = resetting('GET', message);
			await expect(test_fetch(r)).resolves.toBe(answer);
			expect(asked()).toBe(2);
		}
	);

	it('a second reset, a POST, or any other failure is the test’s to see', async () => {
		await expect(
			test_fetch(resetting('GET', 'socket hang up', 'socket hang up').r)
		).rejects.toThrow('socket hang up');
		await expect(test_fetch(resetting('POST', 'socket hang up').r)).rejects.toThrow(
			'socket hang up'
		);
		await expect(test_fetch(resetting('GET', 'net::ERR_CONNECTION_REFUSED').r)).rejects.toThrow(
			'ERR_CONNECTION_REFUSED'
		);
	});
});

it("no e2e code reads the server through route.fetch itself: each read is test_fetch's, which a reset connection does not fail (#2929)", () => {
	const files = execFileSync(
		'git',
		['ls-files', 'apps/*/e2e/*.ts', 'packages/*/e2e/*.ts', 'packages/*/e2e/**/*.spec.ts'],
		{ cwd: REPO, encoding: 'utf8' }
	)
		.split('\n')
		.filter(Boolean);
	const direct = files.flatMap((f) =>
		readFileSync(`${REPO}/${f}`, 'utf8')
			.split('\n')
			.map((line, i) => ({ line, at: `${f}:${i + 1}` }))
			.filter(({ line }) => /\broute\.fetch\(/.test(line) && !/^\s*(\/\/|\*)/.test(line))
			.map(({ at }) => at)
	);
	expect(direct).toEqual([]);
});
