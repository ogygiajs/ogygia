/**
 * `@ogygia/postrender/edge`: the key grammar, the walk, egress, the log record and the wire
 * formats every edge half and origin share (§7, §9). Pure: it imports no Node module, so an edge
 * bundle takes it as is.
 *
 * @packageDocumentation
 */
export {
	MAX_KEY_CHARS,
	NO_CACHE,
	boundKey,
	edgeKey,
	parseKey,
	resourceKey,
	type EdgeKey,
	type Kind,
	type Walk
} from './key.ts';
export {
	freshCookieNames,
	once,
	vidOf,
	walk,
	type EdgeCache,
	type EdgeHost,
	type EdgeNode,
	type EdgeNodeSource,
	type EdgeOptions,
	type EdgeRequest,
	type EdgeTrace,
	type EdgeWalk,
	type EntryReader,
	type Interpreter,
	type MintRule,
	type NodeRead,
	type NodeSource,
	type Once,
	type Vid
} from './walk.ts';
export { EGRESS, type EgressInput, type EgressPlan } from './egress.ts';
export { logRecord, normaliseRid, parseLogRecord, type LogFields } from './record.ts';
export { parseChain, type Chain } from './wire.ts';
