<!--
@component
Internal: one page's body rendered as it renders inside the shell, for a render the shell does not
start (the `page` remote baking it). It sets the shell and reader contexts, then renders the body.
-->
<script lang="ts">
	import type { Component } from 'svelte';
	import {
		set_reader_context,
		set_shell_context,
		type ReaderContext,
		type ShellContext
	} from '../context.ts';

	let {
		component: Body,
		props,
		shell,
		reader
	}: {
		component: Component<Record<string, unknown>>;
		props: Record<string, unknown>;
		shell: ShellContext;
		reader: ReaderContext;
	} = $props();

	// svelte-ignore state_referenced_locally
	set_shell_context(shell);
	// svelte-ignore state_referenced_locally
	set_reader_context(reader);
</script>

<Body {...props} />
