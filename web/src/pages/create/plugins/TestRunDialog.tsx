import { useEffect, useRef, useState, type ReactNode } from 'react';
import { setupBuildBox } from '../../../lib/buildboxSetup';
import type { LoadResult } from '../../../lib/buildbox';
import { useBusy } from '../../../lib/busy';
import {
  BUILD_TITLES, DESCRIBE_TITLE, FROM_PARAMS_TITLE, NOT_BUILT_TEXT, NO_PROMPT_TEXT, buildView, describeView, factsText, failureLine, failureText, jsonText,
  jumpText, metaOf, modeOptions, parseValues, timingText, type BuildView, type TestRunInput,
} from '../../../lib/testrun';
import { testInput } from '../gen/registry';
import { Button, CardTitle, Dropdown, Field, InlineSelect, Modal, ModalMessage, Note, Output, Row, Textarea } from '../../../ui';

/** What the results area shows. */
type Shown =
  | null
  | { kind: 'fail'; text: string; line: { line: number; column: number } | null }
  | { kind: 'build'; timing: string; view: BuildView }
  | { kind: 'describe'; timing: string; shown: ReturnType<typeof describeView> }
  | { kind: 'from'; timing: string; text: string };

/** A titled part of the results. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div data-part="ed-run-section" className="ed-run-section">
      <h3 className="my-[1em] text-[1.17em] font-bold">{title}</h3>
      {children}
    </div>
  );
}

/**
 * 「试运行」 (the old `testRun` of static/plugins.js): the editor's unsaved build.js in the build box, with the values the page would give it for
 * a mode (editable JSON) and the selected machine's facts and lists (none: empty lists). The text is loaded once, under `testKey`, and dropped
 * when the dialog goes, whichever way it goes.
 */
