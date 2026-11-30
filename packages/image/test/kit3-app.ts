// The Kit 3 fixture (e2e/app-kit3), copied to a folder of its own with its node_modules linked
// entry by entry, so each test's build cache and output are its alone.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILD_ENV } from "../src/handoff.ts";

const FIXTURE = fileURLToPath(new URL("../e2e/app-kit3", import.meta.url));
const KIT2_MODULES = fileURLToPath(
  new URL("../e2e/app/node_modules", import.meta.url),
);
const COPIED: readonly string[] = ["src", "package.json", "vite.config.ts"];
const KIT2_CONFIG = `const PAGES = 'build';

export default {
	compilerOptions: { experimental: { async: true } },
	kit: {
		adapter: {
			name: 'copy-prerendered',
			adapt(builder) {
				builder.rimraf(PAGES);
				builder.writeClient(PAGES);
				builder.writePrerendered(PAGES);
			}
		},
		prerender: { entries: ['*'], origin: 'https://example.com' }
	}
};
`;

function link_modules(from: string, to: string): void {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (name.startsWith(".")) continue;
    const entry = path.join(from, name);
    if (name.startsWith("@")) link_modules(entry, path.join(to, name));
    else fs.symlinkSync(fs.realpathSync(entry), path.join(to, name));
  }
}

function fixture_app(modules: string): string {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "og-image-kit3-"));
  for (const name of COPIED)
    fs.cpSync(path.join(FIXTURE, name), path.join(app, name), {
      recursive: true,
    });
  link_modules(modules, path.join(app, "node_modules"));
  return app;
}

/** A fresh copy of the Kit 3 fixture, in a folder of its own. */
export function kit3_app(): string {
  return fixture_app(path.join(FIXTURE, "node_modules"));
}

/** The same app on Kit 2, whose options are in a config file of its own. */
export function kit2_app(): string {
  const app = fixture_app(KIT2_MODULES);
  fs.writeFileSync(path.join(app, "svelte.config.js"), KIT2_CONFIG);
  const vite = path.join(app, "vite.config.ts");
  const text = fs.readFileSync(vite, "utf8");
  fs.writeFileSync(
    vite,
    text.replace(/sveltekit\(\{[\s\S]*?\n\t\t\}\)/, "sveltekit()"),
  );
  return app;
}

/** The environment a fixture build runs in: this process's, with no handoff of its own. */
export function build_env(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env[BUILD_ENV];
  return env;
}

/** What a build says when its end kept its run's folder: no fixture build may. */
export const RUN_KEPT = "/e/image_run_kept";

const LOUD_RE =
  /\/e\/image_|Prerendering failed|Build failed|\[(?:PLUGIN|PARSE|UNRESOLVED)_[A-Z_]*ERROR\]|the first build failed:/;

/** `vite build --watch` of a fixture copy (or `args` of node), with what it logged. */
export class Kit3Watch {
  static readonly ADAPTED = "✔ done";

  log = "";
  readonly #child: ChildProcess;

  constructor(
    app: string,
    args: readonly string[] = [
      "node_modules/vite/bin/vite.js",
      "build",
      "--watch",
    ],
  ) {
    this.#child = spawn("node", [...args], { cwd: app, env: build_env() });
    this.#child.stdout?.on("data", (d: Buffer) => (this.log += d.toString()));
    this.#child.stderr?.on("data", (d: Buffer) => (this.log += d.toString()));
  }

  /** Once `found()` holds of the log. Rejects at once if the watch has stopped, or says it failed
   *  (`failed()` of what it logged since this call), and after `ms`. */
  until(
    found: () => boolean,
    failed: (since: string) => boolean = (since) => LOUD_RE.test(since),
    ms = 200_000,
  ): Promise<void> {
    const child = this.#child;
    const from = this.log.length;
    return new Promise((resolve, reject) => {
      const over = (why: string | null): void => {
        clearTimeout(timer);
        child.off("exit", stopped);
        child.stdout?.off("data", seen);
        child.stderr?.off("data", seen);
        if (why === null) resolve();
        else
          reject(
            new Error(`the watch build ${why}:\n${this.log.slice(-4000)}`),
          );
      };
      const stopped = (): void => over("stopped");
      const seen = (): void => {
        if (found()) over(null);
        else if (failed(this.log.slice(from))) over("failed");
        else if (child.exitCode !== null || child.signalCode !== null)
          stopped();
      };
      const timer = setTimeout(() => over(`said nothing more in ${ms} ms`), ms);
      child.once("exit", stopped);
      child.stdout?.on("data", seen);
      child.stderr?.on("data", seen);
      seen();
    });
  }

  /** How many times the adapter has run. */
  adapted(): number {
    return this.log.split(Kit3Watch.ADAPTED).length - 1;
  }

  /** Stops the watch. Throws if any build of it kept its run's folder ({@link RUN_KEPT}). */
  async stop(): Promise<void> {
    if (this.#child.exitCode === null && this.#child.signalCode === null) {
      const exited = new Promise<void>((resolve) =>
        this.#child.once("exit", () => resolve()),
      );
      this.#child.kill();
      await exited;
    }
    if (this.log.includes(RUN_KEPT))
      throw new Error(
        `the watch build kept a run's folder:\n${this.log.slice(-4000)}`,
      );
  }
}

/** The `<img>` URLs of one page the fixture's adapter wrote. */
export function image_srcs(app: string, page: string): string[] {
  const html = fs.readFileSync(path.join(app, "build", page), "utf8");
  return [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]!);
}
