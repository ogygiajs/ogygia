const MAX_CAUSES = 16;

/** The error at the end of `error`'s cause chain: what failed first, under any wrappers. */
export function first_cause(error: unknown): unknown {
	let at = error;
	for (let n = 0; at instanceof Error && at.cause !== undefined && n < MAX_CAUSES; n++)
		at = at.cause;
	return at;
}
