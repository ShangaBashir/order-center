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
    <div role="group" aria-label={t('landing.language')} className={`inline-flex rounded-full border border-white/15 bg-white/5 p-1 ${className}`}>
      {LANGS.map((l) => (
        <button
          key={l.code}
          type="button"
          lang={l.code === 'ku' ? 'ckb' : l.code}
          onClick={() => setLanguage(l.code)}
          aria-pressed={language === l.code}
          className={`min-h-[44px] min-w-[44px] rounded-full px-3 text-xs font-semibold transition-colors ${
            language === l.code ? 'bg-white text-[#0a1122]' : 'text-white/70 hover:text-white'
          }`}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

export default function LandingTopBar() {
  const { t } = useLanguage();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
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
    <header className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-5 sm:pt-4">
      <div
        className={`mx-auto flex h-16 max-w-7xl items-center justify-between gap-3 rounded-2xl px-3 transition-all duration-300 sm:px-5 lg:h-[72px] ${
          scrolled ? 'ln-glass shadow-[0_20px_50px_-20px_rgba(0,0,0,0.8)]' : 'border border-white/10 bg-white/[0.03] backdrop-blur-md'
        }`}
      >
        <Link to="/" className="flex min-h-[44px] shrink-0 items-center gap-2.5">
          <img src="/logo.png" alt="Order Center" className="h-10 w-10 rounded-xl bg-white object-contain p-1 lg:h-11 lg:w-11" />
          <span className="hidden leading-none sm:block">
            <span className="block text-base font-bold tracking-tight text-white" dir="ltr">Order Center</span>
            <span className="mt-1 block text-[10px] font-medium uppercase tracking-[0.18em] text-white/50">{t('landing.brandSub')}</span>
          </span>
        </Link>

        <nav className="hidden items-center gap-1 lg:flex" aria-label="Main">
          {LANDING_NAV.map((n) => (
            <NavItem
              key={n.key}
              to={n.to}
              className="flex min-h-[44px] items-center rounded-full px-4 text-sm font-medium text-white/75 transition-colors hover:bg-white/5 hover:text-white"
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
            className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-white xl:hidden"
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
              <img src="/logo.png" alt="Order Center" className="h-10 w-10 rounded-xl bg-white object-contain p-1" />
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-white"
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
                className="flex min-h-[52px] items-center rounded-xl px-4 text-lg font-semibold text-white/90 hover:bg-white/5"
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
