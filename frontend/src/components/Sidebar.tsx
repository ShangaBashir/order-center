import React, { useState, useEffect, useCallback } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, ShoppingBag, PlusCircle, Search, Users, UserCog, Settings, LogOut, ShieldCheck, X, Globe, Link2, FileText, DatabaseBackup, ClipboardList, Home, Bell
} from 'lucide-react';
import { hasUserPermission } from '../constants/adminStaffPermissions';
import { linkRequestApi } from '../api';
import { useAuth } from '../context/AuthContext';
import { useNavigationGuard } from '../context/NavigationGuardContext';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import { useFeature } from '../context/FeatureFlagsContext';

interface SidebarProps {
  mobileOpen?: boolean;
  setMobileOpen?: (open: boolean) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ mobileOpen, setMobileOpen }) => {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { canNavigate } = useNavigationGuard();
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);

  const role = (user?.role || '').toLowerCase();
  const isAdmin = role === 'admin';
  const isAdminStaff = role === 'admin_staff';
  const isStaff = role === 'staff';
  const isMember = role === 'member';
  const isMembersActive = location.pathname.startsWith('/admin/members');
  // Owner switches (Admin -> Settings -> Website sections): Members portal / Members chat
  const membersOn = useFeature('membersPortal');
  const chatOn = useFeature('membersChat') && membersOn;
  // Owner switches: "Download all data" (adminDataExport), Invoices (adminInvoices)
  const dataExportOn = useFeature('adminDataExport');
  const invoicesOn = useFeature('adminInvoices');

  const refreshUnread = useCallback(async () => {
    if (!chatOn || !user?.id || (!isAdmin && !isStaff && !isMember)) return;
    try {
      const convs = await membersApi.listConversations('mine');
      const totalUnread = convs.reduce((sum, c) => sum + Number(c.unreadCounts?.[user.id] || 0), 0);
      setUnreadChatCount(totalUnread);
    } catch {
      // Ignore silent badge refresh failure
    }
  }, [chatOn, user?.id, isAdmin, isStaff, isMember]);

  useEffect(() => {
    refreshUnread();
  }, [refreshUnread]);

  useMemberRealtime((ev) => {
    if (ev.type === 'CHAT_MESSAGE' || ev.type === 'CHAT_READ') {
      refreshUnread();
    }
  }, chatOn && (isAdmin || isStaff || isMember));

  // Link requests (switch customerLinkApproval): menu entry and badge with the pending count.
  // The entry is hidden while the switch is OFF and nothing is waiting.
  const [linkReq, setLinkReq] = useState<{ enabled: boolean; pending: number }>({ enabled: false, pending: 0 });
  useEffect(() => {
    if ((user?.role || '').toLowerCase() !== 'admin') return;
    let alive = true;
    const load = () => linkRequestApi.count().then(r => { if (alive) setLinkReq(r); }).catch(() => {});
    load();
    const interval = setInterval(load, 30000);
    const onChange = () => load();
    window.addEventListener('link-requests-changed', onChange);
    return () => { alive = false; clearInterval(interval); window.removeEventListener('link-requests-changed', onChange); };
  }, [user?.role]);

  const handleNavClick = (e: React.MouseEvent, targetPath: string) => {
    if (!canNavigate(targetPath)) {
      e.preventDefault();
      return;
    }
    if (setMobileOpen) setMobileOpen(false);
  };

  const handleLogoutClick = () => {
    if (!canNavigate('/admin/login')) {
      return;
    }
    setShowLogoutModal(true);
  };

  const confirmLogout = () => {
    setShowLogoutModal(false);
    logout();
    navigate('/admin/login');
  };

  const allAdminNavItems = [
    { path: '/admin', label: 'Dashboard', icon: LayoutDashboard, exact: true, perms: ['dashboard.view'] },
    { path: '/admin/customers', label: 'Customers', icon: Users, perms: ['customers.view', 'customers.create', 'customers.edit'] },
    { path: '/admin/orders', label: 'Orders', icon: ShoppingBag, perms: ['orders.view', 'orders.create', 'orders.edit', 'orders.status'] },
    { path: '/admin/add-order', label: 'Add Order', icon: PlusCircle, perms: ['orders.create'] },
    { path: '/admin/tracking', label: 'Tracking', icon: Search, perms: ['tracking.view', 'tracking.update'] },
    ...(invoicesOn ? [{ path: '/admin/invoices', label: 'Invoices', icon: FileText, perms: ['invoices.view', 'invoices.create', 'invoices.edit', 'invoices.export', 'payments.view', 'payments.record', 'payments.refund'] }] : []),
    ...(isAdmin && (linkReq.enabled || linkReq.pending > 0)
      ? [{ path: '/admin/link-requests', label: 'Link Requests', icon: Link2, badge: linkReq.pending, perms: [] as string[] }]
      : []),
    ...(dataExportOn ? [{ path: '/admin/data', label: 'Data & backup', icon: DatabaseBackup, perms: ['reports.view', 'reports.export'] }] : []),
  ] as { path: string; label: string; icon: any; exact?: boolean; badge?: number; perms: string[] }[];

  const navItems = isAdmin
    ? allAdminNavItems
    : allAdminNavItems.filter((item) => item.perms.length > 0 && hasUserPermission(user, item.perms));

  const adminStaffExtraItems = isAdminStaff
    ? [
        { path: '/admin/staff-home', label: 'My Workspace', icon: Home, show: true },
        { path: '/admin/my-tasks', label: 'My Tasks', icon: ClipboardList, show: hasUserPermission(user, ['tasks.view', 'tasks.manage']) },
        { path: '/admin/members/orders', label: 'Member Orders', icon: Bell, show: membersOn && hasUserPermission(user, ['members.sendReminders']) },
        { path: '/admin/website', label: 'Website CMS', icon: Globe, show: hasUserPermission(user, ['website.view', 'website.edit']) },
      ].filter((x) => x.show)
    : [];

  const panelBadge = isAdmin
    ? 'Admin Panel'
    : isAdminStaff
      ? 'Admin Staff'
      : isStaff
        ? 'Procurement Staff'
        : 'Member Portal';

  const membersLink = (
    <NavLink
      to="/admin/members"
      onClick={(e) => handleNavClick(e, '/admin/members')}
      className={() =>
        `w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group relative ${
          isMembersActive
            ? 'bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white shadow-lg shadow-[#711612]/30 border-l-4 border-[#D4AF37] font-semibold'
            : 'text-slate-300 hover:text-white hover:bg-white/10 hover:translate-x-0.5'
        }`
      }
    >
      <div className="flex items-center gap-3">
        <Users className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 group-hover:scale-110 ${
          isMembersActive ? 'text-[#D4AF37]' : 'text-slate-400 group-hover:text-white'
        }`} />
        <span>Members</span>
      </div>
      {unreadChatCount > 0 && (
        <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#D4AF37] text-[#18181B]">
          {unreadChatCount > 99 ? '99+' : unreadChatCount}
        </span>
      )}
    </NavLink>
  );

  const sidebarContent = (
    <div className="h-full flex flex-col bg-gradient-to-b from-[#1E1E24] via-[#18181B] to-[#111113] text-white select-none border-r border-white/10 shadow-2xl">
      {/* Brand Header */}
      <div className="p-5 relative overflow-hidden bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#57100D] border-b border-[#D4AF37]/30 shadow-md">
        <div className="flex items-center gap-3.5 relative z-10">
          <img src="/logo.png" alt="Order Center Logo" className="h-10 w-auto object-contain drop-shadow-md" />
          <div className="min-w-0">
            <div className="font-display font-bold text-white text-base leading-tight tracking-wide">
              Order Center
            </div>
            <div className="flex items-center gap-1.5 mt-0.5">
              <ShieldCheck className="w-3.5 h-3.5 text-[#D4AF37] flex-shrink-0" />
              <span className="text-[10px] text-[#D4AF37] font-bold tracking-widest uppercase truncate">
                {panelBadge}
              </span>
            </div>
          </div>
        </div>
        {/* Subtle gold accent divider line */}
        <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-gradient-to-r from-transparent via-[#D4AF37]/60 to-transparent" />
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 px-3.5 py-6 space-y-2 overflow-y-auto">
        <div className="px-3 pb-2 text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
          Main Menu
        </div>
        {isAdmin || isAdminStaff ? (
          <>
            {adminStaffExtraItems.map(item => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  onClick={(e) => handleNavClick(e, item.path)}
                  className={({ isActive }) =>
                    `flex items-center gap-3.5 px-3.5 py-3 rounded-xl text-sm font-medium transition-all duration-200 group relative ${
                      isActive
                        ? 'bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white shadow-lg shadow-[#711612]/30 border-l-4 border-[#D4AF37] font-semibold'
                        : 'text-slate-300 hover:text-white hover:bg-white/10 hover:translate-x-0.5'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon className={`w-5 h-5 flex-shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                        isActive ? 'text-[#D4AF37]' : 'text-slate-400 group-hover:text-white'
                      }`} />
                      <span>{item.label}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
            {navItems.map(item => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.path}
                  to={item.path}
                  end={item.exact}
                  onClick={(e) => handleNavClick(e, item.path)}
                  className={({ isActive }) =>
                    `flex items-center gap-3.5 px-3.5 py-3 rounded-xl text-sm font-medium transition-all duration-200 group relative ${
                      isActive
                        ? 'bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white shadow-lg shadow-[#711612]/30 border-l-4 border-[#D4AF37] font-semibold'
                        : 'text-slate-300 hover:text-white hover:bg-white/10 hover:translate-x-0.5'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon className={`w-5 h-5 flex-shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                        isActive ? 'text-[#D4AF37]' : 'text-slate-400 group-hover:text-white'
                      }`} />
                      <span>{item.label}</span>
                      {!!item.badge && (
                        <span id="link-requests-badge" className="ms-auto min-w-[20px] h-5 px-1.5 rounded-full bg-[#D4AF37] text-[#1E1E24] text-[11px] font-extrabold flex items-center justify-center">
                          {item.badge}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              );
            })}
          </>
        ) : (
          membersOn ? membersLink : null
        )}
      </nav>

      {/* Bottom Footer Actions: Members, Staff Management, Website CMS, Settings (directly above Logout) & Logout */}
      <div className="p-4 border-t border-white/10 bg-black/40 backdrop-blur-md space-y-2">
        {isAdmin && (
          <>
            {membersOn && membersLink}

            <NavLink
              to="/admin/staff"
              onClick={(e) => handleNavClick(e, '/admin/staff')}
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group relative ${
                  isActive
                    ? 'bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white shadow-lg shadow-[#711612]/30 border-l-4 border-[#D4AF37] font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10 hover:translate-x-0.5'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <UserCog className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                    isActive ? 'text-[#D4AF37]' : 'text-slate-400 group-hover:text-white'
                  }`} />
                  <span>Staff Management</span>
                </>
              )}
            </NavLink>

            <NavLink
              to="/admin/website"
              onClick={(e) => handleNavClick(e, '/admin/website')}
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group relative ${
                  isActive
                    ? 'bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white shadow-lg shadow-[#711612]/30 border-l-4 border-[#D4AF37] font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10 hover:translate-x-0.5'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Globe className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                    isActive ? 'text-[#D4AF37]' : 'text-slate-400 group-hover:text-white'
                  }`} />
                  <span>Website CMS</span>
                </>
              )}
            </NavLink>

            <NavLink
              to="/admin/settings"
              onClick={(e) => handleNavClick(e, '/admin/settings')}
              className={({ isActive }) =>
                `w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 group relative ${
                  isActive
                    ? 'bg-gradient-to-r from-[#711612] to-[#8B1E1A] text-white shadow-lg shadow-[#711612]/30 border-l-4 border-[#D4AF37] font-semibold'
                    : 'text-slate-300 hover:text-white hover:bg-white/10 hover:translate-x-0.5'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Settings className={`w-4 h-4 flex-shrink-0 transition-transform duration-200 group-hover:scale-110 ${
                    isActive ? 'text-[#D4AF37]' : 'text-slate-400 group-hover:text-white'
                  }`} />
                  <span>Settings</span>
                </>
              )}
            </NavLink>
          </>
        )}

        <button
          onClick={handleLogoutClick}
          className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded-xl text-sm font-semibold text-red-400 hover:text-white hover:bg-red-600/80 transition-all duration-200 border border-red-500/30 hover:border-red-500 shadow-sm hover:shadow-red-900/30"
        >
          <LogOut className="w-4 h-4" />
          <span>Logout</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Permanent Fixed Sidebar */}
      <aside className="hidden lg:flex flex-col w-64 h-screen fixed top-0 bottom-0 left-0 flex-shrink-0 shadow-2xl z-40">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm transition-opacity"
            onClick={() => setMobileOpen && setMobileOpen(false)}
          />
          <div className="relative flex-1 max-w-xs w-full bg-[#18181B] h-full shadow-2xl z-50 animate-slide-right">
            {sidebarContent}
          </div>
        </div>
      )}

      {/* Logout Confirmation Modal */}
      {showLogoutModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in"
          onClick={() => setShowLogoutModal(false)}
        >
          <div
            className="bg-[#1E1E24] border border-white/15 rounded-2xl p-6 max-w-sm w-full shadow-2xl relative text-white transform transition-all scale-100"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => setShowLogoutModal(false)}
              className="absolute top-4 right-4 text-slate-400 hover:text-white p-1 rounded-lg hover:bg-white/10 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-4 mb-4">
              <div className="w-12 h-12 rounded-full bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-500 flex-shrink-0">
                <LogOut className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-lg font-bold text-white">Confirm Logout</h3>
                <p className="text-xs text-slate-400 mt-0.5">Are you sure you want to log out?</p>
              </div>
            </div>

            <p className="text-sm text-slate-300 mb-6 bg-white/5 p-3.5 rounded-xl border border-white/5">
              You will be logged out of your session and returned to the admin login page.
            </p>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowLogoutModal(false)}
                className="px-4 py-2.5 rounded-xl text-sm font-medium text-slate-300 hover:text-white hover:bg-white/10 transition-colors border border-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmLogout}
                className="px-5 py-2.5 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-red-600 to-red-700 hover:from-red-500 hover:to-red-600 transition-all duration-200 shadow-lg shadow-red-900/40 border border-red-500/30"
              >
                Yes, Log Out
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};


