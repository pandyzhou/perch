import type { ReactNode } from 'react';
import { Card, CardTitle } from '../ui';

/** What a page that has not moved over yet shows: a card with its name. Each page replaces it when it moves. */
export function Placeholder({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      <p className="muted text-muted font-bold my-[1em]">这一页还没有迁移</p>
      {children}
    </Card>
  );
}
