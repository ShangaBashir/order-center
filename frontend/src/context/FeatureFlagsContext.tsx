import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import axios from 'axios';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

// Website sections the owner can switch on/off in Admin -> Settings -> Website sections.
// Defaults must match backend/src/utils/featureFlags.ts. Labels: en, ku (Kurdish Sorani, ckb), ar.
export interface FeatureFlagInfo {
  name: string;
  defaultOn: boolean;
  label: { en: string; ku: string; ar: string };
  hides: { en: string; ku: string; ar: string };
}

export const FEATURE_FLAGS: FeatureFlagInfo[] = [
  {
    name: 'customerLinkApproval',
    defaultOn: true,
    label: { en: 'Customer ID link approval', ku: 'پەسەندکردنی بەستنەوەی ناسنامەی کڕیار', ar: 'الموافقة على ربط رقم العميل' },
    hides: {
      en: 'When off, customers link their Customer ID without waiting for an admin to approve it.',
      ku: 'کە کوژاوەیە، کڕیار ناسنامەی کڕیارەکەی دەبەستێتەوە بێ چاوەڕوانی پەسەندکردنی بەڕێوەبەر.',
      ar: 'عند الإيقاف، يربط العميل رقم العميل دون انتظار موافقة المسؤول.',
    },
  },
  {
    name: 'addOrderByOrderId',
    defaultOn: true,
    label: { en: 'Add order by Order ID', ku: 'زیادکردنی داواکاری بە ژمارەی داواکاری', ar: 'إضافة طلب برقم الطلب' },
    hides: {
      en: 'Hides the "Add order by Order ID" form in My Account.',
      ku: 'فۆرمی "زیادکردنی داواکاری بە ژمارەی داواکاری" لە هەژمارەکەم دەشارێتەوە.',
      ar: 'يخفي نموذج "إضافة طلب برقم الطلب" في حسابي.',
    },
  },
  {
    name: 'customerProfileEdit',
    defaultOn: true,
    label: { en: 'Edit my profile', ku: 'دەستکاریکردنی پرۆفایل', ar: 'تعديل الملف الشخصي' },
    hides: {
      en: 'Hides the edit name and phone option in My Account.',
      ku: 'هەڵبژاردەی گۆڕینی ناو و ژمارەی مۆبایل لە هەژمارەکەم دەشارێتەوە.',
      ar: 'يخفي خيار تعديل الاسم ورقم الهاتف في حسابي.',
    },
  },
  {
    name: 'websiteContentHistory',
    defaultOn: true,
    label: { en: 'Website content history', ku: 'مێژووی ناوەڕۆکی ماڵپەڕ', ar: 'سجل محتوى الموقع' },
    hides: {
      en: 'Hides the version history tab in the website content editor.',
      ku: 'بەشی مێژووی وەشانەکان لە دەستکاریکەری ناوەڕۆکی ماڵپەڕ دەشارێتەوە.',
      ar: 'يخفي تبويب سجل النسخ في محرر محتوى الموقع.',
    },
  },
  {
    name: 'orderProgressStepper',
    defaultOn: true,
    label: { en: 'Order progress steps', ku: 'هەنگاوەکانی پێشکەوتنی داواکاری', ar: 'خطوات تقدم الطلب' },
    hides: {
      en: 'Hides the step-by-step order progress for customers; only the status badge is shown.',
      ku: 'هەنگاوەکانی پێشکەوتنی داواکاری بۆ کڕیار دەشارێتەوە؛ تەنها باری داواکاری پیشان دەدرێت.',
      ar: 'يخفي خطوات تقدم الطلب للعملاء؛ تظهر حالة الطلب فقط.',
    },
  },
  {
    name: 'newLandingPage',
    defaultOn: false,
    label: { en: 'New 3D landing page', ku: 'پەڕەی سەرەتای نوێی سێ ڕەهەندی', ar: 'صفحة الهبوط الجديدة ثلاثية الأبعاد' },
    hides: {
      en: 'Shows the new 3D landing page at /new. When off, visitors see "not available" (admins can still preview it).',
      ku: 'پەڕەی سەرەتای نوێی سێ ڕەهەندی لە /new پیشان دەدات. کە کوژاوەیە، سەردانکەر "بەردەست نییە" دەبینێت (بەڕێوەبەر هێشتا دەتوانێت پێشبینینی بکات).',
      ar: 'يعرض صفحة الهبوط الجديدة ثلاثية الأبعاد على /new. عند الإيقاف يرى الزوار "غير متاح" (ويمكن للمسؤول معاينتها).',
    },
  },
  {
    name: 'newLandingPhoneDesign',
    defaultOn: true,
    label: { en: '3D landing page: phone design', ku: 'پەڕەی سەرەتای سێ ڕەهەندی: دیزاینی مۆبایل', ar: 'صفحة الهبوط ثلاثية الأبعاد: تصميم الهاتف' },
    hides: {
      en: 'On phones, /new shows services as swipeable cards, the journey as panels and the menu as a bottom sheet. When off, the older phone layout is used.',
      ku: 'لە مۆبایل، /new خزمەتگوزارییەکان وەک کارتی ڕاکێشراو، گەشتەکە وەک بەش و لیستەکە لە خوارەوە پیشان دەدات. کە کوژاوەیە، دیزاینە کۆنەکەی مۆبایل بەکاردێت.',
      ar: 'على الهاتف تعرض /new الخدمات كبطاقات قابلة للسحب والرحلة كلوحات والقائمة من الأسفل. عند الإيقاف يُستخدم تصميم الهاتف السابق.',
    },
  },
  {
    name: 'newLandingActionBar',
    defaultOn: true,
    label: { en: '3D landing page: phone action bar', ku: 'پەڕەی سەرەتای سێ ڕەهەندی: شریتی کردار لە مۆبایل', ar: 'صفحة الهبوط ثلاثية الأبعاد: شريط الإجراءات للهاتف' },
    hides: {
      en: 'Hides the sticky "Start an order / Track package" bar at the bottom of /new on phones.',
      ku: 'شریتی جێگیری "داواکاری دەست پێبکە / بەدواداچوونی بار" لە خوارەوەی /new لە مۆبایل دەشارێتەوە.',
      ar: 'يخفي شريط "ابدأ طلبًا / تتبع الشحنة" الثابت أسفل /new على الهاتف.',
    },
  },
  {
    name: 'membersPortal',
    defaultOn: true,
    label: { en: 'Members portal', ku: 'پۆرتاڵی ئەندامان', ar: 'بوابة الأعضاء' },
    hides: {
      en: 'Hides Members in the admin menu (staff and member accounts, member orders, rewards, chat); staff and members cannot sign in and links show "not available".',
      ku: 'بەشی ئەندامان لە لیستی بەڕێوەبەر دەشارێتەوە (هەژماری ستاف و ئەندامان، داواکارییەکانی ئەندامان، پاداشت، چات)؛ ستاف و ئەندامان ناتوانن بچنە ژوورەوە و بەستەرەکان "بەردەست نییە" پیشان دەدەن.',
      ar: 'يخفي قسم الأعضاء في قائمة المسؤول (حسابات الموظفين والأعضاء وطلبات الأعضاء والمكافآت والدردشة)؛ لا يمكن للموظفين والأعضاء تسجيل الدخول وتعرض الروابط "غير متاح".',
    },
  },
  {
    name: 'membersChat',
    defaultOn: true,
    label: { en: 'Members chat', ku: 'چاتی ئەندامان', ar: 'دردشة الأعضاء' },
    hides: {
      en: 'Hides the Chat tab in the Members portal; links to it show "not available".',
      ku: 'بەشی چات لە پۆرتاڵی ئەندامان دەشارێتەوە؛ بەستەرەکانی "بەردەست نییە" پیشان دەدەن.',
      ar: 'يخفي تبويب الدردشة في بوابة الأعضاء؛ تعرض الروابط إليها "غير متاح".',
    },
  },  {
    name: 'adminDataExport',
    defaultOn: true,
    label: { en: 'Download all data', ku: 'داگرتنی هەموو زانیارییەکان', ar: 'تنزيل جميع البيانات' },
    hides: {
      en: 'Hides "Data & backup" in the admin menu (the full ZIP download of all data, photos and files); links to it show "not available".',
      ku: '"زانیاری و پاشەکەوت" لە لیستی بەڕێوەبەر دەشارێتەوە (داگرتنی ZIPی هەموو زانیاری و وێنە و فایلەکان)؛ بەستەرەکانی "بەردەست نییە" پیشان دەدەن.',
      ar: 'يخفي "البيانات والنسخ الاحتياطي" في قائمة المسؤول (تنزيل ملف ZIP لكل البيانات والصور والملفات)؛ تعرض الروابط إليه "غير متاح".',
    },
  },  {
    name: 'adminInvoices',
    defaultOn: true,
    label: { en: 'Invoices', ku: 'پسوولەکان', ar: 'الفواتير' },
    hides: {
      en: 'Hides Invoices in the admin menu (invoices, payments, PDFs); links to it show "not available".',
      ku: 'پسوولەکان لە لیستی بەڕێوەبەر دەشارێتەوە (پسوولە، پارەدان، PDF)؛ بەستەرەکانی "بەردەست نییە" پیشان دەدەن.',
      ar: 'يخفي الفواتير في قائمة المسؤول (الفواتير والدفعات وملفات PDF)؛ تعرض الروابط إليها "غير متاح".',
    },
  },
  {
    name: 'invoiceRefunds',
    defaultOn: true,
    label: { en: 'Invoice refunds', ku: 'گەڕاندنەوەی پارەی پسوولە', ar: 'استرداد مبالغ الفواتير' },
    hides: {
      en: 'Hides the refund option on invoices; the server refuses new refunds.',
      ku: 'هەڵبژاردەی گەڕاندنەوەی پارە لە پسوولەکان دەشارێتەوە؛ سێرڤەر گەڕاندنەوەی نوێ ڕەت دەکاتەوە.',
      ar: 'يخفي خيار الاسترداد في الفواتير؛ يرفض الخادم أي استرداد جديد.',
    },
  },
  {
    name: 'whatsappMessaging',
    defaultOn: true,
    label: { en: 'WhatsApp messages', ku: 'نامەکانی واتسئاپ', ar: 'رسائل واتساب' },
    hides: {
      en: 'Stops all WhatsApp sending (invoice PDFs, customer account details, automatic order and member messages) and hides the WhatsApp buttons.',
      ku: 'هەموو ناردنێکی واتسئاپ ڕادەگرێت (PDFی پسوولە، زانیاری هەژماری کڕیار، نامە خۆکارەکانی داواکاری و ئەندامان) و دوگمەکانی واتسئاپ دەشارێتەوە.',
      ar: 'يوقف كل إرسال عبر واتساب (فواتير PDF وبيانات حساب العميل والرسائل التلقائية للطلبات والأعضاء) ويخفي أزرار واتساب.',
    },
  },
  {
    name: 'membersFinancials',
    defaultOn: true,
    label: { en: 'Members financials', ku: 'دارایی ئەندامان', ar: 'مالية الأعضاء' },
    hides: {
      en: 'Hides gifts, cash payments, deductions and "Mark as Sold" in the Members portal; the server refuses them.',
      ku: 'دیاری، پارەدانی کاش، بڕین و "وەک فرۆشراو دیاری بکە" لە پۆرتاڵی ئەندامان دەشارێتەوە؛ سێرڤەر ڕەتیان دەکاتەوە.',
      ar: 'يخفي الهدايا والدفعات النقدية والخصومات و"تحديد كمباع" في بوابة الأعضاء؛ يرفضها الخادم.',
    },
  },
  {
    name: 'customerProfileSync',
    defaultOn: true,
    label: { en: 'Update customer everywhere', ku: 'نوێکردنەوەی کڕیار لە هەموو شوێنێک', ar: 'تحديث العميل في كل مكان' },
    hides: {
      en: 'When off, editing a customer changes only the customer record, not their orders, invoices or linked accounts.',
      ku: 'کە کوژاوەیە، دەستکاریکردنی کڕیار تەنها تۆماری کڕیار دەگۆڕێت، نەک داواکاری و پسوولە و هەژمارە بەستراوەکانی.',
      ar: 'عند الإيقاف، يغيّر تعديل العميل سجل العميل فقط، وليس طلباته أو فواتيره أو حساباته المرتبطة.',
    },
  },
];

