---
'@ogygia/core': minor
---

Behavior change: a custom store with extra methods (such as a persisted store's `reset`) whose factory ogygia does not know is now refused, naming the method; fix it by wrapping its factory in `import.meta.og.store(factory)`.
