/**
 * API-reference rendering — ApiModule → plain markdown, so everything downstream is the ordinary
 * pipeline: heading ids + TOC, search indexing, the link audit, highlighting on every signature fence,
 * and CodeChrome's header bar. No bespoke markup, no bespoke CSS.
 */
import type { ApiExport, ApiModule } from './extract.ts';
import { dedent } from '@ogygia/core/plugin/utils';

/** JSDoc prose with `{@link X}` / `{@link X|label}` as inline code, outside fences and code spans
 *  (expand-api.ts makes the other braces characters). */
function mdSafe(prose: string): string {
	const lines = prose.split('\n');
	let in_fence = false;
	const out = lines.map((line) => {
		if (/^\s*(```|~~~)/.test(line)) {
			in_fence = !in_fence;
			return line;
		}
		if (in_fence) return line;
		return line
			.split(/(`[^`]*`)/)
			.map((seg, i) =>
				i % 2 === 1
					? seg
					: seg.replace(
							/\{@link\s+([^}|\s]+)(?:\s*\|\s*([^}]+))?\}/g,
							(_, name, label) => `\`${label ?? name}\``
						)
			)
			.join('');
	});
	return out.join('\n');
}

const KIND_LABEL: Record<ApiExport['kind'], string> = {
	function: 'function',
	component: 'component',
	class: 'class',
	interface: 'interface',
	type: 'type',
	const: 'const',
	other: 'export'
};

function fence(code: string): string {
	return dedent`
		\`\`\`ts
		${code.trim()}
		\`\`\`
	`;
}

function section(e: ApiExport): string {
	const parts: string[] = [];
	parts.push(`## \`${e.name}\``);
	parts.push(`<span class="api-kind api-kind--${e.kind}">${KIND_LABEL[e.kind]}</span>`);
	if (e.deprecated)
		parts.push(dedent`
		::: warning Deprecated
		${mdSafe(e.deprecated)}
		:::
	`);
	if (e.doc) parts.push(mdSafe(e.doc));
	if (e.text) parts.push(fence(e.text));
	if (e.params.length) {
		parts.push(e.params.map((p) => `- \`${p.name}\` — ${mdSafe(p.doc)}`).join('\n'));
	}
	if (e.returns) parts.push(`**Returns** ${mdSafe(e.returns)}`);
	for (const ex of e.examples) {
		// House-style @example bodies are markdown already (often a caption line + a fence).
		parts.push(mdSafe(ex));
	}
	for (const m of e.members) {
		parts.push(`### \`${e.name}.${m.name}\``);
		if (m.doc) parts.push(mdSafe(m.doc));
		parts.push(fence(m.text));
	}
	return parts.join('\n\n');
}

export function renderModule(mod: ApiModule): string {
	const names = mod.exports.map((e) => `\`${e.name}\``).join(' · ');
	const head = [
		dedent`
		\`\`\`ts
		import { … } from '${mod.id}';
		\`\`\`
	`,
		`**Exports** ${names}`
	].join('\n\n');
	return [head, ...mod.exports.map(section)].join('\n\n');
}
