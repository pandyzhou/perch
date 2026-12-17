import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from 'react';
import { cx } from '../../../lib/cx';
import { libCountText, libPageCount, libPageNumbers } from '../../../lib/library';
import { HISTORY_LIMIT } from '../../../lib/libraryPages';
import { useRoute } from '../../../router';
import { libLoad, libOnShown, libUpload, useLibrary } from '../../../store/library';
import { usePanel } from '../../../store/panel';
import { Button, Card, CardHead, Row } from '../../../ui';
import { Filters, HeadButtons } from './Filters';
import { Grid } from './Grid';
import { MetaDialogHost } from './MetaDialog';
import { SelectBar } from './SelectBar';

const hasFiles = (e: DragEvent): boolean => Array.from(e.dataTransfer.types).includes('Files');

/**
 * The 创作 › 素材库 page (the old static/library.js): every plugin's generated files and the uploads, kept on the panel. "Shown" is the
 * 创作 tab being on screen with this sub-page open; the list loads when it is first shown and whenever it is shown while out of date.
 */
export function LibraryPage() {
  const tab = useRoute().tab;
  const sub = usePanel((s) => s.createSub);
  const shown = tab === 'create' && sub === 'library';
  useEffect(() => {
    libOnShown(shown);
  }, [shown]);
  // leaving the sub-page: it is not shown any more
  useEffect(() => () => { libOnShown(false); }, []);
  return (
    <div id="create-pane-library" data-part="pane">
      <LibraryCard />
      <MetaDialogHost />
    </div>
  );
}

function LibraryCard() {
  const { id, page, total, loading } = useLibrary((s) => s.list);
  const positions = useRef(new Map<number, number>());
  const previous = useRef({ id, page });
  // Both pagers share offsets relative to the card. Restore after the new grid has
  // committed, before paint, so a short last page cannot clip a saved position.
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = { id, page };
    if (id !== from.id) {
      positions.current.clear();
    } else if (page !== from.page && useLibrary.getState().shown) {
      const card = document.getElementById('lib-card');
      if (card) window.scrollBy(0, card.getBoundingClientRect().top + (positions.current.get(page) ?? 0));
    }
  }, [id, page]);
  const go = (target: number) => {
    if (loading || page === target) return;
    const offsets = positions.current;
    offsets.delete(page);
    offsets.set(page, -(document.getElementById('lib-card')?.getBoundingClientRect().top ?? 0));
    if (offsets.size > HISTORY_LIMIT) offsets.delete(offsets.keys().next().value!);
    void libLoad(target);
  };
  const [over, setOver] = useState(false);
  return (
    <Card
      id="lib-card"
      className={cx('lib-card', over && 'drag-over outline-4 outline-dashed outline-coral outline-offset-[6px]')}
      data-drag-over={over ? 'true' : undefined}
      // files dropped on the card are uploads
      onDragOver={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        setOver(false);
        void libUpload(e.dataTransfer.files);
      }}
    >
      <CardHead title="素材库">
        <Row>
          <span id="lib-count" className="muted text-muted font-bold text-[12px]">{libCountText(total)}</span>
          <Pagination compact go={go} />
          <HeadButtons />
        </Row>
      </CardHead>
      <Filters />
      <SelectBar />
      <Grid />
      <Pagination go={go} />
    </Card>
  );
}

function Pagination({ compact = false, go }: { compact?: boolean; go: (target: number) => void }) {
  const { page, total, loading } = useLibrary((s) => s.list);
  const pages = libPageCount(total);
  if (pages === 1) return null;
  const id = compact ? 'lib-pages-top' : 'lib-pages';
  return (
    <nav id={id} aria-label={compact ? '素材库快速翻页' : '素材库分页'} className={cx('flex flex-wrap items-center justify-center gap-3', !compact && 'mt-6')}>
      <Button small ghost compact={compact} aria-label="上一页" disabled={loading || page === 1} onClick={() => { void go(page - 1); }}>
        {compact ? '‹' : '上一页'}
      </Button>
      {compact ? <span className="text-[12px] font-bold tabular-nums" aria-live="polite">{page} / {pages}</span> : (
        <div className="flex flex-wrap items-center justify-center gap-2 max-[560px]:order-first max-[560px]:w-full">
          {libPageNumbers(page, pages).map((n, i) => n === null
            ? <span key={`gap-${i}`} aria-hidden="true">…</span>
            : <Button
                key={n}
                small
                compact
                variant={n === page ? 'primary' : 'default'}
                aria-current={n === page ? 'page' : undefined}
                aria-label={`第 ${n} 页`}
                data-page={n}
                disabled={loading}
                onClick={() => { void go(n); }}
              >{n}</Button>)}
        </div>
      )}
      <Button small ghost compact={compact} aria-label="下一页" disabled={loading || page >= pages} onClick={() => { void go(page + 1); }}>
        {compact ? '›' : '下一页'}
      </Button>
    </nav>
  );
}
