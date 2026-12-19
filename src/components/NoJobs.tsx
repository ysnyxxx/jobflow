'use client';

import { Inbox, Plus, Sparkles } from 'lucide-react';
import { EmptyState, btnPrimary, btnSecondary } from './ui';
import { useJobs } from './Providers';

export default function NoJobs({ onAdd }: { onAdd: () => void }) {
  const { loadSampleData } = useJobs();
  return (
    <EmptyState icon={<Inbox className="h-5 w-5" aria-hidden />} title="No applications yet">
      <p>Add your first role, import a CSV, or load sample data to explore JobFlow.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <button type="button" className={btnPrimary} onClick={onAdd}>
          <Plus className="h-4 w-4" aria-hidden /> Add job
        </button>
        <button type="button" className={btnSecondary} onClick={() => void loadSampleData()}>
          <Sparkles className="h-4 w-4" aria-hidden /> Load sample data
        </button>
      </div>
    </EmptyState>
  );
}
