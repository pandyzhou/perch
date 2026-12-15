import type { PluginProblem } from '../api/types';
import { plugProblemText } from '../lib/plugins';
import { cx } from '../lib/cx';

/** The problems the panel found in a plugin's files, one line each (the old `ul.pl-problems`): red on a pale red ground. */
export function ProblemList({ problems, className }: { problems: readonly PluginProblem[]; className?: string }) {
  return (
    <ul
      data-part="problems"
      className={cx(
        'pl-problems list-disc mt-2.5 mb-0 py-2 pr-3 pl-[30px] text-[13px] leading-normal [word-break:break-word]',
        'text-error-text bg-tint-red border-2 border-coral',
        className,
      )}
    >
      {problems.map((pr, i) => <li key={i}>{plugProblemText(pr)}</li>)}
    </ul>
  );
}
