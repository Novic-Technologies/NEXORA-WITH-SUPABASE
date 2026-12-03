import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Gift,
  Lock,
  Mail,
} from 'lucide-react';
import {
  loginInvestor,
  registerInvestor,
  requestPasswordReset,
  setupCorporatePortal,
  validateReferralCode,
  type ReferralValidationResponse,
} from '../lib/api.ts';
import {
  findCountryByName,
  formatInternationalPhone,
  parseInternationalPhone,
  type CountryOption,
} from '../lib/countries.ts';
import { compressImageToDataUrl } from '../lib/imageUpload.ts';
import { useI18n } from '../lib/i18n.tsx';
import type { InvestorClassification, InvestorProfile } from '../types.ts';
import { BrandLogo } from './BrandLogo.tsx';
import { CountrySelectField, PhoneDialInputField } from './CountryPhonePicker.tsx';
import { LanguageSelector } from './LanguageSelector.tsx';

interface AuthViewProps {
  initialMode?: 'signin' | 'register' | 'claim_admin';
  initialReferralCode?: string;
  masterAdminClaimed: boolean;
  brandName?: string;
  redirectLabel?: string;
  onBack: () => void;
  onAuthenticated: (investor: InvestorProfile) => void;
}

const INVESTOR_TYPES: InvestorClassification[] = [
  'Individual Investor',
  'Corporate Partner',
  'Institutional Fund',
];

