import { downloadZip } from 'client-zip';
import { libFile } from './http/liburl';
import type { LibItem } from './library';

export type LibraryChoice = Pick<LibItem, 'path' | 'name' | 'kind' | 'mtime'>;

// Keep a flat archive, including on case-insensitive filesystems. Names can repeat across plugins.
function archiveName(name: string, used: Set<string>): string {
  const clean = name.replace(/[<>:"/\\|?*]/g, '_');
  const dot = clean.lastIndexOf('.');
  const base = dot > 0 ? clean.slice(0, dot) : clean;
  const ext = clean.slice(base.length);
  let candidate = clean;
  for (let n = 2; used.has(candidate.normalize().toLowerCase()); n += 1) candidate = `${base} (${n})${ext}`;
  used.add(candidate.normalize().toLowerCase());
  return candidate;
}

/** Fetch one original at a time. Never offer a partial archive after a failed request. */
export async function imageArchive(images: readonly LibraryChoice[], signal: AbortSignal, progress: (index: number) => void): Promise<Blob> {
  let current = '';
  async function* files() {
    const used = new Set<string>();
    for (const [i, it] of images.entries()) {
      signal.throwIfAborted();
      current = it.name;
      progress(i + 1);
      const input = await fetch(libFile(it.path, it.mtime), { signal });
      if (!input.ok || !input.body) throw new Error(`HTTP ${input.status}`);
      yield { name: archiveName(it.name, used), input };
    }
  }
  try {
    return await downloadZip(files()).blob();
  } catch {
    signal.throwIfAborted();
    throw new Error(`无法打包「${current}」，请刷新后重试`);
  }
}

export async function downloadImages(images: readonly LibraryChoice[], signal: AbortSignal, progress: (index: number) => void): Promise<void> {
  const blob = await imageArchive(images, signal, progress);
  signal.throwIfAborted();
  const link = document.createElement('a');
  link.download = `Perch-原图-${images.length}张.zip`;
  link.href = URL.createObjectURL(blob);
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before releasing the blob.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
