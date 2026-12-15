import { usePluginDialogs } from '../../../store/pluginDialogs';
import { DeployDialog } from './DeployDialog';
import { EditorDialog } from './EditorDialog';
import { LogDialog } from './LogDialog';
import { RedeployDialog } from './RedeployDialog';
import { SettingsDialog } from './SettingsDialog';

/** Draws the open deploy, redeploy, log, settings and editor dialogs (store/pluginDialogs.ts). Mounted once, in App, so a notice after a grab can open one on any tab. */
export function PluginDialogHost() {
  const list = usePluginDialogs((s) => s.list);
  return (
    <>
      {list.map((d) => (d.kind === 'deploy' ? <DeployDialog key={d.id} d={d} />
        : d.kind === 'redeploy' ? <RedeployDialog key={d.id} d={d} />
          : d.kind === 'settings' ? <SettingsDialog key={d.id} d={d} />
            : d.kind === 'editor' ? <EditorDialog key={d.id} d={d} /> : <LogDialog key={d.id} d={d} />))}
    </>
  );
}
