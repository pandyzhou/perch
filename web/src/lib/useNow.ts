import { useEffect, useState } from 'react';

/** The time in milliseconds, renewed every `ms` (a countdown that moves; the old page ticked once a second). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); }, ms);
    return () => { clearInterval(t); };
  }, [ms]);
  return now;
}
