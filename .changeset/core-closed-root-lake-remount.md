---
'@ogygia/core': patch
---

In dev, a `remount="cache"` or `remount="swr"` lake whose kept copy lost a closed declarative shadow root now warns `closed_shadow_root_lost` once at each remount, instead of showing the bare host silently.
