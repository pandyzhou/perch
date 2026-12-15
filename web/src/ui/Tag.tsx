import type { ComponentProps } from 'react';
import { cx } from '../lib/cx';

/** What a plugin of a kind is tagged with: the colour of its tag. */
const KIND_TONE: Readonly<Record<string, string>> = {
  image: 'bg-coral text-on-strong',
  chat: 'bg-blue text-on-accent',
  speech: 'bg-mint text-on-accent',
};

/** A small word in a frame (the old `.gen-tag`): 11 px, white, a 2 px stroke. `tone` fills it with an accent colour. */
export function Tag({ tone, className, ...rest }: { tone?: 'coral' | 'blue' | 'mint' } & ComponentProps<'span'>) {
  return (
    <span
      data-part="tag"
      className={cx(
        'gen-tag inline-block flex-none px-1.5 text-[11px] leading-[17px] tracking-[0] border-2 border-ink whitespace-nowrap',
        tone === 'coral' ? 'bg-coral text-on-strong' : tone === 'blue' ? 'bg-blue text-on-accent' : tone === 'mint' ? 'bg-mint text-on-accent' : 'bg-card text-ink',
        className,
      )}
      {...rest}
    />
  );
}

/** The tag of a plugin's kind (生图 coral, 对话 blue, 语音 mint, anything else white): `children` is its word. */
export function KindTag({ kind, className, children }: { kind: string; className?: string; children: string }) {
  return (
    <span
      data-part="kind-tag"
      data-kind={kind}
      className={cx(
        'gen-tag pl-kind inline-block flex-none px-1.5 text-[11px] leading-[17px] tracking-[0] border-2 border-ink whitespace-nowrap',
        KIND_TONE[kind] ?? 'bg-card text-ink',
        className,
      )}
    >
      {children}
    </span>
  );
}

/** The small frame after a machine's name or a plugin's (the old `.held-acc`): an account's name, 内置. Empty, it takes no room. */
export function Chip({ className, ...rest }: ComponentProps<'span'>) {
  return (
    <span
      data-part="chip"
      className={cx('held-acc self-center px-1.5 text-[11px] leading-4 border-2 border-ink bg-card text-ink empty:hidden', className)}
      {...rest}
    />
  );
}
