<script lang="ts">
	// A nav guard (e2e/router-history.spec.ts, #2807): counts every Back or Forward it is asked
	// about, and cancels it while the test sets `window.__pop_guard` to 'cancel'.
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
