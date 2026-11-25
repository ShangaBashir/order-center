import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Hash, LogIn, LogOut, Menu, Radar, Search, ShieldCheck, User as UserIcon, UserPlus, X } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { useAuth } from '../../context/AuthContext';
import { Language } from '../../types';
import { LogoutModal } from '../LogoutModal';
import { SearchOverlay } from '../SearchOverlay';
import { TrackingModal, useTrackingPopup, openTrackingPopup } from '../TrackingModal';
import { scrollToY } from './motion';
import { usePhoneDesign } from './MobileSections';

const LANGS: { code: Language; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'ku', label: 'کوردی' },
  { code: 'ar', label: 'عربي' },
];

// Services and How it works scroll to their sections on this page (the same on the top bar, the
// mobile menu and the footer); the rest are the site's own pages.
export const LANDING_NAV = [
  { key: 'landing.nav.home', to: '/' },
  { key: 'landing.nav.services', to: '#services' },
  { key: 'landing.nav.how', to: '#how' },
  { key: 'landing.nav.about', to: '/about' },
  { key: 'landing.nav.contact', to: '/contact' },
];

/** Scrolls to a section of /new (through the smooth scroller when it runs), under the top bar. */
export function scrollToSection(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  scrollToY(el.getBoundingClientRect().top + window.scrollY - 80);
}

export function NavItem({ to, className, children, onClick }: { to: string; className?: string; children: React.ReactNode; onClick?: () => void }) {
  if (to.startsWith('#')) {
    return (
      <a
        href={to}
        className={className}
        onClick={(e) => {
          e.preventDefault();
          onClick?.();
          // after the mobile menu has closed and unlocked the page scroll
          requestAnimationFrame(() => scrollToSection(to.slice(1)));
        }}
      >
        {children}
      </a>
    );
  }
  return (
    <Link to={to} className={className} onClick={onClick}>
      {children}
    </Link>
  );
}

export function LanguageSwitch({ className = '' }: { className?: string }) {
  const { language, setLanguage, t } = useLanguage();
  return (
    <div role="group" aria-label={t('landing.language')} className={`inline-flex items-center ${className}`}>
      {LANGS.map((l, i) => (
        <span key={l.code} className="flex items-center">
          {i > 0 && <span className="h-3 w-px bg-white/20" aria-hidden />}
          <button
            type="button"
            lang={l.code === 'ku' ? 'ckb' : l.code}
            onClick={() => setLanguage(l.code)}
            aria-pressed={language === l.code}
            className={`relative min-h-[44px] min-w-[44px] px-2.5 text-xs font-bold transition-colors ${
              language === l.code ? 'text-[#f0d27a]' : 'text-white/60 hover:text-white'
            }`}
          >
            {l.label}
            {language === l.code && <span className="absolute inset-x-2.5 bottom-2 h-px bg-[#d4af37]" aria-hidden />}
          </button>
        </span>
      ))}
    </div>
  );
}

/** Avatar initial of the signed-in user (same as the site header). */
function Avatar({ name, className = '' }: { name?: string; className?: string }) {
  return (
    <span className={`flex items-center justify-center rounded-full bg-gradient-to-br from-[#711612] to-[#8B1E1A] font-bold text-white ${className}`} aria-hidden>
      {name ? name.charAt(0).toUpperCase() : 'U'}
    </span>
  );
}

/**
 * Account button of the top bar. Signed out: Sign in / Create account. Signed in: the avatar with
 * My Account (and Admin Dashboard for admins) and Sign out. Same session (AuthContext) and the
 * same sign-out confirmation as the site header.
 */
