---
'@ogygia/core': minor
---

Every `regionMount` now gets exactly one `regionUnmount`. A region whose wake fails (its component throws as it hydrates, a first effect throws, or its download gives up), or whose later render throws, now tells `regionUnmount` right after `regionFailed`, and its teardown tells nothing more. A region taken off the page while it wakes tells `regionUnmount` at its teardown, and a wake tried again after a failed download tells it before its next `regionMount`. Before, these regions got `regionMount` and never `regionUnmount`, so a plugin that paired them kept them forever. The unmount names the entry its mount named.
