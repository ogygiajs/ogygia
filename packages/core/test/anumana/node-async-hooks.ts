// Kit's request event loads `node:async_hooks` on the side and works without it, as it does in a
// browser sandbox: a model reads the event synchronously, so this stand-in offers nothing.
export {};
