import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { api } from '../../api/client';
import type { TrendRange, TrendView } from '../../api/types';
import { useBusy } from '../../lib/busy';
import { cx } from '../../lib/cx';
import { errorText } from '../../lib/errors';
import {
  GRID_VALUES, TREND_H, TREND_RANGES, TREND_SERIES, fmtTrendValue, gapMs, keepPick, nearestPoint, refreshEvery, stepPoint, tipX, trendLabel,
  trendMachineNames, trendMachineOptions, trendMarks, trendMeta, trendNote, trendQuery, trendTable, trendTicks, trendTitle, trendGeometry, type TrendKey,
} from '../../lib/trend';
import { accountName } from '../../store/accounts';
import { confirmDialog } from '../../store/dialogs';
import { toast, usePanel } from '../../store/panel';
import { closeTrend, setTrendRange, toggleTrendKey, useTrend, type TrendTarget } from '../../store/trend';
import { Button, CardTitle, Dropdown, InlineSelect, Modal, Note, Row } from '../../ui';

const enc = encodeURIComponent;
// the axis labels of the chart: the 11 px monospace in the faint colour
const AXIS = 'font-mono text-[11px] fill-faint';
// the tooltip sits on an ink ground: the lines in it are the ones made for a light ground, in the dark theme too
const TIP_SERIES = [
  '[[data-theme=dark]_&]:[--series-gpu:#5f27cd]', '[[data-theme=dark]_&]:[--series-vram:#e5484d]', '[[data-theme=dark]_&]:[--series-cpu:#1e88c7]',
  '[[data-theme=dark]_&]:[--series-mem:#0e9f78]', '[[data-theme=dark]_&]:[--series-disk:#d99a00]',
];

/** What a request brought: the series and the storage, and the machines the dropdown offers (as they were when it came). */
interface Loaded {
  series: TrendView['series'];
  storage: TrendView['storage'];
  names: string[];
}

/**
 * 历史趋势 (the old `openTrend`): the chart of the last hour to the last 30 days of one machine's history, a legend that switches the curves, the
 * pointer and the arrow keys to pick a time (a crosshair and a tooltip), a table of the same numbers, and 删除监控数据. While it is open it asks again
 * every 30 s (1 and 6 hours) or 5 minutes (the longer ranges).
 */
