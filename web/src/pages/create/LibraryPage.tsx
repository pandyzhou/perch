import { Placeholder } from '../Placeholder';

/**
 * The 创作 › 素材库 page: every plugin's generated files and the uploads, and the enlarged view of a picture.
 *
 * NOT PART OF THE MIGRATION BATCH: the old code (static/library.js) stays as it is and is dealt with apart from
 * the pages of the other tabs. This is a placeholder that holds the route and nothing else; do not move any of
 * that logic here.
 */
export function LibraryPage() {
  return (
    <div id="create-pane-library" data-part="pane">
      <Placeholder title="素材库">
        <p className="muted text-muted text-[12px] font-bold my-[1em]">素材库由旧版前端提供，不在这次迁移里。</p>
      </Placeholder>
    </div>
  );
}
