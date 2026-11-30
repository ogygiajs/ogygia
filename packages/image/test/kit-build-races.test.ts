// Real builds of the fixture app on Kit 2 and Kit 3 beside another plugin: one that is slow in a build
// hook, where Vite awaits nothing (a watch's `closeBundle`), one that forgives another's failed write,
// and one that builds a bundle of its own with the server leg's plugins.
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { dedent } from "@ogygia/core/contract";
import { afterEach, beforeEach, expect, test as vitest_test } from "vitest";
import { marked_files } from "../e2e/marks.ts";
import {
  build_env,
  kit2_app,
  kit3_app,
  Kit3Watch,
  RUN_KEPT,
} from "./kit3-app.ts";
import { remove_dir } from "./remove-dir.ts";

const BROWSERS = process.env.OGYGIA_BROWSERS ?? "chromium";
const test = vitest_test.skipIf(!BROWSERS.split(",").includes("chromium"));

const BUILD_MS = 240_000;
const STEP_MS = 60_000;
const BUILDER = fileURLToPath(new URL("./kit3-builder.ts", import.meta.url));
const OWED = "/e/image_owed_end";
const GONE = "/e/image_unsettled";

// How long the other plugin's hook takes, read at each from `faults.json`.
const FAULTS = dedent`
	const faults = () => JSON.parse(fs.readFileSync('faults.json', 'utf8'));
	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms ?? 0));
	let closes = 0;
	let writes = 0;

	const other = (order) => ({
		name: 'other',
		enforce: order,
		closeBundle: {
			order: 'pre',
			async handler() {
				if (this.environment.name !== 'ssr' || order !== 'pre') return;
				const n = ++closes;
				console.log('close ' + n + ' starts');
				await sleep(faults().close);
				console.log('close ' + n + ' over');
			}
		},
		async writeBundle() {
			if (this.environment.name !== 'ssr' || order !== 'post') return;
			console.log('write ' + ++writes + ' starts');
			await sleep(faults().write);
		}
	});

	const watched = process.env.WATCHED === '1';
	delete process.env.WATCHED;
`;

// Kit 2's watch rebuilds for files its own build writes; and its client build, nested in the server
// one, loads this config again and is not watched.
const QUIET_WATCH = `build: watched ? { watch: { exclude: ['**/.svelte-kit/**', '**/.ogygia*/**', '**/build/**', '**/node_modules/**', '**/faults.json'] } } : {},`;

const SLOW_HOOKS = dedent`
	import fs from 'node:fs';
	import { handle as ogygia_handle } from 'ogygia/server';

	const own = ogygia_handle();

	export const handle = async (input) => {
		const { render = 0 } = JSON.parse(fs.readFileSync('faults.json', 'utf8'));
		if (render) {
			console.log('render starts');
			await new Promise((resolve) => setTimeout(resolve, render));
		}
		return own(input);
	};
`;

const NONE = "const extra = [];";

// A plugin whose server `writeBundle` always fails, and one that wraps it after every plugin's
// `options` hook: it goes on without it.
const FORGIVES = dedent`
	const extra = [
		{
			name: 'fails',
			writeBundle() {
				if (this.environment.name === 'ssr') throw new Error('it failed');
			}
		},
		{
			name: 'forgives',
			enforce: 'post',
			options: (raw) => ({
				...raw,
				plugins: raw.plugins.map((p) =>
					p?.name === 'fails'
						? { ...p, async writeBundle(...args) { try { await p.writeBundle.apply(this, args); } catch (e) { console.log('forgiven: ' + e.message); } } }
						: p
				)
			})
		}
	];
`;

// The same, but the failed hook is called once more and passes.
const RETRIES = FORGIVES.replace("if (this", "if (tries++ === 0 && this")
  .replace(
    "console.log('forgiven: ' + e.message);",
    "console.log('forgiven: ' + e.message); await p.writeBundle.apply(this, args);",
  )
  .replace("const extra", "let tries = 0;\nconst extra");

// A plugin that keeps the server leg's plugins and builds a bundle of its own with the image ones,
// once, as the leg's code is made.
const NESTS = dedent`
	import { createRequire } from 'node:module';
	const vite_require = createRequire(fs.realpathSync('node_modules/vite') + '/package.json');
	let kept;
	let nested = false;
	const extra = [
		{
			name: 'nests',
			enforce: 'pre',
			buildStart(options) {
				if (this.environment.name === 'ssr') kept ??= options.plugins;
			},
			async generateBundle() {
				if (this.environment.name !== 'ssr' || nested) return;
				nested = true;
				const { rolldown } = await import(vite_require.resolve('rolldown'));
				const entry = {
					name: 'entry',
					resolveId: (id) => (id === 'virtual:nested' ? id : null),
					load: (id) => (id === 'virtual:nested' ? 'export default 1' : null)
				};
				const bundle = await rolldown({
					input: 'virtual:nested',
					external: () => true,
					plugins: [entry, ...kept.filter((p) => p.name.startsWith('@ogygia/image'))]
				});
				await bundle.generate({});
				await bundle.close();
				console.log('nested bundle over');
			}
		}
	];
`;

