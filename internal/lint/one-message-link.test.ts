// `ogygia/one-message-link` (./plugin.ts, #2719): a message's link is built by the messages
// contract (packages/core/src/contract/message-link.ts), never spelled by hand. A string or
// template literal holding `ogygiajs.dev/e/` anywhere else in package source is an error; a reader
// that matches on the link imports `MESSAGE_PAGES` instead. Linted for real: files in a temporary
// tree, the repository's plugin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { dedent } from "../../packages/core/src/contract/dedent.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OXLINT = path.join(ROOT, "node_modules/.bin/oxlint");

/** The lines the rule reports over `source`, written at `rel` in a temporary tree. */
function lint(rel: string, source: string): number[] {
  const dir = mkdtempSync(path.join(tmpdir(), "og-one-message-link-"));
  try {
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, source);
    const config = path.join(dir, ".oxlintrc.json");
    writeFileSync(
      config,
      JSON.stringify({
        plugins: ["typescript"],
        jsPlugins: [path.join(ROOT, "internal/lint/plugin.ts")],
        rules: { "ogygia/one-message-link": "error" },
      }),
    );
    let out = "";
    try {
      out = execFileSync(OXLINT, ["-c", config, "--format", "unix", file], {
        cwd: dir,
        encoding: "utf8",
      });
    } catch (e) {
      out = String((e as { stdout?: string }).stdout ?? "");
    }
    return [
      ...out.matchAll(/:(\d+):\d+: .* \[Error\/ogygia\(one-message-link\)\]/g),
    ].map((m) => Number(m[1]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const HAND_WRITTEN = dedent`
	declare const code: string;
	export const a = '[ogygia] https://ogygiajs.dev/e/slot_not_linked?name=boot';
	export const b = \`[ogygia] https://ogygiajs.dev/e/\${code}\`;
	export const c = "console.error('[ogygia] https://ogygiajs.dev/e/runtime_load_failed')";
	export const d = 'https://ogygiajs.dev' + '/e/' + code;
	export const e = \`https://\${'og'}\` + \`ogygiajs.dev/\${'e'}/\${code}\`;
	export const f = ['https:', '', 'ogygiajs.dev', 'e', code].join('/');
	export const g = new URL('/e/' + code, 'https://ogygiajs.dev');
	export const h = 'HTTPS://OGYGIAJS.DEV/E/' + code;
	export const i = /https:\\/\\/OGYGIAJS\\.DEV\\/e\\//i;
	export const fine = 'https://example.com/e/' + code;
`;

test("text naming the docs host is an error in every form: a string, a template, concatenated, joined, a URL base, a regex, any case", () => {
  assert.deepEqual(
    lint("packages/demo/src/thrown.ts", HAND_WRITTEN),
    [2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
});

test("in a .svelte file the rule reads the script; its markup is the markup check’s (internal/checks/svelte-markup-links.ts)", () => {
  const source = dedent`
		<script lang="ts">
			const page = 'https://ogygiajs.dev/e/a';
		</script>

		<a href="https://ogygiajs.dev/e/b">{page}</a>
	`;
  assert.deepEqual(lint("packages/demo/src/Link.svelte", source), [2]);
});

test("the machine is linted too: only its builder module may name the host", () => {
  assert.deepEqual(
    lint("packages/machine/src/run.ts", HAND_WRITTEN),
    [2, 3, 4, 5, 6, 7, 8, 9, 10],
  );
  assert.deepEqual(lint("packages/machine/src/messages.ts", HAND_WRITTEN), []);
});

test("the messages contract builds the link, so it may name the host", () => {
  assert.deepEqual(
    lint("packages/core/src/contract/message-link.ts", HAND_WRITTEN),
    [],
  );
});

test("code outside package source (a test, a script) is not linted", () => {
  assert.deepEqual(lint("packages/demo/test/thrown.test.ts", HAND_WRITTEN), []);
});

test("a waiver names the rule and its reason", () => {
  const source = dedent`
		// oxlint-disable-next-line ogygia/one-message-link -- a package that cannot import core
		export const a = 'https://ogygiajs.dev/e/';
	`;
  assert.deepEqual(lint("packages/demo/src/reader.ts", source), []);
});

test("only the island and lazy realm copies of the builder waive the rule, once each", () => {
  const waived: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(at);
      } else if (/\.(ts|js|svelte)$/.test(entry.name)) {
        const hits =
          readFileSync(at, "utf8").split("ogygia/one-message-link --").length -
          1;
        for (let i = 0; i < hits; i++) waived.push(path.relative(ROOT, at));
      }
    }
  };
  for (const pkg of readdirSync(path.join(ROOT, "packages"))) {
    const src = path.join(ROOT, "packages", pkg, "src");
    try {
      walk(src);
    } catch (e) {
      if ((e as { code?: string }).code !== "ENOENT") throw e;
    }
  }
  assert.deepEqual(waived.sort(), [
    "packages/core/src/messages/island.ts",
    "packages/core/src/runtime/lazy-link.ts",
  ]);
});
