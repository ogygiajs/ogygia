let tally = 0;

export const read_tally = (): number => tally;

export function bump_tally(): number {
	tally += 1;
	return tally;
}
