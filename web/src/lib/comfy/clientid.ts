// The ComfyUI client id of this browser tab, ported from `clientId()` of static/runners.js (`PageRunners.clientId`). ComfyUI sends a
// prompt's progress to the client that submitted it: one base id per tab (sessionStorage `cg-page-client`). The runner
// adds the plugin id on a shared server, where all of this tab's plugins would otherwise take over the same socket.
// The legacy page's `cg-gen-client` is taken over first: prompts it left running keep reporting to this tab.

/** The part of `Storage` the id needs. */
export interface ClientStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** A new id: `cg`, the time and eight random characters. */
export const newClientId = (now: number, random: number): string => `cg${now.toString(36)}${random.toString(36).slice(2, 10)}`;

/** The id in `storage` (or a new one, stored there); a storage that throws is no storage. */
export function readClientId(storage: ClientStorage | null, now: number, random: number): string {
  let id: string | null = null;
  try {
    id = storage ? storage.getItem('cg-page-client') || storage.getItem('cg-gen-client') : null;
  } catch {
    /* no storage */
  }
  if (!id) id = newClientId(now, random);
  try {
    if (storage) storage.setItem('cg-page-client', id);
  } catch {
    /* for this visit only */
  }
  return id;
}

let client: string | null = null;

/** The id of this tab, the same for every runner of this script (the old `clientId()`). */
export function clientId(): string {
  if (client) return client;
  let storage: ClientStorage | null;
  try {
    storage = sessionStorage;
  } catch {
    storage = null;
  }
  client = readClientId(storage, Date.now(), Math.random());
  return client;
}