export function AuthView({
  initialMode = 'signin',
  initialReferralCode = '',
  masterAdminClaimed,
  brandName = 'Nexora AI',
  redirectLabel,
  onBack,
  onAuthenticated,
}: AuthViewProps) {
  const { t, fmt, translateServerMessage } = useI18n();
  const normalizedInitialRef = initialReferralCode.trim().toUpperCase();

  const [mode, setMode] = useState<'signin' | 'register' | 'claim_admin' | 'forgot'>(
    normalizedInitialRef ? 'register' : initialMode
  );
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [phone, setPhone] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [country, setCountry] = useState('');
  const [city, setCity] = useState('');
  const [referralCode, setReferralCode] = useState(normalizedInitialRef);
  const [editingReferralCode, setEditingReferralCode] = useState(!normalizedInitialRef);
  const [refLookup, setRefLookup] = useState<ReferralValidationResponse | null>(null);
  const [refChecking, setRefChecking] = useState(false);
  const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
  const [investorType, setInvestorType] =
    useState<InvestorClassification>('Individual Investor');
  const [resetNote, setResetNote] = useState('');
  const [resetSentMsg, setResetSentMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setMode(normalizedInitialRef ? 'register' : initialMode);
  }, [initialMode, normalizedInitialRef]);

  useEffect(() => {
    if (normalizedInitialRef) {
      setReferralCode(normalizedInitialRef);
      setEditingReferralCode(false);
    }
  }, [normalizedInitialRef]);

  useEffect(() => {
    const cleanCode = referralCode.trim().toUpperCase();
    if (!cleanCode) {
      setRefLookup(null);
      setRefChecking(false);
      return;
    }

    let cancelled = false;
    setRefChecking(true);
    const delay = cleanCode === normalizedInitialRef ? 0 : 280;
    const timer = window.setTimeout(() => {
      validateReferralCode(cleanCode)
        .then((res) => {
          if (!cancelled) {
            setRefLookup(res);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setRefLookup(null);
          }
        })
        .finally(() => {
          if (!cancelled) {
            setRefChecking(false);
          }
        });
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [referralCode, normalizedInitialRef]);

  const switchMode = (next: 'signin' | 'register' | 'claim_admin' | 'forgot') => {
    setMode(next);
    setError(null);
    setResetSentMsg(null);
  };

  const handleCountrySelect = (picked: CountryOption) => {
    setCountry(picked.name);
    const parsed = parseInternationalPhone(phone, picked.name);
    if (parsed.nationalNumber) {
      setPhone(formatInternationalPhone(picked.dialCode, parsed.nationalNumber));
    } else if (phone.trim()) {
      setPhone(`${picked.dialCode} `);
    }
  };

  const handleAvatarUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageToDataUrl(file, 480, 0.85);
      setAvatarUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process photo.');
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setResetSentMsg(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError(t.auth.errValidEmail);
      return;
    }

    if (mode === 'forgot') {
      setSubmitting(true);
      try {
        const res = await requestPasswordReset({
          email: trimmedEmail,
          note: resetNote.trim() || undefined,
        });
        setResetSentMsg(res.message);
        setResetNote('');
      } catch (err) {
        setError(
          err instanceof Error ? translateServerMessage(err.message) : t.auth.errResetFailed
        );
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const minPassLen = mode === 'claim_admin' ? 8 : 6;
    if (password.length < minPassLen) {
      setError(fmt(t.auth.errMinPassword, { count: minPassLen }));
      return;
    }

    if (mode === 'register') {
      if (password !== confirmPassword) {
        setError(t.auth.errPasswordMismatch);
        return;
      }
      if (fullName.trim().length < 2) {
        setError(t.auth.errFullName);
        return;
      }
      if (country.trim().length < 2) {
        setError(t.auth.errSelectCountry);
        return;
      }
      if (phone.trim().length < 5) {
        setError(t.auth.errValidPhone);
        return;
      }
      if (referralCode.trim() && refLookup && !refLookup.valid) {
        setError(t.auth.referralInvalidCode);
        return;
      }
    }

    if (mode === 'claim_admin' && fullName.trim().length < 2) {
      setError(t.auth.errExecName);
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'signin') {
        const res = await loginInvestor({ email: trimmedEmail, password });
        onAuthenticated(res.investor);
      } else if (mode === 'claim_admin') {
        const res = await setupCorporatePortal({
          fullName: fullName.trim(),
          email: trimmedEmail,
          password,
          phone: phone.trim() || undefined,
          country: country.trim() || undefined,
          avatarUrl,
        });
        onAuthenticated(res.investor);
      } else {
        const res = await registerInvestor({
          fullName: fullName.trim(),
          email: trimmedEmail,
          password,
          phone: phone.trim(),
          companyName: companyName.trim() || 'Personal Portfolio',
          country: country.trim(),
          city: city.trim() || undefined,
          avatarUrl,
          referralCode: referralCode.trim() ? referralCode.trim().toUpperCase() : undefined,
          investorType,
        });
        onAuthenticated(res.investor);
      }
    } catch (err) {
      setError(
        err instanceof Error ? translateServerMessage(err.message) : t.auth.errAuthFailed
      );
    } finally {
      setSubmitting(false);
    }
  };

  const cleanRefCode = referralCode.trim().toUpperCase();

  return (
    <div className="min-h-[100dvh] flex flex-col bg-[#F4F6F9] dark:bg-[#0B1120]">
      <header className="bg-white dark:bg-[#0F172A] border-b border-[#E5E7EB] dark:border-[#1E293B] px-4 pt-3.5 pb-5">
        <div className="grid grid-cols-[44px_1fr_auto] items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label={t.common.back}
            className="w-11 h-11 rounded-xl border border-[#E5E7EB] dark:border-[#334155] bg-white dark:bg-[#1E293B] flex items-center justify-center text-[#111827] dark:text-[#F8FAFC] hover:bg-[#F9FAFB] dark:hover:bg-[#334155] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
          </button>
          <div className="justify-self-center">
            <BrandLogo size="sm" brandName={brandName} />
          </div>
          <div className="justify-self-end">
            <LanguageSelector variant="compact" />
          </div>
        </div>

        <div className="mt-4">
          <h1 className="font-display text-[22px] font-bold text-[#111827] dark:text-[#F8FAFC] leading-tight text-balance">
            {mode === 'signin'
              ? fmt(t.auth.signInTitle, { brandName })
              : mode === 'forgot'
                ? t.auth.forgotTitle
                : mode === 'claim_admin'
                  ? t.auth.claimAdminTitle
                  : t.auth.createProfileTitle}
          </h1>
          <p className="mt-1 text-xs text-[#6B7280] dark:text-[#94A3B8] leading-relaxed">
            {mode === 'claim_admin'
              ? t.auth.claimAdminDesc
              : mode === 'forgot'
                ? t.auth.forgotDesc
                : redirectLabel
                  ? fmt(t.auth.redirectDesc, { target: redirectLabel })
                  : t.auth.defaultDesc}
          </p>
        </div>
      </header>

      <div className="flex-1 px-4 py-4 space-y-4">
        <section className="rounded-2xl border border-[#E5E7EB] dark:border-[#1E293B] bg-white dark:bg-[#111827] p-4 space-y-4">
          <div
            role="tablist"
            aria-label="Authentication mode"
            className="grid grid-cols-2 gap-1 rounded-xl bg-[#F3F4F6] dark:bg-[#1E293B] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'signin' || mode === 'forgot'}
              onClick={() => switchMode('signin')}
              className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                mode === 'signin' || mode === 'forgot'
                  ? 'bg-white dark:bg-[#0F172A] text-[#111827] dark:text-[#F8FAFC] shadow-2xs'
                  : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC]'
              }`}
            >
              {t.common.signIn}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`min-h-[44px] rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                mode === 'register'
                  ? 'bg-white dark:bg-[#0F172A] text-[#111827] dark:text-[#F8FAFC] shadow-2xs'
                  : 'text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-[#F8FAFC]'
              }`}
            >
              {t.common.createAccount}
            </button>
          </div>

          {mode === 'register' && cleanRefCode && !editingReferralCode && (
            <div
              className={`rounded-xl border px-3.5 py-3 flex items-start justify-between gap-3 ${
                refLookup?.valid
                  ? 'border-emerald-200 dark:border-emerald-900 bg-emerald-50/70 dark:bg-emerald-950/35'
                  : refLookup && !refLookup.valid
                    ? 'border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/35'
                    : 'border-[#BFDBFE] dark:border-[#1E3A8A] bg-[#EFF6FF]/70 dark:bg-[#0F172A]'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                    refLookup?.valid
                      ? 'bg-emerald-100 dark:bg-emerald-900/60 text-[#059669] dark:text-[#34D399]'
                      : refLookup && !refLookup.valid
                        ? 'bg-amber-100 dark:bg-amber-900/60 text-[#D97706] dark:text-[#FBBF24]'
                        : 'bg-blue-100 dark:bg-blue-900/50 text-[#2563EB] dark:text-[#60A5FA]'
                  }`}
                >
                  {refLookup?.valid ? (
                    <CheckCircle2 className="w-4 h-4" />
                  ) : refLookup && !refLookup.valid ? (
                    <AlertCircle className="w-4 h-4" />
                  ) : (
                    <Gift className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                    {refChecking
                      ? t.auth.referralChecking
                      : refLookup?.valid
                        ? fmt(t.auth.referralAppliedTitle, {
                            name: refLookup.referrerLabel || 'Nexora Partner Program',
                          })
                        : t.auth.referralInvalidCode}
                  </p>
                  <p className="mt-0.5 text-[11px] text-[#4B5563] dark:text-[#CBD5E1] leading-snug">
                    {refLookup?.valid
                      ? fmt(t.auth.referralAppliedSub, {
                          code: refLookup.code,
                          rate: refLookup.rewardRatePct ?? 5.5,
                        })
                      : cleanRefCode}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingReferralCode(true)}
                className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#1E293B] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {t.auth.referralEditCode}
              </button>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5" noValidate>
            {(mode === 'register' || mode === 'claim_admin') && (
              <>
                <div>
                  <label
                    htmlFor="app-fullname"
                    className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                  >
                    {t.auth.fullLegalName}
                  </label>
                  <input
                    id="app-fullname"
                    type="text"
                    autoComplete="name"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder={t.auth.fullLegalName}
                    className="w-full h-11 px-3.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                </div>
              </>
            )}

            <div>
              <label
                htmlFor="app-email"
                className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
              >
                {t.auth.emailAddress}
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-[#9CA3AF] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="app-email"
                  type="email"
                  autoComplete="email"
                  dir="ltr"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  className="w-full h-11 ps-10 pe-3.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
            </div>

            {mode === 'forgot' ? (
              <div>
                <label
                  htmlFor="app-reset-note"
                  className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                >
                  {t.auth.verificationNoteLabel}
                </label>
                <textarea
                  id="app-reset-note"
                  rows={3}
                  value={resetNote}
                  onChange={(e) => setResetNote(e.target.value)}
                  placeholder={t.auth.verificationNotePlaceholder}
                  className="w-full p-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                />
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="app-password"
                    className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1]"
                  >
                    {t.auth.password}
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-[11px] font-semibold text-[#2563EB] dark:text-[#60A5FA] hover:underline cursor-pointer"
                    >
                      {t.auth.forgotPassword}
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#9CA3AF] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="app-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                    dir="ltr"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={fmt(t.auth.atLeastChars, {
                      count: mode === 'claim_admin' ? 8 : 6,
                    })}
                    className="w-full h-11 ps-10 pe-12 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? t.auth.hidePassword : t.auth.showPassword}
                    className="absolute end-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg flex items-center justify-center text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-white cursor-pointer"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            )}

            {mode === 'register' && (
              <>
                <div>
                  <label
                    htmlFor="app-confirm-password"
                    className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                  >
                    {t.auth.confirmPassword}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#9CA3AF] absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="app-confirm-password"
                      type={showConfirmPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      dir="ltr"
                      required
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder={t.auth.confirmPasswordPlaceholder}
                      className="w-full h-11 ps-10 pe-12 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPassword((prev) => !prev)}
                      aria-label={
                        showConfirmPassword ? t.auth.hidePassword : t.auth.showPassword
                      }
                      className="absolute end-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg flex items-center justify-center text-[#6B7280] dark:text-[#94A3B8] hover:text-[#111827] dark:hover:text-white cursor-pointer"
                    >
                      {showConfirmPassword ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#1E293B] space-y-3.5">
                  <div>
                    <label
                      htmlFor="app-country"
                      className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                    >
                      {t.auth.countryJurisdiction}
                    </label>
                    <CountrySelectField
                      id="app-country"
                      value={country}
                      onChange={handleCountrySelect}
                      placeholder={t.auth.selectCountry}
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="app-phone"
                      className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                    >
                      {t.auth.phoneNumber}
                    </label>
                    <PhoneDialInputField
                      id="app-phone"
                      value={phone}
                      countryName={country}
                      required
                      onChange={(nextPhone, dialCountry) => {
                        setPhone(nextPhone);
                        if (!country && dialCountry) {
                          setCountry(dialCountry.name);
                        }
                      }}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="app-city"
                        className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                      >
                        {t.auth.city}
                      </label>
                      <input
                        id="app-city"
                        type="text"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder={
                          findCountryByName(country)?.sampleCity || t.auth.cityOptional
                        }
                        className="w-full h-11 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="app-company"
                        className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                      >
                        {t.auth.companyFund}
                      </label>
                      <input
                        id="app-company"
                        type="text"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        placeholder={t.auth.personalPlaceholder}
                        className="w-full h-11 px-3 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="app-type"
                        className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                      >
                        {t.auth.classification}
                      </label>
                      <select
                        id="app-type"
                        value={investorType}
                        onChange={(e) =>
                          setInvestorType(e.target.value as InvestorClassification)
                        }
                        className="w-full h-11 px-2.5 rounded-xl border border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-xs text-[#111827] dark:text-[#F8FAFC] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      >
                        {INVESTOR_TYPES.map((typeOption) => (
                          <option key={typeOption} value={typeOption}>
                            {t.enums.investorTypes[typeOption]}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="app-ref"
                        className="block text-[11px] font-semibold text-[#374151] dark:text-[#CBD5E1] mb-1.5"
                      >
                        {t.auth.inviteCodeOptional}
                      </label>
                      <div className="relative">
                        <Gift
                          className={`w-3.5 h-3.5 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                            refLookup?.valid
                              ? 'text-[#059669] dark:text-[#34D399]'
                              : 'text-[#9CA3AF]'
                          }`}
                        />
                        <input
                          id="app-ref"
                          type="text"
                          dir="ltr"
                          readOnly={Boolean(normalizedInitialRef && !editingReferralCode)}
                          value={referralCode}
                          onChange={(e) => setReferralCode(e.target.value.toUpperCase())}
                          placeholder="NX-..."
                          className={`w-full h-11 ps-8 pe-2.5 rounded-xl border font-mono text-xs uppercase focus:outline-none focus:ring-2 focus:ring-[#2563EB] ${
                            normalizedInitialRef && !editingReferralCode
                              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-[#065F46] dark:text-emerald-200 font-semibold'
                              : 'border-[#D1D5DB] dark:border-[#334155] bg-white dark:bg-[#0F172A] text-[#111827] dark:text-[#F8FAFC] placeholder:text-[#9CA3AF]'
                          }`}
                        />
                      </div>
                    </div>
                  </div>

                  {editingReferralCode && cleanRefCode && (
                    <p
                      className={`text-[11px] font-medium ${
                        refChecking
                          ? 'text-[#6B7280] dark:text-[#94A3B8]'
                          : refLookup?.valid
                            ? 'text-[#059669] dark:text-[#34D399]'
                            : 'text-[#D97706] dark:text-[#FBBF24]'
                      }`}
                    >
                      {refChecking
                        ? t.auth.referralChecking
                        : refLookup?.valid
                          ? fmt(t.auth.referralAppliedTitle, {
                              name: refLookup.referrerLabel || 'Nexora Partner Program',
                            })
                          : t.auth.referralInvalidCode}
                    </p>
                  )}
                </div>
              </>
            )}

            {(mode === 'register' || mode === 'claim_admin') && (
              <div className="pt-2 border-t border-[#E5E7EB] dark:border-[#1E293B] flex items-center gap-3.5">
                <div className="w-12 h-12 rounded-full bg-[#F3F4F6] dark:bg-[#1E293B] border border-[#D1D5DB] dark:border-[#334155] overflow-hidden flex items-center justify-center shrink-0">
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt="Profile preview"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Camera className="w-5 h-5 text-[#6B7280] dark:text-[#94A3B8]" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-[#111827] dark:text-[#F8FAFC]">
                    {t.auth.profilePhoto}{' '}
                    <span className="font-normal text-[#6B7280] dark:text-[#94A3B8]">
                      ({mode === 'register' ? t.common.recommended : t.common.optional})
                    </span>
                  </p>
                  <p className="text-[11px] text-[#6B7280] dark:text-[#94A3B8]">
                    {t.auth.kycPhotoHint}
                  </p>
                </div>
                <label className="min-h-[40px] px-3 py-2 rounded-xl bg-[#F9FAFB] dark:bg-[#1E293B] border border-[#D1D5DB] dark:border-[#334155] text-[11px] font-semibold text-[#111827] dark:text-[#F8FAFC] hover:bg-[#F3F4F6] dark:hover:bg-[#334155] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer">
                  <Camera className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
                  <span>{avatarUrl ? t.auth.changePhoto : t.auth.uploadPhoto}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarUpload}
                    className="sr-only"
                  />
                </label>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/60 px-3.5 py-2.5 text-xs font-medium text-red-800 dark:text-red-200 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {resetSentMsg && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2.5 text-xs font-medium text-emerald-900 dark:text-emerald-100 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#059669] dark:text-[#34D399] shrink-0 mt-0.5" />
                <span>{resetSentMsg}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-12 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-60 transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <span>
                {submitting
                  ? t.common.pleaseWait
                  : mode === 'signin'
                    ? t.common.signIn
                    : mode === 'forgot'
                      ? t.auth.submitForgotBtn
                      : mode === 'claim_admin'
                        ? t.auth.activatePortalBtn
                        : t.auth.createInvestorBtn}
              </span>
              <ArrowRight className="w-4 h-4 rtl:rotate-180" />
            </button>

            {mode === 'forgot' && (
              <button
                type="button"
                onClick={() => switchMode('signin')}
                className="w-full h-11 rounded-xl border border-[#E5E7EB] dark:border-[#334155] text-xs font-semibold text-[#4B5563] dark:text-[#CBD5E1] hover:bg-[#F9FAFB] dark:hover:bg-[#1E293B] cursor-pointer"
              >
                {t.auth.backToSignIn}
              </button>
            )}
          </form>
        </section>

        {!masterAdminClaimed && mode !== 'claim_admin' && (
          <div className="rounded-2xl border border-[#C7D2FE] dark:border-indigo-900 bg-[#EEF2FF] dark:bg-indigo-950/60 p-4 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#1E1B4B] dark:text-indigo-200 inline-flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-[#4338CA] dark:text-indigo-400" />
                <span>{t.auth.portalInitRequired}</span>
              </p>
              <p className="mt-0.5 text-[11px] text-[#3730A3] dark:text-indigo-300 leading-snug">
                {t.auth.portalInitDesc}
              </p>
            </div>
            <button
              type="button"
              onClick={() => switchMode('claim_admin')}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#312E81] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              {t.auth.setupPortal}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
