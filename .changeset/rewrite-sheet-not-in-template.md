---
'@ogygia/rewrite': patch
---

After the head has closed, sheets and the first-load meta never land inside a `<template>` or a declarative shadow root, but go before the element that needs them or after the template around it.
