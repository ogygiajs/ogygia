/**
 * The build's choices that are decisions, not lifecycles (internal/notes/FORMAL.md, "Decisions"):
 * each is a function of a few finite inputs, so every combination is listed as a `decisions()`
 * table whose `decide` runs the real code, and checked against rules written from the docs. Each
 * rule has a planted bug, a decide that gets it wrong the way the code could, which the rule must
 * catch: a rule nothing can break checks nothing.
 */
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decisions, type Decisions } from "@ogygia/machine";
import { check, count } from "@ogygia/machine/testing";
import { dedent } from "@ogygia/core/contract";
import { og_js_regions } from "../src/parse/scan.ts";
import { other_running_kit, running_kit, same_folder } from "../src/kit.ts";
import { transformHost, wrapperVirtualId } from "../src/region/transform.ts";
import { HOST_CTX_DEFAULTS } from "./_host-ctx.ts";

type Rules<I, P> = Record<
  string,
  (r: { input: I; plan: P } | { input: I; refused: string }) => boolean
>;

/** `table` holds every rule; each planted table breaks the rule it names. */
function holds<I, P>(
  table: Decisions<I, P>,
  rules: Rules<I, P>,
  planted: Record<string, { breaks: string; table: Decisions<I, P> }>,
): void {
  expect(check(table, rules)).toBe(count(table));
  for (const [name, bug] of Object.entries(planted)) {
    expect(
      rules[bug.breaks],
      `${name} breaks a rule of the table`,
    ).toBeDefined();
    expect(
      () => check(bug.table, { [bug.breaks]: rules[bug.breaks]! }),
      `planted bug ${name} is caught by ${bug.breaks}`,
    ).toThrow(bug.breaks);
  }
}

