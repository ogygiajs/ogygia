---
'@ogygia/core': patch
---

The markup walk drops a tag inside a `<template>` that starts with a `<col>`, as browsers do, and is unsure after a dropped raw-text tag.