// The same, but written, as the leg closes.
const NESTS_LATE = NESTS.replace(
  "async generateBundle()",
  "async closeBundle()",
).replace(
  "bundle.generate({})",
  "bundle.write({ dir: '.svelte-kit/nested/server' })",
);

// A plugin that calls the image plugin's `buildStart` with a copy of the bundle's options.
const COPIES_OPTIONS = dedent`
	const extra = [
		{
			name: 'copies',
			configResolved({ plugins }) {
				const loader = plugins.find((p) => p.name === '@ogygia/image:load');
				const own = loader.buildStart;
				loader.buildStart = function (options) {
					return own.call(this, { ...options });
				};
			}
		}
	];
`;

// A plugin that frees what it holds as the server leg's bundle closes.
const CLEANS = dedent`
	const extra = [
		{
			name: 'cleans',
			closeBundle() {
				if (this.environment.name === 'ssr') console.log('cleaned');
			}
		}
	];
`;

// A plugin that gives the server leg's bundle the plugins it had before any other `options` hook.
const RESTORES = dedent`
	let kept;
	const extra = [
		{
			name: 'keeps',
			options: {
				order: 'pre',
				handler(raw) {
					if (this.environment.name === 'ssr') kept = raw.plugins;
				}
			}
		},
		{
			name: 'restores',
			options: {
				order: 'post',
				handler(raw) {
					return this.environment.name === 'ssr' ? { ...raw, plugins: kept } : null;
				}
			}
		}
	];
`;

interface Faults {
  close?: number;
  write?: number;
  render?: number;
}

let app = "";
let watch: Kit3Watch | null = null;
let origin = "";
let page = "";
let source = "";

const host = http.createServer((_, res) => res.writeHead(404).end());

beforeEach(async () => {
  watch = null;
  await new Promise<void>((resolve) => host.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(host.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await watch?.stop();
  await new Promise((resolve) => host.close(resolve));
  if (app) remove_dir(app);
});

function write(file: string, text: string): void {
  const at = path.join(app, file);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
}

function fault(now: Faults): void {
  write("faults.json", JSON.stringify(now));
}

function config(kit: 2 | 3, extra: string): string {
  const at = path.join(app, "vite.config.ts");
  const head = dedent`
		${extra}
		${FAULTS}
		export default
	`;
  return dedent`
		// @ts-nocheck
		${fs.readFileSync(at, "utf8").replace("export default", () => head)}
	`
    .replace("ogygia(),", () => "extra, other('pre'), other('post'), ogygia(),")
    .replace(
      "image({",
      () =>
        `image({ formats: ['webp'], breakpoints: [320], remote: { hosts: [${JSON.stringify(origin)}] },`,
    )
    .replace("resolve: {", () =>
      kit === 2 ? `${QUIET_WATCH} resolve: {` : "resolve: {",
    );
}

function made(kit: 2 | 3, extra: string = NONE): void {
  app = kit === 2 ? kit2_app() : kit3_app();
  page = path.join(app, "src/routes/+page.svelte");
  source = fs.readFileSync(page, "utf8");
  write("vite.config.ts", config(kit, extra));
  write("src/hooks.server.ts", `// @ts-nocheck\n${SLOW_HOOKS}`);
  fault({});
}

/** A page that names a remote image its host does not have: its load. */
function gone_page(): string {
  const load = "src/routes/gone/+page.server.ts";
  write(
    load,
    dedent`
			import { remoteImage } from '@ogygia/image';

			export const load = () => ({ cover: remoteImage('${origin}/gone.jpg', { width: 1800, height: 1000, alt: 'A cover' }) });
		`,
  );
  write(
    "src/routes/gone/+page.svelte",
    dedent`
			<script lang="ts">
				import { Img } from '@ogygia/image';

				let { data } = $props();
			</script>

			<Img of={data.cover} width={400} alt={data.cover.alt} />
		`,
  );
  return load;
}

function edit(title: string): void {
  fs.writeFileSync(
    page,
    source.replace("<h1>images</h1>", `<h1>${title}</h1>`),
  );
}

function break_page(): void {
  fs.writeFileSync(page, `${source}{#if}`);
}

function marked(dir: string): string[] {
  return fs.existsSync(path.join(app, dir))
    ? marked_files(app, [dir]).marked
    : [];
}

function published(title: string): boolean {
  const at = path.join(app, "build/index.html");
  return (
    fs.existsSync(at) &&
    fs.readFileSync(at, "utf8").includes(`<h1>${title}</h1>`)
  );
}

const settled = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 2500));

