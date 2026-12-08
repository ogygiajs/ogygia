// NO MESSAGE LINK IN .SVELTE MARKUP (#2719). `ogygia/one-message-link` (internal/lint) reads the
// code oxlint parses, which in a .svelte file is its scripts only: a file with no script is never
// handed to it, and markup never is. This check reads every .svelte file under `packages/*\/src`
// whole and names each markup line that names the docs host, with the rule's own test of the host.
//
//   node internal/checks/svelte-markup-links.ts   name each file and line, failing when there is one
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { names_docs_host } from "../lint/rules/one-message-link.ts";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const NOT_MARKUP =
  /<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/gi;

/** The 1-based lines of `source`'s markup (its scripts, styles and comments left out, each line
 *  kept in place) that name the docs host. */
export function markup_link_lines(source: string): number[] {
  const markup = source.replace(NOT_MARKUP, (block) =>
    block.replace(/[^\n]/g, " "),
  );
  return markup
    .split("\n")
    .flatMap((line, i) => (names_docs_host(line) ? [i + 1] : []));
}

/** Each tracked .svelte file under `packages/*\/src` whose markup names the docs host, as
 *  `file:line`. */
export function find_markup_links(root: string = ROOT): string[] {
  const files = execFileSync(
    "git",
    ["ls-files", "-z", ":(glob)packages/*/src/**/*.svelte"],
    {
      cwd: root,
      encoding: "utf8",
    },
  )
    .split("\0")
    .filter(Boolean);
  return files.flatMap((file) =>
    markup_link_lines(readFileSync(path.join(root, file), "utf8")).map(
      (line) => `${file}:${line}`,
    ),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = find_markup_links();
  if (found.length > 0) {
    console.error(
      [
        ".svelte markup names the docs host: a message link built by hand (internal/lint/rules/one-message-link.ts).",
        "Throw or warn through OgygiaError / warn, or build the link with code_link / code_line.",
        ...found.map((at) => `  ${at}`),
      ].join("\n"),
    );
    process.exit(1);
  }
  console.log("no .svelte markup names the docs host");
}