describe("the dialect a macro reads a script in (#2485)", () => {
  const FILES = [
    "Nav.svelte",
    "page.svx",
    "mod.ts",
    "mod.mts",
    "mod.cts",
    "mod.js",
    "mod.mjs",
    "mod.cjs",
    "state.svelte.ts",
    "state.svelte.js",
  ] as const;
  const ATTRS = [
    "",
    'lang="ts"',
    'lang="typescript"',
    "lang='ts'",
    'lang="js"',
    'type="text/typescript"',
    'type="text/javascript"',
    'lang="ts" type="module"',
    'module lang="ts"',
  ] as const;
  type In = {
    file: (typeof FILES)[number];
    query: boolean;
    attrs: (typeof ATTRS)[number];
  };
  const markup = (file: string) =>
    file.endsWith(".svelte") || file.endsWith(".svx");
  const dialect = (i: In) => {
    const id = `/app/src/${i.file}${i.query ? "?v=1" : ""}`;
    const src = markup(i.file)
      ? `<script ${i.attrs}>let a = 1;</script>\n<p>{a}</p>`
      : "let a = 1;";
    return og_js_regions(src, id, [".svelte", ".svx"])![0]!.lang;
  };
  const named = (decide: (i: In) => "ts" | "js") =>
    decisions({
      name: "script dialect",
      inputs: { file: FILES, query: [false, true], attrs: ATTRS } as const,
      refuse: (i) =>
        !markup(i.file) && i.attrs !== "" ? "a module has no script tag" : null,
      decide,
    });
  const TS_LANG = /\blang=["'](ts|typescript)["']/;
  const TS_TYPE = /\btype=["']text\/typescript["']/;
  const rules: Rules<In, "ts" | "js"> = {
    /** #2485: "`JsRegion` now carries `lang` (`'ts' | 'js'`): from a script's `lang` attribute, or a
     *  module's extension"; a module id may carry a query, which names no extension. */
    "a module is read in the dialect its extension names, past any query": (
      r,
    ) =>
      !("plan" in r) ||
      markup(r.input.file) ||
      r.plan === (/\.[mc]?ts$/.test(r.input.file) ? "ts" : "js"),
    /** compiler CHANGELOG (#2485): "The macros read each component script in the dialect its
     *  `lang` names, so TypeScript in a `lang="ts"` script no longer hides a macro call"; with no
     *  lang, a `type="text/typescript"` names it. */
    "a component script is read as TypeScript exactly when its lang, or with none its type, names it":
      (r) =>
        !("plan" in r) ||
        !markup(r.input.file) ||
        r.plan ===
          (TS_LANG.test(r.input.attrs) ||
          (!r.input.attrs.includes("lang=") && TS_TYPE.test(r.input.attrs))
            ? "ts"
            : "js"),
  };
  it("every file, query and script tag: the real reader holds each rule, and each planted bug breaks its own", () => {
    holds(named(dialect), rules, {
      /** the bug #2485 fixed: a component's script parsed by the component's own name */
      js_always: {
        breaks:
          "a component script is read as TypeScript exactly when its lang, or with none its type, names it",
        table: named((i) => (markup(i.file) ? "js" : dialect(i))),
      },
      /** the per-macro patch #2485 deleted (`dollar`, `image`) */
      ts_always: {
        breaks:
          "a component script is read as TypeScript exactly when its lang, or with none its type, names it",
        table: named((i) => (markup(i.file) ? "ts" : dialect(i))),
      },
      type_ignored: {
        breaks:
          "a component script is read as TypeScript exactly when its lang, or with none its type, names it",
        table: named((i) =>
          TS_TYPE.test(i.attrs) && !i.attrs.includes("lang=")
            ? "js"
            : dialect(i),
        ),
      },
      query_kept: {
        breaks:
          "a module is read in the dialect its extension names, past any query",
        table: named((i) => (!markup(i.file) && i.query ? "js" : dialect(i))),
      },
    });
  });
});

describe("which Kit copy bare Kit imports go to (#2439)", () => {
  let root = "";
  beforeAll(() => {
    root = realpathSync(mkdtempSync(path.join(tmpdir(), "og-formal-kit-")));
    for (const at of ["app", "bare/app", "outside"]) {
      const kit = path.join(root, at, "node_modules/@sveltejs/kit");
      mkdirSync(kit, { recursive: true });
      writeFileSync(
        path.join(kit, "package.json"),
        '{"name":"@sveltejs/kit","version":"3.1.0"}',
      );
    }
    rmSync(path.join(root, "bare/app/node_modules"), { recursive: true });
    symlinkSync(
      path.join(root, "app/node_modules/@sveltejs/kit"),
      path.join(root, "linked-kit"),
    );
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const RUNNING = [
    "none",
    "the root copy",
    "with a slash",
    "through a link",
    "another copy",
  ] as const;
  type In = { root_has_kit: boolean; running: (typeof RUNNING)[number] };
  const app = (i: In) => path.join(root, i.root_has_kit ? "app" : "bare/app");
  const kit_at_root = () => path.join(root, "app/node_modules/@sveltejs/kit");
  const spelled = (i: In): string | null =>
    ({
      none: null,
      "the root copy": kit_at_root(),
      "with a slash": `${kit_at_root()}/`,
      "through a link": path.join(root, "linked-kit"),
      "another copy": path.join(root, "outside/node_modules/@sveltejs/kit"),
    })[i.running];
  const named = (decide: (i: In) => "root" | "running") =>
    decisions({
      name: "running kit",
      inputs: { root_has_kit: [true, false], running: RUNNING } as const,
      refuse: (i) =>
        !i.root_has_kit && i.running !== "none" && i.running !== "another copy"
          ? "no root copy to spell"
          : null,
      decide,
    });
  const real = (i: In) =>
    other_running_kit(app(i), spelled(i)) === null ? "root" : "running";
  /** The decision with folders compared by `same`. */
  const by = (same: (a: string, b: string) => boolean) => (i: In) => {
    const running = spelled(i);
    const at_root = running_kit(app(i), []);
    return running === null || (at_root !== null && same(at_root, running))
      ? "root"
      : "running";
  };
  const rules: Rules<In, "root" | "running"> = {
    /** INVARIANTS (KIT-PUBLIC-ENV): "ogygia dedupes it to the app root only when the root's Kit is
     *  the running one, and otherwise resolves it from inside the running copy"; #2439: folder
     *  identity compares real paths. */
    "bare Kit imports stay on the root's copy exactly when it is the running one, however it is spelled":
      (r) =>
        !("plan" in r) ||
        r.plan === (r.input.running === "another copy" ? "running" : "root"),
  };
  it("every root and running copy: the real choice holds the rule, and each planted bug breaks it", () => {
    const rule =
      "bare Kit imports stay on the root's copy exactly when it is the running one, however it is spelled";
    holds(named(real), rules, {
      by_spelling: { breaks: rule, table: named(by((a, b) => a === b)) },
      by_resolve_only: {
        breaks: rule,
        table: named(by((a, b) => path.resolve(a) === path.resolve(b))),
      },
      always_root: { breaks: rule, table: named(() => "root") },
    });
  });
  it("a Windows path names one folder however its slashes are spelled (Kit's C:/… and Node's C:\\…)", () => {
    expect(
      same_folder(
        "C:/app/node_modules/@sveltejs/kit",
        "C:\\app\\node_modules\\@sveltejs\\kit",
        path.win32,
      ),
    ).toBe(true);
    expect(
      same_folder(
        "C:/app/node_modules/@sveltejs/kit",
        "C:\\other\\@sveltejs\\kit",
        path.win32,
      ),
    ).toBe(false);
  });
});

describe("a function prop on an island, refused at build (#2380)", () => {
  type Ctx = Parameters<typeof transformHost>[2];
  const ctx = (csr: boolean | "unknown"): Ctx =>
    ({
      ...HOST_CTX_DEFAULTS,
      root: "/app",
      libDir: "/app/src/lib",
      readFile: () => null,
      dev: false,
      virtualPathFor: (_host: string, iid: string) =>
        `ogygia:region/entry/${iid}.js`,
      wrapperPathFor: (_host: string, iid: string) => wrapperVirtualId(iid),
      devUrlFor: (p: string) => `/@id/${p}`,
      visibleMargin: "0px",
      presets: {},
      pathModule: path,
      routeCsr: csr === "unknown" ? undefined : csr,
    }) as Ctx;
  /** Each value: the script that binds it (the `{@const}` one is bound in a block around the
   *  place, so a block of the place that rebinds it still shadows it), the expression passed, whether it is a function the
   *  build can see, the name a template block could rebind, and whether it changes the component's
   *  state (a snippet that does stays in place: it cannot go live). */
  const VALUES = {
    "an inline arrow": {
      script: "",
      expr: "() => 1",
      fn: true,
      name: null,
      writes: false,
    },
    "an inline arrow that changes state": {
      script: "let n = 0;",
      expr: "() => (n += 1)",
      fn: true,
      name: null,
      writes: true,
    },
    "an inline function": {
      script: "",
      expr: "function () {}",
      fn: true,
      name: null,
      writes: false,
    },
    "a script function": {
      script: "function save(v) {}",
      expr: "save",
      fn: true,
      name: "save",
      writes: false,
    },
    "a script arrow": {
      script: "const save = (v) => v;",
      expr: "save",
      fn: true,
      name: "save",
      writes: false,
    },
    "a {@const} arrow": {
      script: "",
      expr: "save",
      fn: true,
      name: "save",
      writes: false,
    },
    "a number": {
      script: "const save = 1;",
      expr: "save",
      fn: false,
      name: "save",
      writes: false,
    },
    "a snippet": {
      script: "",
      expr: "save",
      fn: false,
      name: "save",
      writes: false,
    },
    "a prop of its own": {
      script: "let { save } = $props();",
      expr: "save",
      fn: false,
      name: "save",
      writes: false,
    },
  } as const;
  const PLACES = [
    "at the top",
    "in an element",
    "in an if",
    "in an each that rebinds it",
    "in a snippet whose parameter rebinds it",
    "under a let: that rebinds it",
    "in a snippet another island takes",
    "in a snippet a plain component takes",
  ] as const;
  type In = {
    csr: boolean | "unknown";
    value: keyof typeof VALUES;
    place: (typeof PLACES)[number];
  };
  const in_block = (i: In) => i.value === "a {@const} arrow";
  const markup = (i: In) => {
    const c = `<C onSave={${VALUES[i.value].expr}} />`;
    const snippet =
      i.value === "a snippet" ? "{#snippet save()}<i>x</i>{/snippet}\n" : "";
    const binds = in_block(i);
    return (
      snippet +
      (binds ? "{#if ok}{@const save = () => 1}" : "") +
      {
        "at the top": c,
        "in an element": `<div>${c}</div>`,
        "in an if": `{#if ok}${c}{/if}`,
        "in an each that rebinds it": `{#each items as save}${c}{/each}`,
        "in a snippet whose parameter rebinds it": `{#snippet row(save)}${c}{/snippet}`,
        "under a let: that rebinds it": `<L let:save>${c}</L>`,
        "in a snippet another island takes": `<C>{#snippet row()}${c}{/snippet}</C>`,
        "in a snippet a plain component takes": `<Card>{#snippet row()}${c}{/snippet}</Card>`,
      }[i.place] +
      (binds ? "{/if}" : "")
    );
  };
  const seen = new Map<string, "ok" | "refused">();
  const built = (i: In): "ok" | "refused" => {
    const at = JSON.stringify(i);
    let got = seen.get(at);
    if (got === undefined) seen.set(at, (got = transform(i)));
    return got;
  };
  const transform = (i: In): "ok" | "refused" => {
    const src = dedent`
			<script>
			import C from './C.svelte' with { wake: 'load' };
			import L from './L.svelte' with { wake: 'none' };
			import Card from './Card.svelte';
			let ok = true;
			let items = [];
			${VALUES[i.value].script}
			</script>
			${markup(i)}
		`;
    try {
      transformHost(src, "/app/src/routes/+page.svelte", ctx(i.csr));
      return "ok";
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "region_function_prop") return "refused";
      throw e;
    }
  };
  const rebinds = (i: In) =>
    VALUES[i.value].name !== null &&
    (i.place === "in an each that rebinds it" ||
      i.place === "in a snippet whose parameter rebinds it" ||
      i.place === "under a let: that rebinds it");
  const named = (decide: (i: In) => "ok" | "refused") =>
    decisions({
      name: "function prop",
      inputs: {
        csr: [false, true, "unknown"],
        value: Object.keys(VALUES) as (keyof typeof VALUES)[],
        place: PLACES,
      } as const,
      decide,
    });
  /** region_function_prop's details: "On a route with `csr = false` the build refuses a function it
   *  can see in an island's props: an inline function, or a name the component's script or a
   *  `{@const}` binds to one. An island inside a `{#snippet}` handed to another island is not
   *  checked"; #2380: such an island "is refused only if the portable step keeps that snippet in
   *  place" (a snippet that changes the component's state stays, and so does one that reads a name
   *  a block around it binds, as a `{@const}` does: it cannot leave that block), names a template
   *  block rebinds are not flagged, and shared components, mixed layouts and `csr = true` routes
   *  are left to the runtime check. */
  const goes_live = (i: In) =>
    i.place === "in a snippet another island takes" &&
    !VALUES[i.value].writes &&
    !in_block(i);
  const refused = (i: In) =>
    i.csr === false && VALUES[i.value].fn && !rebinds(i) && !goes_live(i);
  const rules: Rules<In, "ok" | "refused"> = {
    "a function the build can see in an island prop on a csr=false route is refused":
      (r) => !("plan" in r) || !refused(r.input) || r.plan === "refused",
    "nothing else is refused at build": (r) =>
      !("plan" in r) || refused(r.input) || r.plan === "ok",
  };
  it("every route, value and place: the real transform holds each rule, and each planted bug breaks its own", () => {
    const must =
      "a function the build can see in an island prop on a csr=false route is refused";
    const only = "nothing else is refused at build";
    holds(named(built), rules, {
      script_names_missed: {
        breaks: must,
        table: named((i) => (VALUES[i.value].name !== null ? "ok" : built(i))),
      },
      blocks_missed: {
        breaks: must,
        table: named((i) => (i.place === "in an if" ? "ok" : built(i))),
      },
      rebinding_ignored: {
        breaks: only,
        table: named((i) =>
          i.csr === false && VALUES[i.value].fn && rebinds(i)
            ? "refused"
            : built(i),
        ),
      },
      live_snippet_refused: {
        breaks: only,
        table: named((i) =>
          i.csr === false && VALUES[i.value].fn && goes_live(i)
            ? "refused"
            : built(i),
        ),
      },
      csr_unknown_refused: {
        breaks: only,
        table: named((i) =>
          i.csr === "unknown" &&
          VALUES[i.value].fn &&
          !rebinds(i) &&
          !goes_live(i)
            ? "refused"
            : built(i),
        ),
      },
    });
  });
});