const DEFAULT_FLAGS: Record<string, boolean> = Object.fromEntries(FEATURE_FLAGS.map(f => [f.name, f.defaultOn]));
export const DEFAULT_USD_TO_IQD = 1500;
export const DEFAULT_SHIPPING_METHODS: string[] = [
  'Express Air',
  'Standard Air',
  'Express Cargo',
  'Standard Cargo',
  'Sea Freight',
];
const CACHE_KEY = 'ordercenter_public_settings_cache';

interface PublicSettings {
  featureFlags: Record<string, boolean>;
  exchangeRate: { usdToIqd: number; updatedAt?: string | null };
  shippingMethods?: string[];
}

interface FeatureFlagsContextType {
  flags: Record<string, boolean>;
  usdToIqd: number;
  shippingMethods: string[];
  loaded: boolean;
  reload: () => Promise<void>;
  apply: (s: Partial<PublicSettings>) => void;
}

const readCache = (): PublicSettings | null => {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
};

const FeatureFlagsContext = createContext<FeatureFlagsContextType>({
  flags: DEFAULT_FLAGS,
  usdToIqd: DEFAULT_USD_TO_IQD,
  shippingMethods: DEFAULT_SHIPPING_METHODS,
  loaded: false,
  reload: async () => {},
  apply: () => {},
});

