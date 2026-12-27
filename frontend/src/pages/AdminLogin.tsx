import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Lock, Mail, Shield, AlertCircle, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { getDashboardLandingRoute } from '../constants/adminStaffPermissions';

export const AdminLogin: React.FC = () => {
  const { login, logout, isAuthenticated, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const sessionExpired = searchParams.get('expired') === '1';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isAuthenticated || !user) return;
    const role = String(user.role || '').toLowerCase();
    if (role === 'admin' || role === 'admin_staff' || role === 'staff' || role === 'member') {
      navigate(getDashboardLandingRoute(user), { replace: true });
    }
  }, [isAuthenticated, user, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const loggedIn = await login(email, password, 'dashboard');
      const role = (loggedIn?.role || '').toLowerCase();
      if (role !== 'admin' && role !== 'admin_staff' && role !== 'staff' && role !== 'member') {
        logout();
        setError('This account does not have dashboard access.');
        return;
      }
      navigate(getDashboardLandingRoute(loggedIn));
    } catch (err: any) {
      setError(err.message || 'Login failed. Invalid credentials.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div dir="ltr" lang="en" className="min-h-screen bg-[#2C2C2C] flex items-center justify-center p-4 relative overflow-hidden">
      {/* Background Accent Gradients */}
      <div className="absolute -top-40 -left-40 w-96 h-96 bg-[#711612]/30 rounded-full blur-3xl" />
      <div className="absolute -bottom-40 -right-40 w-96 h-96 bg-[#D4AF37]/10 rounded-full blur-3xl" />

      <div className="relative max-w-md w-full bg-white rounded-xl shadow-2xl overflow-hidden border border-white/10 z-10 animate-fade-in">
        
        {/* Header Header */}
        <div className="bg-[#711612] text-white p-8 text-center relative border-b border-[#D4AF37]/40">
          <div className="inline-flex p-3 rounded-full bg-white/10 border border-[#D4AF37]/40 text-[#D4AF37] mb-3">
            <Shield className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-display font-bold">Admin Portal</h1>
          <p className="text-xs text-white/70 mt-1 uppercase tracking-wider font-medium">Order Center Logistics System</p>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-8 space-y-5 bg-white">
          {sessionExpired && !error && (
            <div data-testid="session-expired-banner" className="p-3.5 rounded-md bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
              <span>Session expired, please sign in again.</span>
            </div>
          )}
          {error && (
            <div className="p-3.5 rounded-md bg-red-50 border border-red-200 text-red-600 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Admin Email
            </label>
            <div className="relative">
              <Mail className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 text-sm border-slate-300 rounded-md shadow-sm focus:border-[#711612] focus:ring-[#711612] border"
                placeholder=""
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-5 h-5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                value={password}
                onChange={e => setPassword(e.target.value)}
                className="w-full pl-10 pr-10 py-2.5 text-sm border-slate-300 rounded-md shadow-sm focus:border-[#711612] focus:ring-[#711612] border"
                placeholder=""
              />
              <button
                type="button"
                onClick={() => setShowPassword(prev => !prev)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1 transition-colors"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 px-4 bg-[#711612] hover:bg-[#57100d] text-white font-bold text-sm rounded-md shadow-lg transition-all duration-200 flex items-center justify-center gap-2 group border border-[#D4AF37]/30 disabled:opacity-60"
          >
            {loading ? (
              <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
            ) : (
              <>
                <span>Login to Dashboard</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </>
            )}
          </button>
        </form>
      </div>
    </div>
  );
};
