---
'@ogygia/core': patch
---

Where a body or head ends, and how many templates a streamed chunk leaves open, now follow the browser: a `</template>` in a comment, script or attribute closes nothing, and a `</head>` in a head `<template>` is not its end.
