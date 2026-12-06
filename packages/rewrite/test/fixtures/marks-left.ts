export function marks_left(root: ParentNode): string[] {
	const out: string[] = [];
	for (const el of root.querySelectorAll('*')) {
		for (const a of el.attributes)
			if (a.name.startsWith('og-')) out.push(`${el.localName} ${a.name}`);
		if (el.shadowRoot) out.push(...marks_left(el.shadowRoot));
	}
	return out;
}
