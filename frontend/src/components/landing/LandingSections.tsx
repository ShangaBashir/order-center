import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  FileCheck,
  Headphones,
  Link as LinkIcon,
  MapPin,
  MessageCircle,
  PackageCheck,
  Phone,
  Plane,
  Radar,
  Receipt,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Truck,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useLanguage } from '../../context/LanguageContext';
import Reveal from './Reveal';
import type { LandingContent } from './useLandingContent';

type Icon = LucideIcon;

function SectionHead({ label, title, center = false }: { label: string; title: string; center?: boolean }) {
  return (
    <Reveal className={center ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}>
      <span className="ln-label">{label}</span>
      <h2 className="ln-display mt-4 text-[clamp(2.1rem,6vw,4.25rem)] rtl:text-[clamp(1.75rem,4.6vw,3.25rem)] text-white">{title}</h2>
    </Reveal>
  );
}

// ── 2. The journey: connected dots ───────────────────────────────────────────────
const JOURNEY: { icon: Icon; key: string }[] = [
  { icon: ShoppingBag, key: 'landing.journey.1' },
  { icon: BadgeCheck, key: 'landing.journey.2' },
  { icon: Plane, key: 'landing.journey.3' },
  { icon: MapPin, key: 'landing.journey.4' },
];

export function JourneyStrip({ data }: { data: LandingContent }) {
  const { t } = useLanguage();
  return (
    <section id="journey" className="relative scroll-mt-24 border-y border-white/5 bg-[#070b16] py-20 sm:py-24">
      <div className="ln-grid-bg pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_center,black,transparent_75%)]" aria-hidden />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHead label={t('landing.journey.label')} title={t('landing.journey.title')} />

        <ol className="relative mt-14 grid gap-10 md:grid-cols-4 md:gap-6">
          {/* the line that connects the dots */}
          <span className="ln-route-line absolute inset-x-[12.5%] top-[27px] hidden h-[2px] md:block" aria-hidden />
          <span className="ln-route-line-v absolute bottom-8 start-[27px] top-8 w-[2px] md:hidden" aria-hidden />
          {JOURNEY.map((s, i) => (
            <Reveal as="li" key={s.key} delay={i * 120} className="relative flex items-start gap-5 md:flex-col md:items-center md:text-center">
              <span
                className={`relative z-10 flex h-14 w-14 shrink-0 items-center justify-center rounded-full border ${
                  i === JOURNEY.length - 1
                    ? 'ln-dot-pulse border-[#d4af37] bg-[#d4af37] text-[#1b1405]'
                    : 'border-[#d4af37]/50 bg-[#0a1122] text-[#f0d27a]'
                }`}
              >
                <s.icon className="h-6 w-6" aria-hidden />
              </span>
              <div className="pt-1 md:pt-3">
                <h3 className="text-lg font-bold text-white">{t(s.key)}</h3>
                <p className="mt-1 text-sm text-white/60">{t(`${s.key}.desc`)}</p>
              </div>
            </Reveal>
          ))}
        </ol>

        {data.stores.length > 0 && (
          <Reveal className="mt-16 border-t border-white/10 pt-8">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-white/45 rtl:tracking-normal md:text-center">{t('landing.journey.stores')}</p>
            <ul className="mt-5 flex flex-wrap items-center gap-x-10 gap-y-4 md:justify-center">
              {data.stores.map((name) => (
                <li key={name} dir="ltr" className="text-xl font-extrabold tracking-tight text-white/55 transition-colors hover:text-white sm:text-2xl">
                  {name}
                </li>
              ))}
            </ul>
          </Reveal>
        )}
      </div>
    </section>
  );
}

// ── 3. Services ─────────────────────────────────────────────────────────────────────
const SERVICES: { icon: Icon; key: string; glow: string; to: string }[] = [
  { icon: Plane, key: 'landing.services.1', glow: 'from-[#1d3a7a]/70 via-[#0e1830] to-[#05070d]', to: '/services' },
  { icon: ShoppingBag, key: 'landing.services.2', glow: 'from-[#9a201a]/70 via-[#2a0b0a] to-[#05070d]', to: '/services' },
  { icon: FileCheck, key: 'landing.services.3', glow: 'from-[#d4af37]/45 via-[#2a210a] to-[#05070d]', to: '/services' },
  { icon: Truck, key: 'landing.services.4', glow: 'from-[#2b6f73]/60 via-[#0b2224] to-[#05070d]', to: '/services' },
];

