// The meta dialog's open state (改名 / 参考文本 of a sound): the page draws it (MetaDialog.tsx) whatever happens to the card.
import { create } from 'zustand';
import type { LibItem, MetaField } from '../../../lib/library';

export interface MetaTarget {
  /** The item as it was when the dialog opened. */
  item: LibItem;
  field: MetaField;
}

export const useMetaDialog = create<{ target: MetaTarget | null }>()(() => ({ target: null }));

export function openMetaDialog(item: LibItem, field: MetaField): void {
  useMetaDialog.setState({ target: { item, field } });
}

export function closeMetaDialog(): void {
  useMetaDialog.setState({ target: null });
}