function started(args?: readonly string[]): Kit3Watch {
  process.env.WATCHED = "1";
  try {
    return (watch = new Kit3Watch(app, args));
  } finally {
    delete process.env.WATCHED;
  }
}

function seen(w: Kit3Watch, what: string | (() => boolean)): Promise<void> {
  const found = typeof what === "string" ? () => w.log.includes(what) : what;
  return w.until(found, () => false, STEP_MS);
}

function count(w: Kit3Watch, text: string): number {
  return w.log.split(text).length - 1;
}

/** The close of the build that has just adapted is held for `close` ms while an edit rebuilds, whose
 *  prerender takes longer. */
async function edited_while_closing(
  w: Kit3Watch,
  close: number,
  render: number,
): Promise<void> {
  await seen(w, "close 1 over");
  await settled();
  fault({ close });
  edit("one");
  await seen(w, "close 2 starts");
  fault({ render });
  edit("two");
  await seen(w, "render starts");
  expect(w.log).not.toContain("close 2 over");
  await seen(w, "close 2 over");
  await seen(w, "close 3 over");
  await settled();
}

test(
  "on Kit 2 under watch, another plugin's slow closeBundle that ends while the next build prerenders ends nothing of that build: it adapts with no marked page, and so do a rebuild that fails to compile after it and a mended one",
  async () => {
    made(2);
    const w = started();
    await edited_while_closing(w, 5000, 4500);
    expect(published("two")).toBe(true);
    expect(marked("build")).toEqual([]);
    fault({});
    break_page();
    await seen(w, "close 4 over");
    await settled();
    expect(marked("build")).toEqual([]);
    expect(marked(".svelte-kit/output/prerendered")).toEqual([]);
    edit("three");
    await seen(w, () => published("three"));
    await settled();
    expect(marked("build")).toEqual([]);
    expect(w.log).not.toContain(OWED);
  },
  BUILD_MS,
);

test(
  "on Kit 2 watched through Vite's builder API, another plugin's slow closeBundle that ends while the next build prerenders ends nothing of that build: the edit is published",
  async () => {
    made(2);
    const w = started([BUILDER]);
    await edited_while_closing(w, 7000, 6000);
    expect(published("two")).toBe(true);
    expect(marked("build")).toEqual([]);
  },
  BUILD_MS,
);

test(
  "on Kit 3 under watch, the slow close of a build that failed to compile ends nothing of the mended build, though another plugin's writeBundle is slow: it adapts",
  async () => {
    made(3);
    const w = started();
    await seen(w, () => w.adapted() === 1);
    await settled();
    fault({ close: 5000 });
    const closes = count(w, " starts");
    break_page();
    await seen(w, () => count(w, " starts") > closes);
    fault({ write: 9000 });
    edit("mended");
    await seen(w, () => published("mended"));
    await settled();
    expect(marked("build")).toEqual([]);
  },
  BUILD_MS,
);

test(
  "on Kit 3 under watch, another plugin's slow closeBundle that ends while the mended build after a failed compile is written ends nothing of that build: it adapts",
  async () => {
    made(3);
    const w = started();
    await seen(w, () => w.adapted() === 1);
    await settled();
    fault({ close: 12_000 });
    edit("one");
    await seen(w, () => w.adapted() === 2);
    expect(w.log).toContain("close 2 starts");
    fault({});
    break_page();
    await seen(w, "close 3 over");
    fault({ write: 14_000 });
    edit("mended");
    await seen(w, "write 3 starts");
    expect(w.log).not.toContain("close 2 over");
    await seen(w, "close 2 over");
    await seen(w, () => published("mended"));
    await settled();
    expect(marked("build")).toEqual([]);
  },
  BUILD_MS,
);

test(
  "on Kit 2 under watch, an image that cannot be made is said once, in its own build: later rebuilds that fail to compile say nothing of it, and publish no marked page",
  async () => {
    made(2);
    const load = gone_page();
    const text = fs.readFileSync(path.join(app, load), "utf8");
    write(load, `export const prerender = false;\n${text}`);
    const w = started();
    await seen(w, "close 1 over");
    await settled();
    write(load, text);
    await seen(w, GONE);
    await settled();
    const said = count(w, GONE);
    for (let i = 2; i <= 3; i++) {
      fs.writeFileSync(page, `${source}{#if}<!-- ${i} -->`);
      await seen(w, `close ${i} over`);
      await settled();
    }
    expect(count(w, GONE)).toBe(said);
    expect(w.log).not.toContain(OWED);
    expect(marked("build")).toEqual([]);
  },
  BUILD_MS,
);

