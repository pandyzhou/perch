import { useRef } from 'react';
import { cx } from '../../../lib/cx';
import { LIB_KIND_NAMES, libNote, pluginOptions } from '../../../lib/library';
import { libLoad, libSetFilters, libSetSelecting, libUpload, useLibrary } from '../../../store/library';
import { usePanel } from '../../../store/panel';
import { Button, Checkbox, Dropdown, FileInput, Note, Row } from '../../../ui';

const SECTIONS = [['generated', '生成的'], ['uploads', '上传的']] as const;
const KINDS: ReadonlyArray<readonly [string, string]> = [['', '全部'], ['image', LIB_KIND_NAMES['image'] ?? ''], ['audio', LIB_KIND_NAMES['audio'] ?? ''], ['video', LIB_KIND_NAMES['video'] ?? ''], ['text', LIB_KIND_NAMES['text'] ?? ''], ['other', LIB_KIND_NAMES['other'] ?? '']];

// the old `button` (14 px, 4 px stroke) as the section buttons' base; the kinds' is smaller: 12 px, a 3 px stroke
const SECTION_BTN = 'px-4 py-1.5 text-[14px] font-bold leading-[1.2] tracking-[.06em] border-4 border-ink rounded-none cursor-pointer transition-[background-color,color,box-shadow,translate,rotate] duration-150 enabled:active:translate-x-1.5 enabled:active:translate-y-1.5 enabled:active:shadow-none';
const KIND_BTN = 'px-[11px] py-[3px] text-[12px] font-bold leading-[1.2] tracking-[0] border-3 border-ink rounded-none cursor-pointer transition-[background-color,color,box-shadow,translate,rotate] duration-150 enabled:active:translate-x-1.5 enabled:active:translate-y-1.5';

/** The head of the card (the count, 多选, 刷新), the section and kind buttons, the plugin filter, the upload and the note. */
export function Filters() {
  const section = useLibrary((s) => s.section);
  const kind = useLibrary((s) => s.kind);
  const plugin = useLibrary((s) => s.plugin);
  const mine = useLibrary((s) => s.mine);
  const uploading = useLibrary((s) => s.uploading);
  const plugins = usePanel((s) => s.plugins?.plugins);
  const file = useRef<HTMLInputElement>(null);
  const generated = section === 'generated';
  return (
    <>
      <div data-part="lib-bar" className="lib-bar flex flex-wrap items-center justify-between gap-x-[18px] gap-y-3.5">
        <div className="lib-sections flex flex-wrap gap-2.5" role="group" aria-label="分区">
          {SECTIONS.map(([id, label]) => {
            const on = id === section;
            return (
              <button
                key={id}
                type="button"
                data-section={id}
                aria-pressed={on}
                onClick={() => { if (id !== section) libSetFilters({ section: id }); }}
                className={cx(
                  SECTION_BTN,
                  on
                    ? 'bg-ink text-card shadow-[4px_4px_0_var(--coral)] -rotate-[1.5deg] enabled:hover:bg-ink enabled:hover:text-inverse-accent'
                    : 'bg-card text-ink shadow-hard-sm enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-hard-lg',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className="lib-kinds flex flex-wrap gap-2.5" role="group" aria-label="类型">
          {KINDS.map(([id, label]) => {
            const on = id === kind;
            return (
              <button
                key={id}
                type="button"
                data-kind={id}
                aria-pressed={on}
                onClick={() => { if (id !== kind) libSetFilters({ kind: id }); }}
                className={cx(
                  KIND_BTN,
                  on
                    ? 'bg-honey text-on-accent shadow-[3px_3px_0_var(--coral)]'
                    : 'bg-card text-ink shadow-[3px_3px_0_var(--shadow-ink)] enabled:hover:bg-honey enabled:hover:text-on-accent enabled:hover:shadow-[4px_4px_0_var(--shadow-ink)]',
                )}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>
      <Row flush className="lib-filters mt-4">
        {/* the old `label.inline-select.lib-plugin-label`: a word, then a dropdown of 180 px (150 on a phone) with a slim button */}
        <label
          id="lib-plugin-label"
          data-part="inline-select"
          hidden={!generated}
          className="lib-plugin-label inline-flex items-center gap-2 m-0 text-[12px] tracking-[.04em] normal-case text-ink"
        >
          插件
          <span className="block tracking-normal w-[180px] max-[640px]:w-[150px] [&_[data-part=select-btn]]:px-2.5 [&_[data-part=select-btn]]:py-1">
            <Dropdown id="lib-plugin" options={pluginOptions(plugins ?? [], plugin)} value={plugin} onChange={(v) => { libSetFilters({ plugin: v }); }} />
          </span>
        </label>
        <label id="lib-mine-label" hidden={!generated} className="inline-flex items-center m-0 text-[14px] normal-case tracking-normal">
          <Checkbox id="lib-mine" checked={mine} onChange={(e) => { libSetFilters({ mine: e.target.checked }); }} />
          只看页面生成的
        </label>
        <Button small variant="primary" id="btn-lib-upload" hidden={generated} disabled={uploading} onClick={() => { file.current?.click(); }}>上传文件</Button>
        <FileInput
          ref={file}
          id="lib-file"
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.currentTarget.files ?? []);
            e.currentTarget.value = '';
            void libUpload(files);
          }}
        />
      </Row>
      <Note small bare id="lib-note" className="lib-note mt-3 mb-4">{libNote(section)}</Note>
    </>
  );
}

/** The buttons of the card's head: 多选 / 退出多选 and 刷新. */
export function HeadButtons() {
  const selecting = useLibrary((s) => s.selecting);
  const { page, loading } = useLibrary((s) => s.list);
  return (
    <>
      <Button small ghost id="btn-lib-select" aria-pressed={selecting} onClick={() => { libSetSelecting(!selecting); }}>{selecting ? '退出多选' : '多选'}</Button>
      <Button small ghost id="btn-lib-refresh" disabled={loading} onClick={() => { void libLoad(page, true); }}>刷新</Button>
    </>
  );
}
