import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { formatUsd } from './api.ts';
import { SEEDED_DISPATCH_TRANSLATIONS } from './dispatchTranslations.ts';
import {
  SUPPORTED_LANGUAGES,
  type LanguageCode,
  type LanguageMeta,
  type TranslationDict,
} from './i18nTypes.ts';
import { ar } from './locales/ar.ts';
import { de } from './locales/de.ts';
import { en } from './locales/en.ts';
import { es } from './locales/es.ts';
import { fr } from './locales/fr.ts';
import { hi } from './locales/hi.ts';
import { it } from './locales/it.ts';
import { ja } from './locales/ja.ts';
import { pt } from './locales/pt.ts';
import { ru } from './locales/ru.ts';
import { sw } from './locales/sw.ts';
import { zh } from './locales/zh.ts';
import type { BinanceNetworkCode, FleetDispatch, SiteConfig } from '../types.ts';

export type { LanguageCode, LanguageMeta, TranslationDict };
export { SUPPORTED_LANGUAGES };

const STORAGE_KEY = 'nexora_language';

const LOCALES: Record<LanguageCode, TranslationDict> = {
  en,
  fr,
  es,
  sw,
  de,
  pt,
  ar,
  zh,
  hi,
  it,
  ja,
  ru,
};

function isSupportedLanguage(value: string | null | undefined): value is LanguageCode {
  if (!value) return false;
  return Object.prototype.hasOwnProperty.call(LOCALES, value);
}

function getInitialLanguage(): LanguageCode {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (isSupportedLanguage(saved)) return saved;
  } catch {
    // Ignore storage read errors
  }
  return 'en';
}

export function interpolate(
  template: string,
  vars?: Record<string, string | number>
): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : `{${key}}`
  );
}

const DEFAULT_ENGLISH_SITE_STRINGS = {
  brandSubtitle: 'Robotics Fleet',
  heroKicker: '12 Global Robotics Hubs',
  heroTitle: 'Industrial AI Robotics Leasing',
  heroDescription:
    'Select from 114 unique Nexora AI robotic units deployed across Europe, Asia, and North America. Fund leases via 16 Binance-supported coins with Finance Department settlement.',
  primaryCtaText: 'Browse Robots',
  secondaryCtaText: 'How it works',
  referralHeadline: 'Invite Investors & Earn 2x Daily Yields',
  referralDescription:
    'Share your invite code. When a team member registers and completes a verified deposit, you earn an instant 5.5% cash reward (e.g. $143 on a $2,600 Veridian A7 allocation) plus double daily yields (2x) across your active units.',
  footerNotice: '© 2026 Nexora AI Robotics',
  step0Title: '01. Invest across any of the 114 unique fleet units',
  step1Title: '02. Fund via Binance crypto & collect daily yields',
  step2Title: '03. Same-day yield withdrawals & payout rules',
};

