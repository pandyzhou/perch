import { ExpandCard } from './ExpandCard';
import { ResultsCard } from './ResultsCard';

/** The 设置 tab: panel-wide settings (the old `#tab-settings` of static/app.js). */
export function SettingsPage() {
  return (
    <>
      <ResultsCard />
      <ExpandCard />
    </>
  );
}
