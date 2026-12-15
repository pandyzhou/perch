// What happens to a sound once it is in a list: its file goes to the 素材库 and the row is written back. Used by the part (AudioField.tsx)
// for the files it gets itself and by the plugin page (gen/fileInputs.ts) for the files that are dropped or pasted on its card.
import { api, apiRaw } from '../../../api/client';
import { errorText } from '../../../lib/errors';
import { storedItem, type AudioItem, type KnownSound, type SoundHost, type UploadAnswer } from '../../../lib/page/audioInput';
import { isObj } from '../../../lib/page/util';
import { toast } from '../../../store/panel';

// the titles of the 素材库's sounds: to name rows that only know a path (a restored form), asked for at most once at a time and every 15 s
export const audioTitles = { map: new Map<string, KnownSound & { path: string }>(), at: 0, loading: null as Promise<void> | null };

export function loadAudioTitles(): Promise<void> {
  if (audioTitles.loading) return audioTitles.loading;
  if (Date.now() - audioTitles.at < 15000) return Promise.resolve();
  audioTitles.loading = api<{ items?: Array<KnownSound & { path: string }> }>('GET', '/api/library?section=uploads&kind=audio&offset=0&limit=200')
    .then((r) => { (r?.items || []).forEach((it) => { audioTitles.map.set(it.path, it); }); })
    .catch(() => undefined)
    .then(() => { audioTitles.at = Date.now(); audioTitles.loading = null; });
  return audioTitles.loading;
}

/** An object URL is ours to give back; the address of a library file (a sound being copied) is not. */
export const releaseSound = (it: AudioItem | undefined): void => { if (it && it.url && it.url.startsWith('blob:')) URL.revokeObjectURL(it.url); };

export type { SoundHost };

/** Store the file of an item in the 素材库 (then its title, when it wants one) and write the stored item back; a failure takes the row out. */
export async function uploadSound(host: SoundHost, it: AudioItem, f: File): Promise<void> {
  try {
    const r = await apiRaw('POST', `/api/library/upload?name=${encodeURIComponent(f.name)}`, {
      body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' },
    });
    if (!r.ok) throw new Error((isObj(r.data) && typeof r.data['error'] === 'string' && r.data['error']) || `HTTP ${r.status}`);
    const lib = (isObj(r.data) ? r.data : {}) as UploadAnswer;
    const first = host.find(it.key);
    if (!first) return; // removed meanwhile
    const path = lib.path || `uploads/${lib.name || f.name}`;
    let titled = '';
    if (first.wantTitle) {
      const title = first.wantTitle;
      const m = await apiRaw('PUT', '/api/library/meta', { json: { path, title } }).catch(() => null);
      if (m && m.ok) { titled = title; audioTitles.at = 0; } else toast('声音存好了，名字没存上', 'error');
    }
    host.change(it.key, (now) => {
      releaseSound(now);
      const s = storedItem(now, f.name, lib).item;
      return titled ? { ...s, title: titled } : s;
    });
  } catch (e) {
    const mine = host.find(it.key);
    if (mine) { releaseSound(mine); host.change(it.key, () => null); }
    toast(`「${f.name}」上传失败：${errorText(e)}`, 'error');
  }
}
