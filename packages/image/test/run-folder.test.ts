// A build's end deletes its run's notes folder, whose path the environment hands it (and a process
// inherits the environment of the one that started it). It deletes only a folder right under the
// image cache's `runs` folder; any other is kept, and the build says so and goes on. Every folder a
// test here really deletes is one it made under the system's temporary folder; the others are
// checked with the delete mocked.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { __set_build_cache_root } from "@ogygia/compiler";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { RenderConfig } from "../src/config.ts";
import { leave_handoff, type OpenRun } from "../src/handoff.ts";
import { recipe_path, recipe_tail, type Recipe } from "../src/recipe.ts";
import { remoteImage } from "../src/remote-image.ts";
import { note_built } from "../src/store.ts";
import { late_run, start_run, write_built } from "../src/vite/build-files.ts";
import { open_run } from "./open-run.ts";
import { remove_dir } from "./remove-dir.ts";

vi.hoisted(() => {
  delete process.env.__OGYGIA_IMAGE_BUILD;
});

const CFG: RenderConfig = {
  formats: ["webp"],
  breakpoints: [320],
  presets: {},
  paths: { base: "", assets: "", app_dir: "_app" },
  warmed: true,
};

const CODE_RE = /\/e\/image_run_kept/;

let said: string[] = [];
const made: string[] = [];

function temp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), prefix));
  made.push(dir);
  return dir;
}

let cache_root = "";

beforeEach(() => {
  said = [];
  vi.spyOn(console, "warn").mockImplementation(
    (m: unknown) => void said.push(String(m)),
  );
  cache_root = temp("og-image-cache-");
  __set_build_cache_root(cache_root);
});

afterEach(() => {
  vi.restoreAllMocks();
  __set_build_cache_root(undefined);
  delete process.env.__OGYGIA_IMAGE_BUILD;
  for (const dir of made.splice(0)) remove_dir(dir);
});

function output(): string {
  const out = temp("og-image-out-");
  fs.mkdirSync(path.join(out, "prerendered"));
  return out;
}

async function own_run(): Promise<{
  run: OpenRun;
  runs: string;
  cache: string;
}> {
  const run = await open_run();
  made.push(path.dirname(run.minted));
  const runs = path.dirname(path.dirname(run.minted));
  return { run, runs, cache: path.dirname(runs) };
}

function marked(dir: string): string {
  const marker = path.join(dir, "marker.txt");
  fs.writeFileSync(marker, "kept");
  return marker;
}

/** The run the next server leg starts when the environment names `minted`, as an inherited one would. */
async function inherited(run: OpenRun, minted: string): Promise<OpenRun> {
  leave_handoff({ ...run, minted });
  const started = await start_run(process.cwd(), output());
  expect(started.minted).toBe(minted);
  return started;
}

test("a notes folder the environment names outside the image cache's runs folder is kept, and the build says so and goes on", async () => {
  const { run } = await own_run();
  const outside = temp("og-image-outside-");
  const marker = marked(outside);
  const started = await inherited(run, path.join(outside, "minted.txt"));
  await write_built(started, CFG, [], output());
  expect(fs.readFileSync(marker, "utf8")).toBe("kept");
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
});

test("a relative notes path the environment names is kept, though it names a folder of the working one", async () => {
  const { run } = await own_run();
  const cwd = temp("og-image-cwd-");
  fs.mkdirSync(path.join(cwd, "run"));
  const marker = marked(path.join(cwd, "run"));
  const was = process.cwd();
  process.chdir(cwd);
  try {
    const started = await inherited(run, path.join("run", "minted.txt"));
    await write_built(started, CFG, [], output());
  } finally {
    process.chdir(was);
  }
  expect(fs.readFileSync(marker, "utf8")).toBe("kept");
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
});

function mock_delete(): string[] {
  const deleted: string[] = [];
  vi.spyOn(fs, "rmSync").mockImplementation(
    (at) => void deleted.push(String(at)),
  );
  return deleted;
}

const REFUSED: readonly [
  string,
  (at: { runs: string; cache: string; id: string }) => string,
][] = [
  ["the runs folder itself", ({ runs }) => runs],
  ["the image cache", ({ cache }) => cache],
  ["a folder in a run", ({ runs, id }) => path.join(runs, id, "inner")],
  ["a run named through `..`", ({ runs, id }) => `${runs}/../runs/${id}`],
  ["a run named through `.`", ({ runs, id }) => `${runs}/./${id}`],
  ["the working folder", () => process.cwd()],
  ["the root folder", () => path.parse(process.cwd()).root],
  ["the temporary folder", () => fs.realpathSync(os.tmpdir())],
];

for (const [name, folder] of REFUSED)
  test(`an end deletes nothing when its notes folder is ${name}, and says so`, async () => {
    const { run, runs, cache } = await own_run();
    const id = path.basename(path.dirname(run.minted));
    const at = folder({ runs, cache, id });
    fs.mkdirSync(at, { recursive: true });
    const deleted = mock_delete();
    const minted = `${at.endsWith(path.sep) ? at : at + path.sep}minted.txt`;
    await write_built({ ...run, minted }, CFG, [], output());
    expect(deleted).toEqual([]);
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(CODE_RE);
  });

test("an end deletes nothing when its notes folder is a link in the runs folder, and says so", async () => {
  const { run, runs } = await own_run();
  const target = temp("og-image-target-");
  const link = path.join(runs, `link-${path.basename(target)}`);
  fs.symlinkSync(target, link);
  try {
    const deleted = mock_delete();
    await write_built(
      { ...run, minted: path.join(link, "minted.txt") },
      CFG,
      [],
      output(),
    );
    expect(deleted).toEqual([]);
  } finally {
    fs.unlinkSync(link);
  }
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
});

