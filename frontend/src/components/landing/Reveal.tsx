import React, { useEffect, useRef, useState } from 'react';

// Fades its children in once they scroll into view (IntersectionObserver, no library).
// Without IntersectionObserver the content is simply shown.
export default function Reveal({
  children,
  className = '',
  delay = 0,
  as: Tag = 'div',
}: {
  children: React.ReactNode;
  className?: string;
  delay?: number;
  as?: 'div' | 'li' | 'section' | 'article';
}) {
  const ref = useRef<HTMLElement | null>(null);
  const [inView, setInView] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setInView(true);
          obs.disconnect();
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -40px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return React.createElement(
    Tag,
    {
      ref,
      className: `ln-reveal ${inView ? 'is-in' : ''} ${className}`,
      style: { ['--ln-delay' as string]: `${delay}ms` } as React.CSSProperties,
    },
    children
  );
}
