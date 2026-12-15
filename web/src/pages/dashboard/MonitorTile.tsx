import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SparkSeries, TileDef } from '../../lib/monitor';
import { tileBar } from '../../lib/monitor';
import {
  clampIndex, drawable, indexAt, lastDrawable, SPARK_H, SPARK_PAD, sparkRuns, sparkWidth, sparkX, sparkY, stepIndex, tipLeft,
} from '../../lib/spark';
import { Meter } from '../../ui';

/**
 * A tile's chart (the old `drawSpark`): a 2 px line in the grey of the de-emphasis, the latest point in the accent; the pointer or the arrow keys
 * pick a time: a crosshair and a tooltip. Drawn at the box's pixel width, so it is drawn anew when the box changes size.
 */
function Spark({ series, label, value }: { series: SparkSeries; label: string; value: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [boxW, setBoxW] = useState(0);
  const [pick, setPick] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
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

  const { values, times, max, fmt } = series;
  const n = values.length;
  const w = sparkWidth(boxW);
  const h = SPARK_H;
  const hi = clampIndex(pick, n);
  const shown = hi != null && hi >= 0 && hi < n ? hi : null;
  const last = lastDrawable(values);
  const dot = (i: number) => (
    <circle cx={sparkX(i, n, w)} cy={sparkY(values[i] as number, max, h)} r={4} style={{ fill: 'var(--spark-dot)', stroke: 'var(--chart-ring)' }} strokeWidth={2} />
  );
  const picked = shown == null ? undefined : values[shown];
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setPick(stepIndex(hi, n, e.key));
  };

  return (
    <div
      ref={box}
      data-part="spark"
      tabIndex={0}
      aria-label={`${label}最近 30 分钟趋势，当前 ${value}，用左右方向键查看各时间点`}
      className="relative h-[44px] cursor-crosshair outline-none focus-visible:outline-3 focus-visible:outline-blue focus-visible:outline-offset-2 focus-visible:[outline-style:solid]"
      onPointerMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setPick(indexAt(e.clientX, r.left, r.width, n));
      }}
      onPointerLeave={(e) => { if (document.activeElement !== e.currentTarget) setPick(null); }}
      onFocus={() => { setPick(n - 1); }}
      onBlur={() => { setPick(null); }}
      onKeyDown={onKeyDown}
    >
      <svg className="block overflow-visible" width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
        {/* the recessive baseline */}
        <line x1={SPARK_PAD} x2={w - SPARK_PAD} y1={h - SPARK_PAD} y2={h - SPARK_PAD} style={{ stroke: 'var(--spark-base)' }} strokeWidth={1} />
        {/* the line, broken where a sample has no value */}
        {sparkRuns(values, max, w, h).map((points, i) => (
          <polyline key={i} points={points} fill="none" style={{ stroke: 'var(--spark-line)' }} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        ))}
        {shown != null && <line x1={sparkX(shown, n, w)} x2={sparkX(shown, n, w)} y1={1} y2={h - 1} style={{ stroke: 'var(--spark-cross)' }} strokeWidth={1} />}
        {shown != null ? (drawable(picked) ? dot(shown) : null) : last >= 0 ? dot(last) : null}
      </svg>
      <div
        data-part="spark-tip"
        hidden={shown == null}
        style={shown == null ? undefined : { left: `${tipLeft(sparkX(shown, n, w), w)}px` }}
        className="absolute bottom-[calc(100%+4px)] z-5 -translate-x-1/2 px-2 py-[3px] whitespace-nowrap pointer-events-none bg-ink text-card text-[12px]"
      >
        {shown != null && (
          <>
            <strong className="mr-1.5 font-black">{drawable(picked) ? fmt(picked) : '无数据'}</strong>
            <span>{new Date(times[shown] ?? 0).toLocaleTimeString()}</span>
          </>
        )}
      </div>
    </div>
  );
}

/** One metric of the latest sample: its name, its figure, a bar when there is a share to show, the chart of the last 30 minutes, a line of detail. */
export function MonitorTile({ d }: { d: TileDef }) {
  const bar = tileBar(d.label, d.ratio);
  return (
    <div
      data-part="mon-tile"
      data-key={d.key}
      // the dot of the chart is ringed in the ground it sits on: the tile's, in the dark theme
      className="flex flex-col gap-1.5 min-w-0 pt-3 px-3.5 pb-2.5 bg-paper border-3 border-ink shadow-[4px_4px_0_var(--shadow-ink)] [[data-theme=dark]_&]:[--chart-ring:var(--paper)]"
    >
      <span data-part="mon-k" className="text-[12px] tracking-[.06em] text-muted">{d.label}</span>
      <span data-part="mon-v" className="text-[26px] font-black leading-[1.1]">{d.value}</span>
      {bar && (
        <div data-part="mon-meter-row" className="flex items-center gap-2">
          <Meter
            role="meter"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(bar.pct)}
            aria-label={bar.aria}
            width={`${bar.pct}%`}
            level={bar.level}
            className="flex-1"
          />
          <span data-part="meter-note" className="px-[5px] text-[11px] leading-4 border-2 border-ink bg-card whitespace-nowrap">{bar.note}</span>
        </div>
      )}
      {d.spark && <Spark series={d.spark} label={d.label} value={d.value} />}
      {d.sub && <span data-part="mon-sub" title={d.sub} className="text-[12px] text-muted overflow-hidden text-ellipsis whitespace-nowrap">{d.sub}</span>}
    </div>
  );
}
