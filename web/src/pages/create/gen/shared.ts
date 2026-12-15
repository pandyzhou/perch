// What the registry (registry.ts) and the controllers (controller.ts) both read, in a module of its own so that neither imports the other:
// where the 创作 tab is (the old `VIS` of static/pagegen.js) and the controllers by plugin id (the old `PAGES`).
import type { GenController } from './controller';

/** The 创作 tab is on screen (`visible`), and the sub-page it shows (`create/<plugin id>`, `library`, `plugins`; null before it is known). */
export const VIS: { visible: boolean; sub: string | null } = { visible: false, sub: null };

/** The controller of every enabled plugin with a generated page, by plugin id (the old `PAGES`). */
export const controllers = new Map<string, GenController>();
