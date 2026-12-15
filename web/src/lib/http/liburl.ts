// The three addresses of the 素材库's files, ported from static/library.js (`libFile`, `libThumb`, `libView`): the file, its
// thumbnail and the picture the enlarged view shows. `mtime` is the file's modification time: the server then lets the
// browser keep the answer for good.
const libEnc = encodeURIComponent;

/** The file itself. */
export const libFile = (path: string, mtime?: unknown): string => `/api/library/file?path=${libEnc(path)}${mtime ? `&v=${String(mtime)}` : ''}`;

/** Its thumbnail. */
export const libThumb = (path: string, mtime?: unknown): string => `/api/library/thumb?path=${libEnc(path)}&v=${String(mtime || 0)}`;

/** The picture the enlarged view shows: at most 2048 px, far lighter than the original. */
export const libView = (path: string, mtime?: unknown): string => `${libThumb(path, mtime)}&size=view`;
