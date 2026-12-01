---
'@ogygia/core': patch
---

`transportable_class_missing` now says, for any decode that meets a class whose module did not load, that the module did not load and its value was not read (and for a page's give-up, whether the download got no response, got an answer, or failed in a way its loader cannot tell), instead of asking to import the class as a value.
