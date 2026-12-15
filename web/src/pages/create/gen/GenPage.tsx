import { useEffect, useState } from 'react';
import { useStore } from 'zustand';
import type { Plugin } from '../../../api/types';
import { useBusy } from '../../../lib/busy';
import { buildNote, placeholderText } from '../../../lib/genpage';
import { cx } from '../../../lib/cx';
import { Button, Callout, Card, CardHead, LinkButton } from '../../../ui';
import { MachineBar, MachineNote } from '../MachineBar';
import { PageForm } from '../form/PageForm';
import { openPluginEditor } from '../plugins/editor';
import { ensureGenController } from './registry';
import { Modes } from './Modes';
import { Side } from './Side';
import { SubmitRow } from './SubmitRow';

const hasFiles = (e: React.DragEvent): boolean => Array.from(e.dataTransfer?.types || []).includes('Files');

/**
 * A plugin's generated page in 创作 (static/pagegen.js: makePage, buildDom): a card with the machine bar in its head, the notes (the machine's,
 * why the plugin cannot run, a build.js that does not load), the ways to generate, then the form with the submit row on the left and the
 * column of results (Side) on the right (under the form in the simple layout and on a narrow screen). Pictures dropped on the card go to the
 * page's file inputs.
 *
 * What the page holds lives in the plugin's controller (controller.ts); 创作 keeps this component mounted once it was shown and hides it, so the
 * text in the form and the scroll stay. `shown`: this sub-page is on screen; `active`: the 创作 tab is on screen (the registry follows both).
 */
export function GenPage({ plugin, shown }: { plugin: Plugin; shown: boolean; active: boolean }) {
  const [ctl] = useState(() => ensureGenController(plugin));
  const spec = useStore(ctl.store, (s) => s.spec);
  const mode = useStore(ctl.store, (s) => s.mode);
  const values = useStore(ctl.store, (s) => s.forms[s.mode]);
  const machine = useStore(ctl.store, (s) => s.machine);
  const build = useStore(ctl.store, (s) => s.build);
  useStore(ctl.store, (s) => s.formRev);
  const barRev = useStore(ctl.store, (s) => s.barRev);
  const edit = useBusy();
  const [drag, setDrag] = useState(false);
  // the plugin's own text comes through the panel's plugin list
  const ph = ctl.placeholder();
  const simple = spec.layout === 'simple';
  const note = buildNote(ctl.name(), spec.runner, build, spec.build);

  useEffect(() => () => { ctl.ui.card = null; }, [ctl]);

  return (
    <div data-part="page" data-plugin={ctl.id} hidden={!shown} className="gen-page">
      <Card
        ref={(el: HTMLDivElement | null) => { ctl.ui.card = el; }}
        data-plugin={ctl.id}
        data-placeholder={ph ? '1' : ''}
        onDragOver={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDrag(false); }}
        onDrop={(e) => {
          if (!hasFiles(e)) return;
          e.preventDefault();
          setDrag(false);
          ctl.addFiles(e.dataTransfer.files);
        }}
        className={cx('gen-card', simple && 'simple max-w-full', drag && 'drag-over outline-4 outline-dashed outline-coral outline-offset-[6px]')}
      >
        <CardHead title={ctl.heading()}>
          <MachineBar page={ctl.page} machineKey={machine} rev={barRev} />
        </CardHead>
        {/* 还没有接模型: the placeholder note stands in for the machine bar's own (only then: the bar's note is how a page deploys) */}
        <MachineNote page={ctl.page} machineKey={machine} rev={barRev} className="ph-off mb-[18px] group-data-[placeholder=1]/card:hidden!" />
        <Callout data-part="placeholder-note" hidden={!ph} className="gen-placeholder border-dashed mb-[18px]">
          <span>{ph ? placeholderText(ph) : ''}</span>
          <span className="row flex gap-3.5 flex-wrap items-center">
            <Button small data-act="goto-plugins" onClick={() => ctl.page.gotoPlugins()}>去「插件」页</Button>
          </span>
        </Callout>
        {/* build.js does not load (or cannot run in this browser): a note, the form still drawn, submit off */}
        <Callout error data-part="build-note" hidden={!note} className="mb-[18px]">
          <span>{note ? note.text : ''}</span>
          {note && note.edit && (
            <span className="row flex gap-3.5 flex-wrap items-center">
              <Button
                small
                data-act="edit-build"
                disabled={edit.busy}
                onClick={() => {
                  const e = build.error || {};
                  void edit.run(() => openPluginEditor(ctl.id, { file: String(spec.build), line: Number(e.line) || 0, column: Number(e.column) || 0 }));
                }}
              >
                编辑
              </Button>
              <LinkButton href="/guide.html#build-errors" target="_blank" rel="noopener">怎么写？</LinkButton>
            </span>
          )}
        </Callout>
        <Modes ctl={ctl} />
        <div data-part="layout" className={cx('gen-layout', simple ? 'simple block max-w-[860px] mx-auto' : 'grid grid-cols-[minmax(0,1.08fr)_minmax(0,.92fr)] gap-8 items-start max-[1000px]:grid-cols-1')}>
          <form
            data-part="form-box"
            autoComplete="off"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              ctl.submitClick();
            }}
            className="gen-form group-data-[placeholder=1]/card:opacity-85"
          >
            <PageForm
              page={ctl.page}
              modeId={mode}
              values={values ?? {}}
              onChange={(id, value) => ctl.setValue(id, value)}
              onReset={() => ctl.reset()}
              onSubmit={() => ctl.submitClick()}
              inForm
              advancedOpen={false}
            />
            <SubmitRow ctl={ctl} />
          </form>
          <Side ctl={ctl} />
        </div>
      </Card>
    </div>
  );
}
