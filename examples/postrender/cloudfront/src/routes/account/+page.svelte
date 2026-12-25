<script lang="ts">
	let { data } = $props();
</script>

<h1>Hello, {data.name}</h1>
<p data-render={data.render}>render {data.render}</p>