export const FeatureFlagsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Last known server values (cached only to avoid a flash on reload; the server always wins)
  const cached = readCache();
  const [flags, setFlags] = useState<Record<string, boolean>>({ ...DEFAULT_FLAGS, ...(cached?.featureFlags || {}) });
  const [usdToIqd, setUsdToIqd] = useState<number>(Number(cached?.exchangeRate?.usdToIqd) > 0 ? Number(cached!.exchangeRate.usdToIqd) : DEFAULT_USD_TO_IQD);
  const [shippingMethods, setShippingMethods] = useState<string[]>(
    Array.isArray(cached?.shippingMethods) ? cached!.shippingMethods : DEFAULT_SHIPPING_METHODS
  );
  const [loaded, setLoaded] = useState(false);

  const apply = useCallback((s: Partial<PublicSettings>) => {
    const nextFlags = { ...DEFAULT_FLAGS, ...(s.featureFlags || {}) };
    const rate = Number(s.exchangeRate?.usdToIqd);
    const hasShipping = Array.isArray(s.shippingMethods);
    if (s.featureFlags) setFlags(nextFlags);
    if (rate > 0) setUsdToIqd(rate);
    if (hasShipping) setShippingMethods(s.shippingMethods!);
    try {
      const prev = readCache() || {
        featureFlags: {},
        exchangeRate: { usdToIqd: DEFAULT_USD_TO_IQD },
        shippingMethods: DEFAULT_SHIPPING_METHODS,
      };
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        featureFlags: s.featureFlags ? nextFlags : prev.featureFlags,
        exchangeRate: rate > 0 ? { usdToIqd: rate } : prev.exchangeRate,
        shippingMethods: hasShipping ? s.shippingMethods : prev.shippingMethods,
      }));
    } catch (e) {}
  }, []);

  const reload = useCallback(async () => {
    try {
      const res = await axios.get(`${API_BASE_URL}/settings/public`, { timeout: 15000 });
      apply(res.data || {});
    } catch (e) {
      // Server unreachable: keep the last known values (defaults on first visit)
    } finally {
      setLoaded(true);
    }
  }, [apply]);

  useEffect(() => {
    reload();
    // Another device may change the rate, shipping methods, or a switch: refresh when the tab comes back and every minute
    const onFocus = () => { if (document.visibilityState !== 'hidden') reload(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    const timer = window.setInterval(reload, 60000);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
      window.clearInterval(timer);
    };
  }, [reload]);

  return (
    <FeatureFlagsContext.Provider value={{ flags, usdToIqd, shippingMethods, loaded, reload, apply }}>
      {children}
    </FeatureFlagsContext.Provider>
  );
};

export const useFeatureFlags = () => useContext(FeatureFlagsContext);

// true when the named website section is switched on
export const useFeature = (name: string): boolean => {
  const { flags } = useContext(FeatureFlagsContext);
  return name in flags ? flags[name] : (name in DEFAULT_FLAGS ? DEFAULT_FLAGS[name] : true);
};
