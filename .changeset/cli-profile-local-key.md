---
'@ogygia/cli': patch
---

The `ogygia_profile` MCP tool no longer sends the profiler key to the local servers it looks through, and a `base` that is not a path on the origin is never probed.
