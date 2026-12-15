import { useEffect, useState, type DragEvent } from 'react';
import { cx } from '../../../lib/cx';
import { libCountText } from '../../../lib/library';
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
  const total = useLibrary((s) => s.list.total);
  const count = useLibrary((s) => s.list.items.length);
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
          <HeadButtons />
        </Row>
      </CardHead>
      <Filters />
      <SelectBar />
      <Grid />
      <Row end>
        <Button small ghost id="btn-lib-more" hidden={count >= total} onClick={() => { void libLoad(false); }}>加载更多</Button>
      </Row>
    </Card>
  );
}
