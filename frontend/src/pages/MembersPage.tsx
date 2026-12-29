import React, { useState, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { BarChart3, CheckCircle2, ClipboardList, MessageSquare, Settings } from 'lucide-react';
import { isUnreviewedResponse } from '../utils/memberResponseReview';
import { AdminLayout } from '../components/AdminLayout';
import { MembersDashboardView } from './MembersDashboardPage';
import { MembersOrdersView } from './MembersOrdersPage';
import { MembersChatView } from './MembersChatPage';
import { MembersSettingsView } from './MembersSettingsPage';
import { useAuth } from '../context/AuthContext';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import { useFeature } from '../context/FeatureFlagsContext';
import { FeatureUnavailable } from '../components/FeatureUnavailable';
import { hasUserPermission } from '../constants/adminStaffPermissions';

type MembersTab = 'dashboard' | 'orders' | 'chat' | 'settings';

const resolveTabFromPath = (pathname: string): MembersTab => {
  if (pathname.endsWith('/orders')) return 'orders';
  if (pathname.endsWith('/chat')) return 'chat';
  if (pathname.endsWith('/settings')) return 'settings';
  return 'dashboard';
};

// Owner switch: Admin -> Settings -> Website sections -> "Members portal". Off: every Members link
// (also a saved or shared deep link) shows the clean "not available" page.
export const MembersPage: React.FC = () => {
  const membersOn = useFeature('membersPortal');
  if (!membersOn) {
    return (
      <div className="min-h-screen w-full bg-[#EBEAE8] flex flex-col items-center justify-center px-4">
        <FeatureUnavailable backTo="/admin" />
      </div>
    );
  }
  return <MembersPortal />;
};

const MembersPortal: React.FC = () => {
  const chatOn = useFeature('membersChat');
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const role = (user?.role || '').toLowerCase();
  const isAdminStaff = role === 'admin_staff';
  const canAdminStaffRemind = isAdminStaff && hasUserPermission(user, ['members.sendReminders']);
  const isAdminOrStaff = role === 'admin' || role === 'staff';
  const [activeTab, setActiveTab] = useState<MembersTab>(() =>
    canAdminStaffRemind ? 'orders' : resolveTabFromPath(location.pathname)
  );
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [unreviewedCount, setUnreviewedCount] = useState(0);

  useEffect(() => {
    const resolved = resolveTabFromPath(location.pathname);
    if (isAdminStaff) {
      if (!canAdminStaffRemind) {
        navigate('/admin/staff-home', { replace: true });
        return;
      }
      if (resolved !== 'orders') {
        setActiveTab('orders');
        navigate('/admin/members/orders', { replace: true });
        return;
      }
      setActiveTab('orders');
      return;
    }
    if (resolved === 'settings' && !isAdminOrStaff) {
      setActiveTab('dashboard');
      navigate('/admin/members/dashboard', { replace: true });
      return;
    }
    setActiveTab(resolved);
  }, [location.pathname, isAdminOrStaff, isAdminStaff, canAdminStaffRemind, navigate]);

  const refreshUnread = useCallback(async () => {
    if (!user?.id || !chatOn) return;
    try {
      const convs = await membersApi.listConversations('mine');
      const total = convs.reduce((sum, c) => sum + Number(c.unreadCounts?.[user.id] || 0), 0);
      setUnreadChatCount(total);
    } catch {
      // Ignore silent badge refresh
    }
  }, [user?.id, chatOn]);

  const refreshUnreviewed = useCallback(async () => {
    if (!isAdminOrStaff) return;
    try {
      const list = await membersApi.listOrders();
      setUnreviewedCount(Array.isArray(list) ? list.filter(isUnreviewedResponse).length : 0);
    } catch {
      // Ignore silent badge refresh
    }
  }, [isAdminOrStaff]);

  useEffect(() => {
    refreshUnread();
  }, [refreshUnread]);

  useEffect(() => {
    refreshUnreviewed();
  }, [refreshUnreviewed]);

  useMemberRealtime((ev) => {
    if (ev.type === 'CHAT_MESSAGE' || ev.type === 'CHAT_READ') {
      refreshUnread();
    }
    if (ev.type.startsWith('MEMBER_ORDER_')) {
      refreshUnreviewed();
    }
  }, true);

  const handleTabChange = (tab: MembersTab) => {
    if (tab === 'settings' && !isAdminOrStaff) return;
    setActiveTab(tab);
    navigate(`/admin/members/${tab}`);
  };

  const TABS = (
    canAdminStaffRemind
      ? [{ id: 'orders' as const, label: 'Member Orders', icon: ClipboardList }]
      : [
          { id: 'dashboard' as const, label: 'Dashboard', icon: BarChart3 },
          { id: 'orders' as const, label: 'Orders', icon: ClipboardList },
          // Owner switch "Members chat": the tab is hidden while it is off
          ...(chatOn ? [{ id: 'chat' as const, label: 'Chat', icon: MessageSquare, badge: unreadChatCount }] : []),
        ]
  ) as Array<{ id: MembersTab; label: string; icon: any; badge?: number }>;

  return (
    <AdminLayout
      title={canAdminStaffRemind ? 'Member Orders' : 'Members'}
      allowedRoles={canAdminStaffRemind ? ['admin', 'admin_staff', 'staff', 'member'] : ['admin', 'staff', 'member']}
    >
      <div className="w-full space-y-4 sm:space-y-6">
        {/* Horizontal Navigation Tabs Bar (Full Width, matching Website CMS style) */}
        <div className="w-full flex items-center justify-between gap-2 border-b border-slate-200/80 bg-white px-2.5 sm:px-4 pt-2 sm:pt-2.5 pb-1.5 sm:pb-2 rounded-2xl border shadow-xs">
          <div className="flex items-center gap-1 sm:gap-2 overflow-x-auto">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleTabChange(tab.id)}
                  className={`pb-2 sm:pb-2.5 px-3 sm:px-4 text-xs sm:text-sm font-bold flex items-center gap-1.5 sm:gap-2 border-b-2 transition-all whitespace-nowrap ${
                    isActive
                      ? 'border-[#711612] text-[#711612]'
                      : 'border-transparent text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{tab.label}</span>
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-[#711612] text-white">
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {isAdminOrStaff && (
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('orders');
                  navigate('/admin/members/orders?review=unreviewed');
                }}
                data-testid="members-unreviewed-count-badge"
                title="Show unreviewed member responses"
                className={`px-3 py-1.5 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 border transition whitespace-nowrap ${
                  unreviewedCount > 0
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <CheckCircle2 className={`w-3.5 h-3.5 ${unreviewedCount > 0 ? 'text-emerald-600' : 'text-slate-400'}`} />
                <span>Unreviewed Responses: {unreviewedCount}</span>
              </button>

              <button
                type="button"
                onClick={() => handleTabChange('settings')}
                title="Members Settings"
                aria-label="Members Settings"
                className={`p-2 sm:p-2.5 rounded-xl border-b-2 transition-all flex-shrink-0 ${
                  activeTab === 'settings'
                    ? 'border-[#711612] text-[#711612] bg-[#711612]/5'
                    : 'border-transparent text-slate-500 hover:text-[#711612] hover:bg-slate-100'
                }`}
              >
                <Settings className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>
            </div>
          )}
        </div>

        {/* Full-Width Subpage View */}
        <div className="w-full">
          {activeTab === 'dashboard' && <MembersDashboardView />}
          {activeTab === 'orders' && <MembersOrdersView />}
          {activeTab === 'chat' && (chatOn ? <MembersChatView /> : <FeatureUnavailable backTo="/admin/members/dashboard" />)}
          {activeTab === 'settings' && isAdminOrStaff && <MembersSettingsView />}
        </div>
      </div>
    </AdminLayout>
  );
};
