import React, { useState, useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Search, Package, Globe, X, Menu,
  ArrowRight, Clock, AlertCircle,
  User as UserIcon, LogOut, ShieldCheck, Hash
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { Language, PublicTrackingData } from '../types';
import { LogoutModal } from './LogoutModal';
import { orderApi } from '../api';
import { formatDisplayDate, formatDateTime } from '../utils/formatters';
import { OrderProgressStepper } from './OrderProgressStepper';
import { accessErrorText, isAccountFixable } from '../utils/accessError';
import { Skeleton, SkeletonRegion, SkeletonStepper } from './skeleton';

// ─── Language Config ────────────────────────────────────────────────────────
const LANGUAGES: { code: Language; name: string; nativeName: string; flag: string }[] = [
  { code: 'en', name: 'English', nativeName: 'English', flag: '🇬🇧' },
  { code: 'ku', name: 'Kurdish', nativeName: 'کوردی', flag: '🏳️' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', flag: '🇸🇦' },
];

// ─── Mock search data ────────────────────────────────────────────────────────
const SEARCH_DATA = [
  { id: '1', title: 'International Shopping', desc: 'Shop from SHEIN, Amazon, AliExpress and more', url: '/services', type: 'service' },
  { id: '2', title: 'International Shipping', desc: 'Fast and reliable worldwide shipping', url: '/services', type: 'service' },
  { id: '3', title: 'Product Sourcing', desc: 'We source any product from global websites', url: '/services', type: 'service' },
  { id: '4', title: 'Order Tracking', desc: 'Real-time tracking for all your orders', url: '/services', type: 'service' },
  { id: '5', title: 'New Customer Offer', desc: '10% off your first order', url: '/offers', type: 'offer' },
  { id: '6', title: 'Wholesale Discount', desc: 'Special rates for bulk orders', url: '/offers', type: 'offer' },
  { id: '7', title: 'About Us', desc: 'Learn about our company and values', url: '/about', type: 'page' },
  { id: '8', title: 'Contact', desc: 'Get in touch with our team', url: '/contact', type: 'page' },
  { id: '9', title: 'SHEIN Shopping', desc: 'Order from SHEIN and we deliver to you', url: '/services', type: 'service' },
  { id: '10', title: 'Alibaba Purchasing', desc: 'Wholesale from Alibaba made easy', url: '/services', type: 'service' },
];

// ─── Header Component ─────────────────────────────────────────────────────────
const Header: React.FC = () => {
  const { t, language, setLanguage, direction } = useLanguage();
  const { user, isAuthenticated, logout } = useAuth();
  const location = useLocation();

  const isStandardUser = Boolean(isAuthenticated && user && user.role !== 'admin' && (!user.isCustomer || !user.customerId));

  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingResult, setTrackingResult] = useState<null | 'found' | 'notfound'>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingData, setTrackingData] = useState<PublicTrackingData | null>(null);
  const [trackingError, setTrackingError] = useState('');
  const [trackingFixable, setTrackingFixable] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const trackingInputRef = useRef<HTMLInputElement>(null);
  const langRef = useRef<HTMLDivElement>(null);

  // Scroll detection
  useEffect(() => {
    const handleScroll = () => setScrolled(window.scrollY > 20);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close dropdowns on outside click
  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Focus search input when opened
  useEffect(() => {
    if (searchOpen) setTimeout(() => searchInputRef.current?.focus(), 100);
  }, [searchOpen]);

  // Focus tracking input when opened
  useEffect(() => {
    if (trackingOpen) setTimeout(() => trackingInputRef.current?.focus(), 100);
  }, [trackingOpen]);

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location]);

  // Body scroll lock when overlays open
  useEffect(() => {
    if (searchOpen || trackingOpen || mobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [searchOpen, trackingOpen, mobileMenuOpen]);

  const navLinks = [
    { path: '/', label: t('nav.home') },
    { path: '/about', label: t('nav.about') },
    { path: '/services', label: t('nav.services') },
    { path: '/offers', label: t('nav.offers') },
    { path: '/products', label: t('nav.products') },
    { path: '/contact', label: t('nav.contact') },
  ];

  // Search filtering
  const searchResults = searchQuery.trim().length > 0
    ? SEARCH_DATA.filter(
        item =>
          item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          item.desc.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : [];

  // Real Tracking submit
  const handleTrack = async () => {
    const q = trackingNumber.trim();
    if (!q) return;
    setTrackingLoading(true);
    setTrackingResult(null);
    setTrackingData(null);
    setTrackingError('');
    setTrackingFixable(false);
    try {
      const data = await orderApi.trackOrder(q);
      setTrackingData(data);
      setTrackingResult('found');
    } catch (err: any) {
      setTrackingResult('notfound');
      setTrackingError(accessErrorText(err, t, 'Order not found. Please verify your Order ID or Tracking Number.'));
      setTrackingFixable(isAccountFixable(err));
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleCloseTracking = () => {
    setTrackingOpen(false);
    setTrackingResult(null);
    setTrackingNumber('');
    setTrackingData(null);
    setTrackingError('');
    setTrackingFixable(false);
  };

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <>
      {/* ─── HEADER ─────────────────────────────────────────────────────────── */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 transition-all duration-300 ${
          scrolled
            ? 'bg-white/95 backdrop-blur-md shadow-premium'
            : 'bg-white'
        }`}
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16 lg:h-20">

            {/* Logo */}
            <Link to="/" className="flex items-center gap-3 group flex-shrink-0">
              <img
                src="/logo.png"
                alt="OrderCenter Logo"
                className="h-12 lg:h-14 w-auto object-contain transition-transform duration-300 group-hover:scale-105"
              />
              <div className="hidden sm:block">
                <div className="font-display font-bold text-brand text-lg lg:text-xl leading-none tracking-tight">
                  Order Center
                </div>
                <div className="text-[10px] text-charcoal-lighter font-medium tracking-[0.15em] uppercase leading-none mt-0.5">
                  {t('pub.brandTag')}
                </div>
              </div>
            </Link>

            {/* Desktop Navigation */}
            <nav className="hidden lg:flex items-center gap-1">
              {navLinks.map(link => (
                <Link
                  key={link.path}
                  to={link.path}
                  className={`nav-link px-4 py-2.5 rounded-sm ${isActive(link.path) ? 'active' : ''}`}
                >
                  {link.label}
                </Link>
              ))}
            </nav>

            {/* Right Icons */}
            <div className="flex items-center gap-1">
              {/* Search */}
              <button
                id="header-search-btn"
                onClick={() => setSearchOpen(true)}
                title={t('pub.hdr.search')}
                aria-label={t('pub.hdr.search')}
                className="w-10 h-10 lg:w-11 lg:h-11 flex items-center justify-center rounded-sm text-charcoal-light hover:text-brand hover:bg-brand/8 transition-all duration-200"
              >
                <Search className="w-[18px] h-[18px]" />
              </button>

              {/* Tracking (Hidden for Standard Users) */}
              {!isStandardUser && (
                <button
                  id="header-tracking-btn"
                  onClick={() => setTrackingOpen(true)}
                  title={t('footer.track')}
                  aria-label={t('footer.track')}
                  className="w-10 h-10 lg:w-11 lg:h-11 flex items-center justify-center rounded-sm text-charcoal-light hover:text-brand hover:bg-brand/8 transition-all duration-200"
                >
                  <Package className="w-[18px] h-[18px]" />
                </button>
              )}

              {/* Language */}
              <div ref={langRef} className="relative">
                <button
                  id="header-lang-btn"
                  onClick={() => setLangOpen(!langOpen)}
                  // Always also says "Language", so a visitor who cannot read the current language finds it
                  title={language === 'en' ? 'Language' : `${t('pub.hdr.lang')} · Language`}
                  aria-label={language === 'en' ? 'Language' : `${t('pub.hdr.lang')} · Language`}
                  className="w-10 h-10 lg:w-11 lg:h-11 flex items-center justify-center rounded-sm text-charcoal-light hover:text-brand hover:bg-brand/8 transition-all duration-200"
                >
                  <Globe className="w-[18px] h-[18px]" />
                </button>

                {langOpen && (
                  <div className="dropdown right-0 top-full mt-2 w-36 py-1">
                    {LANGUAGES.map(lang => (
                      <button
                        key={lang.code}
                        onClick={() => { setLanguage(lang.code); setLangOpen(false); }}
                        className={`w-full flex items-center justify-between px-4 py-2.5 text-sm hover:bg-bg transition-colors duration-150 ${
                          language === lang.code ? 'text-brand font-semibold bg-brand/5' : 'text-charcoal'
                        }`}
                      >
                        <span>{lang.nativeName}</span>
                        {language === lang.code && (
                          <span className="w-1.5 h-1.5 rounded-full bg-brand" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* User Account / Sign In */}
              {isAuthenticated && user ? (
                <Link
                  to="/account"
                  id="header-user-btn"
                  title={t('account.title')}
                  aria-label={t('account.title')}
                  className="w-10 h-10 lg:w-11 lg:h-11 flex items-center justify-center rounded-sm text-charcoal-light hover:text-brand hover:bg-brand/8 transition-all duration-200"
                >
                  <div className="w-7 h-7 rounded-full bg-gradient-to-br from-[#711612] to-[#8B1E1A] text-white flex items-center justify-center font-bold text-xs shadow-sm">
                    {user.name ? user.name.charAt(0).toUpperCase() : 'U'}
                  </div>
                </Link>
              ) : (
                <Link
                  to="/login"
                  id="header-user-btn"
                  title={t('auth.tab.login')}
                  aria-label={t('auth.tab.login')}
                  className="w-10 h-10 lg:w-11 lg:h-11 flex items-center justify-center rounded-sm text-charcoal-light hover:text-brand hover:bg-brand/8 transition-all duration-200"
                >
                  <UserIcon className="w-[18px] h-[18px]" />
                </Link>
              )}

              {/* Hamburger (mobile) */}
              <button
                id="mobile-menu-btn"
                onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
                aria-label={t('pub.hdr.menu')}
                className="lg:hidden w-10 h-10 flex items-center justify-center rounded-sm text-charcoal-light hover:text-brand hover:bg-brand/8 transition-all duration-200 ms-1"
              >
                {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile Menu */}
        {mobileMenuOpen && (
          <div className="lg:hidden border-t border-bg-dark bg-white shadow-card animate-slide-down">
            <nav className="max-w-7xl mx-auto px-4 py-4 flex flex-col gap-1">
              {navLinks.map(link => (
                <Link
                  key={link.path}
                  to={link.path}
                  className={`px-4 py-3 rounded-sm text-sm font-medium transition-colors duration-200 ${
                    isActive(link.path)
                      ? 'bg-brand/8 text-brand'
                      : 'text-charcoal-light hover:bg-bg hover:text-brand'
                  }`}
                >
                  {link.label}
                </Link>
              ))}

              {/* Mobile Auth button */}
              <div className="pt-3 mt-2 border-t border-slate-200">
                {isAuthenticated && user ? (
                  <div className="space-y-2">
                    <Link
                      to="/account"
                      onClick={() => setMobileMenuOpen(false)}
                      className="block px-4 py-2.5 bg-slate-50 hover:bg-slate-100 rounded-xl transition"
                    >
                      <div className="flex items-center justify-between">
                        <div className="font-bold text-sm text-slate-900">{user.name}</div>
                        <span className="text-[11px] font-semibold text-[#711612]">{t('pub.menu.viewAccount')} <span className="inline-block rtl:rotate-180">→</span></span>
                      </div>
                      <div className="text-xs text-slate-500">{user.email}</div>
                      {user.customerId && (
                        <div className="inline-flex items-center gap-1 px-2 py-0.5 mt-1 rounded bg-amber-50 border border-amber-200 text-[#711612] text-[10px] font-mono font-bold">
                          <Hash className="w-3 h-3 text-[#D4AF37]" />
                          <span>{user.customerId}</span>
                        </div>
                      )}
                    </Link>
                    {user.role === 'admin' && (
                      <Link
                        to="/admin"
                        onClick={() => setMobileMenuOpen(false)}
                        className="flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <ShieldCheck className="w-4 h-4 text-[#711612]" />
                        <span>{t('pub.menu.admin')}</span>
                      </Link>
                    )}
                    <button
                      onClick={() => { setMobileMenuOpen(false); setShowLogoutModal(true); }}
                      className="w-full flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-red-600 hover:bg-red-50 text-start"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{t('pub.menu.signOut')}</span>
                    </button>
                  </div>
                ) : (
                  <Link
                    to="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-sm font-bold text-white bg-gradient-to-r from-[#711612] to-[#8B1E1A] shadow"
                  >
                    <UserIcon className="w-4 h-4 text-[#D4AF37]" />
                    <span>{t('pub.menu.signIn')}</span>
                  </Link>
                )}
              </div>
            </nav>
          </div>
        )}
      </header>

      {/* ─── SEARCH OVERLAY ──────────────────────────────────────────────────── */}
      {searchOpen && (
        <div className="overlay" onClick={() => { setSearchOpen(false); setSearchQuery(''); }}>
          <div
            className="modal w-full max-w-2xl mx-4"
            onClick={e => e.stopPropagation()}
          >
            {/* Search Input */}
            <div className="flex items-center gap-3 p-5 border-b border-bg-dark">
              <Search className="w-5 h-5 text-charcoal-lighter flex-shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={t('search.placeholder')}
                className="flex-1 text-base text-charcoal placeholder-charcoal-lighter/60 outline-none bg-transparent"
                dir={direction}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                  className="p-1 px-2.5 py-1 text-xs font-medium text-charcoal-lighter hover:text-red-600 bg-bg hover:bg-red-50 rounded transition-colors flex items-center gap-1 flex-shrink-0"
                  title="Clear text"
                >
                  <X className="w-3.5 h-3.5" />
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => { setSearchOpen(false); setSearchQuery(''); }}
                className="p-1.5 hover:text-brand hover:bg-bg rounded transition-colors flex-shrink-0 ml-1"
                title="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Results */}
            {searchQuery.trim().length > 0 && (
              <div className="p-5 max-h-96 overflow-y-auto">
                {searchResults.length > 0 ? (
                  <div className="flex flex-col gap-1">
                    {searchResults.map(result => (
                      <Link
                        key={result.id}
                        to={result.url}
                        onClick={() => { setSearchOpen(false); setSearchQuery(''); }}
                        className="flex items-start gap-3 p-3 rounded-sm hover:bg-bg transition-colors duration-150 group"
                      >
                        <div className={`mt-0.5 w-7 h-7 rounded-sm flex items-center justify-center flex-shrink-0 ${
                          result.type === 'service' ? 'bg-brand/10 text-brand' :
                          result.type === 'offer' ? 'bg-gold/20 text-gold-dark' :
                          'bg-charcoal/10 text-charcoal'
                        }`}>
                          {result.type === 'service' ? <Package className="w-3.5 h-3.5" /> :
                           result.type === 'offer' ? <span className="text-[10px] font-bold">%</span> :
                           <Globe className="w-3.5 h-3.5" />}
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-charcoal group-hover:text-brand transition-colors">
                            {result.title}
                          </div>
                          <div className="text-xs text-charcoal-lighter">{result.desc}</div>
                        </div>
                        <ArrowRight className="w-4 h-4 text-charcoal-lighter ml-auto self-center opacity-0 group-hover:opacity-100 transition-opacity" />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-charcoal-lighter">
                    <Search className="w-10 h-10 mx-auto mb-3 opacity-30" />
                    <p className="text-sm">{t('search.noresult')}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ─── TRACKING OVERLAY ────────────────────────────────────────────────── */}
      {trackingOpen && (
        <div className="overlay" onClick={handleCloseTracking}>
          <div
            className="modal w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto"
            onClick={e => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between p-5 border-b border-bg-dark">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-sm bg-brand/10 flex items-center justify-center">
                  <Package className="w-4 h-4 text-brand" />
                </div>
                <h2 className="font-display font-bold text-charcoal text-lg">
                  {t('tracking.title')}
                </h2>
              </div>
              <button
                onClick={handleCloseTracking}
                className="p-1.5 hover:text-brand transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Tracking Input */}
            <div className="p-5 space-y-4">
              {isStandardUser && (
                <div className="p-3.5 rounded-sm bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-center justify-between gap-3">
                  <span>
                    You are signed in as a <strong>Standard User</strong>. Orders and live tracking are restricted to verified customers.
                  </span>
                  <Link
                    to="/account"
                    onClick={handleCloseTracking}
                    className="text-brand font-bold underline hover:opacity-80 flex-shrink-0"
                  >
                    Become a Customer
                  </Link>
                </div>
              )}
              <div className="flex gap-3">
                <input
                  ref={trackingInputRef}
                  type="text"
                  value={trackingNumber}
                  onChange={e => setTrackingNumber(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleTrack()}
                  placeholder={t('tracking.placeholder')}
                  className="input-field flex-1 font-mono font-medium"
                  dir={direction}
                />
                <button
                  onClick={handleTrack}
                  disabled={trackingLoading || !trackingNumber.trim()}
                  className="btn-primary whitespace-nowrap disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {trackingLoading ? (
                    <span className="flex items-center gap-2">
                      <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                      Tracking...
                    </span>
                  ) : t('tracking.btn')}
                </button>
              </div>

              {/* While tracking: the result as a skeleton (8 info boxes + the stepper) */}
              {trackingLoading && (
                <SkeletonRegion name="header-track-result" className="mt-5 space-y-4">
                  <div aria-hidden="true" className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {[0, 1, 2, 3, 4, 5, 6, 7].map(i => (
                      <div key={i} className={`p-3 rounded-sm bg-bg border border-bg-dark space-y-1.5 ${i === 3 ? 'sm:col-span-2' : ''}`}>
                        <Skeleton className="h-2.5 w-16" />
                        <Skeleton className="h-4 w-24 max-w-full" />
                      </div>
                    ))}
                  </div>
                  <div aria-hidden="true" className="border border-bg-dark rounded-sm p-4 bg-white space-y-4">
                    <Skeleton className="h-4 w-32" />
                    <SkeletonStepper variant="full" />
                  </div>
                  <div aria-hidden="true" className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                    <Skeleton className="h-3 w-40" />
                    <Skeleton className="h-3 w-48" />
                  </div>
                </SkeletonRegion>
              )}

              {/* Result: Not Found or Forbidden */}
              {trackingResult === 'notfound' && (
                <div className="mt-4 p-4 rounded-sm bg-red-50 border border-red-200 flex items-center gap-3">
                  <AlertCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
                  <div>
                    <p className="text-sm font-semibold text-red-700">{t('access.title')}</p>
                    <p className="text-xs text-red-500">{trackingError || 'Please check your Order ID or Tracking Number and try again.'}</p>
                    {trackingFixable && (
                      <Link
                        to="/account"
                        onClick={handleCloseTracking}
                        className="inline-block mt-2 text-xs font-bold text-brand underline"
                      >
                        {t('access.openAccount')}
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {/* Result: Found */}
              {trackingResult === 'found' && trackingData && (
                <div className="mt-5 animate-fade-in space-y-4">
                  {/* Order Info Grid */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        {t('tracking.order')}
                      </div>
                      <div className="text-sm font-bold font-mono text-brand truncate" title={trackingData.orderId}>
                        {trackingData.orderId}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        Customer
                      </div>
                      <div className="text-sm font-semibold text-charcoal truncate" title={trackingData.customerName || 'Customer'}>
                        {trackingData.customerName || 'Customer'}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        {t('tracking.status')}
                      </div>
                      <div className="text-sm font-bold text-gold-dark">
                        {trackingData.status}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark sm:col-span-2">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        {t('tracking.product')}
                      </div>
                      <div className="text-sm font-semibold text-charcoal truncate" title={trackingData.productName}>
                        {trackingData.productName}
                        {trackingData.quantity > 1 ? ` (x${trackingData.quantity})` : ''}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        {t('tracking.estimated')}
                      </div>
                      <div className="text-sm font-semibold text-brand">
                        {formatDisplayDate(trackingData.estimatedDelivery)}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        {t('tracking.origin')}
                      </div>
                      <div className="text-sm font-semibold text-charcoal">
                        {trackingData.originCountry || 'China'}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        {t('tracking.destination')}
                      </div>
                      <div className="text-sm font-semibold text-charcoal">
                        {trackingData.destinationCountry || 'Iraq'}
                      </div>
                    </div>

                    <div className="p-3 rounded-sm bg-bg border border-bg-dark">
                      <div className="text-[10px] font-semibold text-charcoal-lighter tracking-widest uppercase mb-1">
                        Shipping Method
                      </div>
                      <div className="text-sm font-semibold text-charcoal">
                        {trackingData.shippingMethod || 'Express Air'}
                      </div>
                    </div>
                  </div>

                  {/* Real Status Timeline */}
                  <div className="border border-bg-dark rounded-sm p-4 bg-white">
                    <h3 className="text-sm font-semibold text-charcoal mb-4 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-brand" />
                      Order Timeline
                    </h3>
                    <OrderProgressStepper
                      status={trackingData.status}
                      statusHistory={trackingData.statusHistory}
                      estimatedDelivery={trackingData.estimatedDelivery}
                      variant="full"
                    />
                  </div>

                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                    <p className="text-xs text-charcoal-lighter">
                      {t('tracking.updated')}: {trackingData.updatedAt ? formatDateTime(trackingData.updatedAt) : 'Recently'}
                    </p>
                    <Link
                      to={`/tracking?id=${encodeURIComponent(trackingData.orderId)}`}
                      onClick={handleCloseTracking}
                      className="inline-flex items-center gap-2 text-xs font-bold text-brand hover:text-brand-dark hover:underline transition"
                    >
                      <span>View Full Live Tracking Page</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {/* Logout Confirmation Modal */}
      <LogoutModal
        isOpen={showLogoutModal}
        onClose={() => setShowLogoutModal(false)}
        onConfirm={() => {
          logout();
          setShowLogoutModal(false);
        }}
      />
    </>
  );
};

export default Header;
