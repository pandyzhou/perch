// The one menu of the chat page that is open at a time (static/chat.js: openMenu / closeMenu): a list row's ⋯ or the header's ⋯.
// What is open is a small store; <ChatMenu/> (Menu.tsx) draws it next to its button.
import { create } from 'zustand';

export interface MenuItem {
  label: string;
  /** The `data-act` of the entry. */
  act?: string;
  danger?: boolean | undefined;
  /** false leaves the entry out. */
  show?: boolean;
  run: () => void;
}

export interface MenuSpec {
  /** The plugin whose page opened it (a page draws only its own). */
  owner: string;
  anchor: HTMLElement;
  items: MenuItem[];
}

export const useChatMenu = create<{ menu: MenuSpec | null }>()(() => ({ menu: null }));

export function closeMenu(): void {
  if (useChatMenu.getState().menu) useChatMenu.setState({ menu: null });
}

/** Open the menu of `anchor`; pressing the button of the menu that is open closes it. */
export function openMenu(owner: string, anchor: HTMLElement, items: MenuItem[]): void {
  const cur = useChatMenu.getState().menu;
  if (cur && cur.anchor === anchor) {
    closeMenu();
    return;
  }
  useChatMenu.setState({ menu: { owner, anchor, items: items.filter((it) => it.show !== false) } });
}
