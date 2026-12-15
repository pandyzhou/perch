// The 设置 tab's 「自动放入素材库」 (the old `autoKeepResults()` of static/app.js): files go straight to gen/, no verdict. No
// settings loaded: on. Shared by the http and the comfyui runner (it was local to the http runner's port at first).
import { usePanel } from '../../store/panel';

export const autoKeep = (): boolean => {
  const s = usePanel.getState().settings;
  return !s || s.auto_keep !== false;
};
