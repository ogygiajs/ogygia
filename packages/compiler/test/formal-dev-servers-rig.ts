/**
 * THE DEV SERVERS RIG (internal/notes/FORMAL.md, "Rigs"): the real `ogygia()` plugin driven along
 * every step of the design DevServers (internal/formal/designs/DevServers.tla), its hooks called
 * the way Vite calls them, on a small app in a temp dir, comparing what the code does with the
 * design's state after each step.
 *
 * Each step of the design is a hook: a plugin's `config` (with the late `ogygia:kit` one) or its
 * `configResolved` (each resolve gives Kit's `paths.base` a value of its own, `/<plugin>-<n>`, so a
 * compiler is told by the base its context was made with), a dev server opened (`configureServer`)
 * or closed (its HTTP server closing, or Vite ending its environments' bundles), a server module
 * (`ogygia:server/region-deps`) loaded with a server's environment, a request that runs that
 * module's `fn_manifest()` (the bridge's read: the compiler's og.$ factories, spied to answer the
 * base of the compiler asked), or the watcher hearing a deleted island entry on a server's
 * environment (after the island's host is compiled again, so the entry is one). After each step it
 * compares the bridges on `globalThis` with the design's, and after a load, a read or an event,
 * what it wrote, answered or reloaded.
 */
import { EventEmitter } from "node:events";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";
import { dedent } from "@ogygia/core/contract";
import { ogygia } from "../src/vite/index.ts";
import { Compiler } from "../src/driver.ts";

export const { rig_bug_plan, rig_clean_plans, rig_of, rig_plan } =
  await import("../../../internal/formal/src/rigs.ts");

export const NAME = "DevServers";

type Last =
  | { kind: "none" }
  | { kind: "load"; t: number; key: number; open: boolean; newest: number }
  | {
      kind: "read";
      t: number;
      ans: string;
      by: string;
      got: number;
      now: number;
      open: boolean;
    }
  | { kind: "hear"; t: number; reached: number[]; open: number[] };
type State = {
  built: number;
  session: Record<string, string>;
  made: Record<string, number>;
  server: string[];
  owner: string[];
  with: number[];
  bridge: boolean[];
  key: number[][];
  last: Last;
};
export type Plan = { states: State[]; walks: number[][] };

/** A hook or config, typed as Vite's, which the rig calls and reads as plain data. */
// oxlint-disable-next-line typescript/no-explicit-any -- the rig calls Vite's hooks and reads its configs as plain data
type Loose = Record<string, any>;

let root = "";
const BRIDGE = "ogygia.dev.bridge:";

const write = (rel: string, text: string) => {
  const abs = path.join(root, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, text);
  return abs;
};

const host = () => path.join(root, "src/routes/+page.svelte");
const entry = () => path.join(root, "src/lib/Counter.svelte");

/** The bridges of the rig's root on `globalThis`, by key. */
const slots = () =>
  Object.getOwnPropertySymbols(globalThis).filter((s) =>
    s.description?.startsWith(`${BRIDGE}${root}#`),
  );

/** What a hook's `this` carries: its environment, and the bundler calls it makes. */
function hook_this(environment: object) {
  return {
    environment,
    emitFile: () => "ref",
    resolve: async (spec: string, importer?: string) =>
      spec.startsWith("$lib/")
        ? { id: path.join(root, "src/lib", spec.slice(5)) }
        : spec.startsWith(".") && importer
          ? { id: path.resolve(path.dirname(importer), spec) }
          : null,
    getFileName: (ref: string) => `_app/immutable/${ref}.js`,
    getModuleInfo: () => null,
    getModuleIds: () => [][Symbol.iterator](),
    addWatchFile: () => {},
    error(e: unknown): never {
      throw e;
    },
  };
}

const env = (name: string) => ({
  name,
  config: { consumer: name === "ssr" ? "server" : "client" },
});
const NO_SERVER_ENV = env("ssr");

