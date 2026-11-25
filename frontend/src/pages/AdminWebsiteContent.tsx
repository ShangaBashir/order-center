import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Globe, Layers,
  CheckCircle2, AlertTriangle,
  Truck, Tag, Phone, Home, ShoppingBag, History, RotateCcw, X
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { websiteContentApi, WebsiteContentVersion } from '../api';
import { useNavigationGuard, useUnsavedChangesCheck } from '../context/NavigationGuardContext';
import { useFeature } from '../context/FeatureFlagsContext';
import { WebsiteContent } from '../types';

import { HomeCMS, HomeSubTab } from './website-cms/HomeCMS';
import { AboutCMS, AboutSubTab } from './website-cms/AboutCMS';
import { ServicesCMS, ServicesSubTab } from './website-cms/ServicesCMS';
import { OffersCMS, OffersSubTab } from './website-cms/OffersCMS';
import { ContactCMS, ContactSubTab } from './website-cms/ContactCMS';
import { GeneralCMS } from './website-cms/GeneralCMS';
import { ProductsCMS, ProductsSubTab } from './website-cms/ProductsCMS';
import { ValidationAlertModal } from './website-cms/CMSComponents';
import { Skeleton, SkeletonRegion } from '../components/skeleton';

// Sub-page count of each editor tab, so the loading skeleton has the same sidebar as the real editor
const SUB_TAB_COUNT: Record<string, number> = { home: 7, about: 8, services: 5, offers: 5, contact: 7, general: 0, products: 3 };

/** Skeleton of one content editor tab: sub-page sidebar + the editor card with trilingual fields. */
const CmsEditorSkeleton: React.FC<{ tab: string }> = ({ tab }) => {
  const subTabs = SUB_TAB_COUNT[tab] ?? 5;
  const field = (key: number, tall = false) => (
    <div key={key} className="space-y-2">
      <div className="flex items-center justify-between">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-5 w-44 rounded-md" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
            <div className="flex items-center justify-between">
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-2.5 w-10" />
            </div>
            <Skeleton className={`${tall ? 'h-16' : 'h-6'} w-full rounded-md`} />
          </div>
        ))}
      </div>
    </div>
  );
  const card = (
    <div className={`${subTabs ? 'lg:col-span-3' : ''} bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-6`}>
      <div className="border-b border-slate-100 pb-4 space-y-2">
        <Skeleton className="h-5 w-64 max-w-full" />
        <Skeleton className="h-3 w-96 max-w-full" />
      </div>
      {field(0)}
      {field(1)}
      {field(2, true)}
      <div className="flex justify-end pt-2"><Skeleton className="h-10 w-40 rounded-xl" /></div>
    </div>
  );
  return (
    <SkeletonRegion name="cms-editor" className={subTabs ? 'grid grid-cols-1 lg:grid-cols-4 gap-6' : ''}>
      {subTabs > 0 && (
        <div className="lg:col-span-1 space-y-1.5" aria-hidden="true">
          <div className="px-3 pb-2"><Skeleton className="h-2.5 w-28" /></div>
          {Array.from({ length: subTabs }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full rounded-xl" />
          ))}
        </div>
      )}
      {card}
    </SkeletonRegion>
  );
};
import { validateWebsiteContent, ValidationError } from '../utils/contentValidator';

type MainTab = 'home' | 'about' | 'services' | 'offers' | 'contact' | 'general' | 'products';

interface PendingNav {
  type: 'mainTab' | 'subTab' | 'route' | 'back';
  target: string;
}

