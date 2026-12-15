import { useStore } from 'zustand';
import { fileOutput, stageStateOf } from '../../../../lib/page';
import type { FileKind, SideState } from '../../../../lib/page';
import type { GenController } from '../controller';

/**
 * What every part of the column reads: the file kind of the page, and the state of the stage (the waiting files, the runner's jobs and the pick).
 * `sideRev` is every old `drawSide()` and `jobChanged`: the parts draw again from the page's `jobs()` and `waitingItems()`.
 */
export function useSide(ctl: GenController): { kind: FileKind; st: SideState; rev: number; preview: { url: string; job: string | null } | null } {
  const rev = useStore(ctl.store, (s) => s.sideRev);
  const sel = useStore(ctl.store, (s) => s.sel);
  const preview = useStore(ctl.store, (s) => s.preview);
  const outputs = useStore(ctl.store, (s) => s.spec.outputs);
  const page = ctl.page;
  return { kind: fileOutput(outputs).type, st: stageStateOf(page.waitingItems(), page.jobs(), sel), rev, preview };
}
