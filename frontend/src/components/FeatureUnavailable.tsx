import React from 'react';
import { Link } from 'react-router-dom';
import { Info } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

const TEXT = {
  en: { title: 'Not available', body: 'This section is not available right now.', back: 'Back to home' },
  ku: { title: 'بەردەست نییە', body: 'ئەم بەشە ئێستا بەردەست نییە.', back: 'گەڕانەوە بۆ سەرەتا' },
  ar: { title: 'غير متاح', body: 'هذا القسم غير متاح حالياً.', back: 'العودة إلى الرئيسية' },
};

// Shown instead of a website section that the owner switched off (or a direct link to it)
export const FeatureUnavailable: React.FC<{ compact?: boolean; backTo?: string }> = ({ compact, backTo = '/' }) => {
  let lang: 'en' | 'ku' | 'ar' = 'en';
  try {
    lang = (useLanguage().language as any) || 'en';
  } catch (e) {}
  const t = TEXT[lang] || TEXT.en;
  return (
    <div
      data-testid="feature-unavailable"
      className={`${compact ? 'p-5' : 'p-8 my-10 max-w-md mx-auto'} bg-white border border-slate-200 rounded-lg text-center shadow-sm`}
    >
      <Info className="w-6 h-6 mx-auto text-slate-400 mb-2" />
      <h3 className="text-base font-bold text-slate-800">{t.title}</h3>
      <p className="text-sm text-slate-500 mt-1">{t.body}</p>
      {!compact && (
        <Link to={backTo} className="inline-block mt-4 text-sm font-bold text-[#711612] hover:underline">
          {t.back}
        </Link>
      )}
    </div>
  );
};
