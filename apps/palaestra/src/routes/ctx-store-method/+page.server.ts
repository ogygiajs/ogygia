export const load = () => ({
	fast: new Promise<string>((res) => setTimeout(() => res('FAST-VALUE'), 90)),
	slow: new Promise<string>((res) => setTimeout(() => res('STREAMED-VALUE'), 350))
});
