import type { Metadata } from 'next';
import {
  isAdminPasswordConfigured,
  isRequestAdminAuthenticated,
} from '@/lib/new-year/auth';
import { FutureSelfAdminView } from '@/components/admin/FutureSelfAdminView';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Capsule Admin | Blossoms 2026–27',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminPage() {
  const configured = isAdminPasswordConfigured();
  const authenticated = configured ? await isRequestAdminAuthenticated() : false;

  return (
    <FutureSelfAdminView
      initialConfigured={configured}
      initialAuthenticated={authenticated}
    />
  );
}