function AccountMenu({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useLanguage();
  const { user, isAuthenticated } = useAuth();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const signedIn = Boolean(isAuthenticated && user);
  const item = 'flex min-h-[44px] items-center gap-3 px-4 text-sm text-white/80 hover:bg-white/5 hover:text-white';

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        data-testid="landing-account-btn"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={signedIn ? t('account.title') : t('auth.tab.login')}
        title={signedIn ? t('account.title') : t('auth.tab.login')}
        className="flex h-11 w-11 items-center justify-center border border-white/20 text-white transition-colors hover:border-[#d4af37]/60 hover:text-[#f0d27a]"
      >
        {signedIn ? <Avatar name={user?.name} className="h-7 w-7 text-xs" /> : <UserIcon className="h-[18px] w-[18px]" aria-hidden />}
      </button>
      {open && (
        <div role="menu" data-testid="landing-account-menu" className="absolute end-0 top-full mt-2 w-64 border border-white/10 bg-[#070b16]/95 py-1 shadow-2xl backdrop-blur-xl">
          {signedIn && user ? (
            <>
              <div className="border-b border-white/10 px-4 py-3">
                <div className="truncate text-sm font-semibold text-white">{user.name}</div>
                <div className="truncate text-xs text-white/50"><bdi dir="ltr">{user.email}</bdi></div>
                {user.customerId && (
                  <div className="mt-1 inline-flex items-center gap-1 font-mono text-[11px] font-bold text-[#f0d27a]">
                    <Hash className="h-3 w-3" aria-hidden />
                    <bdi dir="ltr">{user.customerId}</bdi>
                  </div>
                )}
              </div>
              <Link role="menuitem" to="/account" className={item} onClick={() => setOpen(false)}>
                <UserIcon className="h-4 w-4 text-[#d4af37]" aria-hidden />
                {t('account.title')}
              </Link>
              {user.role === 'admin' && (
                <Link role="menuitem" to="/admin" className={item} onClick={() => setOpen(false)}>
                  <ShieldCheck className="h-4 w-4 text-[#d4af37]" aria-hidden />
                  {t('pub.menu.admin')}
                </Link>
              )}
              <button
                type="button"
                role="menuitem"
                className={`${item} w-full text-start text-red-300 hover:text-red-200`}
                onClick={() => {
                  setOpen(false);
                  onSignOut();
                }}
              >
                <LogOut className="h-4 w-4" aria-hidden />
                {t('pub.menu.signOut')}
              </button>
            </>
          ) : (
            <>
              <Link role="menuitem" to="/login" className={item} onClick={() => setOpen(false)}>
                <LogIn className="h-4 w-4 text-[#d4af37]" aria-hidden />
                {t('auth.tab.login')}
              </Link>
              <Link role="menuitem" to="/register" className={item} onClick={() => setOpen(false)}>
                <UserPlus className="h-4 w-4 text-[#d4af37]" aria-hidden />
                {t('auth.tab.register')}
              </Link>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** The account part of the mobile menu: the same choices as the account button. */
function MobileAccount({ onNavigate, onSignOut }: { onNavigate: () => void; onSignOut: () => void }) {
  const { t } = useLanguage();
  const { user, isAuthenticated } = useAuth();
  if (!isAuthenticated || !user) {
    return (
      <div className="grid grid-cols-2 gap-2">
        <Link to="/login" onClick={onNavigate} className="ln-btn ln-btn-gold !min-h-[48px] !px-3 text-sm">
          <LogIn className="h-4 w-4" aria-hidden />
          {t('auth.tab.login')}
        </Link>
        <Link to="/register" onClick={onNavigate} className="flex min-h-[48px] items-center justify-center gap-2 border border-white/20 px-3 text-sm font-semibold text-white">
          <UserPlus className="h-4 w-4" aria-hidden />
          {t('auth.tab.register')}
        </Link>
      </div>
    );
  }
  return (
    <div className="grid gap-1">
      <Link to="/account" onClick={onNavigate} className="flex min-h-[56px] items-center gap-3 border border-white/10 bg-white/5 px-3 py-2">
        <Avatar name={user.name} className="h-9 w-9 shrink-0 text-sm" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-white">{user.name}</span>
          <span className="block truncate text-xs text-white/50"><bdi dir="ltr">{user.email}</bdi></span>
        </span>
        <span className="shrink-0 text-xs font-semibold text-[#f0d27a]">{t('account.title')}</span>
      </Link>
      {user.role === 'admin' && (
        <Link to="/admin" onClick={onNavigate} className="flex min-h-[44px] items-center gap-2 px-3 text-sm font-semibold text-white/80">
          <ShieldCheck className="h-4 w-4 text-[#d4af37]" aria-hidden />
          {t('pub.menu.admin')}
        </Link>
      )}
      <button type="button" onClick={onSignOut} className="flex min-h-[44px] items-center gap-2 px-3 text-start text-sm font-semibold text-red-300">
        <LogOut className="h-4 w-4" aria-hidden />
        {t('pub.menu.signOut')}
      </button>
    </div>
  );
}

export default function LandingTopBar() {
  const { t } = useLanguage();
  const { logout } = useAuth();
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [trackingOpen, setTrackingOpen] = useTrackingPopup();
  const [logoutOpen, setLogoutOpen] = useState(false);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const closeTracking = useCallback(() => setTrackingOpen(false), [setTrackingOpen]);
  const closeMenu = useCallback(() => setOpen(false), []);
  // phones (switch newLandingPhoneDesign): the menu is a bottom sheet that can be dragged down to close
  const sheet = usePhoneDesign();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const onHandleDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, dy: 0 };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    if (panel.current) panel.current.style.transition = 'none';
  };
  const onHandleMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !panel.current) return;
    d.dy = Math.max(0, e.clientY - d.y);
    panel.current.style.transform = `translate3d(0, ${d.dy}px, 0)`;
  };
  const onHandleUp = () => {
    const d = drag.current;
    drag.current = null;
    const el = panel.current;
    if (!el) return;
    el.style.transition = '';
    el.style.transform = '';
    if (d && d.dy > 80) closeMenu();
  };
  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 24);
      if (Math.abs(y - lastY) > 6) {
        setHidden(y > lastY && y > 400);
        lastY = y;
      }
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.body.classList.add('ln-noscroll');
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('ln-noscroll');
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const iconBtn =
    'flex h-11 w-11 items-center justify-center border border-white/20 text-white transition-colors hover:border-[#d4af37]/60 hover:text-[#f0d27a]';

  return (
    <>
    <header
      data-testid="landing-topbar"
      className={`fixed inset-x-0 top-0 z-50 transition-[background-color,border-color,backdrop-filter,transform] duration-500 ${hidden && !open ? '-translate-y-[calc(100%+48px)]' : ''} ${
        scrolled ? 'border-b border-white/10 bg-[#05070d]/80 backdrop-blur-xl' : 'border-b border-transparent bg-gradient-to-b from-[#04060c]/80 to-transparent'
      }`}
    >
      <div className={`mx-auto flex max-w-[1400px] items-center justify-between gap-3 px-4 transition-[height] duration-500 sm:px-8 lg:px-12 ${scrolled ? 'h-[68px] lg:h-[76px]' : 'h-[76px] lg:h-[92px]'}`}>
        <Link to="/" className="flex min-h-[44px] shrink-0 items-center gap-3">
          <img
            src="/logo.png"
            alt="Order Center"
            width={798}
            height={817}
            className={`ln-logo-img object-contain transition-[width,height] duration-500 ${scrolled ? 'h-[50px] w-[50px]' : 'h-[54px] w-[54px] lg:h-[60px] lg:w-[60px]'}`}
          />
          <span className="hidden leading-none sm:block">
            <span className="block text-lg font-semibold tracking-tight text-white" dir="ltr">Order Center</span>
            <span className="mt-1 block text-[10px] font-medium uppercase tracking-[0.18em] text-white/60">{t('landing.brandSub')}</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 xl:flex" aria-label="Main">
          {LANDING_NAV.map((n) => (
            <NavItem
              key={n.key}
              to={n.to}
              className="ln-link-line flex min-h-[44px] items-center whitespace-nowrap px-3 text-sm font-medium text-white/75 transition-colors hover:text-white"
            >
              {t(n.key)}
            </NavItem>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <LanguageSwitch className="hidden xl:inline-flex" />
          <button
            type="button"
            data-testid="landing-search-btn"
            onClick={() => setSearchOpen(true)}
            aria-label={t('pub.hdr.search')}
            title={t('pub.hdr.search')}
            className={`${iconBtn} hidden sm:flex md:hidden xl:flex`}
          >
            <Search className="h-[18px] w-[18px]" aria-hidden />
          </button>
          <button
            type="button"
            data-testid="landing-track-btn"
            onClick={openTrackingPopup}
            aria-label={t('landing.trackPackage')}
            className="ln-btn ln-btn-gold !min-h-[44px] !px-4 text-sm"
          >
            <Radar className="h-4 w-4" aria-hidden />
            <span className="hidden min-[380px]:inline">{t('landing.trackPackage')}</span>
          </button>
          <div className="hidden sm:block md:hidden xl:block">
            <AccountMenu onSignOut={() => setLogoutOpen(true)} />
          </div>
          <button
            type="button"
            data-testid="landing-menu-btn"
            onClick={() => setOpen(true)}
            className={`${iconBtn} xl:hidden`}
            aria-label={t('landing.menu')}
            aria-expanded={open}
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-[60] xl:hidden" role="dialog" aria-modal="true" aria-label={t('landing.menu')} data-testid="landing-mobile-menu">
          <button type="button" aria-label={t('landing.closeMenu')} className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={closeMenu} />
          <div ref={panel} data-lenis-prevent className={`absolute inset-y-0 end-0 flex w-[86%] max-w-sm flex-col gap-2 overflow-y-auto border-s border-white/10 bg-[#070b16] p-5 shadow-2xl ${sheet ? 'ln-sheet' : ''}`}>
            {sheet && (
              <div
                className="ln-sheet-handle"
                onPointerDown={onHandleDown}
                onPointerMove={onHandleMove}
                onPointerUp={onHandleUp}
                onPointerCancel={onHandleUp}
                aria-hidden
              >
                <span />
              </div>
            )}
            <div className="ln-sheet-head mb-2 flex items-center justify-between">
              <img src="/logo.png" alt="Order Center" width={798} height={817} className="ln-logo-img h-14 w-14 object-contain" />
              <button type="button" onClick={closeMenu} className={iconBtn} aria-label={t('landing.closeMenu')}>
                <X className="h-5 w-5" />
              </button>
            </div>
            {LANDING_NAV.map((n) => (
              <NavItem
                key={n.key}
                to={n.to}
                onClick={closeMenu}
                className="ln-display flex min-h-[52px] items-center border-b border-white/10 px-1 text-2xl text-white/90 hover:text-[#f0d27a] rtl:text-xl"
              >
                {t(n.key)}
              </NavItem>
            ))}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  openTrackingPopup();
                }}
                className="ln-btn ln-btn-gold !min-h-[48px] !px-3 text-sm"
              >
                <Radar className="h-4 w-4" aria-hidden />
                {t('landing.trackPackage')}
              </button>
              <button
                type="button"
                onClick={() => {
                  closeMenu();
                  setSearchOpen(true);
                }}
                className="flex min-h-[48px] items-center justify-center gap-2 border border-white/20 px-3 text-sm font-semibold text-white"
              >
                <Search className="h-4 w-4" aria-hidden />
                {t('pub.hdr.search')}
              </button>
            </div>
            <div className="mt-2">
              <MobileAccount
                onNavigate={closeMenu}
                onSignOut={() => {
                  closeMenu();
                  setLogoutOpen(true);
                }}
              />
            </div>
            <div className="ln-sheet-lang mt-auto pt-6">
              <LanguageSwitch />
            </div>
          </div>
        </div>
      )}
    </header>

    {/* The same popups as the site header: search, track order, sign-out confirmation */}
    <SearchOverlay open={searchOpen} onClose={closeSearch} />
    <TrackingModal open={trackingOpen} onClose={closeTracking} />
    <LogoutModal
      isOpen={logoutOpen}
      onClose={() => setLogoutOpen(false)}
      onConfirm={() => {
        logout();
        setLogoutOpen(false);
      }}
    />
    </>
  );
}
