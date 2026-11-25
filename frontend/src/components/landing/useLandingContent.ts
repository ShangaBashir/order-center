import { useEffect, useState } from 'react';
import { websiteContentApi, DEFAULT_WEBSITE_CONTENT } from '../../api';
import { WebsiteContent, MultilingualText } from '../../types';
import { useLanguage } from '../../context/LanguageContext';
import { waNumber } from '../../utils/customerText';

export interface LandingStat {
  id: string;
  value: string;
  label: string;
}

// Loads the website content (CMS) once and exposes only real data: the home stats, the store
// names, the footer text and the contact numbers (the same choice of numbers as ContactPage).
export function useLandingContent() {
  const { language, t } = useLanguage();
  const [content, setContent] = useState<WebsiteContent | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      websiteContentApi
        .getContent()
        .then((data) => { if (alive && data) setContent(data); })
        .catch(() => {});
    };
    load();
    window.addEventListener('ordercenter_content_updated', load);
    return () => {
      alive = false;
      window.removeEventListener('ordercenter_content_updated', load);
    };
  }, []);

  const txt = (field?: MultilingualText | string, fallback = ''): string => {
    if (!field) return fallback;
    if (typeof field === 'string') return field;
    return field[language as 'en' | 'ku' | 'ar'] || field.en || fallback;
  };

  // Stats: only what the owner wrote in the CMS. Nothing is shown when there are none.
  const stats: LandingStat[] = (content?.home?.stats?.items || [])
    .filter((s) => s && String(s.value || '').trim())
    .map((s, i) => ({ id: s.id || String(i), value: String(s.value).trim(), label: txt(s.label) }));

  // Store names: the CMS list, else the site's default list (the same one the home page shows)
  const storeName = (s?: { name?: string }) => (s?.name || '').trim();
  const cmsStores = (content?.home?.globalWebsites?.items || []).map(storeName).filter((n) => n && n !== '& More');
  const stores: string[] = cmsStores.length
    ? cmsStores
    : (DEFAULT_WEBSITE_CONTENT.home.globalWebsites?.items || []).map(storeName).filter((n) => n && n !== '& More');

  const con = content?.contact;
  const gen = content?.general;

  // Same rules as ContactPage: CMS contact numbers first, then the general ones, then the
  // company's known numbers (placeholders such as "+964 750 000..." are skipped).
  const phone =
    con?.directChannels?.phone && con.directChannels.phone.trim() && !con.directChannels.phone.includes('+964 750 000')
      ? con.directChannels.phone
      : gen?.phone && !gen.phone.includes('+964 750 000')
      ? gen.phone
      : '0770 156 6233';
  const secondaryPhone =
    con?.directChannels?.secondaryPhone && con.directChannels.secondaryPhone.trim() && !con.directChannels.secondaryPhone.includes('+964 770 000')
      ? con.directChannels.secondaryPhone
      : gen?.secondaryPhone || '0751 194 6651';
  const email =
    con?.directChannels?.email && con.directChannels.email.trim() && !con.directChannels.email.includes('support@ordercenter')
      ? con.directChannels.email
      : gen?.email && !gen.email.includes('support@ordercenter')
      ? gen.email
      : 'Wazhamyassin98@gmail.com';
  const whatsapp =
    con?.directChannels?.whatsapp && con.directChannels.whatsapp.trim() && !con.directChannels.whatsapp.includes('+964 750 000')
      ? con.directChannels.whatsapp
      : gen?.whatsapp || '0770 156 6233';

  // Location and map link: the first office of the contact page, else the general location (same
  // choice as the site footer)
  const firstOffice = con?.officeLocations?.items?.[0];
  const location =
    txt(firstOffice?.address) || txt(gen?.location) || 'Bakhtyari, near Falafelo Fast Food, Sulaimaniyah, Iraq';
  const mapUrl =
    firstOffice?.googleMapsUrl ||
    (firstOffice?.mapCoordinates
      ? `https://www.google.com/maps/search/?api=1&query=${firstOffice.mapCoordinates}`
      : gen?.googleMapsUrl || 'https://www.google.com/maps/search/?api=1&query=35.5712825,45.3985297');

  const whatsappHref = `https://wa.me/${waNumber(whatsapp)}?text=${encodeURIComponent(t('landing.whatsappMessage'))}`;
  const telHref = (n: string) => `tel:${n.replace(/\s+/g, '')}`;

  return {
    loaded: !!content,
    stats,
    stores,
    phone,
    secondaryPhone,
    email,
    location,
    mapUrl,
    footerText: txt(gen?.footerDescription, t('landing.footer.about')),
    whatsappHref,
    telHref,
  };
}

export type LandingContent = ReturnType<typeof useLandingContent>;
