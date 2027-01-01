<script lang="ts">
	// A server island that writes a cookie with Kit's `event.cookies.set` while it renders.
	import { requestEvent } from '../../src/request-event.ts';
	const event = requestEvent<{ cookies: { set(n: string, v: string, o: object): void } }>();
	event?.cookies.set('app_pref', 'b', { path: '/' });
</script>

<p>rendered</p>
