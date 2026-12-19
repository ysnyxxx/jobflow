import type { Metadata } from 'next';
import { Suspense } from 'react';
import JobDetail, { JobDetailSkeleton } from '@/components/JobDetail';

export const metadata: Metadata = { title: 'Application' };

export default function JobPage() {
  return (
    <Suspense fallback={<JobDetailSkeleton />}>
      <JobDetail />
    </Suspense>
  );
}