export function TestRunDialog({ pluginId, path, testKey, input: first, getText, onClose, onJump }: {
  pluginId: string;
  path: string;
  testKey: string;
  input: TestRunInput;
  /** The editor's text as it is now. */
  getText: () => string;
  onClose: () => void;
  /** 跳到第 N 行: the dialog is closed, then the editor goes there. */
  onJump: (line: number, column: number) => void;
}) {
  const spec = first.spec;
  const [input, setInput] = useState(first);
  const [mode, setMode] = useState(String(first.mode));
  const [json, setJson] = useState(() => jsonText(first.values));
  const [shown, setShown] = useState<Shown>(null);
  const loaded = useRef<LoadResult | null>(null);
  const lastMeta = useRef<Record<string, unknown> | null>(null);
  const bBuild = useBusy();
  const bDesc = useBusy();
  const bFrom = useBusy();
  const form = useRef<HTMLFormElement>(null);
  const keyRef = useRef(testKey);
  keyRef.current = testKey;

  // the dialog's box is the card the Modal draws: it is named for the checks the way the old box had its class
  useEffect(() => { form.current?.closest('[role=dialog]')?.setAttribute('data-part', 'test-run'); }, []);

  // however the dialog goes (关闭, Escape, the veil, 跳到第 N 行, the editor under it), the build box forgets the text
  useEffect(() => {
    const key = testKey;
    return () => { setupBuildBox().drop(key); };
  }, [testKey]);

  const fail = (err: unknown): void => {
    setShown({ kind: 'fail', text: failureText(err), line: failureLine(err) });
  };

  /** One call on the dialog's copy of the text (loaded once); null after showing a failure. */
  const run = async (fn: string, args: unknown): Promise<{ v: unknown; ms: number; mode: string | null } | null> => {
    const box = setupBuildBox();
    const t0 = performance.now();
    if (!loaded.current) loaded.current = await box.load(keyRef.current, getText());
    if (!loaded.current.ok) {
      fail(loaded.current.error);
      return null;
    }
    try {
      const v = await box.call(keyRef.current, fn, args);
      return { v, ms: Math.round(performance.now() - t0), mode: box.mode() };
    } catch (e) {
      fail(e);
      return null;
    }
  };

  const doBuild = async (): Promise<void> => {
    const p = parseValues(json);
    if (!p.ok) {
      fail({ kind: 'json', message: p.message });
      return;
    }
    const values = p.value as Record<string, unknown>;
    const r = await run('build', [{ mode, values }, input.ctx]);
    if (!r) return;
    const b = (r.v || {}) as Record<string, unknown>;
    const meta = metaOf(spec, pluginId, b, mode, values);
    lastMeta.current = meta;
    setShown({ kind: 'build', timing: timingText(r.ms, r.mode), view: buildView(spec, b, meta) });
  };
  const doDescribe = async (): Promise<void> => {
    if (!lastMeta.current) {
      fail({ kind: 'order', message: NOT_BUILT_TEXT.describe });
      return;
    }
    const r = await run('describe', [lastMeta.current, input.ctx]);
    if (!r) return;
    setShown({ kind: 'describe', timing: timingText(r.ms, r.mode), shown: describeView(r.v) });
  };
  const doFrom = async (): Promise<void> => {
    if (!lastMeta.current) {
      fail({ kind: 'order', message: NOT_BUILT_TEXT.fromParams });
      return;
    }
    const r = await run('fromParams', [lastMeta.current, input.ctx]);
    if (!r) return;
    setShown({ kind: 'from', timing: timingText(r.ms, r.mode), text: jsonText(r.v) });
  };

  const m = input.ctx.machine;
  return (
    <Modal
      title={`试运行 ${path}`}
      wide
      scroll
      onClose={onClose}
      initialFocus={(box) => box.querySelector<HTMLElement>('[data-act=run-build]')}
      className="ed-run"
      header={(
        <div data-part="trend-head" className="trend-head flex items-center justify-between gap-3">
          <CardTitle flush>{`试运行 ${path}`}</CardTitle>
          <Button small ghost onClick={onClose}>关闭</Button>
        </div>
      )}
    >
      <form ref={form} onSubmit={(e) => { e.preventDefault(); }}>
        <ModalMessage className="muted text-muted font-bold">运行的是编辑器里还没保存的文字，在隔离环境里运行，不会提交到机器上。</ModalMessage>
        <InlineSelect text="方式" width="w-[136px]">
          <Dropdown
            options={modeOptions(spec.modes)}
            value={mode}
            onChange={(v) => {
              setMode(v);
              const next = testInput(pluginId, v);
              setInput(next);
              setJson(jsonText(next.values));
            }}
          />
        </InlineSelect>
        <Field label="传给 build 的值（JSON，可以改）">
          <Textarea rows={10} spellCheck={false} data-part="values" className="mono" value={json} onChange={(e) => { setJson(e.target.value); }} />
        </Field>
        <Note small data-part="ed-run-facts">{factsText(input.machine, m)}</Note>
        <Row>
          <Button small variant="primary" data-act="run-build" disabled={bBuild.busy} onClick={() => { void bBuild.run(doBuild); }}>运行 build</Button>
          <Button small data-act="run-describe" disabled={bDesc.busy} onClick={() => { void bDesc.run(doDescribe); }}>运行 describe</Button>
          <Button small data-act="run-fromParams" disabled={bFrom.busy} onClick={() => { void bFrom.run(doFrom); }}>运行 fromParams</Button>
        </Row>
        <div data-part="results" className="ed-run-out">
          {shown?.kind === 'fail' && (
            <>
              <p className="error-text my-[1em] text-error-text [word-break:break-word]">{shown.text}</p>
              {shown.line && (
                <Button small data-act="jump" onClick={() => { onJump(shown.line?.line ?? 0, shown.line?.column ?? 0); }}>{jumpText(shown.line.line)}</Button>
              )}
            </>
          )}
          {shown?.kind === 'build' && (
            <>
              <Note small>{shown.timing}</Note>
              <Section title={BUILD_TITLES.flow}>
                <div>
                  {shown.view.flow.map((n) => (
                    <details key={n.id}>
                      <summary>{n.summary}</summary>
                      <Output code>{n.inputs}</Output>
                    </details>
                  ))}
                  {!shown.view.flow.length && <p className="error-text my-[1em] text-error-text [word-break:break-word]">{NO_PROMPT_TEXT}</p>}
                </div>
              </Section>
              <Section title={BUILD_TITLES.labels}><Output code>{shown.view.labels}</Output></Section>
              <Section title={BUILD_TITLES.params}><Output code>{shown.view.params}</Output></Section>
              <Section title={BUILD_TITLES.missing}><Output code>{shown.view.missing}</Output></Section>
            </>
          )}
          {shown?.kind === 'describe' && (
            <>
              <Note small>{shown.timing}</Note>
              <Section title={DESCRIBE_TITLE}>
                {'rows' in shown.shown ? (
                  <dl className="ed-rows grid grid-cols-[92px_1fr] gap-x-3 gap-y-2 mt-0 mb-3.5 text-[13px]">
                    {shown.shown.rows.map(([k, v], i) => (
                      <div key={i} className="contents">
                        <dt className="pt-px text-[12px] text-muted">{k}</dt>
                        <dd className="m-0 max-h-[220px] overflow-y-auto whitespace-pre-wrap [word-break:break-word]">{v}</dd>
                      </div>
                    ))}
                  </dl>
                ) : <Output code>{shown.shown.text}</Output>}
              </Section>
            </>
          )}
          {shown?.kind === 'from' && (
            <>
              <Note small>{shown.timing}</Note>
              <Section title={FROM_PARAMS_TITLE}><Output code>{shown.text}</Output></Section>
            </>
          )}
        </div>
      </form>
    </Modal>
  );
}
