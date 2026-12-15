import { cx } from '../../../../lib/cx';
import { stripView } from '../../../../lib/page';
import type { GenController } from '../controller';
import { useSide } from './useSide';

/**
 * Under the stage (static/components.js: strip): the waiting files to switch between, and the tile of the running job. The tiles are
 * toggle buttons (`aria-pressed`); the one the stage shows is pressed. Their look is in app.css ("The plugin page's side column").
 */
export function Strip({ ctl }: { ctl: GenController }) {
  const { kind, st } = useSide(ctl);
  const page = ctl.page;
  const v = stripView(kind, st);
  const sound = kind === 'audio';
  return (
    <div
      data-part="strip"
      data-audio={sound ? 'true' : undefined}
      aria-label={v.ariaLabel}
      hidden={!v.show}
      className={cx('gen-strip flex gap-3 mt-[18px] pt-1 pr-2 pb-2 pl-1 overflow-x-auto', sound && 'audio')}
    >
      {v.live && (
        <button
          type="button"
          data-part="strip-item"
          data-live="true"
          data-on={v.live.pressed ? 'true' : undefined}
          title={v.live.title}
          aria-pressed={v.live.pressed}
          onClick={() => { page.select(null); }}
        >
          <span>{v.live.label}</span>
          <small>{v.live.pct}</small>
        </button>
      )}
      {v.tiles.map((t) => (
        <button
          key={t.path}
          type="button"
          data-part="strip-item"
          data-path={t.path}
          data-on={t.on ? 'true' : undefined}
          title={t.title}
          aria-pressed={t.on}
          onClick={() => { page.select(t.path); }}
        >
          {sound ? (
            <>
              <span data-part="strip-glyph" aria-hidden="true" className={cx('gen-strip-glyph text-[18px] leading-none')}>▶</span>
              <small>{t.title}</small>
            </>
          ) : (
            <img src={t.thumb} alt={t.alt} className="block w-full h-full object-cover" />
          )}
        </button>
      ))}
    </div>
  );
}
