import { bench } from '@bench/heisenbench/bench';
import { file_stamps, files_unchanged } from '../src/markdown/file-stamps.ts';

const KEPT_READS = [import.meta.filename, import.meta.filename.replace('file-stamps', 'markdown')];

bench(
	'kept entry: the files it was made from are unchanged since',
	({ stamps }) => Number(files_unchanged(KEPT_READS, stamps)),
	{ setup: () => ({ stamps: file_stamps(KEPT_READS) }) }
);
