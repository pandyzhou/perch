// The one setting of the build box the page makes: the frame and the prelude are asked for at their versioned addresses (the old
// pagegen.js did it when it loaded), which the browser keeps for good. The plugin file editor and, later, the chat page call it before
// they use the build box.
import { getBuildBox, type BuildBox } from './buildbox';

/** The addresses of the frame page and the prelude for a version of the page's assets ('' or a placeholder: without the version). */
export function buildBoxUrls(version: string): { frameUrl: string; preludeUrl: string } {
  // "__ASSET_VERSION__" is what the page holds until the server fills it in: not a version to keep a file under
  const v = version && !version.startsWith('__') ? `?v=${encodeURIComponent(version)}` : '';
  return { frameUrl: `/buildbox.html${v}`, preludeUrl: `/buildbox-prelude.js${v}` };
}

/** The version of the page's assets this tab runs (`data-version` of the page; filled in by the server). */
const pageVersion = (): string => (typeof document === 'undefined' ? '' : document.documentElement.dataset['version'] ?? '');

/** Point the page's build box at the versioned addresses and give it back. Safe to call again and again (it only sets two addresses). */
export function setupBuildBox(): BuildBox {
  const box = getBuildBox();
  const u = buildBoxUrls(pageVersion());
  box.config.frameUrl = u.frameUrl;
  box.config.preludeUrl = u.preludeUrl;
  return box;
}
