import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Globe,
  Search,
  X,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES, useI18n, type LanguageCode } from '../lib/i18n.tsx';

interface LanguageSelectorProps {
  variant?: 'compact' | 'card' | 'icon';
}

export function LanguageSelector({ variant = 'compact' }: LanguageSelectorProps) {
  const { language, meta, t, setLanguage } = useI18n();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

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

  useEffect(() => {
    if (!open) return;

    const selectedIdx = filtered.findIndex((l) => l.code === language);
    setActiveIndex(selectedIdx >= 0 ? selectedIdx : 0);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    let focusTimer: number | undefined;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(pointer: fine)').matches
    ) {
      focusTimer = window.setTimeout(() => {
        searchInputRef.current?.focus();
      }, 30);
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setSearch('');
      }
    };
    window.addEventListener('keydown', onKey);

    return () => {
      document.body.style.overflow = prevOverflow;
      if (focusTimer !== undefined) {
        window.clearTimeout(focusTimer);
      }
      window.removeEventListener('keydown', onKey);
    };
  }, [open, language]);

  useEffect(() => {
    if (!open) return;
    if (activeIndex >= filtered.length) {
      setActiveIndex(0);
    }
  }, [filtered.length, activeIndex, open]);

  const closeModal = () => {
    setOpen(false);
    setSearch('');
  };

  const handleSelect = (code: LanguageCode) => {
    setLanguage(code);
    closeModal();
  };

  const handleDialogKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (filtered.length === 0) return;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % filtered.length);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev + 2 < filtered.length ? prev + 2 : prev % 2
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) => {
        if (prev - 2 >= 0) return prev - 2;
        const col = prev % 2;
        const lastInCol = filtered.length - 1 - ((filtered.length - 1 - col) % 2);
        return lastInCol >= 0 ? lastInCol : 0;
      });
    } else if (e.key === 'Enter') {
      const target = filtered[activeIndex];
      if (target) {
        e.preventDefault();
        handleSelect(target.code);
      }
    }
  };

  const modalNode =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            dir={meta.dir}
            className="fixed inset-0 z-[9999] bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
            onClick={closeModal}
            role="dialog"
            aria-modal="true"
            aria-label={t.common.selectLanguage}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              onKeyDown={handleDialogKeyDown}
              className="w-full max-w-[420px] max-h-[90dvh] bg-white dark:bg-[#111827] rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] flex flex-col overflow-hidden shadow-2xl"
            >
              <div className="px-4 pt-3.5 pb-3 border-b border-[#E5E7EB] dark:border-[#1E293B] space-y-2.5 shrink-0">
                <div className="flex items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/45 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                      <Globe className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="font-display text-sm font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                        {t.common.selectLanguage}
                      </h2>
                      <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                        {t.common.languageSubtitle}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={closeModal}
                    aria-label={t.common.close}
                    className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#334155] flex items-center justify-center text-[#4B5563] dark:text-[#CBD5E1] hover:text-[#111827] dark:hover:text-white cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setActiveIndex(0);
                    }}
                    placeholder={t.common.searchLanguage}
                    aria-label={t.common.searchLanguage}
                    className="w-full h-9 ps-8 pe-9 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/30 focus:border-[#2563EB]"
                  />
                  {search && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        setActiveIndex(0);
                        searchInputRef.current?.focus();
                      }}
                      aria-label={t.common.close}
                      className="w-7 h-7 rounded-md absolute end-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-[#6B7280] hover:text-[#111827] dark:text-[#94A3B8] dark:hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div
                role="listbox"
                aria-label={t.common.selectLanguage}
                className="overflow-y-auto overscroll-contain p-3"
              >
                {filtered.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#6B7280] dark:text-[#94A3B8]">
                    {t.common.noMatchingLanguages}
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    {filtered.map((lang, idx) => {
                      const selected = lang.code === language;
                      const focused = idx === activeIndex;
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => handleSelect(lang.code)}
                          className={`min-h-[54px] rounded-xl border px-2.5 py-2 flex items-center justify-between gap-1.5 text-start transition-colors cursor-pointer ${
                            selected
                              ? 'border-[#2563EB] dark:border-[#3B82F6] bg-[#EFF6FF] dark:bg-[#1E3A8A]/35 text-[#1D4ED8] dark:text-[#93C5FD]'
                              : focused
                                ? 'border-[#CBD5E1] dark:border-[#475569] bg-[#F8FAFC] dark:bg-[#1E293B]/60'
                                : 'border-[#E5E7EB] dark:border-[#1E293B] bg-[#F9FAFB]/70 dark:bg-[#0F172A]/70 hover:border-[#CBD5E1] dark:hover:border-[#334155] hover:bg-white dark:hover:bg-[#1E293B]/40'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p
                              className={`text-xs font-semibold leading-tight truncate ${
                                selected
                                  ? 'text-[#1D4ED8] dark:text-[#93C5FD]'
                                  : 'text-[#111827] dark:text-[#F8FAFC]'
                              }`}
                            >
                              {lang.nativeName}
                            </p>
                            <p className="mt-0.5 text-[10.5px] leading-tight text-[#6B7280] dark:text-[#94A3B8] truncate">
                              {lang.englishName}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className={`font-mono text-[10px] font-bold tracking-wider ${
                                selected
                                  ? 'text-[#2563EB] dark:text-[#60A5FA]'
                                  : 'text-[#6B7280] dark:text-[#94A3B8]'
                              }`}
                            >
                              {lang.shortCode}
                            </span>
                            {selected && (
                              <Check className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {variant === 'card' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t.common.changeLanguage}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="w-full min-h-[56px] rounded-xl border border-[#E5E7EB] dark:border-[#1E293B] bg-[#F9FAFB] dark:bg-[#0F172A] hover:border-[#9CA3AF] dark:hover:border-[#475569] px-3.5 py-3 flex items-center justify-between gap-3 text-start transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#EFF6FF] dark:bg-[#1E3A8A]/45 text-[#2563EB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC] truncate">
                {meta.nativeName}
              </p>
              <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8] truncate">
                {meta.englishName}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] font-bold tracking-wider text-[#4B5563] dark:text-[#CBD5E1]">
              {meta.shortCode}
            </span>
            <ChevronRight className="w-4 h-4 text-[#9CA3AF] rtl:rotate-180" />
          </div>
        </button>
      ) : variant === 'icon' ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t.common.changeLanguage}
          title={`${t.common.selectLanguage} (${meta.nativeName})`}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="h-9 px-2.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] hover:border-[#9CA3AF] dark:hover:border-[#475569] text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          <span className="font-mono font-bold tracking-tight">{meta.shortCode}</span>
          <ChevronDown className="w-3 h-3 text-[#9CA3AF] shrink-0" />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={t.common.changeLanguage}
          title={`${t.common.selectLanguage} (${meta.nativeName})`}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="h-8 px-2 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] hover:border-[#9CA3AF] dark:hover:border-[#475569] text-[#111827] dark:text-[#F8FAFC] inline-flex items-center gap-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Globe className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0" />
          <span className="font-mono font-bold tracking-tight">{meta.shortCode}</span>
          <ChevronDown className="w-3 h-3 text-[#9CA3AF] shrink-0" />
        </button>
      )}
      {modalNode}
    </>
  );
}
