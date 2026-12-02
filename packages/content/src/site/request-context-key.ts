/** Internal: the method a site derives a request's read context with (its `context` option). A module
 *  of its own, so a component can ask a site without importing the site layer. */
export const REQUEST_CONTEXT: unique symbol = Symbol.for('ogygia.content.request-context');
