import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronRight, Globe, Search, X } from 'lucide-react';
import { SUPPORTED_LANGUAGES, useI18n, type LanguageCode } from '../lib/i18n.tsx';

interface LanguageSelectorProps {
  variant?: 'compact' | 'card' | 'icon';
}

export function LanguageSelector({ variant = 'compact' }: LanguageSelectorProps) {
  const { language, meta, t, setLanguage } = useI18n();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return SUPPORTED_LANGUAGES;
    return SUPPORTED_LANGUAGES.filter(
      (lang) =>
        lang.nativeName.toLowerCase().includes(q) ||
        lang.englishName.toLowerCase().includes(q) ||
        lang.shortCode.toLowerCase().includes(q) ||
        lang.code.toLowerCase().includes(q)
    );
  }, [search]);

  const handleSelect = (code: LanguageCode) => {
    setLanguage(code);
    setOpen(false);
    setSearch('');
  };

  return (
    <>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t.common.changeLanguage}
          className="w-full rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] bg-[#F9FAFB] dark:bg-[#0F172A] hover:border-[#9CA3AF] dark:hover:border-[#475569] px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/50 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                {meta.nativeName}
              </p>
              <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                {meta.englishName} · {meta.shortCode}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="px-2 py-0.5 rounded-md bg-white dark:bg-[#1E293B] border border-[#E5E7EB] dark:border-[#334155] font-mono text-[10px] font-bold text-[#111827] dark:text-[#F8FAFC]">
              {meta.shortCode}
            </span>
            <ChevronRight className="w-4 h-4 text-[#9CA3AF]" />
          </div>
        </button>
      ) : variant === 'icon' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t.common.changeLanguage}
          title={t.common.selectLanguage}
          className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[#111827] dark:text-[#F8FAFC] hover:bg-[#F9FAFB] dark:hover:bg-[#334155] inline-flex items-center gap-1.5 text-[11px] font-semibold cursor-pointer shrink-0"
        >
          <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
          <span className="font-mono font-bold">{meta.shortCode}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t.common.changeLanguage}
          title={t.common.selectLanguage}
          className="h-8 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] hover:border-[#9CA3AF] dark:hover:border-[#475569] text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer shrink-0"
        >
          <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
          <span className="font-mono font-bold tracking-tight">{meta.shortCode}</span>
        </button>
      )}

      {open && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end justify-center"
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={t.common.selectLanguage}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[430px] max-h-[82dvh] bg-white dark:bg-[#111827] rounded-t-3xl border-t border-[#E5E7EB] dark:border-[#1E293B] flex flex-col overflow-hidden shadow-2xl"
          >
            <div className="w-10 h-1 rounded-full bg-[#D1D5DB] dark:bg-[#334155] mx-auto mt-3 shrink-0" />
            <div className="px-4 pt-3 pb-3 border-b border-[#E5E7EB] dark:border-[#1E293B] space-y-2.5 shrink-0">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-bold text-[#111827] dark:text-[#F8FAFC]">
                    {t.common.selectLanguage}
                  </h2>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                    {t.common.languageSubtitle}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label={t.common.close}
                  className="w-9 h-9 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#4B5563] dark:text-[#CBD5E1] cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute start-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t.common.searchLanguage}
                  className="w-full h-10 ps-8 pe-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>

            <div className="overflow-y-auto p-3 space-y-1.5">
              {filtered.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#6B7280] dark:text-[#94A3B8]">
                  {t.common.noMatchingLanguages}
                </p>
              ) : (
                filtered.map((lang) => {
                  const selected = lang.code === language;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => handleSelect(lang.code)}
                      className={`w-full min-h-[48px] rounded-xl px-3 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer border ${
                        selected
                          ? 'bg-[#EFF6FF] dark:bg-[#1E3A8A]/40 border-[#2563EB] dark:border-[#60A5FA]'
                          : 'bg-white dark:bg-[#0F172A] border-[#E5E7EB] dark:border-[#1E293B] hover:border-[#9CA3AF] dark:hover:border-[#475569]'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-8 rounded-lg font-mono text-[11px] font-bold flex items-center justify-center shrink-0 ${
                            selected
                              ? 'bg-[#2563EB] text-white'
                              : 'bg-[#F3F4F6] dark:bg-[#1E293B] text-[#374151] dark:text-[#CBD5E1]'
                          }`}
                        >
                          {lang.shortCode}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                            {lang.nativeName}
                          </p>
                          <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                            {lang.englishName}
                          </p>
                        </div>
                      </div>
                      {selected && (
                        <Check className="w-4 h-4 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
