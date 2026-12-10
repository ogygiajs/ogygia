import { migrate } from '@mdsvex/migrate';
import type { ApiExport, ApiModule } from './extract.ts';
import { dedent } from '@ogygia/core/plugin/utils';
import { literal } from './literal.ts';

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

const pfm = (commonmark: string): string => migrate(commonmark).trim();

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
	parts.push(`<p><span class="api-kind api-kind--${e.kind}">${KIND_LABEL[e.kind]}</span></p>`);
	if (e.deprecated)
		parts.push(dedent`
		::: warning Deprecated
		${pfm(mdSafe(e.deprecated))}
		:::
	`);
	if (e.doc) parts.push(pfm(mdSafe(e.doc)));
	if (e.text) parts.push(fence(e.text));
	if (e.params.length) {
		parts.push(pfm(e.params.map((p) => `- \`${p.name}\` — ${mdSafe(p.doc)}`).join('\n')));
	}
	if (e.returns) parts.push(pfm(`**Returns** ${mdSafe(e.returns)}`));
	for (const ex of e.examples) parts.push(pfm(mdSafe(ex)));
	for (const m of e.members) {
		parts.push(`### \`${e.name}.${m.name}\``);
		if (m.doc) parts.push(pfm(mdSafe(m.doc)));
		parts.push(fence(m.text));
	}
	return parts.join('\n\n');
}

/**
 * A module's reference in mdsvex's dialect: its JSDoc, written in CommonMark, is migrated to it, and
 * the whole reads as written (see {@link literal}).
 */
export function renderModule(mod: ApiModule): string {
	const names = mod.exports.map((e) => `\`${e.name}\``).join(' · ');
	const head = [
		dedent`
		\`\`\`ts
		import { … } from '${mod.id}';
		\`\`\`
	`,
		`*Exports* ${names}`
	].join('\n\n');
	return literal([head, ...mod.exports.map(section)].join('\n\n'));
}
