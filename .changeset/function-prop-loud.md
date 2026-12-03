---
'@ogygia/compiler': minor
'@ogygia/core': minor
---

A page that passes a callback to an island (`<Editor onSave={() => save()} />`) on a `csr = false` route now fails the build, with the file, line and prop, instead of running the callback on the server and giving the island an empty prop.
A callback that takes no arguments and reaches an island's props now stops the server render with `function_prop_cannot_cross`, naming the island and the prop, instead of running on the server and arriving as an empty prop. A page that did this used to load with a dead prop, and now fails until the callback moves into the island or is wrapped in `import.meta.og.$`.
