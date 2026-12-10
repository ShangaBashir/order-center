import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { useFeatureFlags, DEFAULT_USD_TO_IQD } from './FeatureFlagsContext';
import { settingsApi } from '../api';

interface SettingsContextType {
  usdToIqdRate: number;
  setUsdToIqdRate: (rate: number) => void;
  shippingMethods: string[];
  refreshShippingMethods: () => Promise<string[]>;
  addShippingMethod: (name: string) => Promise<string[]>;
  removeShippingMethod: (name: string) => Promise<string[]>;
  idPrefix: string;
  setIdPrefix: (prefix: string) => void;
  defaultCurrency: string;
  setDefaultCurrency: (curr: string) => void;
  // Saves the exchange rate on the server (shared by every device). Throws when the save fails.
  saveSettings: (newRate: number, newPrefix: string, newCurr: string) => Promise<void>;
  formatPriceWithIqd: (priceUsd: number) => { usdStr: string; iqdStr: string; combinedStr: string };
}

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

const STORAGE_KEY_PREFIX = 'ordercenter_setting_id_prefix';
const STORAGE_KEY_CURR = 'ordercenter_setting_default_curr';

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // The exchange rate & shipping methods come from the server (/api/settings/public), never from this browser only
  const { usdToIqd, shippingMethods, apply } = useFeatureFlags();
  const usdToIqdRate = usdToIqd > 0 ? usdToIqd : DEFAULT_USD_TO_IQD;
  const [idPrefix, setIdPrefixState] = useState<string>('HB-2026-');
  const [defaultCurrency, setDefaultCurrencyState] = useState<string>('USD');

  useEffect(() => {
    const savedPrefix = localStorage.getItem(STORAGE_KEY_PREFIX);
    const savedCurr = localStorage.getItem(STORAGE_KEY_CURR);
    if (savedPrefix) setIdPrefixState(savedPrefix);
    if (savedCurr) setDefaultCurrencyState(savedCurr);
  }, []);

  const refreshShippingMethods = useCallback(async () => {
    const methods = await settingsApi.getShippingMethods();
    apply({ shippingMethods: methods });
    return methods;
  }, [apply]);

  const addShippingMethod = useCallback(async (name: string) => {
    const res = await settingsApi.addShippingMethod(name);
    apply({ shippingMethods: res.shippingMethods });
    return res.shippingMethods;
  }, [apply]);

  const removeShippingMethod = useCallback(async (name: string) => {
    const res = await settingsApi.removeShippingMethod(name);
    apply({ shippingMethods: res.shippingMethods });
    return res.shippingMethods;
  }, [apply]);

  const saveSettings = async (newRate: number, newPrefix: string, newCurr: string) => {
    const saved = await settingsApi.save({ exchangeRate: { usdToIqd: newRate } });
    apply({ exchangeRate: { usdToIqd: saved.exchangeRate.usdToIqd }, shippingMethods: saved.shippingMethods });
    setIdPrefixState(newPrefix);
    setDefaultCurrencyState(newCurr);
    localStorage.setItem(STORAGE_KEY_PREFIX, newPrefix);
    localStorage.setItem(STORAGE_KEY_CURR, newCurr);
  };

  const formatPriceWithIqd = (priceUsd: number) => {
    const usd = Number(priceUsd) || 0;
    const iqd = Math.round(usd * usdToIqdRate);
    const usdStr = `$${usd.toFixed(2)}`;
    const iqdStr = `${iqd.toLocaleString()} IQD`;
    const combinedStr = `${usdStr} (${iqdStr})`;
    return { usdStr, iqdStr, combinedStr };
  };

  return (
    <SettingsContext.Provider
      value={{
        usdToIqdRate,
        setUsdToIqdRate: (r) => apply({ exchangeRate: { usdToIqd: r } }),
        shippingMethods,
        refreshShippingMethods,
        addShippingMethod,
        removeShippingMethod,
        idPrefix,
        setIdPrefix: (p) => setIdPrefixState(p),
        defaultCurrency,
        setDefaultCurrency: (c) => setDefaultCurrencyState(c),
        saveSettings,
        formatPriceWithIqd,
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
};

export const useSettings = () => {
  const context = useContext(SettingsContext);
  if (!context) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return context;
};