export function ServicesSection() {
  const { t } = useLanguage();
  return (
    <section id="services" className="relative scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHead label={t('landing.services.label')} title={t('landing.services.title')} />
        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {SERVICES.map((s, i) => (
            <Reveal key={s.key} delay={i * 100}>
              <Link to={s.to} className="ln-card group flex h-full flex-col">
                <div className={`relative h-44 overflow-hidden bg-gradient-to-br ${s.glow} rtl:bg-gradient-to-bl`}>
                  <div className="ln-grid-bg absolute inset-0 opacity-70" aria-hidden />
                  <div className="absolute -end-10 -top-10 h-40 w-40 rounded-full bg-white/10 blur-2xl" aria-hidden />
                  <s.icon className="absolute bottom-5 start-5 h-14 w-14 text-white/90 transition-transform duration-500 group-hover:-translate-y-1 group-hover:scale-110" aria-hidden />
                  <span className="ln-display absolute end-5 top-4 text-5xl text-white/15">
                    <bdi dir="ltr">{String(i + 1).padStart(2, '0')}</bdi>
                  </span>
                </div>
                <div className="flex flex-1 flex-col p-6">
                  <h3 className="ln-display text-2xl text-white">{t(s.key)}</h3>
                  <p className="mt-3 flex-1 text-sm leading-relaxed text-white/65">{t(`${s.key}.desc`)}</p>
                  <ArrowUpRight className="ln-flip mt-5 h-5 w-5 text-[#d4af37] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden />
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 4. How it works ──────────────────────────────────────────────────────────────
const STEPS: { icon: Icon; key: string }[] = [
  { icon: LinkIcon, key: 'landing.how.1' },
  { icon: Receipt, key: 'landing.how.2' },
  { icon: Plane, key: 'landing.how.3' },
  { icon: PackageCheck, key: 'landing.how.4' },
];

export function HowItWorks() {
  const { t } = useLanguage();
  return (
    <section id="how" className="relative scroll-mt-24 overflow-hidden bg-[#070b16] py-20 sm:py-28">
      <div className="pointer-events-none absolute -end-40 top-10 h-[480px] w-[480px] rounded-full bg-[#711612]/25 blur-[120px]" aria-hidden />
      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <SectionHead label={t('landing.how.label')} title={t('landing.how.title')} />
        <ol className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <Reveal as="li" key={s.key} delay={i * 110} className="ln-glass relative rounded-2xl p-6">
              <div className="flex items-center justify-between">
                <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-[#9a201a] to-[#711612] text-white shadow-lg shadow-[#711612]/40">
                  <s.icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="ln-display text-6xl text-white/10">
                  <bdi dir="ltr">{String(i + 1).padStart(2, '0')}</bdi>
                </span>
              </div>
              <p className="mt-6 text-xs font-semibold uppercase tracking-[0.2em] text-[#d4af37]">
                {t('landing.how.step')} <bdi dir="ltr">{i + 1}</bdi>
              </p>
              <h3 className="mt-2 text-xl font-bold text-white">{t(s.key)}</h3>
              <p className="mt-2 text-sm leading-relaxed text-white/65">{t(`${s.key}.desc`)}</p>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ── 5. Why Order Center ───────────────────────────────────────────────────────────
const WHY: { icon: Icon; key: string }[] = [
  { icon: Tag, key: 'landing.why.1' },
  { icon: Radar, key: 'landing.why.2' },
  { icon: ShieldCheck, key: 'landing.why.3' },
  { icon: Headphones, key: 'landing.why.4' },
];

export function WhySection() {
  const { t } = useLanguage();
  return (
    <section className="relative py-20 sm:py-28">
      <div className="mx-auto grid max-w-7xl gap-12 px-4 sm:px-6 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:px-8">
        <div>
          <SectionHead label={t('landing.why.label')} title={t('landing.why.title')} />
          <Reveal delay={150} className="mt-8">
            <Link to="/about" className="ln-btn ln-btn-ghost">
              {t('landing.nav.about')}
              <ArrowRight className="ln-flip h-4 w-4" aria-hidden />
            </Link>
          </Reveal>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {WHY.map((w, i) => (
            <Reveal key={w.key} delay={i * 100} className={`ln-card p-6 ${i % 2 === 1 ? 'sm:translate-y-8' : ''}`}>
              <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#d4af37]/40 bg-[#d4af37]/10 text-[#f0d27a]">
                <w.icon className="h-5 w-5" aria-hidden />
              </span>
              <h3 className="mt-5 text-xl font-bold text-white">{t(w.key)}</h3>
              <p className="mt-2 text-sm leading-relaxed text-white/65">{t(`${w.key}.desc`)}</p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

// ── 6. Big CTA band ─────────────────────────────────────────────────────────────────
export function CtaBand({ data }: { data: LandingContent }) {
  const { t } = useLanguage();
  return (
    <section className="px-4 pb-20 pt-6 sm:px-6 sm:pb-28 lg:px-8">
      <Reveal className="relative mx-auto max-w-7xl overflow-hidden rounded-[28px] border border-white/10 bg-gradient-to-br from-[#9a201a] via-[#711612] to-[#2a0807] px-6 py-14 sm:px-12 sm:py-20 rtl:bg-gradient-to-bl">
        <div className="ln-grid-bg pointer-events-none absolute inset-0 opacity-40" aria-hidden />
        <div className="pointer-events-none absolute -end-24 -top-24 h-80 w-80 rounded-full bg-[#d4af37]/35 blur-[90px]" aria-hidden />
        <Plane className="ln-flip pointer-events-none absolute -bottom-6 end-6 h-40 w-40 rotate-[-12deg] text-white/10 sm:h-56 sm:w-56" aria-hidden />
        <div className="relative max-w-3xl">
          <h2 className="ln-display text-[clamp(2.3rem,7vw,5rem)] rtl:text-[clamp(1.9rem,5.5vw,3.75rem)] text-white">{t('landing.cta.title')}</h2>
          <p className="mt-5 max-w-xl text-base text-white/80 sm:text-lg">{t('landing.cta.sub')}</p>
          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <a href={data.whatsappHref} target="_blank" rel="noopener noreferrer" className="ln-btn ln-btn-gold">
              <MessageCircle className="h-5 w-5" aria-hidden />
              {t('landing.cta.whatsapp')}
            </a>
            <a href={data.telHref(data.phone)} className="ln-btn ln-btn-ghost !border-white/30">
              <Phone className="h-5 w-5" aria-hidden />
              <span>{t('landing.cta.call')}</span>
              <bdi dir="ltr" className="font-semibold opacity-80">{data.phone}</bdi>
            </a>
          </div>
        </div>
      </Reveal>
    </section>
  );
}
