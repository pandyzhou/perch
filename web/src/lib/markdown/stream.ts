// Streaming rendering (static/markdown.js, `stream`): blocks whose source text is unchanged keep their nodes;
// only the changed tail is rebuilt. Ported without changing the timing: one frame, or 120 ms for a hidden page.
import { MAX_TEXT } from './util';
import { buildTop, norm, plainNode } from './build';
import { parseBlocks } from './blocks';

export interface MdStream {
  /** Show this text (the whole text so far), at the next frame. */
  update(text: unknown): void;
  /** Show the latest text now. */
  done(): void;
}

interface Shown {
  src: string | undefined;
  node: HTMLElement;
}

/** `onError`, when given, takes what drawing throws (otherwise it is thrown on: in a frame, where no one catches it). */
export function stream(container: HTMLElement, onError?: (e: unknown) => void): MdStream {
  let blocks: Shown[] = []; // { src, node }
  let plain: HTMLElement | null = null;
  let latest: unknown = '';
  let dirty = false;
  let raf = 0;
  let tm: ReturnType<typeof setTimeout> | undefined;

  function apply(): void {
    const t = norm(latest);
    if (t.length > MAX_TEXT) {
      for (const b of blocks) b.node.remove();
      blocks = [];
      if (!plain) {
        plain = plainNode('');
        container.appendChild(plain);
      }
      plain.textContent = t;
      return;
    }
    if (plain) {
      plain.remove();
      plain = null;
    }
    const descs = parseBlocks(t.split('\n'), 0, true);
    let k = 0;
    while (k < blocks.length && k < descs.length && blocks[k]?.src === descs[k]?.src) k++;
    for (let j = k; j < blocks.length; j++) blocks[j]?.node.remove();
    blocks.length = k;
    const frag = document.createDocumentFragment();
    for (let j = k; j < descs.length; j++) {
      const d = descs[j];
      if (!d) continue;
      const node = buildTop(d);
      blocks.push({ src: d.src, node });
      frag.appendChild(node);
    }
    container.appendChild(frag);
  }

  function flush(): void {
    if (!dirty) return;
    dirty = false;
    if (raf) cancelAnimationFrame(raf);
    clearTimeout(tm);
    raf = 0;
    tm = undefined;
    if (!onError) apply();
    else {
      try {
        apply();
      } catch (e) {
        onError(e);
      }
    }
  }

  return {
    update(text) {
      latest = text;
      if (dirty) return;
      dirty = true;
      raf = requestAnimationFrame(flush);
      tm = setTimeout(flush, 120); // a hidden page does not run frames
    },
    done() {
      dirty = true;
      flush();
    },
  };
}
