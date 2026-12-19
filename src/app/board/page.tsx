import type { Metadata } from 'next';
import { Suspense } from 'react';
import BoardView, { BoardSkeleton } from '@/components/BoardView';

export const metadata: Metadata = { title: 'Board' };

export default function BoardPage() {
  return (
    <Suspense fallback={<BoardSkeleton />}>
      <BoardView />
    </Suspense>
  );
}