test("an end deletes nothing when its run folder holds the working folder or the app, and says so", async () => {
  const { run } = await own_run();
  const folder = path.dirname(run.minted);
  const inner = path.join(folder, "app");
  fs.mkdirSync(inner);
  const deleted = mock_delete();
  await write_built({ ...run, root: inner }, CFG, [], output());
  const was = process.cwd();
  process.chdir(folder);
  try {
    await write_built(run, CFG, [], output());
  } finally {
    process.chdir(was);
  }
  expect(deleted).toEqual([]);
  expect(said).toHaveLength(2);
  for (const line of said) expect(line).toMatch(CODE_RE);
});

test("a relative notes path is kept even from inside the runs folder, where it names a run's own folder", async () => {
  const { run, runs } = await own_run();
  const id = path.basename(path.dirname(run.minted));
  const deleted = mock_delete();
  const was = process.cwd();
  process.chdir(runs);
  try {
    await write_built(
      { ...run, minted: path.join(id, "minted.txt") },
      CFG,
      [],
      output(),
    );
  } finally {
    process.chdir(was);
  }
  expect(deleted).toEqual([]);
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
});

test("a run another process started in the image cache is deleted by this one's end, which started no run there", async () => {
  const { run } = await own_run();
  vi.resetModules();
  (await import("@ogygia/compiler")).__set_build_cache_root(cache_root);
  const fresh = await import("../src/vite/build-files.ts");
  const deleted = mock_delete();
  await fresh.write_built(run, CFG, [], output());
  expect(deleted).toEqual([path.dirname(run.minted)]);
  expect(said).toEqual([]);
});

test("an end whose notes folder is gone deletes nothing and says nothing", async () => {
  const { run, runs } = await own_run();
  const deleted = mock_delete();
  await write_built(
    { ...run, minted: path.join(runs, "never-made", "minted.txt") },
    CFG,
    [],
    output(),
  );
  expect(deleted).toEqual([]);
  expect(said).toEqual([]);
});

test("an end deletes its own run's folder, named through a link to the runs folder too", async () => {
  const { run, runs } = await own_run();
  const id = path.basename(path.dirname(run.minted));
  const link = path.join(temp("og-image-link-"), "runs");
  fs.symlinkSync(runs, link);
  const deleted = mock_delete();
  await write_built(run, CFG, [], output());
  await write_built(
    { ...run, minted: path.join(link, id, "minted.txt") },
    CFG,
    [],
    output(),
  );
  const own = path.join(fs.realpathSync(runs), id);
  expect(deleted.map((at) => fs.realpathSync(at))).toEqual([own, own]);
  expect(said).toEqual([]);
});

test("with no cache folder (a read-only install), an end deletes the run it started in the temporary folder", async () => {
  __set_build_cache_root(null);
  try {
    const { run, cache } = await own_run();
    made.push(cache);
    const out = output();
    await write_built(await start_run(process.cwd(), out), CFG, [], out);
    expect(fs.existsSync(path.dirname(run.minted))).toBe(false);
    expect(said).toEqual([]);
  } finally {
    __set_build_cache_root(undefined);
  }
});

test("with no cache folder, every watch rebuild whose end is late makes no folder at all", async () => {
  const { run } = await own_run();
  __set_build_cache_root(null);
  const outs = [output(), output(), output()];
  const made_temp = vi.spyOn(fs, "mkdtempSync");
  const made_dir = vi.spyOn(fs, "mkdirSync");
  for (const out of outs) {
    const late = late_run(run);
    expect(fs.existsSync(path.dirname(late.minted))).toBe(false);
    await write_built(
      late,
      CFG,
      [],
      out,
      undefined,
      undefined,
      new Map(),
      true,
    );
  }
  expect(made_temp).not.toHaveBeenCalled();
  expect(made_dir).not.toHaveBeenCalled();
  expect(said).toEqual([]);
});

test("with no cache folder, a run folder the environment names in another process's temporary cache is kept, and the build says so", async () => {
  const { run } = await own_run();
  __set_build_cache_root(null);
  const other = path.join(temp(`og-img-${process.pid + 1}-`), "runs", "a-run");
  fs.mkdirSync(other, { recursive: true });
  const marker = marked(other);
  const out = output();
  await write_built(
    await inherited(run, path.join(other, "minted.txt")),
    CFG,
    [],
    out,
  );
  expect(fs.readFileSync(marker, "utf8")).toBe("kept");
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
});

function throwing_delete(): void {
  vi.spyOn(fs, "rmSync").mockImplementation(() => {
    throw new Error("EACCES: permission denied");
  });
}

test("a run folder that cannot be deleted fails no build, and the build says so", async () => {
  const { run } = await own_run();
  throwing_delete();
  await write_built(run, CFG, [], output());
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
  expect(said[0]).toMatch(/EACCES/);
});

test("a run folder that cannot be deleted leaves the build's own image error the one thrown, and the build says so", async () => {
  const { run } = await own_run();
  const cover = remoteImage("https://images.example.com/a.jpg", {
    width: 2400,
    height: 1600,
  });
  const recipe: Recipe = {
    ...cover,
    width: 64,
    height: 43,
    format: "webp",
    from: "remote",
  };
  note_built(run.minted, recipe_path(recipe, recipe_tail(recipe, [""])));
  throwing_delete();
  await expect(write_built(run, CFG, [], output())).rejects.toMatchObject({
    code: "image_unsettled",
  });
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(CODE_RE);
});
