/**
 * Is this a dev server? Only the build answers: Vite replaces `import.meta.env.DEV`, and the
 * profiler's server half always goes through Vite (a declared plugin is never external). The
 * server's `NODE_ENV` says nothing here: a production build started with `NODE_ENV=development`
 * still asks for the login. Its own module so a test can mock the answer.
 */
export function detect_dev(): boolean {
	return (
		typeof import.meta !== 'undefined' &&
		(import.meta as { env?: { DEV?: boolean } }).env?.DEV === true
	);
}
