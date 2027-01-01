<script lang="ts">
	let { data } = $props();
</script>

<h1>Home</h1>
<p data-render={data.render}>render {data.render}</p>
<p><a href="/blog/hello">A post</a> · <a href="/account">Your account</a></p>
