/** The shapes behind the page: a honey circle, a pink triangle, a blue band, a mint ring, a hatched square. */
export function BgShapes() {
  return (
    <div className="bg-shapes fixed inset-0 -z-1 pointer-events-none overflow-hidden" aria-hidden="true" data-part="bg-shapes">
      <i className="s1 absolute block w-[120px] h-[120px] rounded-full bg-honey border-4 border-ink -left-10 top-[30%]" />
      <i className="s2 absolute block w-0 h-0 border-x-[60px] border-x-transparent border-b-[104px] border-b-pink right-[4%] top-[14%] rotate-[18deg] drop-shadow-[4px_4px_0_var(--shadow-ink)]" />
      <i className="s3 cg-bg-band absolute block w-[180px] h-[26px] -right-[30px] bottom-[18%] -rotate-12" />
      <i className="s4 absolute block w-[70px] h-[70px] rounded-full border-[10px] border-mint left-[6%] bottom-[8%]" />
      <i className="s5 cg-bg-hatch absolute block w-[90px] h-[90px] left-[46%] -bottom-[30px] rotate-[14deg] border-4 border-ink" />
    </div>
  );
}
