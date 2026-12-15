import { usePanel } from '../../store/panel';
import { Grid } from '../../ui';
import { AccountsCard } from './AccountsCard';
import { AdcCard } from './AdcCard';
import { ModeCard } from './ModeCard';
import { OauthCard } from './OauthCard';
import { useCredentialsView } from './useCredentialsView';

/**
 * The 账号 tab: the accounts (pick, add, rename, delete) and, for the one picked, its way of logging in: OAuth
 * in the page, or an ADC file. Nothing is polled: the login is asked for when an account is picked (and at the
 * start), the list follows the `accounts` event, the dots follow `status`.
 */
export function CredentialsPage() {
  const current = usePanel((s) => s.current);
  const view = useCredentialsView(current);
  return (
    <>
      <AccountsCard />
      <ModeCard view={view} />
      <Grid>
        <OauthCard view={view} />
        <AdcCard view={view} />
      </Grid>
    </>
  );
}
