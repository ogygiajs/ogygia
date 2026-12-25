/**
 * What this package needs from core's request model that core does not export: why a CDN log line
 * is not a view (spec §3.1). One local declaration, swapped for `ogygia/plugin`'s if core exports
 * one.
 *
 * @packageDocumentation
 */

/** Why a log line is not a view (§3.1). */
export type ViewDrop =
	| 'origin'
	| 'subrequest'
	| 'no_record'
	| 'unparsed'
	| 'bypass'
	| 'error'
	| 'core';
