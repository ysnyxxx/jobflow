import type { Metadata } from 'next';
import SyncCenter from '@/components/SyncCenter';

export const metadata: Metadata = { title: 'Sync Center' };

export default function SyncPage() {
  return <SyncCenter />;
}
