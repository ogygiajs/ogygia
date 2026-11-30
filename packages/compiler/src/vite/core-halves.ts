import fs from 'node:fs';
import path from 'node:path';
import { real_posix } from '@ogygia/core/contract';

/**
 * Core's own `#…` subpath imports that come in two halves (its package.json `imports`, an entry
 * with a `browser` and a `default` file at one level, at any depth: the published `dist` files, and
 * the `src` files under a nested condition in ogygia's own checkout). Which half a module gets is
 * the build leg's to say, not the resolve conditions': vitest's jsdom environment resolves the
 * browser leg without `browser`, and would hand it the server half.
 */
export class CoreHalves {
	/** each server half (a module id) → its browser half */
	readonly #browser = new Map<string, string>();
	/** each browser half → its server half */
	readonly #server = new Map<string, string>();
	/** the prefix of every module id inside the package */
	readonly #root: string;

	/** The halves `imports` declares, its paths relative to the package at `root`. */
	constructor(root: string, imports: unknown) {
		const posix = real_posix(root);
		this.#root = posix.endsWith('/') ? posix : `${posix}/`;
		const pair = (target: unknown) => {
			if (!target || typeof target !== 'object') return;
			const { browser, default: server } = target as Record<string, unknown>;
			if (typeof browser === 'string' && typeof server === 'string') {
				const b = real_posix(path.resolve(root, browser));
				const s = real_posix(path.resolve(root, server));
				this.#browser.set(s, b);
				this.#server.set(b, s);
			}
			for (const nested of Object.values(target)) pair(nested);
		};
		if (imports && typeof imports === 'object') for (const t of Object.values(imports)) pair(t);
	}

	/** The halves of the package at `root`, read from its package.json. */
	static read(root: string): CoreHalves {
		const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
			imports?: unknown;
		};
		return new CoreHalves(root, pkg.imports);
	}

	/** Is `source`, imported from `importer`, one of the package's own subpath imports? */
	asks(source: string, importer: string | undefined): importer is string {
		return source[0] === '#' && importer !== undefined && importer.startsWith(this.#root);
	}

	/** The half of `id`'s pair the leg imports; `id` itself when it is not a half. */
	for_leg(id: string, server: boolean): string {
		return (server ? this.#server : this.#browser).get(id) ?? id;
	}
}
