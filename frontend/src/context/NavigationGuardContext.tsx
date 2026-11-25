import React, { createContext, useContext, useRef, useCallback } from 'react';

type GuardFn = (targetPath: string) => boolean;
type DirtyCheck = () => boolean;

interface NavigationGuardContextType {
  registerGuard: (guard: GuardFn) => () => void;
  canNavigate: (targetPath: string) => boolean;
  // Forms register a side-effect-free "has unsaved changes?" check (used when the admin session
  // expires, so typed data is not silently thrown away by the redirect to the login page)
  registerDirtyCheck: (check: DirtyCheck) => () => void;
  hasUnsavedChanges: () => boolean;
}

const NavigationGuardContext = createContext<NavigationGuardContextType>({
  registerGuard: () => () => {},
  canNavigate: () => true,
  registerDirtyCheck: () => () => {},
  hasUnsavedChanges: () => false,
});

export const NavigationGuardProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const guardRef = useRef<GuardFn | null>(null);
  const dirtyChecks = useRef<Set<DirtyCheck>>(new Set());

  const registerGuard = useCallback((guard: GuardFn) => {
    guardRef.current = guard;
    return () => {
      if (guardRef.current === guard) {
        guardRef.current = null;
      }
    };
  }, []);

  const canNavigate = useCallback((targetPath: string) => {
    if (guardRef.current) {
      return guardRef.current(targetPath);
    }
    return true;
  }, []);

  const registerDirtyCheck = useCallback((check: DirtyCheck) => {
    dirtyChecks.current.add(check);
    return () => {
      dirtyChecks.current.delete(check);
    };
  }, []);

  const hasUnsavedChanges = useCallback(() => {
    for (const check of Array.from(dirtyChecks.current)) {
      try {
        if (check()) return true;
      } catch (e) {}
    }
    return false;
  }, []);

  return (
    <NavigationGuardContext.Provider value={{ registerGuard, canNavigate, registerDirtyCheck, hasUnsavedChanges }}>
      {children}
    </NavigationGuardContext.Provider>
  );
};

export const useNavigationGuard = () => useContext(NavigationGuardContext);

// Registers a dirty check for as long as the component is mounted. The check reads the latest
// value through a ref, so it never goes stale.
export const useUnsavedChangesCheck = (isDirty: boolean) => {
  const { registerDirtyCheck } = useNavigationGuard();
  const ref = useRef(isDirty);
  ref.current = isDirty;
  React.useEffect(() => registerDirtyCheck(() => ref.current), [registerDirtyCheck]);
};
