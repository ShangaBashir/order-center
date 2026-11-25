import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, Package, Globe, X, ArrowRight } from 'lucide-react';
import { useLanguage } from '../context/LanguageContext';

// The site search popup (magnifier in the site header and in the /new top bar): one list, one
// component, so both headers find the same pages.
const SEARCH_DATA = [
  { id: '1', title: 'International Shopping', desc: 'Shop from SHEIN, Amazon, AliExpress and more', url: '/services', type: 'service' },
  { id: '2', title: 'International Shipping', desc: 'Fast and reliable worldwide shipping', url: '/services', type: 'service' },
  { id: '3', title: 'Product Sourcing', desc: 'We source any product from global websites', url: '/services', type: 'service' },
  { id: '4', title: 'Order Tracking', desc: 'Real-time tracking for all your orders', url: '/services', type: 'service' },
  { id: '5', title: 'New Customer Offer', desc: '10% off your first order', url: '/offers', type: 'offer' },
  { id: '6', title: 'Wholesale Discount', desc: 'Special rates for bulk orders', url: '/offers', type: 'offer' },
  { id: '7', title: 'About Us', desc: 'Learn about our company and values', url: '/about', type: 'page' },
  { id: '8', title: 'Contact', desc: 'Get in touch with our team', url: '/contact', type: 'page' },
  { id: '9', title: 'SHEIN Shopping', desc: 'Order from SHEIN and we deliver to you', url: '/services', type: 'service' },
  { id: '10', title: 'Alibaba Purchasing', desc: 'Wholesale from Alibaba made easy', url: '/services', type: 'service' },
];

export const SearchOverlay: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) =>
  open ? <SearchOverlayBody onClose={onClose} /> : null;

const SearchOverlayBody: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { t, direction } = useLanguage();
  const [searchQuery, setSearchQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const close = onClose;

  // the latest onClose, so a parent re-render never re-runs the open/close effect below
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const id = setTimeout(() => searchInputRef.current?.focus(), 100);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current();
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      clearTimeout(id);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, []);

  const searchResults = searchQuery.trim().length > 0
    ? SEARCH_DATA.filter(
        item =>
          item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
          item.desc.toLowerCase().includes(searchQuery.toLowerCase())
      )
    : [];

  return (
    <div className="overlay" onClick={close} data-testid="search-popup">
      <div
        className="modal w-full max-w-2xl mx-4"
        role="dialog"
        aria-modal="true"
        aria-label={t('pub.hdr.search')}
        data-lenis-prevent
        onClick={e => e.stopPropagation()}
      >
        {/* Search Input */}
        <div className="flex items-center gap-3 p-5 border-b border-bg-dark">
          <Search className="w-5 h-5 text-charcoal-lighter flex-shrink-0" />
          <input
            ref={searchInputRef}
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder={t('search.placeholder')}
            className="flex-1 text-base text-charcoal placeholder-charcoal-lighter/60 outline-none bg-transparent"
            dir={direction}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                searchInputRef.current?.focus();
              }}
              className="p-1 px-2.5 py-1 text-xs font-medium text-charcoal-lighter hover:text-red-600 bg-bg hover:bg-red-50 rounded transition-colors flex items-center gap-1 flex-shrink-0"
              title="Clear text"
            >
              <X className="w-3.5 h-3.5" />
              Clear
            </button>
          )}
          <button
            type="button"
            onClick={close}
            className="p-1.5 hover:text-brand hover:bg-bg rounded transition-colors flex-shrink-0 ml-1"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Results */}
        {searchQuery.trim().length > 0 && (
          <div className="p-5 max-h-96 overflow-y-auto">
            {searchResults.length > 0 ? (
              <div className="flex flex-col gap-1">
                {searchResults.map(result => (
                  <Link
                    key={result.id}
                    to={result.url}
                    onClick={close}
                    className="flex items-start gap-3 p-3 rounded-sm hover:bg-bg transition-colors duration-150 group"
                  >
                    <div className={`mt-0.5 w-7 h-7 rounded-sm flex items-center justify-center flex-shrink-0 ${
                      result.type === 'service' ? 'bg-brand/10 text-brand' :
                      result.type === 'offer' ? 'bg-gold/20 text-gold-dark' :
                      'bg-charcoal/10 text-charcoal'
                    }`}>
                      {result.type === 'service' ? <Package className="w-3.5 h-3.5" /> :
                       result.type === 'offer' ? <span className="text-[10px] font-bold">%</span> :
                       <Globe className="w-3.5 h-3.5" />}
                    </div>
                    <div>
                      <div className="text-sm font-semibold text-charcoal group-hover:text-brand transition-colors">
                        {result.title}
                      </div>
                      <div className="text-xs text-charcoal-lighter">{result.desc}</div>
                    </div>
                    <ArrowRight className="w-4 h-4 text-charcoal-lighter ml-auto self-center opacity-0 group-hover:opacity-100 transition-opacity" />
                  </Link>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 text-charcoal-lighter">
                <Search className="w-10 h-10 mx-auto mb-3 opacity-30" />
                <p className="text-sm">{t('search.noresult')}</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default SearchOverlay;
