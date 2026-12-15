import { Fragment } from 'react';
import { Note, Snip, Sub } from '../../ui';
import { howto } from './format';

const COPY = 'flex-none whitespace-nowrap min-w-[64px]';

/**
 * 「怎么用」, folded: the three formats, an example for curl, Python, Claude Code and Codex, and what to fill in.
 * The `<details>` is the page's: it keeps open or shut while the data under it is drawn again. Empty until the
 * address is known (as before).
 */
export function Howto({ url }: { url: string | null }) {
  const h = url ? howto(url) : null;
  return (
    <details id="api-howto" data-part="api-howto" className="api-howto group/howto">
      {h && (
        <>
          <summary
            className={[
              'flex items-center gap-2.5 cursor-pointer list-none text-[18px] font-black tracking-[.04em] [&::-webkit-details-marker]:hidden',
              "before:content-[''] before:box-content before:flex-none before:border-y-[6px] before:border-y-transparent before:border-l-[9px] before:border-l-ink",
              'before:transition-transform before:duration-150 group-open/howto:before:rotate-90',
            ].join(' ')}
          >
            怎么用（curl、Python、Claude Code、Codex）
          </summary>
          <Note>{h.intro}</Note>
          {h.snippets.map((s) => (
            <Fragment key={s.title}>
              <Sub>{s.title}</Sub>
              <Snip text={s.text} wrap={false} tightOnPhone copyClass={COPY} />
            </Fragment>
          ))}
          {h.notes.map((n) => <Note key={n}>{n}</Note>)}
        </>
      )}
    </details>
  );
}