/** A dev server as the plugin sees it: its environments, its HTTP server, the full reloads sent. */
class Served {
  readonly httpServer = new EventEmitter();
  readonly environments = { client: env("client"), ssr: env("ssr") };
  readonly watcher = { emit: () => {} };
  reloads = 0;
  readonly ws = {
    send: (m: { type: string }) => {
      if (m.type === "full-reload") this.reloads++;
    },
  };
  readonly moduleGraph = {
    getModuleById: () => null,
    invalidateModule: () => {},
  };
}

/** One walk's world: each plugin (one `ogygia()`), its builds, the servers and their modules. */
class World {
  readonly plugins = new Map<
    string,
    { list: Loose[]; p: Loose; builds: number }
  >();
  readonly servers: (Served | null)[] = [];
  readonly owners: string[] = [];
  /** Each bridge key, by the server (1-based) that opened it. */
  readonly keys = new Map<string, number>();
  /** Each server's module text, as its last load wrote it. */
  readonly modules: (string | null)[] = [];

  plugin(name: string) {
    let at = this.plugins.get(name);
    if (at === undefined) {
      const list = ogygia() as unknown as Loose[];
      at = { list, p: list.find((x) => x.name === "ogygia")!, builds: 0 };
      this.plugins.set(name, at);
    }
    return at;
  }
}

const config_of = (base: string): Loose => ({
  root,
  base: "/",
  command: "serve",
  mode: "development",
  plugins: [
    {
      name: "vite-plugin-sveltekit-setup",
      api: { options: { paths: { base } } },
    },
  ],
  define: {},
  resolve: {
    alias: [{ find: "$lib", replacement: path.join(root, "src/lib") }],
  },
  build: {},
  logger: { warn: () => {} },
  optimizeDeps: {},
});

async function config(w: World, name: string): Promise<void> {
  const { list, p } = w.plugin(name);
  const t = hook_this(NO_SERVER_ENV);
  const how = { command: "serve", mode: "development" };
  await p.config.handler.call(t, { root, plugins: [] }, how);
  const late = list.find((x) => x.name === "ogygia:kit");
  await late?.config?.handler.call(
    t,
    { root, plugins: [], resolve: config_of("").resolve },
    how,
  );
}

function resolve(w: World, name: string): void {
  const at = w.plugin(name);
  at.builds++;
  at.p.configResolved.call(
    hook_this(NO_SERVER_ENV),
    config_of(`/${name}-${at.builds}`),
  );
}

function open(w: World, name: string): void {
  const before = new Set(slots());
  const served = new Served();
  w.plugin(name).p.configureServer(served);
  w.servers.push(served);
  w.owners.push(name);
  w.modules.push(null);
  for (const s of slots())
    if (!before.has(s)) w.keys.set(s.description!, w.servers.length);
}

function close(w: World, t: number, resolved: boolean): void {
  const served = w.servers[t - 1]!;
  if (t % 2 === 0 && resolved) {
    const p = w.plugin(w.owners[t - 1]!).p;
    for (const e of Object.values(served.environments))
      p.closeBundle.call({ environment: e });
  } else served.httpServer.emit("close");
}

