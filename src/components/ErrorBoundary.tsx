import React from 'react';
import {
  FIREBASE_QUOTA_UPGRADE_URL,
  isQuotaExceededError,
  markFirestoreQuotaPaused,
} from '../lib/firebase';

interface Props {
  children: React.ReactNode;
  resetKey?: string;
  inline?: boolean;
  sectionLabel?: string;
}

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error.message || 'حدث خطأ غير متوقع في النظام.',
    };
  }

  componentDidUpdate(prevProps: Props) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  componentDidCatch(error: Error) {
    console.error('AMH ErrorBoundary:', this.props.sectionLabel || 'root', error);
    if (isQuotaExceededError(error)) {
      markFirestoreQuotaPaused();
    }
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.errorMessage;
      const isQuota = isQuotaExceededError(this.state.errorMessage);
      try {
        const parsed = JSON.parse(this.state.errorMessage);
        if (parsed?.error) {
          friendly = `تعذر إتمام العملية على قاعدة البيانات (${parsed.operationType || 'عملية'}): ${parsed.error}`;
        }
      } catch {
        // Keep original message
      }

      if (isQuota) {
        friendly =
          'تم الوصول للحد اليومي المجاني لقاعدة البيانات السحابية (Firebase Quota). تم تحويل النظام تلقائياً لوضع العمل المحلي (أوفلاين) لتواصل إصدار الفواتير والسندات بدون توقف، وستتم مزامنة كل التعديلات تلقائياً غداً عند تجدد الحصة أو فوراً بعد تفعيل الترقية.';
      }

      const title = isQuota
        ? 'وضع العمل المحلي التلقائي (انتهاء الحصة اليومية المجانية)'
        : this.props.sectionLabel
        ? `حدث خطأ غير متوقع في قسم «${this.props.sectionLabel}»`
        : 'حدث خطأ غير متوقع في هذا القسم';

      return (
        <div
          className={
            this.props.inline
              ? 'py-10 flex items-center justify-center p-4'
              : 'min-h-[100dvh] bg-[#080A0F] flex items-center justify-center p-6'
          }
          dir="rtl"
        >
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-2xl p-6 space-y-4 shadow-xs">
            <h2 className="text-lg font-extrabold text-slate-900">{title}</h2>
            <p className="text-sm text-slate-600 leading-relaxed break-words">
              {isQuota
                ? friendly
                : `تم عزل هذا الخطأ لحماية باقي النظام وبياناتك محفوظة بأمان. ${friendly}`}
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: '' })}
                className="px-4 py-2.5 text-sm font-bold bg-emerald-700 text-white rounded-xl hover:bg-emerald-800 transition-colors"
              >
                {isQuota ? 'مواصلة العمل محلياً الآن' : 'إعادة تحميل القسم دون فقدان البيانات'}
              </button>
              {isQuota && (
                <a
                  href={FIREBASE_QUOTA_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2.5 text-sm font-bold bg-amber-600 text-white rounded-xl hover:bg-amber-700 transition-colors"
                >
                  ترقية الحصة في Firebase
                </a>
              )}
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2.5 text-sm font-bold bg-white border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-100 transition-colors"
              >
                إعادة تحميل النظام
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
