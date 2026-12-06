---
'@ogygia/core': patch
---

A `</body>` inside a `<template>`, table or `<select>` no longer counts as the end of the page's body, so scripts injected before it land where the browser runs them.
