<script lang="ts">
	// THE RESTORE LAB's handoff pages (e2e/restore.spec.ts): a `<demo-swap>` the lab's render plans with
	// og-handoff="replace". A classic head script hears every `ogygia:restored` (the document's own
	// hosts fire while it parses); a module script defines the component, which renders into the root
	// it finds as it connects, next to what is there.
	import { script } from 'ogygia';
	const listen = script(() => {
		const w = window as unknown as {
			__heard?: { swap: string | null; html: string; sheets: number }[];
		};
		if (w.__heard) return;
		w.__heard = [];
		document.addEventListener('ogygia:restored', (e) => {
			const { root } = (e as CustomEvent<{ root: ShadowRoot }>).detail;
			w.__heard!.push({
				swap: root.host.getAttribute('data-swap'),
				html: root.innerHTML,
				sheets: root.adoptedStyleSheets.length
			});
		});
	});
	const runtime = `<script type="module">if(!customElements.get("demo-swap"))customElements.define("demo-swap",class extends HTMLElement{connectedCallback(){const r=this.shadowRoot??this.attachShadow({mode:"open"});if(r.querySelector("i.own"))return;const i=document.createElement("i");i.className="own";i.textContent="own";r.append(i,document.createElement("slot"))}})\x3C/script>`;
</script>

<svelte:head>{@html listen}{@html runtime}</svelte:head>