/** Builds the app once, not watched: what it said, and whether it passed. */
function built(): Promise<{ log: string; code: number | null }> {
  const child = spawn("node", ["node_modules/vite/bin/vite.js", "build"], {
    cwd: app,
    env: build_env(),
  });
  let log = "";
  child.stdout.on("data", (d: Buffer) => (log += d.toString()));
  child.stderr.on("data", (d: Buffer) => (log += d.toString()));
  return new Promise((resolve, reject) =>
    child.once("exit", (code) => {
      if (log.includes(RUN_KEPT))
        reject(
          new Error(`the build kept a run's folder:\n${log.slice(-4000)}`),
        );
      else resolve({ log, code });
    }),
  );
}

for (const kit of [2, 3] as const)
  for (const [how, extra] of [
    ["forgives", FORGIVES],
    ["calls again", RETRIES],
  ] as const)
    test(
      `on Kit ${kit}, a build in which one plugin ${how} another's failed writeBundle passes: it adapts, with no marked page`,
      async () => {
        made(kit, extra);
        const { log, code } = await built();
        expect(log).toContain("forgiven: it failed");
        expect(code).toBe(0);
        expect(published("images")).toBe(true);
        expect(marked("build")).toEqual([]);
      },
      BUILD_MS,
    );

for (const kit of [2, 3] as const)
  test(
    `on Kit ${kit}, a server leg whose plugins another plugin's options hook puts back as they were ends all the same: it adapts with no marked page, and an image that cannot be made fails the build`,
    async () => {
      made(kit, RESTORES);
      const { code } = await built();
      expect(code).toBe(0);
      expect(published("images")).toBe(true);
      expect(marked("build")).toEqual([]);
      gone_page();
      const gone = await built();
      expect(gone.code).not.toBe(0);
      expect(gone.log).toContain(GONE);
      if (kit === 3) expect(gone.log).not.toContain(Kit3Watch.ADAPTED);
    },
    BUILD_MS,
  );

test(
  "on Kit 3 under watch, a bundle another plugin builds with the server leg's own plugins is no rebuild of it: the first build adapts, and so does an edit",
  async () => {
    made(3, NESTS);
    const w = started();
    await seen(
      w,
      () => w.adapted() === 1 || w.log.includes("image_watch_rebuild"),
    );
    expect(w.log).toContain("nested bundle over");
    expect(published("images")).toBe(true);
    expect(marked("build")).toEqual([]);
    await settled();
    edit("two");
    await seen(w, () => published("two"));
    expect(marked("build")).toEqual([]);
  },
  BUILD_MS,
);

test(
  "on Kit 2, a build whose image cannot be made fails, and runs every other plugin's closeBundle",
  async () => {
    made(2, CLEANS);
    gone_page();
    const { log, code } = await built();
    expect(code).not.toBe(0);
    expect(log).toContain(GONE);
    expect(log).toContain("cleaned");
  },
  BUILD_MS,
);

test(
  "on Kit 3 under watch, a bundle another plugin writes with the server leg's own plugins as the leg closes does not take the place of its end: the first build adapts with no marked page, and so does an edit",
  async () => {
    made(3, NESTS_LATE);
    const w = started();
    await seen(
      w,
      () => w.adapted() === 1 && w.log.includes("nested bundle over"),
    );
    expect(published("images")).toBe(true);
    expect(marked("build")).toEqual([]);
    await settled();
    edit("two");
    await seen(w, () => published("two"));
    expect(marked("build")).toEqual([]);
    expect(w.log).not.toContain("image_watch_rebuild");
  },
  BUILD_MS,
);

test(
  "on Kit 3 under watch, a server leg whose buildStart another plugin hands a copy of its options rebuilds as one it does not: a page that names an image no build made stops the rebuild",
  async () => {
    made(3, COPIES_OPTIONS);
    const w = started();
    await seen(w, () => w.adapted() === 1);
    await settled();
    fs.writeFileSync(
      page,
      source.replace("<h1>images</h1>", '<Img of={hero} width={123} alt="" />'),
    );
    await seen(
      w,
      () => w.adapted() === 2 || w.log.includes("image_watch_rebuild"),
    );
    expect(w.log).toContain("image_watch_rebuild");
    expect(published("images")).toBe(true);
  },
  BUILD_MS,
);
