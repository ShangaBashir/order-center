import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AdminUser } from '../types';
import { orderApi, SESSION_EXPIRED_EVENT } from '../api';
import { staffApi } from '../api/staffApi';

interface AuthContextType {
  user: AdminUser | null;
  token: string | null;
  isAuthenticated: boolean;
  login: (email: string, pass: string, portal?: 'dashboard' | 'customer') => Promise<AdminUser>;
  register: (data: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    isCustomer?: boolean;
    customerId?: string;
  }) => Promise<void>;
  linkCustomerId: (customerId: string) => Promise<{ user?: AdminUser; customer?: any; token?: string; code?: string; message?: string; request?: any }>;
  unlinkCustomerId: () => Promise<void>;
  updateCurrentUser: (user: AdminUser, token?: string) => void;
  logout: () => void;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Two separate saved sessions: the admin dashboard (/admin/*) and the public website.
// Each area only ever reads and uses its own one, so public pages never silently act with the
// admin token, and signing out clears the session that is actually in use.
type Slot = 'admin' | 'user';
const KEYS: Record<Slot, { token: string; user: string }> = {
  admin: { token: 'ordercenter_admin_token', user: 'ordercenter_admin_user' },
  user: { token: 'ordercenter_user_token', user: 'ordercenter_user_user' },
};
const slotForPath = (path: string): Slot => (path.startsWith('/admin') ? 'admin' : 'user');
// Admin dashboard, Administrative Staff, and Members portal accounts use the dashboard session
const slotForRole = (role?: string): Slot => {
  const r = (role || '').toLowerCase();
  return r === 'admin' || r === 'admin_staff' || r === 'staff' || r === 'member' ? 'admin' : 'user';
};
const saveSlot = (slot: Slot, token: string | null, user: AdminUser | null) => {
  if (token) localStorage.setItem(KEYS[slot].token, token);
  if (user) localStorage.setItem(KEYS[slot].user, JSON.stringify(user));
};
const clearSlot = (slot: Slot) => {
  localStorage.removeItem(KEYS[slot].token);
  localStorage.removeItem(KEYS[slot].user);
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // The area (admin / website) whose saved session is in the state; until the new area's session
  // is read, the screens see "loading" instead of the other area's user for one render.
  const [loadedArea, setLoadedArea] = useState<Slot | null>(null);
  // Which saved session the state above came from
  const slotRef = useRef<Slot>('user');
  const location = useLocation();
  const navigate = useNavigate();
  const area = slotForPath(location.pathname);

  // Load the session of the current area; again whenever the visitor moves between the
  // public website and the admin dashboard.
  useEffect(() => {
    const slot = area;
    const savedToken = localStorage.getItem(KEYS[slot].token);
    const savedUser = localStorage.getItem(KEYS[slot].user);
    slotRef.current = slot;
    let parsedUser: AdminUser | null = null;
    if (savedToken && savedUser) {
      try {
        parsedUser = JSON.parse(savedUser);
      } catch (e) {
        clearSlot(slot);
      }
    }
    if (parsedUser && savedToken) {
      setToken(savedToken);
      setUser(parsedUser);
      // The saved copy can be out of date (e.g. Customer ID connected on another device):
      // refresh it from the server so the account page shows the right orders.
      if (slot === 'user' && parsedUser.role !== 'admin') {
        const saved = parsedUser;
        orderApi.getMe().then(res => {
          const fresh = res?.user;
          if (!fresh || fresh.email !== saved.email || slotRef.current !== 'user') return;
          const merged = { ...saved, ...fresh };
          setUser(merged);
          localStorage.setItem(KEYS.user.user, JSON.stringify(merged));
        }).catch(() => {});
      }
    } else {
      setToken(null);
      setUser(null);
    }
    setLoadedArea(slot);
    setLoading(false);
  }, [area]);

  // Keep Administrative Staff permissions & job title live from backend across navigation and tab focus,
  // so Main Admin permission grants/revocations apply immediately for already logged-in employees.
  useEffect(() => {
    if (area !== 'admin' || !token || String(user?.role || '').toLowerCase() !== 'admin_staff') return;
    let alive = true;
    const syncPermissions = () => {
      staffApi.getMyPermissions().then(res => {
        if (!alive || slotRef.current !== 'admin' || res.role !== 'admin_staff') return;
        setUser(prev => {
          if (!prev || String(prev.role || '').toLowerCase() !== 'admin_staff') return prev;
          const nextPerms = res.permissions || {};
          const nextTitle = res.jobTitle ?? prev.jobTitle;
          if (
            nextTitle === prev.jobTitle &&
            JSON.stringify(prev.permissions || {}) === JSON.stringify(nextPerms)
          ) {
            return prev;
          }
          const merged: AdminUser = { ...prev, jobTitle: nextTitle, permissions: nextPerms };
          localStorage.setItem(KEYS.admin.user, JSON.stringify(merged));
          return merged;
        });
      }).catch(() => {});
    };
    syncPermissions();
    window.addEventListener('focus', syncPermissions);
    return () => {
      alive = false;
      window.removeEventListener('focus', syncPermissions);
    };
  }, [area, token, user?.role, location.pathname]);

  // The server refused the saved customer session (expired or invalid token): the API layer has
  // already removed it; reset the state silently. Only the pages that need the customer's session
  // (My Account, Track) send the visitor to sign in again with "Please sign in again"; a returning
  // visitor on the homepage or any other public page simply stays there, signed out.
  useEffect(() => {
    const onExpired = () => {
      if (slotRef.current !== 'user') return;
      setToken(null);
      setUser(null);
      const path = typeof window !== 'undefined' ? window.location.pathname.replace(/\/+$/, '') : '';
      const needsSession = ['/account', '/profile', '/track', '/tracking'].includes(path);
      if (needsSession) navigate('/login?expired=1', { replace: true });
    };
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);
  }, [navigate]);

  const applySession = (newToken: string | null, newUser: AdminUser) => {
    const slot = slotForRole(newUser.role);
    slotRef.current = slot;
    if (newToken) setToken(newToken);
    setUser(newUser);
    saveSlot(slot, newToken, newUser);
  };

  const login = async (email: string, pass: string, portal?: 'dashboard' | 'customer') => {
    const data = await orderApi.login(email, pass, portal);
    applySession(data.token, data.user);
    return data.user;
  };

  const register = async (data: {
    name: string;
    email: string;
    password: string;
    phone?: string;
    isCustomer?: boolean;
    customerId?: string;
  }) => {
    const res = await orderApi.register(data);
    // Public sign-up never creates admin accounts: always the website session
    slotRef.current = 'user';
    setToken(res.token);
    setUser(res.user);
    saveSlot('user', res.token, res.user);
  };

  const updateCurrentUser = (newUser: AdminUser, newToken?: string) => {
    applySession(newToken || null, newUser);
  };

  const linkCustomerId = async (custId: string) => {
    const res: any = await orderApi.linkCustomerId(custId);
    // Approval switch ON: a request was sent, the account is not connected yet (no new session)
    if (!res.token || !res.user) return res;
    applySession(res.token, res.user);
    return res;
  };

  const unlinkCustomerId = async () => {
    const res = await orderApi.unlinkCustomerId();
    applySession(res.token, res.user);
  };

  const logout = () => {
    // Clear the session that is actually in use (e.g. an admin who signed in on /login)
    clearSlot(slotRef.current);
    setToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user: loadedArea === area ? user : null,
        token: loadedArea === area ? token : null,
        isAuthenticated: loadedArea === area && !!token && !!user,
        login,
        register,
        linkCustomerId,
        unlinkCustomerId,
        updateCurrentUser,
        logout,
        loading: loading || loadedArea !== area
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
