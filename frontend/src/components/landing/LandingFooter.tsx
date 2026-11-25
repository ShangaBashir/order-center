import { Link } from 'react-router-dom';
import { Mail, MapPin, MessageCircle, Phone } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import { LANDING_NAV, LanguageSwitch, NavItem } from './LandingTopBar';
import { openTrackingPopup } from '../TrackingModal';
import { safeUrl } from '../../utils/safeUrl';
import type { LandingContent } from './useLandingContent';
import { SkelBar } from './Skeleton';

// Dark footer for the new landing page (the shared Footer is the light site's).
export default function LandingFooter({ data }: { data: LandingContent }) {
  const { t } = useLanguage();
  const year = new Date().getFullYear();
  const phones = [data.phone, data.secondaryPhone].filter(Boolean);
  const link = 'inline-flex min-h-[44px] min-w-[44px] items-center px-2 -mx-2 text-sm text-white/70 hover:text-white';

  return (
    <footer className="relative border-t border-white/10 bg-[#03050a]">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-16 sm:px-6 md:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1.2fr] lg:px-8">
        <div>
          <Link to="/" className="inline-flex min-h-[44px] items-center gap-4">
            <img src="/logo.png" alt="Order Center" width={798} height={817} loading="lazy" className="ln-logo-img h-20 w-20 object-contain sm:h-24 sm:w-24" />
            <span className="ln-display text-3xl text-white" dir="ltr">Order Center</span>
          </Link>
          <p className="mt-5 max-w-sm text-sm leading-relaxed text-white/55">{data.footerText}</p>
          <LanguageSwitch className="mt-6" />
        </div>

        <nav aria-label={t('landing.footer.links')} className="grid grid-cols-2 gap-6">
          {/* The same destinations as the site footer: its pages, then the customer links */}
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d4af37]">{t('landing.footer.links')}</h2>
            <ul className="mt-4 grid gap-1">
              {LANDING_NAV.map((n) => (
                <li key={n.key}>
                  <NavItem to={n.to} className={link}>
                    {t(n.key)}
                  </NavItem>
                </li>
              ))}
              <li>
                <Link to="/offers" className={link}>{t('nav.offers')}</Link>
              </li>
              <li>
                <Link to="/products" className={link}>{t('nav.products')}</Link>
              </li>
            </ul>
          </div>
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d4af37]">{t('footer.customer')}</h2>
            <ul className="mt-4 grid gap-1">
              <li>
                <button type="button" data-testid="footer-track-btn" onClick={openTrackingPopup} className={`${link} text-start`}>
                  {t('landing.trackPackage')}
                </button>
              </li>
              <li>
                <Link to="/contact" className={link}>{t('footer.faq')}</Link>
              </li>
              <li>
                <Link to="/contact" className={link}>{t('footer.support')}</Link>
              </li>
            </ul>
          </div>
        </nav>

        <div>
          <h2 className="text-xs font-semibold uppercase tracking-[0.2em] text-[#d4af37]">{t('landing.footer.contact')}</h2>
          {!data.loaded && (
            <ul className="mt-4 grid gap-1" aria-hidden>
              {[28, 28, 20, 44].map((w, i) => (
                <li key={i} className="flex min-h-[44px] items-center gap-3">
                  <SkelBar className="h-4 w-4" />
                  <SkelBar className="h-3.5" style={{ width: `${w * 0.25}rem` }} />
                </li>
              ))}
            </ul>
          )}
          <ul className={`mt-4 grid gap-1 text-sm text-white/70 ${data.loaded ? '' : 'hidden'}`}>
            {phones.map((p) => (
              <li key={p}>
                <a href={data.telHref(p)} className="inline-flex min-h-[44px] items-center gap-3 hover:text-white">
                  <Phone className="h-4 w-4 text-white/40" aria-hidden />
                  <bdi dir="ltr">{p}</bdi>
                </a>
              </li>
            ))}
            <li>
              <a href={data.whatsappHref} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-[44px] items-center gap-3 hover:text-white">
                <MessageCircle className="h-4 w-4 text-white/40" aria-hidden />
                WhatsApp
              </a>
            </li>
            {data.email && (
              <li>
                <a href={`mailto:${data.email}`} className="inline-flex min-h-[44px] items-center gap-3 break-all hover:text-white">
                  <Mail className="h-4 w-4 shrink-0 text-white/40" aria-hidden />
                  <bdi dir="ltr">{data.email}</bdi>
                </a>
              </li>
            )}
            {data.location && (
              <li>
                <a href={safeUrl(data.mapUrl)} target="_blank" rel="noopener noreferrer" title={t('pub.footer.mapTitle')} className="inline-flex min-h-[44px] items-center gap-3 hover:text-white">
                  <MapPin className="h-4 w-4 shrink-0 text-white/40" aria-hidden />
                  <bdi>{data.location}</bdi>
                </a>
              </li>
            )}
          </ul>
        </div>
      </div>
      <div className="border-t border-white/5">
        <p className="mx-auto max-w-7xl px-4 py-6 text-xs text-white/40 sm:px-6 lg:px-8">
          © <bdi dir="ltr">{year}</bdi> <span dir="ltr">Order Center</span>. {t('landing.footer.rights')}
          <span className="mt-1 block text-white/30" data-testid="landing-model-credits">{t('landing.footer.credits')}</span>
        </p>
      </div>
    </footer>
  );
}
