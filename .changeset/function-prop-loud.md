---
'@ogygia/compiler': patch
'@ogygia/core': patch
---

A function passed as an island prop (`<Editor onSave={() => save()} />`) is refused with a coded error instead of running on the server and reaching the island as an empty snippet: at build time when the function is written into the island's props or bound by the component's script, and on the server when it takes no arguments.
