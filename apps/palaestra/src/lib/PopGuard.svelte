<script lang="ts">
	import { beforeNavigate } from '$app/navigation';

	type Guarded = { __pop_guard?: 'cancel'; __pop_asked?: number };
	beforeNavigate((nav) => {
		if (nav.type !== 'popstate') return;
		const w = window as unknown as Guarded;
		w.__pop_asked = (w.__pop_asked ?? 0) + 1;
		if (w.__pop_guard === 'cancel') nav.cancel();
	});
</script>

<span data-pop-guard hidden></span>
