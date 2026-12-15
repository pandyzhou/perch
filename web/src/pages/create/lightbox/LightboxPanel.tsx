import { useMemo, type RefObject } from 'react';
import { Button } from '../../../ui';
import { metaLine, nameLine, orderActions } from '../../../lib/lightbox';
import { pageHooks, useHooksRev } from '../hooks';
import { ViewActionButton } from './ViewActionButton';
import type { ParamsViewState, ViewAction, ViewCtx, ViewItem } from './types';

/** What the panel's buttons need of the view. */
export interface PanelFns {
  close(byAction?: boolean): void;
  drop(it: ViewItem): void;
  /** Open the menu of 拿去… over `anchor`, or close it when it is open there. */
  toggleMenu(anchor: HTMLElement, acts: ViewAction[]): void;
}

const MORE: ViewAction = { kind: 'button', label: '拿去…', cls: 'small gen-lb-more' };

const noParams = (n: unknown): boolean => n == null || n === false || n === '' || (Array.isArray(n) && n.length === 0);

/** The panel beside the picture: its heading, what it is, the settings that made it, and what can be done with it. */
export function LightboxPanel({ item, view, fns, bodyRef, actsRef, menuOpen }: {
  item: ViewItem;
  view: ParamsViewState;
  fns: PanelFns;
  bodyRef: RefObject<HTMLDivElement | null>;
  actsRef: RefObject<HTMLDivElement | null>;
  menuOpen: boolean;
}) {
  useHooksRev((s) => s.n); // the plugin pages came or changed: their settings are asked again
  const acts = useMemo(() => {
    const button = (label: string, cls: string, run: () => unknown): ViewAction => ({ kind: 'button', label, cls, run });
    const ctx: ViewCtx = {
      button,
      link: (label, href, name) => ({ kind: 'link', label, href, download: name || '' }),
      send: (label, run) => ({ ...button(label, 'small', run), send: true }),
      copies: true,
      close: () => fns.close(true),
      drop: () => fns.drop(item),
    };
    return item.actions ? item.actions(ctx) : [ctx.link('下载', item.src, item.name)];
  }, [item, fns]);
  const live = acts.filter(Boolean);
  const sends = live.filter((a) => a.send);
  const row = orderActions(live, sends.length > 1 ? MORE : null);
  const name = nameLine(item);
  const params = pageHooks().paramsView(item, view);
  return (
    <>
      <div data-part="lb-head" className="gen-lb-head">
        <h2
          className={'relative block w-fit m-0 min-w-0 text-[20px] font-black leading-[1.2] tracking-[-0.01em] [overflow-wrap:anywhere] transition-colors duration-150 '
            + "before:content-[''] before:box-content before:inline-block before:w-3 before:h-3 before:mr-2.5 before:align-[2px] before:bg-coral before:border-3 before:border-ink"}
        >
          {item.title || '图片'}
        </h2>
        <Button small ghost onClick={() => fns.close()}>关闭</Button>
      </div>
      <div ref={bodyRef} data-part="lb-body" className="gen-lb-body">
        {name && <p data-part="lb-name" className="gen-lb-name">{name}</p>}
        <p data-part="lb-meta" className="muted small gen-lb-meta text-muted font-bold text-[12px]">{metaLine(item)}</p>
        {noParams(params)
          ? item.paramsNote ? <p className="muted small text-muted font-bold text-[12px]">{item.paramsNote}</p> : null
          : params}
      </div>
      <div ref={actsRef} data-part="lb-actions" className="gen-lb-actions">
        {row.map(({ node }, i) => (node === MORE ? (
          <Button
            key="more"
            small
            className="gen-lb-more"
            data-part="lb-more"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={(e) => fns.toggleMenu(e.currentTarget, sends)}
          >
            拿去…
          </Button>
        ) : <ViewActionButton key={i} action={node} />))}
      </div>
    </>
  );
}
