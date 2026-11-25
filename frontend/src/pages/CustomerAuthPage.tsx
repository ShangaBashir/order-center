import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, useLocation, Link } from 'react-router-dom';
import {
  User, Mail, Lock, Phone, Hash, ArrowRight,
  CheckCircle2, AlertCircle, Eye, EyeOff,
  KeyRound, ArrowLeft, RefreshCw, Clock, MessageCircle
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { orderApi } from '../api';
import { formatPhoneNumber } from '../utils/formatters';
import { authErrorText, fmt, waLink } from '../utils/customerText';

export const CustomerAuthPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const { t } = useLanguage();
  // /register and ?mode=register both open the Create Account tab
  const initialMode = searchParams.get('mode') === 'register' || location.pathname === '/register' ? 'register' : 'login';
  const [mode, setMode] = useState<'login' | 'register' | 'forgot'>(initialMode);
  useEffect(() => {
    if (location.pathname === '/register' || searchParams.get('mode') === 'register') setMode('register');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname]);

  const { login, register, isAuthenticated, user } = useAuth();
  const navigate = useNavigate();

  // Redirect if already authenticated (admins to the dashboard, everyone else to the home page)
  React.useEffect(() => {
    if (isAuthenticated) {
      navigate(user?.role === 'admin' ? '/admin' : '/', { replace: true });
    }
  }, [isAuthenticated, user, navigate]);

  // Form State for Login / Register
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // The saved session was refused by the server (see api/index.ts): "Please sign in again"
  const sessionExpired = searchParams.get('expired') === '1';
  // Forgot password: e-mail sending is down (server answer 503 EMAIL_UNAVAILABLE)
  const [emailUnavailable, setEmailUnavailable] = useState(false);

  // Forgot Password State
  const [forgotStep, setForgotStep] = useState<'request' | 'verify'>('request');
  const [forgotEmail, setForgotEmail] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [countdown, setCountdown] = useState<number>(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // 10-minute code validity countdown; "Resend" unlocks after the first 60 seconds
  const CODE_VALID_SECONDS = 600;
  const RESEND_AFTER_SECONDS = 60;
  const resendWait = Math.max(0, countdown - (CODE_VALID_SECONDS - RESEND_AFTER_SECONDS));
  const formatCountdown = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  useEffect(() => {
    let timer: any = null;
    if (countdown > 0) {
      timer = setInterval(() => {
        setCountdown(prev => (prev > 0 ? prev - 1 : 0));
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [countdown]);

  const handleModeSwitch = (newMode: 'login' | 'register' | 'forgot') => {
    setMode(newMode);
    setError('');
    setSuccessMsg('');
    setEmailUnavailable(false);
    if (newMode === 'forgot') {
      setForgotStep('request');
      setForgotEmail(email.trim());
      setResetCode('');
      setNewPassword('');
      setConfirmNewPassword('');
      setCountdown(0);
    }
  };

  // Handle Login / Register Submit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');
    setLoading(true);

    try {
      if (mode === 'login') {
        const signedIn = await login(email, password);
        setSuccessMsg(t('auth.ok.login'));
        // Straight to the right place: no delayed second redirect (that bounced admins to "/")
        navigate(signedIn?.role === 'admin' ? '/admin' : '/', { replace: true });
      } else if (mode === 'register') {
        // Register validation
        if (!name.trim()) {
          setError(t('auth.err.name'));
          setLoading(false);
          return;
        }

        if (!email.trim()) {
          setError(t('auth.err.email'));
          setLoading(false);
          return;
        }

        // Phone number is strictly required
        if (!phone.trim()) {
          setError(t('auth.err.phoneRequired'));
          setLoading(false);
          return;
        }
        const phoneDigits = phone.replace(/\D/g, '');
        if (/[^\d\s+\-().]/.test(phone.trim()) || phoneDigits.length < 10 || phoneDigits.length > 15) {
          setError(t('auth.err.phoneFormat'));
          setLoading(false);
          return;
        }

        if (password.length < 6) {
          setError(t('auth.err.password'));
          setLoading(false);
          return;
        }

        // No Customer ID at sign-up: the server never accepts one there. Customers link it
        // afterwards in My Account, where it is checked.
        await register({
          name: name.trim(),
          email: email.trim(),
          password,
          phone: phone.trim(),
        });

        setSuccessMsg(t('auth.ok.register'));
        navigate('/', { replace: true });
      }
    } catch (err: any) {
      setError(authErrorText(err, t));
    } finally {
      setLoading(false);
    }
  };

  // Step 1: Request Password Reset Code (10-minute validity)
  const handleRequestResetCode = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setError('');
    setSuccessMsg('');
    setEmailUnavailable(false);

    const cleanEmail = forgotEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setError(t('auth.err.email'));
      return;
    }

    setLoading(true);
    try {
      await orderApi.forgotPassword(cleanEmail);
      setForgotStep('verify');
      setSuccessMsg(t('auth.ok.codeSent'));
      setResetCode('');
      setCountdown(CODE_VALID_SECONDS);
    } catch (err: any) {
      if (err?.code === 'EMAIL_UNAVAILABLE') {
        // Friendly message + WhatsApp button instead of an error
        setForgotStep('request');
        setEmailUnavailable(true);
      } else {
        setError(authErrorText(err, t));
      }
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Verify Code and Reset Password
  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const cleanCode = resetCode.trim();
    if (!cleanCode || cleanCode.length < 6) {
      setError(t('auth.err.codeLength'));
      return;
    }

    if (countdown === 0) {
      setError(t('auth.err.codeExpired'));
      return;
    }

    if (!newPassword || newPassword.length < 6) {
      setError(t('auth.err.password'));
      return;
    }

    if (newPassword !== confirmNewPassword) {
      setError(t('auth.err.mismatch'));
      return;
    }

    setLoading(true);
    try {
      await orderApi.resetPassword(forgotEmail.trim().toLowerCase(), cleanCode, newPassword);
      setSuccessMsg(t('auth.ok.reset'));
      setTimeout(() => {
        setEmail(forgotEmail.trim());
        setPassword('');
        setMode('login');
        setForgotStep('request');
        setResetCode('');
        setNewPassword('');
        setConfirmNewPassword('');
        setSuccessMsg(t('auth.ok.resetDone'));
      }, 1500);
    } catch (err: any) {
      setError(authErrorText(err, t));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#EBEAE8] flex items-start justify-center p-4 pt-28 pb-16 lg:pt-36 lg:pb-24 relative overflow-hidden">
      {/* Background Ambient Accents */}
      <div className="absolute -top-32 -left-32 w-96 h-96 bg-[#711612]/15 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-[#D4AF37]/15 rounded-full blur-3xl pointer-events-none" />

      <div className="relative max-w-lg w-full bg-white rounded-2xl shadow-2xl overflow-hidden border border-slate-200 z-10 animate-fade-in">
        
        {/* Brand Banner Header */}
        <div className="bg-gradient-to-r from-[#711612] via-[#8B1E1A] to-[#57100D] text-white p-7 text-center relative border-b border-[#D4AF37]/40 shadow-md">
          <Link to="/" className="inline-block transform hover:scale-105 transition-transform duration-200">
            <img src="/logo.png" alt="Order Center" className="h-12 w-auto mx-auto object-contain drop-shadow-md" />
          </Link>
          <h1 className="text-2xl font-display font-bold mt-3 tracking-wide">
            {mode === 'login'
              ? t('auth.title.login')
              : mode === 'register'
              ? t('auth.title.register')
              : t('auth.title.forgot')}
          </h1>
          <p className="text-xs text-white/80 mt-1 uppercase tracking-wider font-medium">
            {mode === 'forgot'
              ? t('auth.sub.forgot')
              : t('auth.sub.brand')}
          </p>

          {/* Mode Switch Tabs (Shown for Login / Register) */}
          {mode !== 'forgot' && (
            <div className="flex bg-black/30 p-1 rounded-xl mt-5 border border-white/10 max-w-xs mx-auto">
              <button
                type="button"
                onClick={() => handleModeSwitch('login')}
                className={`flex-1 min-h-[40px] py-1.5 rounded-lg text-xs font-bold transition-all ${
                  mode === 'login'
                    ? 'bg-white text-[#711612] shadow'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                {t('auth.tab.login')}
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch('register')}
                className={`flex-1 min-h-[40px] py-1.5 rounded-lg text-xs font-bold transition-all ${
                  mode === 'register'
                    ? 'bg-white text-[#711612] shadow'
                    : 'text-white/80 hover:text-white'
                }`}
              >
                {t('auth.tab.register')}
              </button>
            </div>
          )}
        </div>

        {/* ─── FORGOT PASSWORD MODE ─────────────────────────────────── */}
        {mode === 'forgot' ? (
          <div className="p-6 sm:p-8 space-y-4 bg-white">
            
            {/* Error Message */}
            {error && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2.5 animate-shake">
                <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Success Message */}
            {successMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2.5 animate-fade-in">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* Reset e-mails cannot be sent right now: friendly message + WhatsApp */}
            {emailUnavailable && (
              <div data-testid="email-unavailable" className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-3">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                  <span className="leading-relaxed font-semibold">{t('auth.code.EMAIL_UNAVAILABLE')}</span>
                </div>
                <a
                  href={waLink(`Hello Order Center, I cannot sign in to my account (${forgotEmail.trim()}). Please help me reset my password.`)}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>{t('auth.whatsapp')}</span>
                </a>
              </div>
            )}

            {/* Step 1: Request Code */}
            {forgotStep === 'request' ? (
              <form onSubmit={handleRequestResetCode} className="space-y-4">
                <p className="text-xs text-slate-600 leading-relaxed">
                  {t('auth.forgot.intro')}
                </p>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    {t('auth.email')} <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={forgotEmail}
                      onChange={e => setForgotEmail(e.target.value)}
                      placeholder={t('auth.email.example')}
                      className="w-full ps-9 pe-4 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition"
                    />
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3 px-4 bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#8B1E1A] hover:to-[#711612] text-white font-bold text-sm rounded-xl shadow-lg shadow-red-950/20 transition-all duration-200 flex items-center justify-center gap-2 border border-[#D4AF37]/30 disabled:opacity-60"
                  >
                    {loading ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <span>{t('auth.sendCode')}</span>
                        <ArrowRight className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('login')}
                    className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-bold text-slate-600 hover:text-[#711612] transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                    <span>{t('auth.backToLogin')}</span>
                  </button>
                </div>
              </form>
            ) : (
              /* Step 2: Verify Code & Set New Password */
              <form onSubmit={handleResetPasswordSubmit} className="space-y-4">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2 text-slate-700">
                    <Mail className="w-3.5 h-3.5 text-[#711612]" />
                    <span className="truncate max-w-[220px] font-medium">{forgotEmail}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotStep('request');
                      setError('');
                      setSuccessMsg('');
                    }}
                    className="min-h-[40px] text-[11px] font-bold text-[#711612] hover:underline"
                  >
                    {t('auth.changeEmail')}
                  </button>
                </div>

                {/* 6-Digit Code */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                      {t('auth.code')} <span className="text-red-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={handleRequestResetCode}
                      disabled={loading || resendWait > 0}
                      className="min-h-[40px] text-[11px] font-bold text-[#711612] hover:underline flex items-center gap-1 disabled:opacity-50 disabled:no-underline disabled:cursor-not-allowed"
                    >
                      <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                      <span>{resendWait > 0 ? fmt(t('auth.resendIn'), { s: resendWait }) : t('auth.resend')}</span>
                    </button>
                  </div>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={6}
                      autoComplete="off"
                      value={resetCode}
                      onChange={e => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder=""
                      disabled={countdown === 0}
                      className="w-full ps-9 pe-4 py-2.5 text-lg tracking-[0.35em] font-mono font-bold border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition text-center disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div className="flex items-center justify-between mt-1.5 text-[11px]">
                    <span className="text-slate-500">
                      {t('auth.sentFrom')} <strong className="text-slate-700">Wazhamyassin98@gmail.com</strong>
                    </span>
                    {countdown > 0 ? (
                      <span className="font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{fmt(t('auth.validFor'), { time: formatCountdown(countdown) })}</span>
                      </span>
                    ) : (
                      <span className="font-semibold text-red-600 bg-red-50 px-2 py-0.5 rounded border border-red-200 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        <span>{t('auth.codeExpired')}</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* New Password */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    {t('auth.newPassword')} <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      placeholder={t('auth.newPassword.ph')}
                      className="w-full ps-9 pe-10 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(!showNewPassword)}
                      className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {/* Confirm New Password */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    {t('auth.confirmPassword')} <span className="text-red-500">*</span>
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showConfirmPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmNewPassword}
                      onChange={e => setConfirmNewPassword(e.target.value)}
                      placeholder={t('auth.confirmPassword.ph')}
                      className="w-full ps-9 pe-10 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                      className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                    >
                      {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading || resetCode.length < 6 || !newPassword || countdown === 0}
                    className="w-full py-3 px-4 bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#8B1E1A] hover:to-[#711612] text-white font-bold text-sm rounded-xl shadow-lg shadow-red-950/20 transition-all duration-200 flex items-center justify-center gap-2 border border-[#D4AF37]/30 disabled:opacity-60"
                  >
                    {loading ? (
                      <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    ) : (
                      <>
                        <span>{t('auth.resetSubmit')}</span>
                        <CheckCircle2 className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>

                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('login')}
                    className="inline-flex items-center gap-1.5 min-h-[40px] text-xs font-bold text-slate-600 hover:text-[#711612] transition"
                  >
                    <ArrowLeft className="w-3.5 h-3.5 rtl:rotate-180" />
                    <span>{t('auth.backToLogin')}</span>
                  </button>
                </div>
              </form>
            )}

          </div>
        ) : (
          /* ─── LOGIN & REGISTER MODES ─────────────────────────────── */
          <form onSubmit={handleSubmit} autoComplete="off" className="p-6 sm:p-8 space-y-4 bg-white">
            {/* The saved session ended (expired or invalid): ask to sign in again */}
            {sessionExpired && mode === 'login' && !error && !successMsg && (
              <div data-testid="session-expired" className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-600 flex-shrink-0" />
                <span>{t('auth.expired')}</span>
              </div>
            )}

            {/* Error Message */}
            {error && (
              <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2.5 animate-shake">
                <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* Success Message */}
            {successMsg && (
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2.5 animate-fade-in">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                <span>{successMsg}</span>
              </div>
            )}

            {/* REGISTRATION-ONLY: Full Name */}
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  {t('auth.name')} <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    autoComplete="name"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder={t('auth.name.ph')}
                    className="w-full ps-9 pe-4 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition"
                  />
                </div>
              </div>
            )}

            {/* Email Address */}
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                {t('auth.email')} <span className="text-red-500">*</span>
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  placeholder={t('auth.email.ph')}
                  className="w-full ps-9 pe-4 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition"
                />
              </div>
            </div>

            {/* REGISTRATION-ONLY: Phone Number (MANDATORY) */}
            {mode === 'register' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  {t('auth.phone')} <span className="text-red-500">*</span>
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    required
                    autoComplete="tel"
                    value={phone}
                    onChange={e => setPhone(formatPhoneNumber(e.target.value))}
                    placeholder="0770 123 4567"
                    className="w-full ps-9 pe-4 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border font-mono transition"
                  />
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  {t('auth.phone.hint')}
                </p>
              </div>
            )}

            {/* Password Field with Forgot Password Option */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                  {t('auth.password')} <span className="text-red-500">*</span>
                </label>
                {mode === 'login' && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('forgot')}
                    className="inline-flex items-center min-h-[40px] text-xs font-semibold text-[#711612] hover:text-[#8B1E1A] hover:underline transition"
                  >
                    {t('auth.forgotLink')}
                  </button>
                )}
              </div>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder={t('auth.password.ph')}
                  className="w-full ps-9 pe-10 py-2.5 text-sm border-slate-300 rounded-xl shadow-sm focus:border-[#711612] focus:ring-2 focus:ring-[#711612]/20 border transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Customer ID is linked after sign-up, in My Account */}
            {mode === 'register' && (
              <div data-testid="link-later" className="p-3 rounded-xl bg-amber-50/70 border border-[#D4AF37]/50 text-[11px] text-slate-700 flex items-start gap-2">
                <Hash className="w-3.5 h-3.5 text-[#D4AF37] flex-shrink-0 mt-0.5" />
                <span>{t('auth.linkLater')}</span>
              </div>
            )}

            {/* Submit Action Button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3 px-4 bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#8B1E1A] hover:to-[#711612] text-white font-bold text-sm rounded-xl shadow-lg shadow-red-950/20 transition-all duration-200 flex items-center justify-center gap-2 border border-[#D4AF37]/30 disabled:opacity-60"
              >
                {loading ? (
                  <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                ) : (
                  <>
                    <span>{mode === 'login' ? t('auth.submit.login') : t('auth.submit.register')}</span>
                    <ArrowRight className="w-4 h-4 rtl:rotate-180" />
                  </>
                )}
              </button>
            </div>

            {/* Mode Footer Switch */}
            <div className="text-center pt-3 border-t border-slate-100 text-xs text-slate-600">
              {mode === 'login' ? (
                <p>
                  {t('auth.noAccount')}{' '}
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('register')}
                    className="font-bold text-[#711612] hover:underline"
                  >
                    {t('auth.createLink')}
                  </button>
                </p>
              ) : (
                <p>
                  {t('auth.haveAccount')}{' '}
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('login')}
                    className="font-bold text-[#711612] hover:underline"
                  >
                    {t('auth.signInLink')}
                  </button>
                </p>
              )}
            </div>

          </form>
        )}

      </div>
    </div>
  );
};
