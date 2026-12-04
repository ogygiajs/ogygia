/** Internal: on a `folder()` options object, what the loader that wrote the glob knows about it.
 *  `root` is the folder the glob starts at (ids are taken below it); `own` marks a glob ogygia wrote
 *  (a `git()` checkout's), whose files the page and sidecar patterns pick from rather than all
 *  having to match. A module of its own, so the vite entry reaches it without the content runtime. */
export const FOLDER_GLOB_KEY = 'ogygia.content.folder-glob';

/** What {@link FOLDER_GLOB_KEY} holds. */
export type FolderGlob = { root?: string; own?: boolean };