/** The key server t's module load writes: the server (1-based) whose bridge it names, 0 for none. */
async function load(w: World, t: number): Promise<number> {
  const p = w.plugin(w.owners[t - 1]!).p;
  const environment = w.servers[t - 1]!.environments.ssr;
  const r = (await p.resolveId.call(
    hook_this(environment),
    "ogygia:server/region-deps",
    host(),
    {
      ssr: true,
    },
  )) as string | { id: string };
  const id = typeof r === "string" ? r : r.id;
  const out = await p.load.call(hook_this(environment), id, { ssr: true });
  const code = typeof out === "string" ? out : (out as { code: string }).code;
  w.modules[t - 1] = code;
  const named = /Symbol\.for\(("[^"]*")\)/.exec(code)?.[1];
  if (named === undefined) return 0;
  return w.keys.get(JSON.parse(named) as string) ?? -1;
}

/** What server t's module answers as a request runs its `fn_manifest()`. */
function read(w: World, t: number): { ans: string; by: string; got: number } {
  const code = w.modules[t - 1]!;
  const fn = /export function fn_manifest\(\) \{[^]*?\n?\s*\}\n/.exec(code)![0];
  let m: unknown;
  try {
    // oxlint-disable-next-line typescript/no-implied-eval -- the generated module's function text the rig runs
    m = new Function(`${fn.replace("export ", "")}return fn_manifest();`)();
  } catch (e) {
    if ((e as { code?: string }).code === "plugin_session_order")
      return { ans: "refused", by: "?", got: 0 };
    throw e;
  }
  if (m === null) return { ans: "nothing", by: "none", got: 0 };
  const [, by, got] = /^\/(\w+)-(\d+)$/.exec((m as { base: string }).base)!;
  return { ans: "compiler", by: by!, got: Number(got) };
}

/** The servers (1-based) the watcher's event on server t's environment reloaded. */
async function hear(w: World, t: number): Promise<number[]> {
  const p = w.plugin(w.owners[t - 1]!).p;
  const environment = w.servers[t - 1]!.environments.ssr;
  await p.transform.call(
    hook_this(environment),
    readFileSync(host(), "utf8"),
    host(),
    {
      ssr: true,
    },
  );
  const before = w.servers.map((s) => s!.reloads);
  p.watchChange.call(hook_this(environment), entry(), { event: "delete" });
  return w.servers.flatMap((s, i) => (s!.reloads > before[i]! ? [i + 1] : []));
}

/** The step from `s` to `t`, by what it changed. */
type Step =
  | { kind: "config" | "resolve" | "open"; p: string }
  | { kind: "close" | "load" | "read" | "hear"; t: number };

function step_of(s: State, t: State): Step {
  for (const p of Object.keys(t.session)) {
    if (t.made[p] !== s.made[p]) return { kind: "resolve", p };
    if (t.session[p] !== s.session[p]) return { kind: "config", p };
  }
  for (let i = 0; i < t.server.length; i++) {
    if (s.server[i] === "none" && t.server[i] === "open")
      return { kind: "open", p: t.owner[i]! };
    if (s.server[i] === "open" && t.server[i] === "closed")
      return { kind: "close", t: i + 1 };
  }
  if (
    t.last.kind === "load" ||
    t.last.kind === "read" ||
    t.last.kind === "hear"
  )
    return { kind: t.last.kind, t: t.last.t };
  throw new Error(
    `formal rig: no step from ${JSON.stringify(s)} to ${JSON.stringify(t)}`,
  );
}

const describe_step = (step: Step) =>
  "p" in step ? `${step.kind} ${step.p}` : `${step.kind} server ${step.t}`;

/** Takes `step` on the code; what differs from the design's `t` after it, or null. */
async function take(
  w: World,
  step: Step,
  s: State,
  t: State,
): Promise<string | null> {
  switch (step.kind) {
    case "config":
      await config(w, step.p);
      return null;
    case "resolve":
      resolve(w, step.p);
      return null;
    case "open":
      open(w, step.p);
      return null;
    case "close":
      close(w, step.t, s.session[s.owner[step.t - 1]!] === "resolved");
      return null;
    case "load": {
      const key = await load(w, step.t);
      const want = (t.last as { key: number }).key;
      return key === want
        ? null
        : `the load wrote server ${key}'s key, the design ${want}'s`;
    }
    case "read": {
      const got = read(w, step.t);
      const last = t.last as { ans: string; by: string; got: number };
      const want = {
        ans: last.ans,
        by: last.ans === "compiler" ? last.by : got.by,
        got: last.got,
      };
      return JSON.stringify(got) === JSON.stringify(want)
        ? null
        : `the read answered ${JSON.stringify(got)}, the design ${JSON.stringify(want)}`;
    }
    case "hear": {
      const reached = await hear(w, step.t);
      const want = JSON.stringify(
        [...(t.last as { reached: number[] }).reached].sort((a, b) => a - b),
      );
      const code = JSON.stringify(reached);
      return code === want
        ? null
        : `the reload reached servers ${code}, the design ${want}`;
    }
  }
}

/** What differs between the code's bridges and the design's in `t`, or null. */
function bridges_differ(w: World, t: State): string | null {
  const there = new Set(slots().map((s) => w.keys.get(s.description!) ?? -1));
  const code = t.bridge.map((_, i) => there.has(i + 1));
  if (there.has(-1)) return "a bridge no server opened is on globalThis";
  return JSON.stringify(code) === JSON.stringify(t.bridge)
    ? null
    : `the bridges there are ${JSON.stringify(code)}, the design's ${JSON.stringify(t.bridge)}`;
}

/** Ends every server a walk left open, so the next starts with no bridge. */
function end(w: World): void {
  for (const s of w.servers) s?.httpServer.emit("close");
  for (const s of slots()) delete (globalThis as Record<symbol, unknown>)[s];
}

/** Walks `path` of `plan` with fresh plugins; what differed, or null. */
async function walk(plan: Plan, path_: number[]): Promise<string | null> {
  const w = new World();
  try {
    for (let i = 1; i < path_.length; i++) {
      const s = plan.states[path_[i - 1]!]!;
      const t = plan.states[path_[i]!]!;
      const step = step_of(s, t);
      const d = (await take(w, step, s, t)) ?? bridges_differ(w, t);
      if (d !== null) return `step ${i} (${describe_step(step)}): ${d}`;
    }
    return null;
  } finally {
    end(w);
  }
}

/** Walks every one of `plan`'s walks; what differed, each with its walk. */
export async function walks(
  plan: Plan,
  stop_at_first: boolean,
): Promise<string[]> {
  const started = performance.now();
  const out: string[] = [];
  for (const path_ of plan.walks) {
    const d = await walk(plan, path_);
    if (d === null) continue;
    const steps = path_
      .slice(1)
      .map(
        (s, i) =>
          `  ${i + 1}. ${describe_step(step_of(plan.states[path_[i]!]!, plan.states[s]!))}`,
      );
    out.push(`${d}\n${steps.join("\n")}`);
    if (stop_at_first) break;
  }
  const steps = plan.walks.reduce((n, w) => n + w.length - 1, 0);
  const s = ((performance.now() - started) / 1000).toFixed(1);
  process.stdout.write(
    `formal rig ${NAME}: ${plan.walks.length} walks, ${steps} steps, ${s} s\n`,
  );
  return out;
}

/** The planted bugs the rig must tell apart: neither in `today` nor `unseen`. */
export const told = (): string[] => {
  const { today, planted, unseen } = rig_of(NAME);
  return planted.filter((b) => !today.includes(b) && !unseen.includes(b));
};

let spied: { mockRestore(): void } | null = null;

/** A small app with one island in a temp dir, and the compiler's og.$ factories spied to name the
 *  compiler asked by its base. */
export function rig_setup(): void {
  root = realpathSync(mkdtempSync(path.join(tmpdir(), "og-formal-dev-")));
  write("src/lib/Counter.svelte", "<button>+</button>\n");
  write(
    "src/routes/+page.svelte",
    dedent`
			<script>
				import Counter from '$lib/Counter.svelte' with { wake: 'visible' };
			</script>
			<Counter />
		`,
  );
  write("src/routes/+layout.ts", "export const csr = false;\n");
  write(
    "node_modules/@sveltejs/kit/package.json",
    JSON.stringify({ name: "@sveltejs/kit", version: "3.1.0" }),
  );
  spied = vi
    .spyOn(Compiler.prototype, "fn_manifest")
    .mockImplementation(function (this: Compiler) {
      return { base: this.ctx.base } as never;
    });
}

export function rig_teardown(): void {
  spied?.mockRestore();
  rmSync(root, { recursive: true, force: true });
}
