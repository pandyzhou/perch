import { useEffect, useState, type FormEvent } from 'react';
import gpuUrl from './assets/logo/perch-gpu.svg';
import gpuDarkUrl from './assets/logo/perch-gpu-dark.svg';
import { cx } from './lib/cx';
import { ApiPageTab, ConfigTab, CredentialsTab, DashboardTab, McpTab, SettingsTab, TerminalTab } from './pages';
import { CreatePage } from './pages/create/CreatePage';
import { LightboxHost } from './pages/create/lightbox/LightboxHost';
import { GrabNotices } from './pages/create/plugins/GrabNotices';
import { PluginDialogHost } from './pages/create/plugins/PluginDialogHost';
import { TabSection } from './pages/TabSection';
import { useRoute } from './router';
import { usePanel } from './store/panel';
import { boot, login } from './store/session';
import { BgShapes, Button, DialogHost, Field, Input, Tabs, ThemeToggle, Toast, Topbar, Zigzag, cardClass } from './ui';

/** The login form: user name, password, the panel's own message when it refuses. */
function LoginView() {
  const [error, setError] = useState('');
  const onSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    setError('');
    try {
      await login(String(fd.get('username') ?? ''), String(fd.get('password') ?? ''));
      form.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };
  return (
    <>
      <ThemeToggle className="absolute top-[18px] right-[18px]" />
      <form
        id="login-form"
        data-part="login-card"
        onSubmit={(e) => { void onSubmit(e); }}
        className={cx(cardClass, 'login-card w-full max-w-[400px] px-8 py-9')}
      >
        <div className="flex items-end gap-4 mb-7">
          <img src={gpuUrl} width={104} height={104} alt="" aria-hidden="true" draggable={false} className="logo-light w-[104px] h-[104px] shrink-0 max-[640px]:w-[84px] max-[640px]:h-[84px]" />
          <img src={gpuDarkUrl} width={104} height={104} alt="" aria-hidden="true" draggable={false} className="logo-dark w-[104px] h-[104px] shrink-0 max-[640px]:w-[84px] max-[640px]:h-[84px]" />
          <h1 className="inline-block m-0 px-2.5 py-1 text-[44px] font-black leading-none tracking-[-0.02em] bg-honey text-on-accent border-4 border-ink -rotate-2 max-[640px]:text-[34px]">
            Perch
          </h1>
        </div>
        <Field label="用户名"><Input name="username" autoComplete="username" required /></Field>
        <Field label="密码"><Input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button type="submit" variant="primary" className="w-full mt-2">登录</Button>
        <p id="login-error" className="error-text text-error-text break-words my-[1em]">{error}</p>
      </form>
    </>
  );
}

/** The panel behind the login: top bar, zigzag, the tabs and the eight sections. */
function Shell() {
  const route = useRoute();
  const on = route.tab;
  return (
    <>
      <Topbar />
      <Zigzag />
      <Tabs />
      <main data-part="main" className="max-w-[1200px] mx-auto px-6 pt-7 pb-[72px] max-[640px]:px-3.5">
        <TabSection id="dashboard" active={on === 'dashboard'}><DashboardTab /></TabSection>
        <TabSection id="create" active={on === 'create'}><CreatePage active={on === 'create'} /></TabSection>
        <TabSection id="terminal" active={on === 'terminal'}><TerminalTab /></TabSection>
        <TabSection id="config" active={on === 'config'}><ConfigTab /></TabSection>
        <TabSection id="credentials" active={on === 'credentials'}><CredentialsTab /></TabSection>
        <TabSection id="mcp" active={on === 'mcp'}><McpTab /></TabSection>
        <TabSection id="api" active={on === 'api'}><ApiPageTab /></TabSection>
        <TabSection id="settings" active={on === 'settings'}><SettingsTab /></TabSection>
      </main>
    </>
  );
}

/**
 * The page: the login form or the panel, by whether there is a login (GET /api/me at the start). Both
 * elements are always there and the other one is `hidden`, as in the old index.html.
 */
export function App() {
  const auth = usePanel((s) => s.auth);
  useEffect(() => { void boot(); }, []);
  return (
    <>
      <BgShapes />
      <div id="login-view" className={cx('login-wrap relative min-h-screen flex items-center justify-center p-6', auth !== 'login' && 'hidden')}>
        {auth === 'login' && <LoginView />}
      </div>
      <div id="app-view" className={cx(auth !== 'app' && 'hidden')}>
        {auth === 'app' && <Shell />}
      </div>
      <DialogHost />
      {auth === 'app' && <LightboxHost />}
      <PluginDialogHost />
      {auth === 'app' && <GrabNotices />}
      <Toast />
    </>
  );
}
