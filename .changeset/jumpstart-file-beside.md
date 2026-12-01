---
'@ogygia/jumpstart': patch
---

The build now names, in one coded line (`jumpstart_file_beside`), each bundled package whose code reads a path beside its own module (`new URL('./x', import.meta.url)`, `join(__dirname, name)`, its folder joined or held in a variable, `import.meta.resolve('./x')`, a `createRequire` require of a relative path): such a read used to fail the build, and now fails only when a page that imports the package first loads, so the line is the place to catch it.
