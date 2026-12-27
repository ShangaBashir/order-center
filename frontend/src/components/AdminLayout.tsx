import React, { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, Link } from 'react-router-dom';
import { Menu, LogIn, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useNavigationGuard } from '../context/NavigationGuardContext';
import { ADMIN_SESSION_EXPIRED_EVENT } from '../api';
import { Sidebar } from './Sidebar';
import { Skeleton, SkeletonRegion } from './skeleton';
import { getDashboardLandingRoute, hasUserPermission } from '../constants/adminStaffPermissions';

export const SESSION_EXPIRED_LOGIN_PATH = '/admin/login?expired=1';

const AccessDeniedView: React.FC<{
  title?: string;
  message?: string;
  required?: string[];
  backTo: string;
}> = ({
  title = 'Access Denied',
  message = 'Your Administrative Staff account does not have permission to access this section. Your session remains active.',
  required,
  backTo,
}) => (
  <AdminLayout title={title}>
    <div className="max-w-lg mx-auto my-12 bg-white rounded-2xl border border-red-200 shadow-sm p-8 text-center space-y-4" data-testid="access-denied-view">
      <div className="w-14 h-14 mx-auto rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-red-600">
        <ShieldAlert className="w-7 h-7" />
      </div>
      <h2 className="text-xl font-bold text-slate-900">{title}</h2>
      <p className="text-sm text-slate-600 leading-relaxed">{message}</p>
      {required && required.length > 0 && (
        <div className="text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg px-3 py-2 text-slate-600">
          Required permission: {required.join(' or ')}
        </div>
      )}
      <div className="pt-2 flex justify-center">
        <Link
          to={backTo}
          className="px-5 py-2.5 rounded-xl bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold shadow border border-[#D4AF37]/40 transition"
        >
          Back to Authorized Workspace
        </Link>
      </div>
    </div>
  </AdminLayout>
);

// Route guard: strictly Main Admin ONLY (Staff Management, Global Settings, Link Requests).
export const RequireAdmin: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isAuthenticated, user, loading } = useAuth();
  if (loading) return null;
  if (!isAuthenticated) {
    return <Navigate to="/admin/login" replace />;
  }
  const role = String(user?.role || '').toLowerCase();
  if (role === 'admin') return <>{children}</>;
  if (role === 'admin_staff') {
    return (
      <AccessDeniedView
        title="Access Denied — Main Admin Only"
        message="This section is restricted to the Main Admin. Contact the Main Admin if you need access changes. Your session remains active."
        backTo={getDashboardLandingRoute(user)}
      />
    );
  }
  return <Navigate to="/admin/login" replace />;
};

// Route guard: Main Admin OR Administrative Staff with at least one explicitly granted permission.
// Procurement Members & Procurement Staff ('member' / 'staff') are kept on their Members Portal.
export const RequireAdminAccess: React.FC<{
  children: React.ReactNode;
  permissions?: string[];
}> = ({ children, permissions = [] }) => {
  const { isAuthenticated, user, loading } = useAuth();
  if (loading) return null;
  if (!isAuthenticated || !user) {
    return <Navigate to="/admin/login" replace />;
  }
  const role = String(user.role || '').toLowerCase();
  if (role === 'admin') return <>{children}</>;
  if (role === 'admin_staff') {
    if (permissions.length === 0 || hasUserPermission(user, permissions)) {
      return <>{children}</>;
    }
    return (
      <AccessDeniedView
        required={permissions}
        backTo={getDashboardLandingRoute(user)}
      />
    );
  }
  if (role === 'staff' || role === 'member') {
    return <Navigate to="/admin/members/dashboard" replace />;
  }
  return <Navigate to="/admin/login" replace />;
};

interface AdminLayoutProps {
  children: React.ReactNode;
  title?: string;
  allowedRoles?: Array<'admin' | 'admin_staff' | 'staff' | 'member'>;
}

