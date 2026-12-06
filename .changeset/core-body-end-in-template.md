---
'@ogygia/core': patch
---

A `</body>` inside a `<template>` no longer counts as the end of the page's body, so scripts injected before the body's end land where the browser runs them, even when the template opened in an earlier chunk.
