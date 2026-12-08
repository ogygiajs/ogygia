// The .svelte markup check (./svelte-markup-links.ts, #2719): markup naming the docs host builds a
// message link by hand, and oxlint never reads markup (nor a .svelte file with no script at all).
// Run by plain node: `node --test internal/checks/svelte-markup-links.test.ts`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { dedent } from "../../packages/core/src/contract/dedent.ts";
import { find_markup_links, markup_link_lines } from "./svelte-markup-links.ts";

test("a .svelte file with no script, holding only a link to the docs host, is named by its line", () => {
  assert.deepEqual(
    markup_link_lines('<a href="https://ogygiajs.dev/e/b">x</a>\n'),
    [1],
  );
});

test("the host in any case, in an attribute or in text, is named once per line", () => {
  const source = dedent`
		<p>see HTTPS://OGYGIAJS.DEV/E/x</p>
		<a href="https://ogygiajs.dev/e/a" title="ogygiajs.dev">a</a>
		<a href="https://example.com">fine</a>
	`;
  assert.deepEqual(markup_link_lines(source), [1, 2]);
});

test("scripts, styles and comments are not markup: a file with two scripts is named once, at its markup line", () => {
  const source = dedent`
		<script module lang="ts">
			export const a = 'https://ogygiajs.dev/e/a';
		</script>
		<script lang="ts">
			const b = 'https://ogygiajs.dev/e/b';
		</script>
		<!-- https://ogygiajs.dev in a comment is prose -->
		<style>
			a::after { content: 'ogygiajs.dev'; }
		</style>
		<a href="https://ogygiajs.dev/e/c">c</a>
	`;
  assert.deepEqual(markup_link_lines(source), [11]);
});

test("only a package's own src is read, every .svelte file in it", () => {
  const dir = mkdtempSync(join(tmpdir(), "svelte-markup-links-"));
  try {
    const put = (rel: string, text: string) => {
      mkdirSync(dirname(join(dir, rel)), { recursive: true });
      writeFileSync(join(dir, rel), text);
    };
    put(
      "packages/demo/src/NoScript.svelte",
      '<a href="https://ogygiajs.dev/e/b">x</a>\n',
    );
    put(
      "packages/demo/src/deep/Fine.svelte",
      '<a href="https://example.com">x</a>\n',
    );
    put(
      "packages/demo/test/Fixture.svelte",
      '<a href="https://ogygiajs.dev/e/b">x</a>\n',
    );
    put(
      "apps/site/src/Page.svelte",
      '<a href="https://ogygiajs.dev/e/b">x</a>\n',
    );
    execFileSync("git", ["init", "-q"], { cwd: dir });
    execFileSync("git", ["add", "-A"], { cwd: dir });
    assert.deepEqual(find_markup_links(dir), [
      "packages/demo/src/NoScript.svelte:1",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
