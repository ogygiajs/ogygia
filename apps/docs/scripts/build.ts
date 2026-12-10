/**
 * Runs `vite build` for the docs and says, in the build log, how far it got and why it stopped. It
 * prints a line when it starts, a memory line every 30 seconds while vite runs, and one closing
 * line: done, or the exit code or signal with the likely cause (an out-of-memory kill names the
 * peak and the limit). Cloudflare Workers Builds and Vercel run it through `pnpm build`.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

/** What the host says about memory, in bytes; a field the host does not expose is left out. */
export type Memory = { current?: number; peak?: number; limit?: number; oom_kills?: number };

const CGROUP = '/sys/fs/cgroup';
const HEARTBEAT_MS = 30_000;

function cgroup_number(name: string): number | undefined {
	const file = `${CGROUP}/${name}`;
	if (!existsSync(file)) return undefined;
	const n = Number(readFileSync(file, 'utf8').trim());
	return Number.isFinite(n) ? n : undefined;
}

function oom_kills(): number | undefined {
	const file = `${CGROUP}/memory.events`;
	if (!existsSync(file)) return undefined;
	const m = /^oom_kill (\d+)$/m.exec(readFileSync(file, 'utf8'));
	return m ? Number(m[1]) : undefined;
}

/** The container's memory (cgroup v2), or the machine's when there is no cgroup to read. */
function memory(): Memory {
	const current = cgroup_number('memory.current');
	if (current === undefined) return { current: os.totalmem() - os.freemem(), limit: os.totalmem() };
	return {
		current,
		peak: cgroup_number('memory.peak'),
		limit: cgroup_number('memory.max') ?? os.totalmem(),
		oom_kills: oom_kills()
	};
}

/** `bytes` as gigabytes with one decimal, or `?` when unknown. */
export function gb(bytes: number | undefined): string {
	return bytes === undefined ? '?' : `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

/** `ms` as `1m05s`. */
export function elapsed(ms: number): string {
	const s = Math.round(ms / 1000);
	return `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s`;
}

/** The memory part of a log line: in use, peak and limit. */
export function memory_text(m: Memory): string {
	const peak = m.peak === undefined ? '' : `, peak ${gb(m.peak)}`;
	return `memory ${gb(m.current)} of ${gb(m.limit)}${peak}`;
}

/** The closing line: done, or why vite stopped. */
export function exit_line(
	code: number | null,
	signal: string | null,
	before: Memory,
	after: Memory,
	ms: number
): string {
	const at = `after ${elapsed(ms)}, ${memory_text(after)}`;
	if (code === 0) return `[docs build] done ${at}`;
	const killed = signal ?? (code === 137 ? 'SIGKILL' : null);
	const oom =
		after.oom_kills !== undefined && after.oom_kills > (before.oom_kills ?? 0)
			? after.oom_kills - (before.oom_kills ?? 0)
			: 0;
	if (oom > 0)
		return `[docs build] failed ${at}: the host ran out of memory and killed the build (${oom} out-of-memory kill${oom === 1 ? '' : 's'})`;
	if (killed === 'SIGKILL')
		return `[docs build] failed ${at}: vite build was killed by SIGKILL with no out-of-memory kill recorded, so the host stopped it (a time or memory limit outside this container)`;
	if (killed) return `[docs build] failed ${at}: vite build was stopped by ${killed}`;
	return `[docs build] failed ${at}: vite build exited with code ${code} (its error is above)`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const start = Date.now();
	const before = memory();
	console.log(
		`[docs build] start: node ${process.version}, ${os.availableParallelism()} CPUs, ${memory_text(before)}`
	);
	const child = spawn('vite', ['build', ...process.argv.slice(2)], { stdio: 'inherit' });
	const beat = setInterval(() => {
		console.log(`[docs build] ${elapsed(Date.now() - start)}: ${memory_text(memory())}`);
	}, HEARTBEAT_MS);
	child.on('error', (error) => {
		clearInterval(beat);
		console.error(`[docs build] could not start vite build: ${error.message}`);
		process.exit(1);
	});
	child.on('exit', (code, signal) => {
		clearInterval(beat);
		const line = exit_line(code, signal, before, memory(), Date.now() - start);
		if (code === 0) console.log(line);
		else console.error(line);
		process.exit(code === 0 ? 0 : (code ?? 1));
	});
}
