import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Menu, X, Radar } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { Language } from '../../types';

const LANGS: { code: Language; label: string }[] = [
  { code: 'en', label: 'EN' },
  { code: 'ku', label: 'کوردی' },
  { code: 'ar', label: 'عربي' },
];

export const LANDING_NAV = [
  { key: 'landing.nav.home', to: '/' },
  { key: 'landing.nav.services', to: '#services' },
  { key: 'landing.nav.how', to: '#how' },
  { key: 'landing.nav.about', to: '/about' },
  { key: 'landing.nav.contact', to: '/contact' },
];

export function NavItem({ to, className, children, onClick }: { to: string; className?: string; children: React.ReactNode; onClick?: () => void }) {
  if (to.startsWith('#')) {
    return (
      <a href={to} className={className} onClick={onClick}>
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

export default function LandingTopBar() {
  const { t } = useLanguage();
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);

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

  return (
    <header
      className={`fixed inset-x-0 top-0 z-50 transition-[background-color,border-color,backdrop-filter,transform] duration-500 ${hidden && !open ? '-translate-y-full' : ''} ${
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

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
          {LANDING_NAV.map((n) => (
            <NavItem
              key={n.key}
              to={n.to}
              className="ln-link-line flex min-h-[44px] items-center px-3 text-sm font-medium text-white/75 transition-colors hover:text-white"
            >
              {t(n.key)}
            </NavItem>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <LanguageSwitch className="hidden xl:inline-flex" />
          <Link to="/tracking" aria-label={t('landing.trackPackage')} className="ln-btn ln-btn-gold !min-h-[44px] !px-4 text-sm">
            <Radar className="h-4 w-4" aria-hidden />
            <span className="hidden min-[380px]:inline">{t('landing.trackPackage')}</span>
          </Link>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex h-11 w-11 items-center justify-center border border-white/20 text-white xl:hidden"
            aria-label={t('landing.menu')}
            aria-expanded={open}
          >
            <Menu className="h-5 w-5" />
          </button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-[60] xl:hidden" role="dialog" aria-modal="true" aria-label={t('landing.menu')}>
          <button type="button" aria-label={t('landing.closeMenu')} className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 end-0 flex w-[86%] max-w-sm flex-col gap-2 border-s border-white/10 bg-[#070b16] p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <img src="/logo.png" alt="Order Center" width={798} height={817} className="ln-logo-img h-14 w-14 object-contain" />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex h-11 w-11 items-center justify-center border border-white/20 text-white"
                aria-label={t('landing.closeMenu')}
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {LANDING_NAV.map((n) => (
              <NavItem
                key={n.key}
                to={n.to}
                onClick={() => setOpen(false)}
                className="ln-display flex min-h-[56px] items-center border-b border-white/10 px-1 text-3xl text-white/90 hover:text-[#f0d27a] rtl:text-2xl"
              >
                {t(n.key)}
              </NavItem>
            ))}
            <div className="mt-auto pt-6">
              <LanguageSwitch />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
