import { useEffect, useState } from 'react';
import { cx } from '../../lib/cx';
import { pageSpecOk } from '../../lib/page';
import { deployDot } from '../../lib/plugins';
import { CREATE_SUB_KEY, replaceHash, resolveCreateSub, sortPlugins, useRoute } from '../../router';
import { navigate } from '../../router';
import { usePanel } from '../../store/panel';
import { LibraryPage } from './library/LibraryPage';
import { LibraryPickerHost } from './library/LibraryPicker';
import { isChatPlugin } from './chat/controller';
import { PluginPage } from './gen/PluginPage';
import { genOnSub, genOnTab, startGenPages } from './gen/registry';
import { PluginsPage } from './PluginsPage';

function storedSub(): string | null {
  try { return sessionStorage.getItem(CREATE_SUB_KEY); } catch { return null; }
}

/**
 * The 创作 tab: a sub-page per enabled plugin, then 素材库 and 插件. The sub-page comes from the address
 * (#create/<plugin id>, #library, #plugins), else the one shown last in this browser tab, else the first.
 * The pages: 插件 (pages/create/plugins), the chat page of a chat plugin (pages/create/chat), the other plugin pages (./gen/PluginPage.tsx) and
 * the 素材库 (./library/LibraryPage.tsx). A chat page stays mounted once it was shown, hidden when another sub-page is on (the old
 * page hid its elements the same way): the text in its box, its scroll and a title being typed stay.
 */
export function CreatePage({ active }: { active: boolean }) {
  const route = useRoute();
  const plugins = usePanel((s) => s.plugins);
  const failed = usePanel((s) => s.pluginsError !== null);
  const machines = usePanel((s) => s.machines);
  const list = plugins?.plugins ?? null;
  const wish = route.tab === 'create' ? route.sub : null;
  const sub = resolveCreateSub(wish, storedSub(), list, failed);

  useEffect(() => {
    if (!sub) return;
    usePanel.setState({ createSub: sub });
    try { sessionStorage.setItem(CREATE_SUB_KEY, sub); } catch { /* for this visit only */ }
    // an address from before plugins, or of a page that is gone, becomes the page's own
    if (active) replaceHash({ tab: 'create', sub });
  }, [sub, active]);

  const entries: Array<[string, string, string]> = sortPlugins((list ?? []).filter((p) => p.enabled))
    .map((p): [string, string, string] => [`create/${p.id}`, p.name || p.id, `create-sub-p-${p.id}`])
    .concat([['library', '素材库', 'create-sub-library'], ['plugins', '插件', 'create-sub-plugins']]);

  const go = (to: string): void => navigate({ tab: 'create', sub: to });
  const onKey = (e: React.KeyboardEvent, i: number): void => {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = entries[(i + d + entries.length) % entries.length];
    if (!next) return;
    go(next[0]);
    document.getElementById(next[2])?.focus();
  };

  const all = (machines ?? []).flatMap((m) => m.instances);
  const dotOf = (to: string): ReturnType<typeof deployDot> =>
    to === 'plugins' ? deployDot(all) : to.startsWith('create/') ? deployDot(all.filter((i) => i.plugin === to.slice(7))) : { kind: '', title: '' };

  const pluginId = sub?.startsWith('create/') ? sub.slice(7) : null;
  const plugin = pluginId ? list?.find((p) => p.id === pluginId) : undefined;
  // the chat pages and the generated pages shown so far stay mounted
  const [kept, setKept] = useState<string[]>([]);
  const here = pluginId && (isChatPlugin(plugin) || pageSpecOk(plugin)) ? pluginId : null;
  useEffect(() => {
    if (here) setKept((k) => (k.includes(here) ? k : [...k, here]));
  }, [here]);
  const pages = Array.from(new Set([...kept, ...(pluginId ? [pluginId] : [])]));
  // the generated pages (gen/registry.ts): a controller per plugin from the moment the plugins are known, told where the tab and the sub-page are
  useEffect(() => startGenPages(), []);
  useEffect(() => { genOnTab(active); }, [active]);
  useEffect(() => { genOnSub(sub); }, [sub]);

  return (
    <>
      <div id="create-sub" role="tablist" aria-label="创作页面" data-part="create-sub" className="gen-sub flex flex-wrap gap-2.5 mb-5">
        {entries.map(([to, label, id], i) => {
          const on = to === sub;
          const dot = dotOf(to);
          return (
            <button
              key={to}
              id={id}
              type="button"
              role="tab"
              data-sub={to}
              aria-selected={on}
              title={dot.title || undefined}
              tabIndex={on ? 0 : -1}
              onClick={() => go(to)}
              onKeyDown={(e) => onKey(e, i)}
              className={cx(
                'group/sub inline-flex items-center gap-2 px-3.5 py-1 text-[13px] font-bold leading-[1.2] tracking-normal border-3 border-ink rounded-none cursor-pointer',
                'transition-[background-color,color,box-shadow] duration-150',
                on
                  ? 'active bg-honey text-on-accent shadow-[4px_4px_0_var(--coral)]'
                  : 'bg-card text-ink shadow-[3px_3px_0_var(--shadow-ink)] hover:bg-honey hover:text-on-accent',
              )}
            >
              {label}
              {/* the dot of the deployments: a plugin's own, the 插件 button's for all of them */}
              <i
                hidden={!dot.kind}
                data-part="dot"
                data-dot={dot.kind || undefined}
                className={cx(
                  'dot w-2.5 h-2.5 rounded-full border-2 group-hover/sub:border-on-accent',
                  on ? 'border-on-accent' : 'border-ink',
                  dot.kind === 'on' ? 'on bg-mint' : dot.kind === 'busy' ? 'busy bg-blue animate-mem-pulse' : dot.kind === 'err' ? 'err bg-coral' : 'bg-dot-idle',
                )}
              />
            </button>
          );
        })}
      </div>
      {!sub && <p id="create-wait" className="muted text-muted font-bold my-[1em]">加载中…</p>}
      <div id="create-pane-page" data-part="pane" data-plugin={pluginId ?? undefined} hidden={!pluginId}>
        {pages.map((id) => {
          const p = list?.find((x) => x.id === id);
          return <PluginPage key={id} pluginId={id} name={p?.name || id} plugin={p} shown={id === pluginId} active={active} />;
        })}
      </div>
      <LibraryPickerHost />
      {sub === 'library' && <LibraryPage />}
      {sub === 'plugins' && (
        <div id="create-pane-plugins" data-part="pane">
          <PluginsPage />
        </div>
      )}
    </>
  );
}
