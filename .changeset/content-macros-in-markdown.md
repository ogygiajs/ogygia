---
'@ogygia/content': patch
---

`import.meta.og.code()` and `import.meta.og.md()` work in a markdown page's (`.svx`, `.md`) `<script>`, as they do in a `.ts` module or a component, instead of failing the build with `macro_in_markup`.
