// A kept build-cache entry's check that the files it was made from are unchanged since.
import { bench } from '@bench/heisenbench/bench';
import { file_stamps, files_unchanged } from '../src/build-cache.ts';

const KEPT_READS = [import.meta.filename, import.meta.filename.replace('build-cache', 'compiler')];

bench(
	'kept entry: the files it was made from are unchanged since',
	({ stamps }) => Number(files_unchanged(KEPT_READS, stamps)),
	{ setup: () => ({ stamps: file_stamps(KEPT_READS) }) }
);
