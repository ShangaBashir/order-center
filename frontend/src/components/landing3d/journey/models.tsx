import { Component, useEffect, useState, type ReactNode } from 'react';

/**
 * Optional real models (/models/*.glb). We HEAD-check first so a missing file never
 * produces a console error or a failed fetch inside useGLTF; the dev server and most
 * SPA hosts answer unknown paths with index.html, so text/html counts as "missing".
 */
const cache = new Map<string, Promise<boolean>>();

export function modelExists(url: string): Promise<boolean> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url, { method: 'HEAD' })
      .then((r) => {
        if (!r.ok) return false;
        const type = (r.headers.get('content-type') || '').toLowerCase();
        return !type.includes('text/html');
      })
      .catch(() => false);
    cache.set(url, p);
  }
  return p;
}

/** null while checking, then the first url that exists (or false). */
export function useModelUrl(urls: string[]): string | false | null {
  const key = urls.join('|');
  const [found, setFound] = useState<string | false | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const u of urls) {
        if (await modelExists(u)) {
          if (alive) setFound(u);
          return;
        }
      }
      if (alive) setFound(false);
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return found;
}

/** Renders `fallback` if loading/parsing the model throws. */
export class ModelBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    /* fall back silently to the procedural version */
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
