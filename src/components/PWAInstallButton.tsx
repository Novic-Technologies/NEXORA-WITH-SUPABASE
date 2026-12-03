import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  PlusSquare,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { copyTextToClipboard } from '../lib/clipboard.ts';
import { useI18n } from '../lib/i18n.tsx';
import { useOnlineStatus, usePWAInstall } from '../lib/usePWAInstall.ts';

interface PWAInstallButtonProps {
  variant?: 'compact' | 'banner';
}

export function PWAInstallButton({ variant = 'compact' }: PWAInstallButtonProps) {
  const { t } = useI18n();
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isInIframe,
    isInAppBrowser,
    isNonSafariIOS,
    install,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowGuide(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showGuide]);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    const targetUrl =
      typeof window !== 'undefined' ? window.location.origin : '';
    if (!targetUrl) return;
    const ok = await copyTextToClipboard(targetUrl);
    if (ok) {
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    }
  };

  const showSafariOpenWarning =
    isIOS && (isInIframe || isInAppBrowser || isNonSafariIOS);

  return (
    <>
      {variant === 'banner' ? (
        <div className="rounded-2xl border border-[#BFDBFE] dark:border-[#1E3A8A] bg-[#EFF6FF] dark:bg-[#0F172A] p-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#2563EB] text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-[#111827] dark:text-[#F8FAFC] truncate">
                {t.pwa.installBannerTitle}
              </p>
              <p className="text-[11px] text-[#4B5563] dark:text-[#94A3B8] truncate">
                {t.pwa.installBannerSub}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClick}
            className="px-3 py-1.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t.pwa.installBtn}</span>
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          aria-label={t.pwa.installBannerTitle}
          className="px-2.5 py-1.5 rounded-lg border border-[#E5E7EB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#1E293B] text-[#111827] dark:text-[#F8FAFC] text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
          <span>{t.pwa.installBtn}</span>
        </button>
      )}

      {showGuide && (
        <div
          onClick={() => setShowGuide(false)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#111827] border border-[#E5E7EB] dark:border-[#1F2937] p-5 space-y-3.5 shadow-xl"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-base font-bold text-[#111827] dark:text-[#F8FAFC]">
                {isIOS ? t.pwa.iosTitle : t.pwa.androidTitle}
              </h3>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label={t.common.close}
                className="w-8 h-8 rounded-lg border border-[#E5E7EB] dark:border-[#374151] flex items-center justify-center text-[#6B7280] dark:text-[#9CA3AF] cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-3">
                {showSafariOpenWarning && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/60 p-3 space-y-2">
                    <p className="text-[11.5px] font-bold text-amber-950 dark:text-amber-100">
                      {t.pwa.iosSafariBlockedTitle}
                    </p>
                    <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                      {isInIframe || isInAppBrowser
                        ? t.pwa.iosIframeHint
                        : t.pwa.iosNonSafariHint}
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="w-full h-9 rounded-lg bg-[#111827] dark:bg-[#2563EB] text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {copiedUrl ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-[#34D399]" />
                          <span>{t.pwa.urlCopied}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>{t.pwa.copyUrlBtn}</span>
                        </>
                      )}
                    </button>
                  </div>
                )}

                <div className="rounded-xl bg-[#F9FAFB] dark:bg-[#0F172A] border border-[#E5E7EB] dark:border-[#1E293B] p-3 text-xs text-[#374151] dark:text-[#CBD5E1] leading-relaxed space-y-2">
                  {t.pwa.iosSteps.map((step, idx) => (
                    <div key={step} className="flex items-start gap-2">
                      {idx === 0 ? (
                        <Share className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                      ) : idx === 1 ? (
                        <PlusSquare className="w-3.5 h-3.5 text-[#2563EB] dark:text-[#60A5FA] shrink-0 mt-0.5" />
                      ) : (
                        <Smartphone className="w-3.5 h-3.5 text-[#059669] dark:text-[#34D399] shrink-0 mt-0.5" />
                      )}
                      <p>{step}</p>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                {isInIframe && (
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="w-full h-9 rounded-lg border border-[#D1D5DB] dark:border-[#334155] bg-[#F9FAFB] dark:bg-[#0F172A] text-xs font-semibold text-[#111827] dark:text-[#F8FAFC] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#059669]" />
                        <span>{t.pwa.urlCopied}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-[#2563EB]" />
                        <span>{t.pwa.copyUrlBtn}</span>
                      </>
                    )}
                  </button>
                )}
                <p className="text-xs text-[#4B5563] dark:text-[#CBD5E1] leading-relaxed">
                  {t.pwa.androidDesc}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full h-10 rounded-xl bg-[#111827] dark:bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
            >
              {t.common.gotIt}
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const { t } = useI18n();
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-[11px] font-semibold text-white shadow-lg">
      <WifiOff className="w-3.5 h-3.5" />
      <span>{t.nav.offlineBanner}</span>
    </div>
  );
}
