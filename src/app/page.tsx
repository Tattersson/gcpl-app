import { redirect } from 'next/navigation';
import { isSetupComplete } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  // Fresh instance: run first-time setup. Otherwise the dashboard is public.
  const complete = await isSetupComplete();
  if (!complete) {
    console.info('[home] Setup incomplete -> redirecting to /setup');
    redirect('/setup');
  }
  redirect('/dashboard');
}
