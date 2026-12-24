/**
 * A Valkey client in the ioredis dialect over one plain TCP connection (RESP2), for the real-server
 * lane: it needs no client package, so the lane runs wherever `REDIS_URL` names a server, and runs
 * the store scripts' own text there.
 */
import { connect } from 'node:net';
import { once } from 'node:events';
import type { ValkeyLike } from '../src/adapters/valkey.ts';

type Reply = string | number | null | Reply[] | Error;
const CRLF = Buffer.from('\r\n');

/** One reply read from `buf` at `at`: its value and where it ends, or null when it is not all in. */
function read(buf: Buffer, at: number): { value: Reply; end: number } | null {
	const eol = buf.indexOf(CRLF, at);
	if (eol < 0) return null;
	const line = buf.toString('utf8', at + 1, eol);
	const next = eol + 2;
	switch (String.fromCharCode(buf[at]!)) {
		case '+':
			return { value: line, end: next };
		case '-':
			return { value: new Error(line), end: next };
		case ':':
			return { value: Number(line), end: next };
		case '$': {
			const n = Number(line);
			if (n < 0) return { value: null, end: next };
			if (buf.length < next + n + 2) return null;
			return { value: buf.toString('utf8', next, next + n), end: next + n + 2 };
		}
		case '*': {
			const n = Number(line);
			if (n < 0) return { value: null, end: next };
			const items: Reply[] = [];
			let end = next;
			for (let i = 0; i < n; i++) {
				const item = read(buf, end);
				if (item === null) return null;
				items.push(item.value);
				end = item.end;
			}
			return { value: items, end };
		}
		default:
			throw new Error(`resp-client: a reply it cannot read: ${line}`);
	}
}

/** A connected client for `url` (`redis://[:password@]host[:port]`), and its `command`/`quit`. */
export async function resp_client(url: string): Promise<
	ValkeyLike & {
		command(...parts: (string | number)[]): Promise<unknown>;
		quit(): Promise<void>;
	}
> {
	const target = new URL(url);
	const socket = connect(Number(target.port || 6379), target.hostname);
	await once(socket, 'connect');
	const waiting: PromiseWithResolvers<unknown>[] = [];
	let buf = Buffer.alloc(0);
	socket.on('data', (chunk: Buffer) => {
		buf = Buffer.concat([buf, chunk]);
		for (let r = read(buf, 0); r !== null; r = read(buf, 0)) {
			buf = buf.subarray(r.end);
			const w = waiting.shift()!;
			if (r.value instanceof Error) w.reject(r.value);
			else w.resolve(r.value);
		}
	});
	const command = (...parts: (string | number)[]): Promise<unknown> => {
		const w = Promise.withResolvers<unknown>();
		waiting.push(w);
		const args = parts.map(String);
		socket.write(
			`*${args.length}\r\n${args.map((a) => `$${Buffer.byteLength(a)}\r\n${a}\r\n`).join('')}`
		);
		return w.promise;
	};
	if (target.password) await command('AUTH', decodeURIComponent(target.password));
	return {
		command,
		get: (key) => command('GET', key) as Promise<string | null>,
		set: (key, value, ...args) => command('SET', key, value, ...(args as string[])),
		del: (...keys) => command('DEL', ...keys),
		scan: (cursor, ...args) => command('SCAN', String(cursor), ...(args as string[])),
		sadd: (key, ...members) => command('SADD', key, ...members),
		smembers: (key) => command('SMEMBERS', key) as Promise<string[]>,
		eval: (script, ...args) => command('EVAL', script, ...(args as string[])),
		quit: async () => {
			await command('QUIT');
			socket.destroy();
		}
	};
}
