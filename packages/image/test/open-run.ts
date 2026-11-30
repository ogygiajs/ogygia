// The open run a build has, for a test of its end.
import { build_handoff, BUILD_ENV, type OpenRun } from '../src/handoff.ts';
import { handoff_for } from '../src/vite/build-files.ts';

/** The open run the environment holds, or a new one if it holds none. */
export async function open_run(): Promise<OpenRun> {
	if (build_handoff()?.kind === 'ended') delete process.env[BUILD_ENV];
	const held = await handoff_for(true);
	if (held.kind !== 'open') throw new Error(`a build started with no run of its own: ${held.kind}`);
	return held;
}
