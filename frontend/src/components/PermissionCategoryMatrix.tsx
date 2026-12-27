import React from 'react';
import { CheckSquare, Square } from 'lucide-react';
import type { AdminPermissionCategory } from '../constants/adminStaffPermissions';

interface PermissionCategoryMatrixProps {
  categories: AdminPermissionCategory[];
  value: Record<string, boolean>;
  onChange: (next: Record<string, boolean>) => void;
  testIdPrefix?: string;
}

export const PermissionCategoryMatrix: React.FC<PermissionCategoryMatrixProps> = ({
  categories,
  value,
  onChange,
  testIdPrefix = 'perm',
}) => {
  const setKeys = (keys: string[], checked: boolean) => {
    const next = { ...value };
    for (const k of keys) next[k] = checked;
    onChange(next);
  };

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
      {categories.map((cat) => {
        const keys = cat.permissions.map((p) => p.key);
        const enabledCount = keys.filter((k) => value[k] === true).length;
        const allChecked = enabledCount === keys.length && keys.length > 0;

        return (
          <div
            key={cat.id}
            data-testid={`${testIdPrefix}-cat-${cat.id}`}
            className="rounded-xl border border-slate-200 bg-white overflow-hidden"
          >
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-bold text-slate-900 text-xs flex items-center gap-2">
                  <span>{cat.label}</span>
                  <span className="px-1.5 py-0.5 rounded-full bg-amber-50 border border-[#D4AF37]/40 text-[#711612] text-[10px] font-bold">
                    {enabledCount}/{keys.length}
                  </span>
                </div>
                <div className="text-[10px] text-slate-500 truncate">{cat.description}</div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-select-all-${cat.id}`}
                  onClick={() => setKeys(keys, true)}
                  disabled={allChecked}
                  className="px-2 py-1 rounded text-[10px] font-bold border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 disabled:opacity-40 flex items-center gap-1"
                >
                  <CheckSquare className="w-3 h-3" />
                  <span>Select All</span>
                </button>
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-deselect-all-${cat.id}`}
                  onClick={() => setKeys(keys, false)}
                  disabled={enabledCount === 0}
                  className="px-2 py-1 rounded text-[10px] font-bold border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1"
                >
                  <Square className="w-3 h-3" />
                  <span>Deselect All</span>
                </button>
              </div>
            </div>
            <div className="p-2.5 space-y-1.5">
              {cat.permissions.map((perm) => {
                const checked = value[perm.key] === true;
                return (
                  <label
                    key={perm.key}
                    className={`flex items-start gap-2.5 p-2 rounded-lg border cursor-pointer transition text-xs ${
                      checked
                        ? 'border-[#711612]/35 bg-amber-50/40'
                        : 'border-transparent hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      data-testid={`${testIdPrefix}-toggle-${perm.key}`}
                      onChange={(e) => setKeys([perm.key], e.target.checked)}
                      className="mt-0.5 w-4 h-4 accent-[#711612] flex-shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">{perm.label}</div>
                      <div className="text-[10px] text-slate-500">{perm.description}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
