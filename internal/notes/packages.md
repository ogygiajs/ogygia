# Packages — one core, plugins on one contract

## Performance rules (the bar every step must pass)

1. Resolved at build time. No run-time registry, no lookup by plugin name, no `import()` in boot.
2. Plugin absent = zero bytes and zero branches: no generated entries, emits defined away.
3. Plugin present = straight-line generated calls, the same work today's hardcoded calls do.
4. Proved, not argued: bundle-size snapshot unchanged for a plain app; server bench p50 unchanged;
   a tree-shake test per plugin (absent → its strings appear nowhere in client or server output).
