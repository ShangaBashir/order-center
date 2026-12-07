import React, { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, DatabaseBackup, Download, Lock, RefreshCw, ShieldAlert } from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { FeatureUnavailable } from '../components/FeatureUnavailable';
import { Skeleton, SkeletonRegion } from '../components/skeleton';
import { useFeature, useFeatureFlags } from '../context/FeatureFlagsContext';
import { useLanguage } from '../context/LanguageContext';

// Admin -> Data & backup: "Download all data" (one ZIP with every collection, every photo and
// every uploaded file). Owner switch: adminDataExport (Settings -> Website sections).
// The card follows the language chosen on the website (en / ku = Kurdish Sorani / ar).

const API_BASE = import.meta.env.VITE_API_URL || '/api';

type Lang = 'en' | 'ku' | 'ar';

const T: Record<Lang, Record<string, string>> = {
  en: {
    title: 'Download all data',
    intro: 'One ZIP file with everything: every database collection (orders, customers, accounts, website content, settings, members, chat…), every photo stored in the system as a real image file, any uploaded files, and a manifest with checksums.',
    sensitiveTitle: 'This file is sensitive',
    sensitive: 'It contains every customer\'s personal details and the password hashes of all accounts. Keep it in a safe place and never share it.',
    included: 'What will be included',
    collection: 'Collection',
    documents: 'Documents',
    total: 'Total',
    dbSize: 'Database size',
    uploadFiles: 'Uploaded files on the server',
    photosNote: 'Photos stored inside the data (for example order photos) are also saved as separate image files in the ZIP.',
    password: 'Confirm your admin password',
    passwordPh: 'Your password',
    download: 'Download all data',
    checking: 'Checking password…',
    preparing: 'Preparing the file…',
    downloading: 'Downloading… {mb} MB',
    done: 'Downloaded {name} ({mb} MB).',
    retry: 'Retry',
    summaryError: 'The summary could not be loaded.',
    needPassword: 'Please enter your password.',
    wrongPassword: 'The password is not correct.',
    tooMany: 'Too many attempts. Please try again in {min} minutes.',
    disabled: 'This feature is switched off.',
    failed: 'The download failed. Please try again.',
    readOnly: 'The export only reads data; nothing is changed.',
  },
  ku: {
    title: 'داگرتنی هەموو زانیارییەکان',
    intro: 'یەک فایلی ZIP بە هەموو شتێکەوە: هەموو کۆمەڵەکانی بنکەدراوە (داواکاری، کڕیار، هەژمار، ناوەڕۆکی ماڵپەڕ، ڕێکخستن، ئەندامان، چات…)، هەموو وێنەکانی ناو سیستەم وەک فایلی وێنەی ئاسایی، هەر فایلێکی بارکراو، و لیستێک بە کۆدی پشکنین.',
    sensitiveTitle: 'ئەم فایلە هەستیارە',
    sensitive: 'زانیاری کەسیی هەموو کڕیاران و هاشی وشەی نهێنیی هەموو هەژمارەکانی تێدایە. لە شوێنێکی پارێزراو هەڵیبگرە و هەرگیز بڵاوی مەکەرەوە.',
    included: 'ئەوەی تێیدا دەبێت',
    collection: 'کۆمەڵە',
    documents: 'تۆمار',
    total: 'کۆی گشتی',
    dbSize: 'قەبارەی بنکەدراوە',
    uploadFiles: 'فایلە بارکراوەکان لەسەر سێرڤەر',
    photosNote: 'ئەو وێنانەی لەناو زانیارییەکاندان (بۆ نموونە وێنەی داواکاری) وەک فایلی وێنەی جیاش لە ZIP دا پاشەکەوت دەکرێن.',
    password: 'وشەی نهێنیی بەڕێوەبەر دووپات بکەرەوە',
    passwordPh: 'وشەی نهێنی',
    download: 'داگرتنی هەموو زانیارییەکان',
    checking: 'پشکنینی وشەی نهێنی…',
    preparing: 'ئامادەکردنی فایل…',
    downloading: 'داگرتن… {mb} MB',
    done: '{name} داگیرا ({mb} MB).',
    retry: 'دووبارە هەوڵ بدەوە',
    summaryError: 'کورتەکە بار نەکرا.',
    needPassword: 'تکایە وشەی نهێنی بنووسە.',
    wrongPassword: 'وشەی نهێنی هەڵەیە.',
    tooMany: 'هەوڵی زۆر. تکایە دوای {min} خولەک دووبارە هەوڵ بدەوە.',
    disabled: 'ئەم تایبەتمەندییە کوژاوەتەوە.',
    failed: 'داگرتن سەرکەوتوو نەبوو. تکایە دووبارە هەوڵ بدەوە.',
    readOnly: 'ناردنە دەرەوە تەنها زانیاری دەخوێنێتەوە؛ هیچ شتێک ناگۆڕێت.',
  },
  ar: {
    title: 'تنزيل جميع البيانات',
    intro: 'ملف ZIP واحد يحتوي كل شيء: كل مجموعات قاعدة البيانات (الطلبات، العملاء، الحسابات، محتوى الموقع، الإعدادات، الأعضاء، الدردشة…)، وكل الصور المخزنة في النظام كملفات صور عادية، وأي ملفات مرفوعة، وبيان بقيم التحقق.',
    sensitiveTitle: 'هذا الملف حساس',
    sensitive: 'يحتوي على البيانات الشخصية لكل العملاء وتجزئات كلمات المرور لكل الحسابات. احفظه في مكان آمن ولا تشاركه أبداً.',
    included: 'ما سيتم تضمينه',
    collection: 'المجموعة',
    documents: 'السجلات',
    total: 'المجموع',
    dbSize: 'حجم قاعدة البيانات',
    uploadFiles: 'الملفات المرفوعة على الخادم',
    photosNote: 'الصور المخزنة داخل البيانات (مثل صور الطلبات) تُحفظ أيضاً كملفات صور منفصلة داخل ZIP.',
    password: 'أكّد كلمة مرور المسؤول',
    passwordPh: 'كلمة المرور',
    download: 'تنزيل جميع البيانات',
    checking: 'جارٍ التحقق من كلمة المرور…',
    preparing: 'جارٍ تجهيز الملف…',
    downloading: 'جارٍ التنزيل… {mb} MB',
    done: 'تم تنزيل {name} ({mb} MB).',
    retry: 'إعادة المحاولة',
    summaryError: 'تعذر تحميل الملخص.',
    needPassword: 'يرجى إدخال كلمة المرور.',
    wrongPassword: 'كلمة المرور غير صحيحة.',
    tooMany: 'محاولات كثيرة. يرجى المحاولة بعد {min} دقيقة.',
    disabled: 'هذه الميزة متوقفة.',
    failed: 'فشل التنزيل. يرجى المحاولة مرة أخرى.',
    readOnly: 'التصدير يقرأ البيانات فقط؛ لا يتم تغيير أي شيء.',
  },
};

