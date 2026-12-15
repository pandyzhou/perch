// Which dropdown lists and popovers are open (static/app.js: closeAllSelects, closeSpecPops). Opening a dropdown closes
// the other dropdowns; opening a popover closes the other popovers and every dropdown. (A press outside closes by itself:
// each one listens for it.) A layer that closes by itself has to `release`.
type Close = () => void;

const selects = new Set<Close>();
const pops = new Set<Close>();

function closeAll(set: Set<Close>, except?: Close): void {
  for (const c of [...set]) if (c !== except) c();
}

/** A dropdown list opened: the other lists close. Returns what to call when it closes. */
export function openSelect(close: Close): () => void {
  closeAll(selects, close);
  selects.add(close);
  return () => { selects.delete(close); };
}

/** A popover opened: the other popovers and all dropdown lists close. Returns what to call when it closes. */
export function openPop(close: Close): () => void {
  closeAll(pops, close);
  closeAll(selects);
  pops.add(close);
  return () => { pops.delete(close); };
}
