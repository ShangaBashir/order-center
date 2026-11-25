import { useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import LandingTopBar from '../components/landing/LandingTopBar';
import LandingHero from '../components/landing/LandingHero';
import { CtaBand, HowItWorks, JourneyStrip, ServicesSection, WhySection } from '../components/landing/LandingSections';
import LandingFooter from '../components/landing/LandingFooter';
import { useLandingContent } from '../components/landing/useLandingContent';
import '../components/landing/landing.css';

const FONT_ID = 'ln-fonts';
const FONT_HREF =
  'https://fonts.googleapis.com/css2?family=Oswald:wght@500;600;700&family=Noto+Kufi+Arabic:wght@500;600;700;800&display=swap';

// The new dark "night logistics" landing page. Real numbers and contact details come from the
// website content (CMS); texts live in context/landingStrings.ts (en / ku / ar).
export default function NewLandingPage() {
  const { direction, language } = useLanguage();
  const data = useLandingContent();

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

  return (
    <div data-testid="new-landing" className="ln-root" dir={direction} lang={language === 'ku' ? 'ckb' : language}>
      <LandingTopBar />
      <main>
        <LandingHero data={data} />
        <JourneyStrip data={data} />
        <ServicesSection />
        <HowItWorks />
        <WhySection />
        <CtaBand data={data} />
      </main>
      <LandingFooter data={data} />
    </div>
  );
}
