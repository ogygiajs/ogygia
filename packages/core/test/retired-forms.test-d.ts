// oxlint-disable-next-line typescript/triple-slash-reference -- `import.meta.og` is declared ambient: an import would make that file a module
/// <reference path="../ambient.d.ts" />

const _wire: keyof ImportMeta['og'] = 'wire';

// @ts-expect-error `asRegion` is no `import.meta.og` construct: the import itself carries the mark
const _as_region: keyof ImportMeta['og'] = 'asRegion';