function TrendDialog({ target }: { target: TrendTarget }) {
  const account = target.account;
  const accounts = usePanel((s) => s.accounts);
  const range = useTrend((s) => s.range);
  const hidden = useTrend((s) => s.hidden);
  const [session, setSessionState] = useState<string | null>(target.session);
  const sessionRef = useRef<string | null>(target.session);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [boxW, setBoxW] = useState(0);
  const chart = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  // a reply that comes after the dialog was closed changes nothing
  const alive = useRef(true);
  // the number of the newest request (every ask of the chart, whatever started it)
  const reqSeq = useRef(0);
  const del = useBusy();

  const setSession = (s: string | null): void => {
    sessionRef.current = s;
    setSessionState(s);
  };

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  /** Ask for the range and the machine as they are now. Only the newest request counts: an older one that comes back later (answer or failure) is dropped. */
  const load = useCallback(async (): Promise<void> => {
    reqSeq.current += 1;
    const mine = reqSeq.current;
    let r: TrendView;
    try {
      r = await api<TrendView>('GET', `/api/accounts/${enc(account)}/metrics?${trendQuery(useTrend.getState().range, sessionRef.current)}`);
    } catch (e) {
      if (mine !== reqSeq.current) return;
      throw e;
    }
    if (!alive.current || mine !== reqSeq.current) return;
    if (!sessionRef.current && r.series.selected) {
      sessionRef.current = r.series.selected;
      setSessionState(r.series.selected);
    }
    const view = usePanel.getState().probe[account];
    setLoaded({ series: r.series, storage: r.storage, names: trendMachineNames(r.series.sessions, view ? view.machines : [], sessionRef.current) });
    setHover((h) => keepPick(h, r.series.points.length));
  }, [account]);
  const loadOrSay = useCallback((): void => { load().catch((e: unknown) => { toast(errorText(e), 'error'); }); }, [load]);

  useEffect(() => { loadOrSay(); }, [loadOrSay]);
  // asking again: the interval follows the range (and is cleared with the dialog)
  useEffect(() => {
    const timer = setInterval(() => { load().catch(() => undefined); }, refreshEvery(range));
    return () => { clearInterval(timer); };
  }, [range, load]);

  // the chart is drawn at its box's pixel width
  useLayoutEffect(() => {
    const el = chart.current;
    if (!el) return undefined;
    const measure = (): void => { setBoxW(el.clientWidth); };
    measure();
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', measure);
      return () => { window.removeEventListener('resize', measure); };
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => { ro.disconnect(); };
  }, []);

  const d = loaded?.series ?? null;
  const pts = d?.points ?? [];
  const n = pts.length;
  const geo = d ? trendGeometry(boxW, d) : null;
  const point = hover != null ? pts[hover] : undefined;
  const isHidden = (key: TrendKey): boolean => hidden.includes(key);

  // the tooltip's left depends on its own width, which is known once it has its words
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el || !geo || !point) return;
    el.style.left = `${tipX(geo.x(point.t), el.offsetWidth || 180, geo.w)}px`;
  });

  const pickRange = (key: TrendRange): void => {
    setTrendRange(key);
    setHover(null);
    loadOrSay();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (!n || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    setHover(stepPoint(hover, n, e.key));
  };
  const remove = (): void => {
    void del.run(async () => {
      const name = sessionRef.current;
      if (!name) return;
      if (!(await confirmDialog(`删除 ${name} 的全部监控数据？删除后无法恢复；如果它还在监控中，会继续保存新数据。`, { okText: '删除' }))) return;
      await api('DELETE', `/api/accounts/${enc(account)}/metrics?${new URLSearchParams({ session: name })}`);
      toast(`已删除 ${name} 的监控数据`);
      await load();
    });
  };

  // ---- the chart's nodes, in the order the old code drew them
  const nodes: ReactNode[] = [];
  if (d && geo) {
    const { x, y, x0, x1, y0, y1 } = geo;
    // recessive hairline grid and axis labels
    GRID_VALUES.forEach((v) => {
      nodes.push(<line key={`g${v}`} x1={x0} x2={x1} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? 'var(--chart-axis)' : 'var(--chart-grid)' }} strokeWidth={1} />);
      nodes.push(<text key={`l${v}`} data-part="trend-axis" x={x0 - 8} y={y(v) + 4} textAnchor="end" className={AXIS}>{`${v}%`}</text>);
    });
    trendTicks(d, geo).forEach((tk, i) => {
      nodes.push(<line key={`tk${i}`} x1={tk.px} x2={tk.px} y1={y1} y2={y1 + 4} style={{ stroke: 'var(--chart-axis)' }} strokeWidth={1} />);
      nodes.push(<text key={`tt${i}`} data-part="trend-axis" x={tk.px} y={y1 + 18} textAnchor="middle" className={AXIS}>{tk.label}</text>);
    });
    const gap = gapMs(d.bucket_ms);
    TREND_SERIES.forEach((s) => {
      if (isHidden(s.key)) return;
      const { marks, last } = trendMarks(pts, s.key, geo, gap);
      marks.forEach((m, i) => {
        nodes.push(m.kind === 'line'
          ? <polyline key={`${s.key}${i}`} points={m.points} fill="none" style={{ stroke: s.color }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          : <circle key={`${s.key}${i}`} cx={m.cx} cy={m.cy} r={2.5} style={{ fill: s.color }} />);
      });
      const lastPoint = pts[last];
      const lastValue = lastPoint?.[s.key];
      if (last >= 0 && hover == null && lastPoint && lastValue != null) {
        nodes.push(<circle key={`${s.key}last`} cx={x(lastPoint.t)} cy={y(lastValue)} r={4} style={{ fill: s.color, stroke: 'var(--chart-ring)' }} strokeWidth={2} />);
      }
    });
    // crosshair, and a dot on every visible curve at the picked time
    if (point) {
      const px = x(point.t);
      nodes.push(<line key="cross" x1={px} x2={px} y1={y0} y2={y1} style={{ stroke: 'var(--chart-cross)' }} strokeWidth={1} />);
      TREND_SERIES.forEach((s) => {
        const v = point[s.key];
        if (isHidden(s.key) || v == null) return;
        nodes.push(<circle key={`${s.key}hover`} cx={px} cy={y(v)} r={4} style={{ fill: s.color, stroke: 'var(--chart-ring)' }} strokeWidth={2} />);
      });
    }
  }

  const names = loaded?.names ?? [];
  const tbl = table && d ? trendTable(pts) : null;
  const close = (): void => { closeTrend(); };

  return (
    <Modal
      title={trendTitle(accountName(accounts, account), accounts?.length ?? 0)}
      upright
      className="max-w-[1120px]!"
      onClose={close}
      initialFocus={(box) => box.querySelector<HTMLElement>('[data-part=trend-close]')}
      header={(
        <div data-part="trend-head" className="trend-head flex items-center justify-between gap-3">
          <CardTitle flush className="flex-initial!">{trendTitle(accountName(accounts, account), accounts?.length ?? 0)}</CardTitle>
          <Button small ghost data-part="trend-close" onClick={close}>关闭</Button>
        </div>
      )}
    >
      <form onSubmit={(e) => { e.preventDefault(); }}>
        <div data-part="trend-ranges" role="group" aria-label="时间范围" className="trend-ranges flex flex-wrap gap-2.5 mt-3.5 mb-3">
          {TREND_RANGES.map(([key, label]) => (
            <Button
              key={key}
              small
              data-range={key}
              aria-pressed={range === key}
              className={cx(range === key ? 'active bg-honey! text-on-accent not-hover:shadow-[4px_4px_0_var(--coral)]' : 'not-hover:shadow-[3px_3px_0_var(--shadow-ink)]')}
              onClick={() => { pickRange(key); }}
            >
              {label}
            </Button>
          ))}
          <InlineSelect text="机器" width="w-[240px]" className="ml-auto">
            <Dropdown
              options={trendMachineOptions(names)}
              value={session ?? ''}
              onChange={(v) => { setSession(v || null); setHover(null); loadOrSay(); }}
            />
          </InlineSelect>
        </div>

        <div
          ref={chart}
          data-part="trend-chart"
          tabIndex={0}
          aria-label={d ? trendLabel(d.range) : undefined}
          className="relative h-[300px] cursor-crosshair outline-none focus-visible:outline-3 focus-visible:outline-blue focus-visible:outline-offset-2 focus-visible:[outline-style:solid]"
          onPointerMove={(e) => {
            if (!d || !geo) { setHover(null); return; }
            setHover(nearestPoint(e.clientX - e.currentTarget.getBoundingClientRect().left, pts, geo.x));
          }}
          onPointerLeave={(e) => { if (document.activeElement !== e.currentTarget) setHover(null); }}
          onFocus={() => { if (n) setHover(n - 1); }}
          onBlur={() => { setHover(null); }}
          onKeyDown={onKeyDown}
        >
          <svg className="block" {...(geo ? { width: geo.w, height: TREND_H, viewBox: `0 0 ${geo.w} ${TREND_H}` } : {})}>{nodes}</svg>
          <div
            ref={tip}
            data-part="trend-tip"
            hidden={!point}
            className={cx(
              'trend-tip absolute top-2.5 z-5 min-w-[170px] py-2 px-2.5 pointer-events-none bg-ink text-card text-[12px] border-2 border-ink shadow-[4px_4px_0_var(--blue)]',
              ...TIP_SERIES,
            )}
          >
            {point && (
              <>
                <div data-part="trend-when" className="when mb-1.5 text-inverse-muted whitespace-nowrap">{`${new Date(point.t).toLocaleString()} · ${point.session}`}</div>
                {TREND_SERIES.filter((s) => !isHidden(s.key)).map((s) => (
                  <div key={s.key} data-part="trend-tip-row" className="tip-row flex items-center gap-2 leading-[1.7] whitespace-nowrap">
                    <span className="line flex-none w-4 h-[3px] rounded-[2px]" style={{ background: s.color }} />
                    <strong className="min-w-[48px] text-[13px] font-black">{fmtTrendValue(point[s.key])}</strong>
                    <span>{s.name}</span>
                  </div>
                ))}
              </>
            )}
          </div>
          <p data-part="trend-empty" hidden={!d || n > 0} className="muted absolute inset-0 flex items-center justify-center m-0 text-muted font-bold">
            {d ? '这个时间范围内没有监控数据' : ''}
          </p>
        </div>

        <div data-part="trend-legend" className="trend-legend flex flex-wrap items-center gap-x-4 gap-y-2 mt-2.5">
          {TREND_SERIES.map((s) => {
            const off = !!d && isHidden(s.key);
            return (
              <Button
                key={s.key}
                data-key={s.key}
                aria-pressed={d ? !off : undefined}
                className={cx(
                  'trend-key inline-flex items-center gap-2 px-2! py-[3px]! border-2! shadow-none! text-[13px]! tracking-normal! bg-card!',
                  'enabled:hover:shadow-[2px_2px_0_var(--shadow-ink)]! enabled:hover:bg-card! enabled:hover:text-ink!',
                  off && 'off opacity-45 line-through',
                )}
                onClick={() => { toggleTrendKey(s.key); }}
              >
                <span className="line flex-none w-4 h-[3px] rounded-[2px]" style={{ background: s.color }} />
                <span>{s.name}</span>
              </Button>
            );
          })}
          <span data-part="trend-note" className="trend-note muted small ml-auto text-muted font-bold text-[12px]">{d ? trendNote(d.bucket_ms) : ''}</span>
        </div>

        <Note small bare data-part="trend-meta" className="trend-meta mt-2.5 mb-0">{d ? trendMeta(d, loaded?.storage ?? null) : ''}</Note>

        <Row>
          <Button
            small
            ghost
            data-part="trend-table-btn"
            aria-expanded={table}
            onClick={() => { setTable((o) => !o); }}
          >
            {table ? '收起数据表' : '数据表'}
          </Button>
          <Button
            small
            variant="danger"
            data-part="trend-del"
            disabled={del.busy || (!!d && !session)}
            title={d && session ? `删除 ${session} 的全部监控数据` : ''}
            onClick={remove}
          >
            删除监控数据
          </Button>
        </Row>

        <div data-part="trend-table-wrap" hidden={!table} className="trend-table-wrap mt-3 max-h-[320px] overflow-auto">
          {tbl && (
            <table data-part="trend-table" className="w-full border-collapse border-3 border-ink text-[12px] tabular-nums [&_tbody_tr:nth-child(even)_td]:bg-paper">
              <thead>
                <tr>{tbl.head.map((t) => <th key={t} className="px-2 py-1.5 text-left bg-ink text-card">{t}</th>)}</tr>
              </thead>
              <tbody>
                {tbl.rows.map((cells, i) => (
                  <tr key={i}>{cells.map((c, j) => <td key={j} className="px-2 py-[5px] border-t-2 border-ink">{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </form>
    </Modal>
  );
}

/** Draws the 历史趋势 dialog while it is open (store/trend.ts); a dialog opened again starts afresh. */
export const TrendHost = memo(function TrendHost() {
  const target = useTrend((s) => s.target);
  return target ? <TrendDialog key={target.id} target={target} /> : null;
});