export interface I18nContextValue {
  language: LanguageCode;
  meta: LanguageMeta;
  t: TranslationDict;
  setLanguage: (code: LanguageCode) => void;
  fmt: (template: string, vars?: Record<string, string | number>) => string;
  formatDateTime: (iso: string) => string;
  formatDate: (iso: string) => string;
  localizeSiteConfig: (config: SiteConfig | undefined, minDepositUsd: number) => SiteConfig | undefined;
  localizeDispatch: (dispatch: FleetDispatch) => FleetDispatch;
  validateNetworkAddress: (networkCode: BinanceNetworkCode, address: string) => string | null;
  translateServerMessage: (msg: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<LanguageCode>(getInitialLanguage);

  const meta = useMemo(
    () => SUPPORTED_LANGUAGES.find((l) => l.code === language) ?? SUPPORTED_LANGUAGES[0],
    [language]
  );

  const t = LOCALES[language] ?? en;

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = meta.code;
      document.documentElement.dir = meta.dir;
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, meta.code);
    } catch {
      // Ignore storage write errors
    }
  }, [meta]);

  const setLanguage = useCallback((code: LanguageCode) => {
    if (isSupportedLanguage(code)) {
      setLanguageState(code);
    }
  }, []);

  const fmt = useCallback(
    (template: string, vars?: Record<string, string | number>) => interpolate(template, vars),
    []
  );

  const formatDateTime = useCallback(
    (iso: string) => {
      try {
        return new Intl.DateTimeFormat(meta.locale, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(iso));
      } catch {
        return iso;
      }
    },
    [meta.locale]
  );

  const formatDate = useCallback(
    (iso: string) => {
      try {
        return new Intl.DateTimeFormat(meta.locale, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }).format(new Date(iso));
      } catch {
        return iso;
      }
    },
    [meta.locale]
  );

  const localizeSiteConfig = useCallback(
    (config: SiteConfig | undefined, minDepositUsd: number): SiteConfig | undefined => {
      if (!config) return undefined;
      if (language === 'en') return config;

      const minDepStr = formatUsd(minDepositUsd, 0);
      const localizedSteps = config.howItWorksSteps.map((step, index) => {
        if (
          (index === 0 && step.title === DEFAULT_ENGLISH_SITE_STRINGS.step0Title) ||
          (index === 1 && step.title === DEFAULT_ENGLISH_SITE_STRINGS.step1Title) ||
          (index === 2 && step.title === DEFAULT_ENGLISH_SITE_STRINGS.step2Title)
        ) {
          const tpl = t.overview.defaultHowItWorksSteps[index];
          if (tpl) {
            return {
              title: tpl.title,
              body: interpolate(tpl.body, {
                minDeposit: minDepStr,
                minWithdraw: config.minWithdrawUsd,
                dailyLimit: config.dailyWithdrawLimit,
                feePct: config.withdrawFeePct,
                days: config.withdrawProcessingDays,
              }),
            };
          }
        }
        return step;
      });

      return {
        ...config,
        brandSubtitle:
          config.brandSubtitle === DEFAULT_ENGLISH_SITE_STRINGS.brandSubtitle
            ? t.overview.defaultBrandSubtitle
            : config.brandSubtitle,
        heroKicker:
          config.heroKicker === DEFAULT_ENGLISH_SITE_STRINGS.heroKicker
            ? t.overview.defaultHeroKicker
            : config.heroKicker,
        heroTitle:
          config.heroTitle === DEFAULT_ENGLISH_SITE_STRINGS.heroTitle
            ? t.overview.defaultHeroTitle
            : config.heroTitle,
        heroDescription:
          config.heroDescription === DEFAULT_ENGLISH_SITE_STRINGS.heroDescription
            ? t.overview.defaultHeroDescription
            : config.heroDescription,
        primaryCtaText:
          config.primaryCtaText === DEFAULT_ENGLISH_SITE_STRINGS.primaryCtaText
            ? t.overview.defaultPrimaryCta
            : config.primaryCtaText,
        secondaryCtaText:
          config.secondaryCtaText === DEFAULT_ENGLISH_SITE_STRINGS.secondaryCtaText
            ? t.overview.defaultSecondaryCta
            : config.secondaryCtaText,
        referralHeadline:
          config.referralHeadline === DEFAULT_ENGLISH_SITE_STRINGS.referralHeadline
            ? t.overview.defaultReferralHeadline
            : config.referralHeadline,
        referralDescription:
          config.referralDescription === DEFAULT_ENGLISH_SITE_STRINGS.referralDescription
            ? t.overview.defaultReferralDescription
            : config.referralDescription,
        footerNotice:
          config.footerNotice === DEFAULT_ENGLISH_SITE_STRINGS.footerNotice
            ? t.overview.defaultFooterNotice
            : config.footerNotice,
        howItWorksSteps: localizedSteps,
      };
    },
    [language, t]
  );

  const localizeDispatch = useCallback(
    (dispatch: FleetDispatch): FleetDispatch => {
      if (language === 'en') return dispatch;
      const seededEn = SEEDED_DISPATCH_TRANSLATIONS.en;
      const seededLoc = SEEDED_DISPATCH_TRANSLATIONS[language];
      if (
        (dispatch.id === 'disp-01' || dispatch.id === 'disp-02' || dispatch.id === 'disp-03') &&
        seededLoc?.[dispatch.id]
      ) {
        const enMatch = seededEn[dispatch.id];
        const loc = seededLoc[dispatch.id];
        return {
          ...dispatch,
          title: dispatch.title === enMatch.title ? loc.title : dispatch.title,
          summary: dispatch.summary === enMatch.summary ? loc.summary : dispatch.summary,
          publishedAt:
            dispatch.publishedAt === enMatch.publishedAt && loc.publishedAt
              ? loc.publishedAt
              : dispatch.publishedAt,
        };
      }
      return dispatch;
    },
    [language]
  );

  const validateNetworkAddress = useCallback(
    (networkCode: BinanceNetworkCode, address: string): string | null => {
      const trimmed = address.trim();
      if (!trimmed) {
        return t.wallet.addrErrEmpty;
      }
      switch (networkCode) {
        case 'TRC20':
          if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(trimmed)) {
            return t.wallet.addrErrTrc20;
          }
          return null;
        case 'BEP20':
        case 'ERC20':
        case 'BASE':
        case 'ARBITRUM':
        case 'POLYGON':
        case 'AVAXC':
          if (!/^0x[a-fA-F0-9]{40}$/.test(trimmed)) {
            return interpolate(t.wallet.addrErrEvm, { networkCode });
          }
          return null;
        case 'BTC':
          if (!/^(bc1[a-zA-HJ-NP-Z0-9]{25,62}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(trimmed)) {
            return t.wallet.addrErrBtc;
          }
          return null;
        case 'SOL':
          if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(trimmed)) {
            return t.wallet.addrErrSol;
          }
          return null;
        case 'TON':
          if (!/^(EQ|UQ|kQ|0Q)[A-Za-z0-9_-]{46}$/.test(trimmed)) {
            return t.wallet.addrErrTon;
          }
          return null;
        case 'XRPL':
          if (!/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(trimmed)) {
            return t.wallet.addrErrXrpl;
          }
          return null;
        case 'LTC':
          if (!/^(ltc1[a-z0-9]{30,64}|[LM3][a-km-zA-HJ-NP-Z1-9]{26,34})$/.test(trimmed)) {
            return t.wallet.addrErrLtc;
          }
          return null;
        case 'DOGE':
          if (!/^D[5-9A-HJ-NP-U][1-9A-HJ-NP-Za-km-z]{32}$/.test(trimmed)) {
            return t.wallet.addrErrDoge;
          }
          return null;
        case 'ADA':
          if (!/^addr1[a-z0-9]{40,110}$/.test(trimmed)) {
            return t.wallet.addrErrAda;
          }
          return null;
        case 'XLM':
          if (!/^G[A-Z2-7]{55}$/.test(trimmed)) {
            return t.wallet.addrErrXlm;
          }
          return null;
        default:
          return t.wallet.addrErrUnsupported;
      }
    },
    [t]
  );

  const translateServerMessage = useCallback(
    (msg: string): string => {
      if (!msg) return msg;
      const lower = msg.toLowerCase();
      if (
        lower.includes('session expired') ||
        lower.includes('authentication required') ||
        lower.includes('sign in again')
      ) {
        return t.nav.sessionExpired;
      }
      return msg;
    },
    [t.nav.sessionExpired]
  );

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      meta,
      t,
      setLanguage,
      fmt,
      formatDateTime,
      formatDate,
      localizeSiteConfig,
      localizeDispatch,
      validateNetworkAddress,
      translateServerMessage,
    }),
    [
      language,
      meta,
      t,
      setLanguage,
      fmt,
      formatDateTime,
      formatDate,
      localizeSiteConfig,
      localizeDispatch,
      validateNetworkAddress,
      translateServerMessage,
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
