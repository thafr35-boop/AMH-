import { FormEvent, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  generateRandomSalt,
  getEffectiveAllowedNavs,
  hashStaffPassword,
  hasStaffPassword,
  verifyStaffPassword,
} from '../lib/staffAuth';
import { signInWithGoogle } from '../lib/firebase';
import type { StaffAccount, WorkspaceSettings } from '../types/amh';

interface StaffLoginGateProps {
  companyName: string;
  googleEmail: string;
  googleUid: string;
  accounts: StaffAccount[];
  onUnlocked: (account: StaffAccount) => void;
  onSaveSettings: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
  onSignOutGoogle: () => void;
}

export function StaffLoginGate({
  companyName,
  googleEmail,
  googleUid,
  accounts,
  onUnlocked,
  onSaveSettings,
  onSignOutGoogle,
}: StaffLoginGateProps) {
  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.active || a.role === 'manager'),
    [accounts]
  );

  const [selectedId, setSelectedId] = useState<string>(
    () => activeAccounts[0]?.id || accounts[0]?.id || 'staff_manager'
  );
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);

  const selectedAccount = useMemo(
    () => activeAccounts.find((a) => a.id === selectedId) || activeAccounts[0],
    [activeAccounts, selectedId]
  );

  const needsInitialPassword = selectedAccount ? !hasStaffPassword(selectedAccount) : false;

  const handleSelectAccount = (acc: StaffAccount) => {
    setSelectedId(acc.id);
    setPassword('');
    setConfirmPassword('');
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedAccount) return;
    setError(null);

    if (needsInitialPassword) {
      if (password.trim().length < 4) {
        setError('يرجى إدخال كلمة سر مكونة من 4 أحرف أو أرقام على الأقل.');
        return;
      }
      if (password !== confirmPassword) {
        setError('كلمتا السر غير متطابقتين.');
        return;
      }

      setBusy(true);
      try {
        const salt = generateRandomSalt();
        const hash = await hashStaffPassword(password, salt);
        const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
        const updatedList = accounts.map((a) =>
          a.id === selectedAccount.id
            ? { ...a, passwordSalt: salt, passwordHash: hash, lastLoginAt: nowStamp }
            : a
        );
        await onSaveSettings({
          staffAccounts: updatedList,
          staffLoginEnabled: true,
        });
        const updatedAccount = updatedList.find((a) => a.id === selectedAccount.id)!;
        onUnlocked(updatedAccount);
      } catch {
        setError('تعذر حفظ كلمة السر. حاول مرة أخرى.');
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!password) {
      setError('يرجى إدخال كلمة السر للدخول.');
      return;
    }

    setBusy(true);
    try {
      const ok = await verifyStaffPassword(
        password,
        selectedAccount.passwordSalt,
        selectedAccount.passwordHash
      );
      if (!ok) {
        setError('كلمة السر غير صحيحة. يرجى التأكد والمحاولة مرة أخرى.');
        return;
      }
      const nowStamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const updatedList = accounts.map((a) =>
        a.id === selectedAccount.id ? { ...a, lastLoginAt: nowStamp } : a
      );
      void onSaveSettings({ staffAccounts: updatedList }).catch(() => {
        // Non-blocking timestamp update
      });
      onUnlocked({ ...selectedAccount, lastLoginAt: nowStamp });
    } finally {
      setBusy(false);
    }
  };

  const handleManagerGoogleRecovery = async () => {
    setError(null);
    setRecovering(true);
    try {
      const cred = await signInWithGoogle(true);
      if (cred.user.uid !== googleUid) {
        setError('يرجى التحقق بنفس حساب Google المالك للنظام لاستعادة صلاحية المدير.');
        return;
      }
      const manager = activeAccounts.find((a) => a.role === 'manager') || activeAccounts[0];
      if (manager) {
        onUnlocked(manager);
      }
    } catch {
      setError('تم إلغاء التحقق عبر حساب Google أو تعذر الاتصال بالإنترنت.');
    } finally {
      setRecovering(false);
    }
  };

  return (
    <div
      className="min-h-screen w-full bg-[#111214] flex items-center justify-center p-4"
      dir="rtl"
    >
      <div className="amh-tab-reveal w-full max-w-2xl amh-card border rounded-2xl shadow-2xl overflow-hidden">
        {/* Top Bar */}
        <div className="bg-[#181A1E] border-b border-[#D9B23B]/30 text-[#F8F9FA] px-6 py-5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-xl btn-gold flex items-center justify-center shrink-0 shadow-xs">
              <KeyRound className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-bold text-[#F4D87B] truncate">
                تسجيل دخول المدير والموظفين
              </h1>
              <p className="text-xs text-slate-400 truncate">{companyName || 'AMH للمحاسبة'}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOutGoogle}
            className="h-8.5 px-3 text-xs font-bold amh-header-btn border rounded-lg inline-flex items-center gap-1.5 shrink-0"
          >
            <LogOut className="w-3.5 h-3.5 text-rose-400" />
            <span className="hidden sm:inline">خروج Google</span>
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-6">
          {/* Select User Slot Grid */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Users className="w-4 h-4 text-[#D9B23B]" />
                اختر الحساب للدخول (المدير أو أحد الموظفين):
              </label>
              <span className="text-[11px] text-slate-500 font-mono-num">
                {activeAccounts.length} حساب نشط
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
              {activeAccounts.map((acc) => {
                const isSelected = selectedAccount?.id === acc.id;
                const configured = hasStaffPassword(acc);
                const permCount = getEffectiveAllowedNavs(acc).length;

                return (
                  <button
                    key={acc.id}
                    type="button"
                    onClick={() => handleSelectAccount(acc)}
                    className={`amh-interactive-card text-right p-3.5 rounded-xl border flex flex-col gap-1.5 ${
                      isSelected
                        ? 'bg-[#D9B23B]/15 border-[#D9B23B] ring-2 ring-[#D9B23B]/25'
                        : 'amh-card-sub border-[#343842] hover:border-[#D9B23B]/60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-sm text-slate-900 truncate">{acc.name}</span>
                      {acc.role === 'manager' ? (
                        <ShieldCheck className="w-4 h-4 text-[#D9B23B] shrink-0" />
                      ) : (
                        <UserCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-1 text-[11px]">
                      <span
                        className={
                          acc.role === 'manager'
                            ? 'text-[#ECCB5F] font-semibold'
                            : 'text-slate-600 font-medium'
                        }
                      >
                        {acc.role === 'manager' ? 'صلاحية كاملة' : `${permCount} أقسام`}
                      </span>
                      <span
                        className={
                          configured ? 'text-emerald-600 font-medium' : 'text-amber-600 font-medium'
                        }
                      >
                        {configured ? 'محمي بكلمة سر' : 'بدون كلمة سر بعد'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Password Entry Form */}
          {selectedAccount && (
            <form
              onSubmit={handleSubmit}
              className="amh-card-sub border rounded-xl p-4 sm:p-5 space-y-4"
            >
              <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <div className="text-xs text-slate-500">الحساب المحدد</div>
                  <div className="text-base font-bold text-slate-900 flex items-center gap-2 mt-0.5">
                    <span>{selectedAccount.name}</span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-md font-semibold ${
                        selectedAccount.role === 'manager'
                          ? 'bg-[#D9B23B]/20 text-[#ECCB5F] border border-[#D9B23B]/40'
                          : 'bg-emerald-500/15 text-emerald-600 border border-emerald-500/30'
                      }`}
                    >
                      {selectedAccount.role === 'manager' ? 'المدير العام' : 'موظف'}
                    </span>
                  </div>
                </div>
                <Lock className="w-5 h-5 text-[#D9B23B]/80" />
              </div>

              {needsInitialPassword ? (
                <div className="space-y-3">
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900">
                    لم يتم تعيين كلمة سر لحساب <strong>{selectedAccount.name}</strong> بعد. أنشئ
                    كلمة سر الآن ليتم حفظها مشفرة ومزامنتها تلقائياً على جميع أجهزتك.
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        كلمة السر الجديدة (4 خانات فأكثر)
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="أدخل كلمة السر"
                          autoComplete="new-password"
                          className="w-full px-3 py-2.5 pl-9 border rounded-lg text-sm focus:outline-none"
                          autoFocus
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                          aria-label="إظهار أو إخفاء كلمة السر"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1">
                        تأكيد كلمة السر
                      </label>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="أعد كتابة كلمة السر"
                        autoComplete="new-password"
                        className="w-full px-3 py-2.5 border rounded-lg text-sm focus:outline-none"
                      />
                    </div>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    كلمة السر الخاصة بـ ({selectedAccount.name})
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="أدخل كلمة السر للدخول"
                      autoComplete="current-password"
                      className="w-full px-3.5 py-2.5 pl-10 border rounded-lg text-sm focus:outline-none"
                      autoFocus
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label="إظهار أو إخفاء كلمة السر"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs font-medium text-red-800">
                  {error}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex-1 sm:flex-none px-6 py-2.5 btn-gold text-sm font-extrabold rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50 shadow-xs"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {busy
                      ? 'جارٍ التحقق...'
                      : needsInitialPassword
                      ? 'حفظ كلمة السر والدخول'
                      : `دخول كـ ${selectedAccount.name}`}
                  </span>
                </button>

                {selectedAccount.role === 'manager' && !needsInitialPassword && (
                  <button
                    type="button"
                    disabled={recovering}
                    onClick={() => void handleManagerGoogleRecovery()}
                    className="text-xs font-semibold text-[#ECCB5F] hover:underline underline-offset-4 disabled:opacity-50"
                  >
                    {recovering ? 'جارٍ التحقق عبر Google...' : 'نسيت كلمة سر المدير؟ استعادة عبر Google'}
                  </button>
                )}
              </div>
            </form>
          )}

          {/* Footer info */}
          <div className="text-[11px] text-slate-500 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
            <span>حساب المزامنة السحابية: <strong dir="ltr">{googleEmail}</strong></span>
            <span>كلمات السر محفوظة بتشفير SHA-256 ومزامنة مع جميع الأجهزة</span>
          </div>
        </div>
      </div>
    </div>
  );
}
