import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { getServerSession } from 'next-auth';
import { authOptions } from '@/lib/auth';
import { getLeagueIdBySlug } from '@/lib/league-utils';
import { getLeagueRole, canAccessAdmin, LeagueRole } from '@/lib/league-auth';
import { getMcpLeague, isLeagueOwner } from '@/lib/mcp/config';
import AdminSidebar from '@/components/admin/AdminSidebar';

// Routes that should render fullscreen (no sidebar)
const FULLSCREEN_ROUTES = ['/admin/tournament-entry'];

interface AdminLayoutProps {
  children: React.ReactNode;
  params: Promise<{ leagueSlug: string }>;
}

export default async function AdminLayout({ children, params }: AdminLayoutProps) {
  const { leagueSlug } = await params;
  const session = await getServerSession(authOptions);

  if (!session?.user?.uid) {
    redirect(`/l/${leagueSlug}`);
  }

  const leagueId = await getLeagueIdBySlug(leagueSlug);
  if (!leagueId) {
    redirect('/');
  }

  const role = await getLeagueRole(session.user.uid, leagueId);
  if (!canAccessAdmin(role)) {
    redirect(`/l/${leagueSlug}`);
  }

  // Check if this is a fullscreen route
  const headersList = await headers();
  const pathname = headersList.get('x-pathname') || headersList.get('x-invoke-path') || '';
  const isFullscreen = FULLSCREEN_ROUTES.some(route => pathname.includes(route));

  // Fullscreen routes render without sidebar wrapper
  if (isFullscreen) {
    return <>{children}</>;
  }

  // Owners can connect Claude or ChatGPT, where the feature is switched on
  const showAssistant =
    (await getMcpLeague({ slug: leagueSlug })) !== null &&
    (await isLeagueOwner(session.user.uid, leagueId));

  return (
    <div className="min-h-screen flex">
      <AdminSidebar
        leagueSlug={leagueSlug}
        role={role as LeagueRole}
        showAssistant={showAssistant}
      />
      <main className="flex-1 p-6 pt-16 md:pt-6 overflow-y-auto">
        {children}
      </main>
    </div>
  );
}
