import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Search, Package, Globe, X, Menu,
  User as UserIcon, LogOut, ShieldCheck, Hash
} from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import { Language } from '../types';
import { LogoutModal } from './LogoutModal';
import { SearchOverlay } from './SearchOverlay';
import { TrackingModal, TRACKING_OPEN_EVENT } from './TrackingModal';

// ─── Language Config ────────────────────────────────────────────────────────
const LANGUAGES: { code: Language; name: string; nativeName: string; flag: string }[] = [
  { code: 'en', name: 'English', nativeName: 'English', flag: '🇬🇧' },
  { code: 'ku', name: 'Kurdish', nativeName: 'کوردی', flag: '🏳️' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', flag: '🇸🇦' },
];

// ─── Header Component ─────────────────────────────────────────────────────────
const Header: React.FC = () => {
  const { t, language, setLanguage } = useLanguage();
  const { user, isAuthenticated, logout } = useAuth();
  const location = useLocation();

  const isStandardUser = Boolean(isAuthenticated && user && user.role !== 'admin' && (!user.isCustomer || !user.customerId));

  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [trackingOpen, setTrackingOpen] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const [showLogoutModal, setShowLogoutModal] = useState(false);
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

  // Close mobile menu on route change
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location]);

  // Body scroll lock when overlays open
  useEffect(() => {
    if (mobileMenuOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => { document.body.style.overflow = ''; };
  }, [mobileMenuOpen]);

  const navLinks = [
    { path: '/', label: t('nav.home') },
    { path: '/about', label: t('nav.about') },
    { path: '/services', label: t('nav.services') },
    { path: '/offers', label: t('nav.offers') },
    { path: '/products', label: t('nav.products') },
    { path: '/contact', label: t('nav.contact') },
  ];

  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const closeTracking = useCallback(() => setTrackingOpen(false), []);

  // "Track your order" links elsewhere on the page (openTrackingPopup) open this header's popup
  useEffect(() => {
    const onOpen = () => setTrackingOpen(true);
    window.addEventListener(TRACKING_OPEN_EVENT, onOpen);
    return () => window.removeEventListener(TRACKING_OPEN_EVENT, onOpen);
  }, []);

  const isActive = (path: string) =>
    path === '/' ? location.pathname === '/' : location.pathname.startsWith(path);

  return (
    <>
      {/* ─── HEADER ─────────────────────────────────────────────────────────── */}
      <header
        className={`fixed top-0 left-0 right-0 z-40 transition-colors transition-shadow duration-300 ${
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

      <SearchOverlay open={searchOpen} onClose={closeSearch} />

      {/* Track-order popup (shared with the /new top bar) */}
      <TrackingModal open={trackingOpen} onClose={closeTracking} />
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
