---
'@ogygia/rewrite': patch
---

A document chunk writes its sheets in the same order as a region answer, rewrite order then page order. After the head has closed, sheets, the stand-in style and the first-load meta never land inside a `<template>` or a declarative shadow root: each goes before the element that needs it, or right after the template around that element closes, even when it closes in a later chunk, with earlier chunks' first.
