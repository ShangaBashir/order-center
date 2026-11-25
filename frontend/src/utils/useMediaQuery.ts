import { useEffect, useState } from 'react';

/** True while the CSS media query matches (e.g. '(max-width: 1023px)'). Updates on resize. */
export const useMediaQuery = (query: string): boolean => {
  const get = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener ? mq.addEventListener('change', on) : mq.addListener(on);
    return () => { mq.removeEventListener ? mq.removeEventListener('change', on) : mq.removeListener(on); };
  }, [query]);
  return matches;
};

/** Admin lists show cards instead of wide tables below 1280px (with the 256px sidebar the tables only fit from there). */
export const useAdminCards = () => useMediaQuery('(max-width: 1279px)');
