// What goes into ComfyUI's input folder: the extension and the name of an uploaded file, and the type of one fetched from the
// panel. Ported from `MIME`, `EXT`, `extOf` and `contentName` of static/runners.js.
import { extOfName } from '../http/files';

export const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/opus', m4a: 'audio/mp4',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};
const EXT: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
  'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov',
};

/** The extension of a file to upload: by its type, else by its name, else jpg for a picture (or a file with no type) and bin. */
export function extOf(file: { type?: string; name?: string }): string {
  const type = String(file.type || '').toLowerCase();
  return EXT[type] || extOfName(file.name) || (!type || type.startsWith('image/') ? 'jpg' : 'bin');
}

/** The first 8 bytes of a digest as 16 hex digits. */
export const hexOf = (digest: ArrayBuffer): string =>
  Array.from(new Uint8Array(digest).slice(0, 8))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

/** Named by content: ComfyUI keeps one copy of a file sent again (same name, same bytes). */
export async function contentName(file: Blob & { name?: string }): Promise<string> {
  const ext = extOf(file);
  try {
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
    return `cg_${hexOf(digest)}.${ext}`;
  } catch {
    return `cg_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}.${ext}`;
  }
}

/** The type of a file the panel gave: its own unless it is none (or generic), else by the name's extension. */
export const typeOfFetched = (blobType: string, filename: string): string => (blobType && blobType !== 'application/octet-stream' ? blobType : MIME[extOfName(filename)] || 'application/octet-stream');
