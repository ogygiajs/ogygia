// oxlint-disable-next-line typescript/triple-slash-reference -- `import.meta.og` is declared ambient: an import would make that file a module
/// <reference path="../ambient.d.ts" />

void import.meta.og.wire;

// @ts-expect-error `asRegion` is no `import.meta.og` construct: the import itself carries the mark
void import.meta.og.asRegion;