interface Summary {
  collections: Array<{ name: string; count: number }>;
  totalDocuments: number;
  dataSize: number;
  uploadFiles: number;
}

const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
const adminToken = () => localStorage.getItem('ordercenter_admin_token') || '';

export const AdminDataExport: React.FC = () => {
  const on = useFeature('adminDataExport');
  // Wait for the server's switches before asking for the summary (no request while switched off)
  const { loaded } = useFeatureFlags();
  const { language } = useLanguage();
  const lang: Lang = language === 'ku' || language === 'ar' ? language : 'en';
  const t = T[lang];
  const rtl = lang !== 'en';
  const fmt = (n: number) => n.toLocaleString(lang === 'en' ? 'en-US' : lang === 'ar' ? 'ar-IQ' : 'ckb-IQ');

  const [summary, setSummary] = useState<Summary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [phase, setPhase] = useState<'idle' | 'checking' | 'preparing' | 'downloading'>('idle');
  const [received, setReceived] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const errorText = useCallback((status: number, body: any) => {
    if (body?.code === 'FEATURE_DISABLED') return t.disabled;
    if (body?.code === 'WRONG_PASSWORD') return t.wrongPassword;
    if (body?.code === 'PASSWORD_REQUIRED') return t.needPassword;
    if (status === 429) return t.tooMany.replace('{min}', String(body?.retryAfterMinutes || 60));
    return body?.message || t.failed;
  }, [t]);

  const loadSummary = useCallback(async () => {
    setSummaryError(null);
    setSummary(null);
    try {
      const r = await fetch(`${API_BASE}/admin/export/summary`, { headers: { Authorization: `Bearer ${adminToken()}` } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(errorText(r.status, body));
      setSummary(body);
    } catch (e: any) {
      setSummaryError(e?.message || t.summaryError);
    }
  }, [errorText, t.summaryError]);

  useEffect(() => {
    if (on && loaded) loadSummary();
  }, [on, loaded, loadSummary]);

  const download = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!password) {
      setError(t.needPassword);
      return;
    }
    try {
      setPhase('checking');
      const tr = await fetch(`${API_BASE}/admin/export/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken()}` },
        body: JSON.stringify({ password }),
      });
      const tb = await tr.json().catch(() => ({}));
      if (!tr.ok || !tb.exportToken) throw new Error(errorText(tr.status, tb));

      setPhase('preparing');
      setReceived(0);
      const r = await fetch(`${API_BASE}/admin/export/full`, {
        headers: { Authorization: `Bearer ${adminToken()}`, 'X-Export-Token': tb.exportToken },
      });
      if (!r.ok || !r.body) {
        const body = await r.json().catch(() => ({}));
        throw new Error(errorText(r.status, body));
      }
      const name = r.headers.get('X-Export-Filename')
        || (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1]
        || 'order-center-full-export.zip';
      setPhase('downloading');
      const reader = r.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        if (value) {
          chunks.push(value);
          total += value.length;
          setReceived(total);
        }
      }
      const blob = new Blob(chunks as BlobPart[], { type: 'application/zip' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      setPassword('');
      setDone(t.done.replace('{name}', name).replace('{mb}', mb(total)));
    } catch (err: any) {
      setError(err?.message || t.failed);
    } finally {
      setPhase('idle');
    }
  };

  if (!on) {
    return (
      <AdminLayout title="Data & backup">
        <FeatureUnavailable backTo="/admin" />
      </AdminLayout>
    );
  }

  const busy = phase !== 'idle';
  const busyText = phase === 'checking' ? t.checking : phase === 'preparing' ? t.preparing : t.downloading.replace('{mb}', mb(received));

  return (
    <AdminLayout title="Data & backup">
      <div className="max-w-3xl mx-auto">
        <section
          dir={rtl ? 'rtl' : 'ltr'}
          lang={lang === 'ku' ? 'ckb' : lang}
          data-testid="data-export-card"
          className="bg-white rounded-lg border border-slate-200 shadow-sm p-4 sm:p-6 space-y-5 text-start"
        >
          <div className="flex items-start gap-3 pb-3 border-b border-slate-200">
            <div className="p-2.5 bg-[#711612]/10 text-[#711612] rounded-lg border border-[#711612]/20 flex-shrink-0">
              <DatabaseBackup className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">{t.title}</h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-1 leading-relaxed">{t.intro}</p>
            </div>
          </div>

          <div className="p-3 rounded-md bg-amber-50 border border-amber-300 text-amber-900 text-xs sm:text-sm flex items-start gap-2">
            <ShieldAlert className="w-5 h-5 flex-shrink-0 text-amber-600" />
            <div><b>{t.sensitiveTitle}.</b> {t.sensitive}</div>
          </div>

          <div>
            <h3 className="text-xs font-bold text-[#711612] uppercase tracking-wider mb-2">{t.included}</h3>
            {summaryError ? (
              <div role="alert" className="p-3 bg-red-50 border border-red-300 text-red-800 text-xs font-bold rounded-md flex items-center justify-between gap-2">
                <span className="flex items-center gap-2"><AlertCircle className="w-4 h-4 flex-shrink-0" />{t.summaryError} {summaryError !== t.summaryError ? summaryError : ''}</span>
                <button type="button" onClick={loadSummary} className="underline flex-shrink-0">{t.retry}</button>
              </div>
            ) : !summary ? (
              <SkeletonRegion name="data-export-summary">
                <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="flex items-center justify-between px-3 py-2">
                      <Skeleton className="h-3.5 w-40 max-w-[60%]" />
                      <Skeleton className="h-3.5 w-10" />
                    </div>
                  ))}
                </div>
              </SkeletonRegion>
            ) : (
              <div className="border border-slate-200 rounded-md overflow-hidden" data-testid="data-export-summary">
                <table className="w-full text-xs sm:text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="text-start font-semibold px-3 py-2">{t.collection}</th>
                      <th className="text-end font-semibold px-3 py-2">{t.documents}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {summary.collections.map(c => (
                      <tr key={c.name} data-collection={c.name}>
                        <td className="px-3 py-1.5 font-mono text-slate-800 break-all" dir="ltr" style={{ textAlign: rtl ? 'right' : 'left' }}>{c.name}</td>
                        <td className="px-3 py-1.5 text-end tabular-nums text-slate-700">{fmt(c.count)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 font-bold text-slate-800">
                    <tr>
                      <td className="px-3 py-2">{t.total}</td>
                      <td className="px-3 py-2 text-end tabular-nums" data-testid="data-export-total">{fmt(summary.totalDocuments)}</td>
                    </tr>
                  </tfoot>
                </table>
                <div className="px-3 py-2 border-t border-slate-200 text-[11px] sm:text-xs text-slate-500 space-y-0.5">
                  <div>{t.dbSize}: <span dir="ltr">{mb(summary.dataSize)} MB</span> · {t.uploadFiles}: {fmt(summary.uploadFiles)}</div>
                  <div>{t.photosNote}</div>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div role="alert" data-testid="data-export-error" className="p-3 bg-red-50 border border-red-300 text-red-800 text-xs sm:text-sm font-bold rounded-md flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {done && (
            <div role="status" data-testid="data-export-done" className="p-3 bg-emerald-50 border border-emerald-300 text-emerald-800 text-xs sm:text-sm font-bold rounded-md flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              <span className="break-all">{done}</span>
            </div>
          )}

          <form onSubmit={download} className="space-y-3">
            <label htmlFor="data-export-password" className="block text-xs sm:text-sm font-bold text-slate-700">{t.password}</label>
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Lock className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3" />
                <input
                  id="data-export-password"
                  data-testid="data-export-password"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  placeholder={t.passwordPh}
                  disabled={busy}
                  className="w-full text-sm border border-slate-300 rounded-md py-2.5 ps-9 pe-3 shadow-sm focus:border-[#711612] focus:ring-[#711612] disabled:bg-slate-50"
                />
              </div>
              <button
                type="submit"
                data-testid="data-export-download"
                disabled={busy || !summary}
                className="px-5 py-2.5 min-h-[44px] bg-[#711612] hover:bg-[#57100d] text-white text-sm font-bold rounded-md shadow flex items-center justify-center gap-2 border border-[#D4AF37]/30 transition disabled:opacity-60 flex-shrink-0"
              >
                {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                <span aria-live="polite">{busy ? busyText : t.download}</span>
              </button>
            </div>
            <p className="text-[11px] sm:text-xs text-slate-500">{t.readOnly}</p>
          </form>
        </section>
      </div>
    </AdminLayout>
  );
};