export const AdminWebsiteContent: React.FC = () => {
  const [content, setContent] = useState<WebsiteContent | null>(null);
  const [originalContent, setOriginalContent] = useState<WebsiteContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [loadError, setLoadError] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  // Switch: Admin -> Settings -> Website sections -> websiteContentHistory
  const historyOn = useFeature('websiteContentHistory');
  const [history, setHistory] = useState<WebsiteContentVersion[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  // Tab State
  const [mainTab, setMainTab] = useState<MainTab>('home');
  const [homeSubTab, setHomeSubTab] = useState<HomeSubTab>('hero');
  const [aboutSubTab, setAboutSubTab] = useState<AboutSubTab>('hero');
  const [servicesSubTab, setServicesSubTab] = useState<ServicesSubTab>('hero');
  const [offersSubTab, setOffersSubTab] = useState<OffersSubTab>('hero');
  const [contactSubTab, setContactSubTab] = useState<ContactSubTab>('hero');
  const [productsSubTab, setProductsSubTab] = useState<ProductsSubTab>('catalog');
  const navigate = useNavigate();

  // Confirmation & Validation Modals
  const [showUnsavedModal, setShowUnsavedModal] = useState(false);
  const [pendingNav, setPendingNav] = useState<PendingNav | null>(null);
  const [validationErrors, setValidationErrors] = useState<ValidationError[]>([]);
  const [showValidationModal, setShowValidationModal] = useState(false);

  // Navigation Guard Context
  const { registerGuard } = useNavigationGuard();
  useUnsavedChangesCheck(hasUnsavedChanges);

  useEffect(() => {
    fetchContent();
  }, []);

  // The editor only ever loads the real saved content. If it cannot be loaded, editing is disabled
  // (no cached or default content is shown), so a save can never overwrite the live site with defaults.
  const fetchContent = async () => {
    setLoading(true);
    setLoadError('');
    try {
      const data = await websiteContentApi.getContentStrict();
      setContent(data);
      setOriginalContent(JSON.parse(JSON.stringify(data)));
    } catch (err: any) {
      console.error('Failed to load website content:', err);
      setContent(null);
      setOriginalContent(null);
      setLoadError(err?.message || 'Unknown error');
    } finally {
      setLoading(false);
    }
  };

  const applyServerContent = (data: WebsiteContent) => {
    setContent(data);
    setOriginalContent(JSON.parse(JSON.stringify(data)));
    setHasUnsavedChanges(false);
  };

  const loadHistory = async () => {
    setHistoryLoading(true);
    setHistoryError('');
    try {
      setHistory(await websiteContentApi.getHistory());
    } catch (err: any) {
      setHistoryError(err?.message || 'Unknown error');
    } finally {
      setHistoryLoading(false);
    }
  };

  const toggleHistory = () => {
    const next = !showHistory;
    setShowHistory(next);
    if (next) loadHistory();
  };

  const handleRestore = async (v: WebsiteContentVersion) => {
    const when = new Date(v.createdAt).toLocaleString();
    const extra = hasUnsavedChanges ? '\n\nYour unsaved edits on this page will be lost.' : '';
    if (!window.confirm(`Restore the version saved before ${when}?\n\nIt goes live on the website at once. The current content is kept in the history, so this can be undone.${extra}`)) return;
    setRestoringId(v._id);
    try {
      applyServerContent(await websiteContentApi.restoreVersion(v._id));
      showSuccess('Version restored and published live.');
      loadHistory();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Restore failed');
    } finally {
      setRestoringId(null);
    }
  };

  const handleReset = async () => {
    const answer = window.prompt('Are you sure? This replaces ALL website content (every page) with the factory defaults and publishes it live at once.\n\nThe current content is kept in Version history.\n\nType RESET to confirm.');
    if (answer !== 'RESET') return;
    setResetting(true);
    try {
      applyServerContent(await websiteContentApi.resetContent());
      showSuccess('Website content reset to factory defaults.');
      loadHistory();
    } catch (err: any) {
      setErrorMessage(err?.message || 'Reset failed');
    } finally {
      setResetting(false);
    }
  };

  const showSuccess = (msg: string) => {
    setErrorMessage('');
    setToastMessage(msg);
    setShowToast(true);
    setTimeout(() => setShowToast(false), 3500);
  };

  // Sync Unsaved Changes status
  useEffect(() => {
    if (!content || !originalContent) {
      setHasUnsavedChanges(false);
      return;
    }
    const isDirty = JSON.stringify(content) !== JSON.stringify(originalContent);
    setHasUnsavedChanges(isDirty);
  }, [content, originalContent]);

  // Hook into Navigation Guard for Sidebar Clicks
  useEffect(() => {
    const unregister = registerGuard((targetPath: string) => {
      if (hasUnsavedChanges) {
        setPendingNav({ type: 'route', target: targetPath });
        setShowUnsavedModal(true);
        return false;
      }
      return true;
    });
    return () => {
      unregister();
    };
  }, [hasUnsavedChanges, registerGuard]);
  // Intercept browser back/forward buttons with custom modal instead of browser native dialog
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    window.history.pushState(null, '', window.location.href);

    const handlePopState = (e: PopStateEvent) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        window.history.pushState(null, '', window.location.href);
        setPendingNav({ type: 'back', target: '' });
        setShowUnsavedModal(true);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, [hasUnsavedChanges]);

  const handleSave = async () => {
    if (!content) return;

    // Validate the current page's inputs before saving
    const validation = validateWebsiteContent(content, mainTab);
    if (!validation.isValid) {
      setValidationErrors(validation.errors);
      setShowValidationModal(true);
      return;
    }

    setSaving(true);
    try {
      const saved = await websiteContentApi.updateContent(content);
      applyServerContent(saved);
      showSuccess('Changes saved & published live successfully!');
      if (showHistory) loadHistory();
    } catch (err: any) {
      // Keep the edits on screen (still marked unsaved) and say clearly that nothing was saved
      setShowToast(false);
      setErrorMessage((err.message || 'Unknown error') + ' Your edits are still on this page; try Save again.');
    } finally {
      setSaving(false);
    }
  };

  const handleGoToError = (error: ValidationError) => {
    setShowValidationModal(false);
    if (error.tab && error.tab !== mainTab) {
      setMainTab(error.tab);
    }
    if (error.tab === 'home' && error.subTab) {
      setHomeSubTab(error.subTab as any);
    } else if (error.tab === 'about' && error.subTab) {
      setAboutSubTab(error.subTab as any);
    } else if (error.tab === 'services' && error.subTab) {
      setServicesSubTab(error.subTab as any);
    } else if (error.tab === 'offers' && error.subTab) {
      setOffersSubTab(error.subTab as any);
    } else if (error.tab === 'contact' && error.subTab) {
      setContactSubTab(error.subTab as any);
    } else if (error.tab === 'products' && error.subTab) {
      setProductsSubTab(error.subTab as any);
    }

    if (error.itemId) {
      setTimeout(() => {
        const el = document.getElementById(error.itemId!);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          el.classList.add('ring-4', 'ring-red-500', 'ring-offset-2', 'bg-red-50/40', 'transition-all');
          setTimeout(() => {
            el.classList.remove('ring-4', 'ring-red-500', 'ring-offset-2', 'bg-red-50/40');
          }, 4000);
        }
      }, 300);
    }
  };

  const handleMainTabClick = (tab: MainTab) => {
    if (tab === mainTab) return;
    if (hasUnsavedChanges) {
      setPendingNav({ type: 'mainTab', target: tab });
      setShowUnsavedModal(true);
    } else {
      setMainTab(tab);
    }
  };

  const handleSubTabClick = (page: MainTab, subTabId: string) => {
    let currentActive = '';
    if (page === 'home') currentActive = homeSubTab;
    else if (page === 'about') currentActive = aboutSubTab;
    else if (page === 'services') currentActive = servicesSubTab;
    else if (page === 'offers') currentActive = offersSubTab;
    else if (page === 'contact') currentActive = contactSubTab;
    else if (page === 'products') currentActive = productsSubTab;

    if (subTabId === currentActive) return;

    if (hasUnsavedChanges) {
      setPendingNav({ type: 'subTab', target: subTabId });
      setShowUnsavedModal(true);
    } else {
      applySubTabSwitch(page, subTabId);
    }
  };

  const applySubTabSwitch = (page: MainTab, subTabId: string) => {
    if (page === 'home') setHomeSubTab(subTabId as HomeSubTab);
    else if (page === 'about') setAboutSubTab(subTabId as AboutSubTab);
    else if (page === 'services') setServicesSubTab(subTabId as ServicesSubTab);
    else if (page === 'offers') setOffersSubTab(subTabId as OffersSubTab);
    else if (page === 'contact') setContactSubTab(subTabId as ContactSubTab);
    else if (page === 'products') setProductsSubTab(subTabId as ProductsSubTab);
  };
  const confirmPendingNavigation = () => {
    // Discard edits by reverting to originalContent
    if (originalContent) {
      setContent(JSON.parse(JSON.stringify(originalContent)));
      setHasUnsavedChanges(false);
    }
    const nav = pendingNav;
    setShowUnsavedModal(false);
    setPendingNav(null);

    if (nav) {
      if (nav.type === 'mainTab') {
        setMainTab(nav.target as MainTab);
      } else if (nav.type === 'subTab') {
        applySubTabSwitch(mainTab, nav.target);
      } else if (nav.type === 'route') {
        navigate(nav.target);
      } else if (nav.type === 'back') {
        navigate(-1);
      }
    }
  };

  const saveAndLeave = async () => {
    if (!content) return;

    // Validate before saving on leave
    const validation = validateWebsiteContent(content, mainTab);
    if (!validation.isValid) {
      setShowUnsavedModal(false);
      setValidationErrors(validation.errors);
      setShowValidationModal(true);
      return;
    }

    setSaving(true);
    try {
      const saved = await websiteContentApi.updateContent(content);
      applyServerContent(saved);
      showSuccess('Changes saved & published successfully!');
      const nav = pendingNav;
      setShowUnsavedModal(false);
      setPendingNav(null);

      if (nav) {
        if (nav.type === 'mainTab') {
          setMainTab(nav.target as MainTab);
        } else if (nav.type === 'subTab') {
          applySubTabSwitch(mainTab, nav.target);
        } else if (nav.type === 'route') {
          navigate(nav.target);
        } else if (nav.type === 'back') {
          navigate(-1);
        }
      }
    } catch (err: any) {
      setShowUnsavedModal(false);
      setPendingNav(null);
      setShowToast(false);
      setErrorMessage((err.message || 'Unknown error') + ' Your edits are still on this page; try Save again.');
    } finally {
      setSaving(false);
    }
  };

  if (!loading && loadError) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center min-h-[60vh] px-4">
          <div data-testid="cms-load-error" className="max-w-md w-full bg-white border border-rose-200 rounded-3xl p-6 shadow-sm space-y-4 text-center">
            <div className="w-12 h-12 mx-auto rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-black text-slate-900">Could not load the live content — editing is disabled</h3>
            <p className="text-xs text-slate-500 font-medium leading-relaxed">
              To protect the live website, the editor only opens with the content that is really saved on the server.
              Nothing has been changed. Details: {loadError}
            </p>
            <button
              type="button"
              onClick={fetchContent}
              className="px-5 py-2.5 rounded-xl text-xs font-bold bg-[#711612] hover:bg-[#5E120F] text-white transition inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-4 h-4" /> Retry
            </button>
          </div>
        </div>
      </AdminLayout>
    );
  }

  const MAIN_TABS = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'about', label: 'About', icon: Layers },
    { id: 'services', label: 'Services', icon: Truck },
    { id: 'offers', label: 'Offers', icon: Tag },
    { id: 'contact', label: 'Contact', icon: Phone },
    { id: 'general', label: 'Footer', icon: Globe },
    { id: 'products', label: 'Products', icon: ShoppingBag },
  ] as const;

  return (
    <AdminLayout>
      <div className="space-y-6 pb-20 max-w-7xl mx-auto">
        {/* Navigation Tabs Bar */}
        <div className="flex flex-wrap items-center gap-1 sm:gap-2 border-b border-slate-200/80 bg-white px-2 sm:px-4 py-1.5 rounded-2xl border shadow-xs">
          {MAIN_TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = mainTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleMainTabClick(tab.id)}
                className={`min-h-[40px] py-2 px-3 sm:px-3.5 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
                  isActive
                    ? 'border-[#711612] text-[#711612]'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
          {historyOn && <button
            type="button"
            onClick={toggleHistory}
            data-testid="cms-history-toggle"
            className={`ml-auto min-h-[40px] py-2 px-3 sm:px-3.5 text-xs sm:text-sm font-bold flex items-center gap-2 border-b-2 transition-all whitespace-nowrap ${
              showHistory ? 'border-[#711612] text-[#711612]' : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <History className="w-4 h-4" />
            <span>Version history</span>
          </button>}
        </div>

        {/* Save / restore / reset failure: stays until dismissed, so a failed save is never missed */}
        {errorMessage && (
          <div role="alert" data-testid="cms-save-error" className="fixed bottom-6 right-6 left-6 sm:left-auto sm:max-w-md z-50 flex items-start gap-3 bg-rose-600 text-white px-4 py-3 rounded-2xl shadow-xl text-xs font-bold">
            <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span className="flex-1">{errorMessage}</span>
            <button type="button" onClick={() => setErrorMessage('')} aria-label="Dismiss" className="text-white/80 hover:text-white">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {showHistory && historyOn && (
          <div data-testid="cms-history" className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div>
                <h3 className="text-sm font-black text-slate-900">Version history</h3>
                <p className="text-[11px] text-slate-500 font-medium">The content as it was before each of the last 20 saves, resets and restores. Restore puts it live again.</p>
              </div>
              <button
                type="button"
                onClick={handleReset}
                disabled={resetting}
                className="px-3 py-2 rounded-xl text-[11px] font-bold text-rose-600 hover:bg-rose-50 border border-rose-200 transition disabled:opacity-50"
              >
                {resetting ? 'Resetting...' : 'Reset all to factory defaults'}
              </button>
            </div>
            {historyLoading && history.length === 0 && (
              <SkeletonRegion name="cms-history" className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} aria-hidden="true" className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0 space-y-1.5">
                      <Skeleton className="h-3.5 w-36" />
                      <Skeleton className="h-3 w-48 max-w-full" />
                    </div>
                    <Skeleton className="h-7 w-16 rounded-lg flex-shrink-0" />
                  </div>
                ))}
              </SkeletonRegion>
            )}
            {historyError && <p className="text-xs text-rose-600 font-semibold">{historyError}</p>}
            {!historyLoading && !historyError && history.length === 0 && (
              <p className="text-xs text-slate-500">No earlier versions yet. One is kept automatically each time you save.</p>
            )}
            {history.length > 0 && (
              <ul className="divide-y divide-slate-100 border border-slate-100 rounded-xl">
                {history.map((v) => (
                  <li key={v._id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-800">{new Date(v.createdAt).toLocaleString()}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        Before {v.action === 'reset' ? 'a reset' : v.action === 'restore' ? 'a restore' : 'a save'}
                        {v.adminEmail ? ` by ${v.adminEmail}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRestore(v)}
                      disabled={restoringId !== null}
                      className="px-3 py-1.5 rounded-lg text-[11px] font-bold bg-slate-900 text-white hover:bg-slate-700 transition disabled:opacity-50 flex-shrink-0"
                    >
                      {restoringId === v._id ? 'Restoring...' : 'Restore'}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Active Page Editor Content - Each page has its own Save button at the bottom */}
        {/* While the saved content loads: the tab's editor as a skeleton (tabs and history stay usable) */}
        {(loading || !content) ? <CmsEditorSkeleton tab={mainTab} /> : <>
        {mainTab === 'home' && (
          <HomeCMS
            data={content.home}
            onChange={(home) => setContent({ ...content, home })}
            activeSubTab={homeSubTab}
            onSelectSubTab={(tab) => handleSubTabClick('home', tab)}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}

        {mainTab === 'about' && (
          <AboutCMS
            data={content.about}
            onChange={(about) => setContent({ ...content, about })}
            activeSubTab={aboutSubTab}
            onSelectSubTab={(tab) => handleSubTabClick('about', tab)}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}

        {mainTab === 'services' && (
          <ServicesCMS
            data={content.services}
            onChange={(services) => setContent({ ...content, services })}
            activeSubTab={servicesSubTab}
            onSelectSubTab={(tab) => handleSubTabClick('services', tab)}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}

        {mainTab === 'offers' && (
          <OffersCMS
            data={content.offers}
            onChange={(offers) => setContent({ ...content, offers })}
            activeSubTab={offersSubTab}
            onSelectSubTab={(tab) => handleSubTabClick('offers', tab)}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}

        {mainTab === 'contact' && (
          <ContactCMS
            data={content.contact}
            onChange={(contact) => setContent({ ...content, contact })}
            activeSubTab={contactSubTab}
            onSelectSubTab={(tab) => handleSubTabClick('contact', tab)}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}

        {mainTab === 'general' && (
          <GeneralCMS
            data={content.general}
            onChange={(general) => setContent({ ...content, general })}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}

        {mainTab === 'products' && (
          <ProductsCMS
            data={content.products}
            onChange={(products) => setContent({ ...content, products })}
            activeSubTab={productsSubTab}
            onSelectSubTab={(tab) => handleSubTabClick('products', tab)}
            onSave={handleSave}
            saving={saving}
            hasUnsavedChanges={hasUnsavedChanges}
          />
        )}
        </>}

        {/* Success Toast */}
        {showToast && (
          <div className="fixed bottom-6 right-6 z-50 bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-xl flex items-center gap-2.5 text-xs font-bold animate-slide-left">
            <CheckCircle2 className="w-4 h-4" />
            <span>{toastMessage}</span>
          </div>
        )}

                {/* Unsaved Navigation Guard Modal (for main tabs, sub tabs, sidebar routes, and browser back) */}
        {showUnsavedModal && (
          <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
            <div className="bg-white rounded-3xl p-6 sm:p-7 max-w-md w-full shadow-2xl space-y-5 border border-slate-200/80 relative animate-scale-up">
              <div className="flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-100 to-amber-200/60 text-amber-700 flex items-center justify-center flex-shrink-0 shadow-inner border border-amber-300/40">
                  <AlertTriangle className="w-6 h-6 text-amber-700" />
                </div>
                <div>
                  <h4 className="text-lg font-black text-slate-900 tracking-tight">Unsaved Changes</h4>
                  <p className="text-xs text-slate-500 font-medium">You have modified content on this page</p>
                </div>
              </div>

              <div className="bg-gradient-to-r from-amber-50/90 to-orange-50/50 border border-amber-200/80 p-4 rounded-2xl text-xs text-amber-950 font-semibold leading-relaxed shadow-xs">
                Are you sure to leave cuz your data won't be saved if you close this page?
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowUnsavedModal(false);
                    setPendingNav(null);
                  }}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition"
                >
                  Stay on Page
                </button>
                <button
                  type="button"
                  onClick={confirmPendingNavigation}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 border border-rose-200 transition"
                >
                  Leave Without Saving
                </button>
                <button
                  type="button"
                  onClick={saveAndLeave}
                  disabled={saving}
                  className="px-4 py-2.5 rounded-xl text-xs font-bold bg-gradient-to-r from-[#711612] to-[#8B1E1A] hover:from-[#5E120F] hover:to-[#711612] text-white transition shadow-md shadow-[#711612]/30 flex items-center gap-1.5"
                >
                  {saving ? 'Saving...' : 'Save & Leave'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Incomplete Inputs Validation Modal */}
        <ValidationAlertModal
          isOpen={showValidationModal}
          errors={validationErrors}
          onClose={() => setShowValidationModal(false)}
          onGoToError={handleGoToError}
        />
      </div>
    </AdminLayout>
  );
};
