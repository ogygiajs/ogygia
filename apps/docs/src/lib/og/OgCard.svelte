<script lang="ts">
	import { title_size, short_summary } from './fit';

	let {
		title = 'ogygia',
		category = '',
		summary = '',
		home = false
	}: { title?: string; category?: string; summary?: string; home?: boolean } = $props();

	const grain = import.meta.og.image('../sea/grain-dark.webp');
	const kelp = import.meta.og.image('../sea/kelp-380.webp');
	const waves = import.meta.og.image('../sea/waves-dark-2880.webp');

	const crumb = $derived(
		home ? 'ogygiajs.dev' : [category, title].filter(Boolean).join(' / ').toLowerCase()
	);
	const size = $derived(title_size(title));
	const text = $derived(short_summary(summary));
</script>

<div class="card">
	<div class="grain" style="background-image: url({grain.src})"></div>
	<img class="kelp" src={kelp.src} width="95" height="300" alt="" />
	<img class="waves" src={waves.src} width="2979" height="120" alt="" />
	<div class="rule rule-top"></div>
	<div class="rule rule-side"></div>
	<div class="rule rule-sea"></div>

	<div class="word">ogygia</div>
	<div class="crumb">{crumb}</div>

	<div class="main">
		<div class="title" style="font-size: {size}px">{title.toLowerCase()}</div>
		{#if text}
			<div class="summary">{text}</div>
		{/if}
	</div>
</div>

<style>
	.card {
		position: relative;
		display: flex;
		width: 1200px;
		height: 630px;
		background: #0d110f;
		overflow: hidden;
		font-family: 'Instrument Sans';
		color: #e8ede9;
	}
	.grain {
		position: absolute;
		display: flex;
		left: 0;
		top: 0;
		width: 1200px;
		height: 630px;
		background-size: 320px 320px;
		background-repeat: repeat;
		opacity: 0.8;
	}
	.kelp {
		position: absolute;
		left: 100px;
		top: 210px;
		width: 95px;
		height: 300px;
		opacity: 0.9;
	}
	.waves {
		position: absolute;
		left: 0;
		top: 510px;
		width: 2979px;
		height: 120px;
	}
	.rule {
		position: absolute;
		display: flex;
		background: #333b36;
	}
	.rule-top {
		left: 0;
		top: 96px;
		width: 1200px;
		height: 1px;
	}
	.rule-side {
		left: 300px;
		top: 0;
		width: 1px;
		height: 630px;
	}
	.rule-sea {
		left: 0;
		top: 510px;
		width: 1200px;
		height: 1px;
	}
	.word {
		position: absolute;
		left: 40px;
		top: 26px;
		display: flex;
		font-weight: 650;
		font-size: 44px;
		line-height: 1;
		letter-spacing: -0.04em;
		color: #e8ede9;
	}
	.crumb {
		position: absolute;
		left: 340px;
		top: 36px;
		width: 820px;
		display: flex;
		font-family: 'JetBrains Mono';
		font-weight: 500;
		font-size: 22px;
		line-height: 1.1;
		letter-spacing: 0.02em;
		color: #8f9a93;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	.main {
		position: absolute;
		left: 336px;
		top: 136px;
		width: 824px;
		height: 350px;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 30px;
	}
	.title {
		display: flex;
		font-weight: 650;
		line-height: 0.92;
		letter-spacing: -0.05em;
		color: #e8ede9;
		word-break: break-word;
	}
	.summary {
		display: flex;
		padding-left: 4px;
		font-weight: 400;
		font-size: 28px;
		line-height: 1.38;
		color: #a8b3ac;
	}
</style>
