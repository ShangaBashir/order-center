import { useEffect, useRef } from 'react';
import { useLanguage } from '../context/LanguageContext';
import LandingTopBar from '../components/landing/LandingTopBar';
import LandingHero from '../components/landing/LandingHero';
import {
  CtaFinale,
  ExploreNetwork,
  FlightJourney,
  HowItWorks,
  ServicesStory,
  ShipSection,
  StatsSection,
  StoreMarquee,
} from '../components/landing/LandingSections';
import LandingFooter from '../components/landing/LandingFooter';
import { MobileActionBar, usePhoneDesign } from '../components/landing/MobileSections';
import { useLandingContent } from '../components/landing/useLandingContent';
import { CursorGlow, hasObject } from '../components/landing/kit';
import { ScrollTrigger, useCompact, usePageMotion, useReducedMotion, useRefreshOn, useScrollProgress, useSmoothScroll } from '../components/landing/motion';
import '../components/landing/landing.css';

const FONT_ID = 'ln-fonts';
const FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Noto+Kufi+Arabic:wght@500;600;700;800&display=swap';

// The new dark "night logistics" landing page. Real numbers and contact details come from the
// website content (CMS); texts live in context/landingStrings.ts (en / ku / ar).
// Motion: one Lenis smooth scroll + GSAP ScrollTrigger clock drives every section.
// With prefers-reduced-motion there is no smooth scrolling, no pinning and no parallax.
export default function NewLandingPage() {
  const { direction, language } = useLanguage();
  const data = useLandingContent();
  const reduced = useReducedMotion();
  const compact = useCompact();
  const phone = usePhoneDesign();
  const root = useRef<HTMLDivElement>(null);
  const pageLine = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (document.getElementById(FONT_ID)) return;
    const link = document.createElement('link');
    link.id = FONT_ID;
    link.rel = 'stylesheet';
    link.href = FONT_HREF;
    document.head.appendChild(link);
  }, []);

  // Dark page: dark browser chrome and overscroll while it is open
  useEffect(() => {
    const prev = document.body.style.backgroundColor;
    document.body.style.backgroundColor = '#05070d';
    return () => {
      document.body.style.backgroundColor = prev;
    };
  }, []);

  useSmoothScroll(!reduced);
  usePageMotion(root, !reduced, [data.loaded, data.stats.length, data.stores.length, language, compact]);
  useRefreshOn([data.loaded, data.stats.length, data.stores.length, language, compact]);
  useEffect(() => {
    const fonts = (document as Document & { fonts?: { ready: Promise<unknown> } }).fonts;
    fonts?.ready.then(() => ScrollTrigger.refresh());
  }, []);

  // One gold line along the page edge that grows with the whole page, like a single route
  useScrollProgress(
    root,
    (p) => {
      if (pageLine.current) pageLine.current.style.transform = `scaleY(${p})`;
    },
    { start: 'top top', end: 'bottom bottom', enabled: !reduced }
  );

  return (
    <div ref={root} data-testid="new-landing" className={`ln-root ${phone ? 'ln-phone' : ''}`} dir={direction} lang={language === 'ku' ? 'ckb' : language}>
      <CursorGlow />
      {!reduced && (
        <div className="ln-page-line" aria-hidden>
          <div ref={pageLine} className="ln-page-line-fill" />
        </div>
      )}
      <LandingTopBar />
      <main>
        {/* Order follows PLAN-3D-LANDING.md: night road -> flight -> numbers -> services ->
            how it works -> daylight world -> ship -> stores -> CTA */}
        <LandingHero data={data} />
        {/* sections whose real 3D is not merged yet are not rendered at all */}
        {hasObject('FlightJourney3D') && <FlightJourney />}
        <StatsSection data={data} />
        <ServicesStory />
        <HowItWorks />
        {hasObject('LogisticsWorld3D') && <ExploreNetwork data={data} />}
        <ShipSection />
        <StoreMarquee data={data} />
        <CtaFinale data={data} />
      </main>
      <LandingFooter data={data} />
      {/* phones only: sticky "Start an order / Track" bar after the hero (switch newLandingActionBar) */}
      <MobileActionBar whatsappHref={data.whatsappHref} />
    </div>
  );
}
