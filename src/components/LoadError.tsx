'use client';

import { AlertTriangle, RotateCw } from 'lucide-react';
import { btnSecondary } from './ui';
import { useJobs } from './Providers';

export default function LoadError() {
  const { loadError, reload } = useJobs();
  if (!loadError) return null;
  return (
    <div role="alert" className="mb-4 flex flex-col gap-3 rounded-lg border border-line bg-danger-soft p-4 text-sm text-danger sm:flex-row sm:items-center">
      <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden />
      <p className="flex-1">Could not load your applications: {loadError}</p>
      <button type="button" className={btnSecondary} onClick={() => void reload()}>
        <RotateCw className="h-4 w-4" aria-hidden /> Retry
      </button>
    </div>
  );
}
