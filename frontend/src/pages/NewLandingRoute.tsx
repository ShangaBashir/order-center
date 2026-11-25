import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useFeatureFlags } from '../context/FeatureFlagsContext';
import { useLanguage } from '../context/LanguageContext';
import { FeatureUnavailable } from '../components/FeatureUnavailable';

// The new 3D landing page (and the three.js code it pulls in) is its own chunk: it is only
// downloaded when /new is opened and allowed, so the normal pages do not get bigger.
const NewLandingPage = lazy(() => import('./NewLandingPage'));

export const NEW_LANDING_FLAG = 'newLandingPage';

type Lang = 'en' | 'ku' | 'ar';

const META: Record<Lang, { title: string; description: string; preview: string; loading: string }> = {
  en: {
    title: 'OrderCenter — Shop the world, delivered to your door',
    description: 'Order from SHEIN, Amazon, Alibaba, AliExpress, Temu, eBay and more. OrderCenter buys, ships and delivers your orders to your door in Kurdistan and Iraq, and you track every step.',
    preview: 'Preview — not public yet',
    loading: 'Loading…',
  },
  ku: {
    title: 'ئۆردەر سەنتەر — لە هەموو جیهان بکڕە، دەگاتە بەردەم دەرگاکەت',
    description: 'لە SHEIN، Amazon، Alibaba، AliExpress، Temu، eBay و زیاتر داوا بکە. ئۆردەر سەنتەر داواکارییەکانت دەکڕێت، دەینێرێت و دەیگەیەنێتە بەردەم دەرگاکەت لە کوردستان و عێراق، و هەموو هەنگاوێک بەدوادا دەچیت.',
    preview: 'پێشبینین — هێشتا گشتی نییە',
    loading: 'باردەکرێت…',
  },
  ar: {
    title: 'أوردر سنتر — تسوّق من العالم ويصلك إلى باب بيتك',
    description: 'اطلب من SHEIN وAmazon وAlibaba وAliExpress وTemu وeBay وغيرها. أوردر سنتر يشتري طلباتك ويشحنها ويوصلها إلى باب بيتك في كوردستان والعراق، وتتابع كل خطوة.',
    preview: 'معاينة — غير منشورة بعد',
    loading: 'جارٍ التحميل…',
  },
};

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
const ADMIN_TOKEN_KEY = 'ordercenter_admin_token';

// Dark full-screen placeholder while the page chunk or the switches load
const DarkLoader: React.FC<{ label: string }> = ({ label }) => (
  <div
    data-testid="new-landing-loader"
    role="status"
    aria-label={label}
    className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b0b10]"
  >
    <div className="w-10 h-10 rounded-full border-2 border-white/15 border-t-[#D4AF37] animate-spin" />
  </div>
);

// Sets the page title and meta description while /new is open, and puts the old ones back after
function usePageMeta(title: string, description: string) {
  useEffect(() => {
    const prevTitle = document.title;
    let meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const created = !meta;
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'description';
      document.head.appendChild(meta);
    }
    const prevDesc = meta.getAttribute('content') || '';
    document.title = title;
    meta.setAttribute('content', description);
    return () => {
      document.title = prevTitle;
      if (created) meta!.remove();
      else meta!.setAttribute('content', prevDesc);
    };
  }, [title, description]);
}

// 'admin' only when the saved admin session is confirmed by the server (a hand-made
// localStorage entry does not unlock the preview).
function useIsAdmin(enabled: boolean): 'checking' | 'admin' | 'no' {
  const [state, setState] = useState<'checking' | 'admin' | 'no'>('checking');
  useEffect(() => {
    if (!enabled) return;
    let token: string | null = null;
    try { token = localStorage.getItem(ADMIN_TOKEN_KEY); } catch (e) {}
    if (!token) { setState('no'); return; }
    let alive = true;
    fetch(`${API_BASE_URL}/auth/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(r => (r.ok ? r.json() : null))
      .then(body => { if (alive) setState(body?.user?.role === 'admin' ? 'admin' : 'no'); })
      .catch(() => { if (alive) setState('no'); });
    return () => { alive = false; };
  }, [enabled]);
  return state;
}

const PreviewBadge: React.FC<{ label: string }> = ({ label }) => (
  <div
    data-testid="new-landing-preview-badge"
    className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] px-3 py-1 rounded-full bg-[#D4AF37] text-[#1a1206] text-xs font-bold shadow-lg pointer-events-none whitespace-nowrap"
  >
    {label}
  </div>
);

// /new: the new landing page behind the owner's switch (Admin -> Settings -> Website sections ->
// "New 3D landing page"). OFF: visitors get "not available"; a signed-in admin sees a preview.
export const NewLandingRoute: React.FC = () => {
  const { flags, loaded } = useFeatureFlags();
  const { language } = useLanguage();
  const lang = ((language as Lang) in META ? language : 'en') as Lang;
  const t = META[lang];
  const on = flags[NEW_LANDING_FLAG] === true;
  const adminState = useIsAdmin(!on);

  usePageMeta(t.title, t.description);

  let content: React.ReactNode;
  if (on) {
    content = <NewLandingPage />;
  } else if (!loaded || adminState === 'checking') {
    content = <DarkLoader label={t.loading} />;
  } else if (adminState === 'admin') {
    content = (
      <>
        <PreviewBadge label={t.preview} />
        <NewLandingPage />
      </>
    );
  } else {
    return (
      <div className="min-h-screen w-full bg-bg flex flex-col items-center justify-center px-4">
        <Link to="/" className="mb-2 text-lg font-bold text-[#711612]">OrderCenter</Link>
        <FeatureUnavailable />
      </div>
    );
  }

  return <Suspense fallback={<DarkLoader label={t.loading} />}>{content}</Suspense>;
};

export default NewLandingRoute;