export const AdminLayout: React.FC<AdminLayoutProps> = ({
  children,
  title = 'Dashboard',
  allowedRoles = ['admin', 'admin_staff'],
}) => {
  const { isAuthenticated, user, loading, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const navigate = useNavigate();
  const { hasUnsavedChanges } = useNavigationGuard();
  const [sessionExpired, setSessionExpired] = useState(false);
  const expiredRef = useRef(false);

  // A request came back 401: the admin session is over. Reset the signed-in state and go to the
  // login page. If a form on this page has unsaved changes, ask first so they are not lost silently.
  useEffect(() => {
    const onExpired = () => {
      if (expiredRef.current) return;
      expiredRef.current = true;
      if (hasUnsavedChanges()) {
        setSessionExpired(true);
        return;
      }
      navigate(SESSION_EXPIRED_LOGIN_PATH, { replace: true });
      logout();
    };
    window.addEventListener(ADMIN_SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(ADMIN_SESSION_EXPIRED_EVENT, onExpired);
  }, [hasUnsavedChanges, logout, navigate]);

  const signInAgain = () => {
    setSessionExpired(false);
    navigate(SESSION_EXPIRED_LOGIN_PATH, { replace: true });
    logout();
  };

  if (loading) {
    return (
      // The saved admin session is being read: the dashboard frame as a skeleton
      <div dir="ltr" lang="en" className="min-h-screen w-full bg-[#EBEAE8]">
        <SkeletonRegion name="admin-layout" label="Loading Admin Dashboard..." className="min-h-screen">
          <aside aria-hidden="true" className="hidden lg:flex fixed inset-y-0 left-0 w-64 bg-[#18181B] flex-col gap-3 p-5">
            <Skeleton tone="dark" className="h-10 w-40 mb-6" />
            {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} tone="dark" className="h-9 w-full rounded-md" />)}
          </aside>
          <div aria-hidden="true" className="lg:pl-64">
            <div className="bg-white border-b border-slate-200/80 px-4 sm:px-8 py-4 h-[68px] sm:h-[72px] flex items-center">
              <Skeleton className="h-7 w-56" />
            </div>
            <div className="p-4 sm:p-6 lg:p-8 space-y-6">
              <Skeleton className="h-6 w-64" />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-28 rounded-lg" />)}
              </div>
              <Skeleton className="h-80 rounded-lg" />
            </div>
          </div>
        </SkeletonRegion>
      </div>
    );
  }

  const role = (user?.role || '').toLowerCase() as 'admin' | 'admin_staff' | 'staff' | 'member' | string;
  const isDashboardUser = role === 'admin' || role === 'admin_staff' || role === 'staff' || role === 'member';

  // Customer accounts can't open the admin dashboard or the Members portal
  if (!isAuthenticated || !isDashboardUser) {
    return <Navigate to={expiredRef.current ? SESSION_EXPIRED_LOGIN_PATH : '/admin/login'} replace />;
  }

  // Keep each account classification inside its own workspace
  if (!allowedRoles.includes(role as any)) {
    return <Navigate to={getDashboardLandingRoute(user)} replace />;
  }

  // The admin panel is English only: it stays left-to-right even when a visitor chose Kurdish or
  // Arabic on the public website (that choice sets <html dir="rtl">).
  return (
    <div dir="ltr" lang="en" className="min-h-screen w-full bg-[#EBEAE8] text-[#2C2C2C] relative">
      {/* Sidebar (Fixed on desktop, drawer on mobile) */}
      <Sidebar mobileOpen={mobileOpen} setMobileOpen={setMobileOpen} />

      {/* Main View Area - padded left by 64 (256px) on desktop to sit right beside fixed sidebar */}
      <div className="flex-1 flex flex-col min-w-0 w-full lg:pl-64 min-h-screen">
        {/* Top Navbar Header - Sticky at the top */}
        <header className="bg-white border-b border-slate-200/80 px-4 sm:px-8 py-4 flex items-center justify-between sticky top-0 z-30 shadow-sm">
          <div className="flex items-center gap-4">
            <button
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="lg:hidden w-10 h-10 flex items-center justify-center rounded-md hover:bg-slate-100 text-slate-700"
            >
              <Menu className="w-6 h-6" />
            </button>

            <div>
              <h1 className="text-xl sm:text-2xl font-display font-bold text-[#711612]">
                {title}
              </h1>
            </div>
          </div>

          {/* Header Action Buttons */}
          <div className="flex items-center gap-3">
          </div>
        </header>

        {/* Content Body - Full Width Edge-to-Edge */}
        <main className="flex-1 p-3 sm:p-6 lg:p-8 w-full">
          {children}
        </main>
      </div>

      {sessionExpired && (
        <div className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true" data-testid="session-expired-modal">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-6 space-y-4">
            <h3 className="text-lg font-bold text-[#711612]">Session expired, please sign in again</h3>
            <p className="text-sm text-slate-600">
              You have unsaved changes on this page. They cannot be saved until you sign in again.
              Copy anything you need first, then sign in again (unsaved changes on this page will be lost).
            </p>
            <div className="flex flex-col sm:flex-row gap-2 justify-end">
              <button
                type="button"
                onClick={() => { setSessionExpired(false); expiredRef.current = false; }}
                className="px-4 py-2 text-xs font-bold rounded-md border border-slate-300 text-slate-700 hover:bg-slate-50"
              >
                Stay on this page
              </button>
              <button
                type="button"
                onClick={signInAgain}
                className="px-4 py-2 text-xs font-bold rounded-md bg-[#711612] text-white hover:bg-[#57100d] flex items-center justify-center gap-2"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign in again</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
