import { memo, startTransition, TouchEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImeSafeInput } from '../ImeSafeControls';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BellRing,
  BookOpen,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Cloud,
  CloudOff,
  Download,
  Eye,
  FileDown,
  FileSpreadsheet,
  HardDrive,
  History,
  Home,
  Laptop,
  LayoutGrid,
  Loader2,
  MessageCircle,
  MessageSquare,
  Mic,
  MoreHorizontal,
  MoreVertical,
  Package,
  Pencil,
  PhoneCall,
  Pin,
  Plus,
  PlusCircle,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings2,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  UserPlus,
  Users,
  Wallet,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import type { ComputerSyncResult } from '../../hooks/useAmhData';
import type { DailyBackupController } from '../../hooks/useDailyBackup';
import { AMH_DRIVE_FOLDER_NAME } from '../../lib/googleDriveBackup';
import {
  getActiveRelayOriginLabel,
  isDevRelayOrigin,
  type RelayPeerSummary,
} from '../../lib/realtimeSyncRelay';
import {
  getSavedCustomCloudOrigin,
  isPreviewAuthGateOrigin,
  saveCustomCloudOrigin,
} from '../../lib/customCloudOrigin';
import { OperationTimeBadge } from '../OperationTimeBadge';
import { ContactPickerButton } from '../ContactPickerButton';
import { MobileSmartAccountantModal } from '../MobileSmartAccountantModal';
import { suppressBeforeUnloadTemporarily } from '../../lib/navigationSafety';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { SequentialQueueBar } from '../SequentialQueueBar';
import {
  SequentialContactItem,
  SequentialContactMode,
  useLongPressHandlers,
  useSequentialContactQueue,
} from '../../hooks/useSequentialContactQueue';
import {
  Account,
  AccountType,
  addDaysISO,
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  BackupRestoreMode,
  CASHBOX_LABELS,
  CashboxType,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CurrencyCode,
  DebtReminderFrequency,
  EXPENSE_CATEGORIES,
  formatMoney,
  getCashboxAccountCode,
  getEffectiveRatesForDate,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  INVOICE_TYPE_LABELS,
  Party,
  PAYMENT_METHOD_LABELS,
  Product,
  RepairCard,
  REPAIR_STATUS_LABELS,
  todayISO,
  Voucher,
  VoucherLine,
  VoucherType,
  WorkspaceSettings,
} from '../../types/amh';
import {
  computeAccountMultiCurrencyBalances,
  computeAccountMultiCurrencyStatement,
  computePartyMultiCurrencyStatement,
  computePartySortMetrics,
  CurrencyBalanceSummary,
  MultiCurrencyStatementResult,
  PartySortMetrics,
  SUPPORTED_CURRENCIES,
} from '../../lib/multiCurrencyStatement';
import { isValidAutoTextPhone } from '../../lib/autoTextEngine';
import { cleanPhoneForSave, normalizeWhatsAppPhone } from '../../lib/whatsapp';
import { dispatchSystemBarNotification } from '../../lib/systemNotifications';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';
import {
  CustomerCardReminderPanel,
  MobileAutoSendSettingsCard,
  MobileRemindersCenterCard,
} from './CustomerRemindersWidget';
import {
  canMutateVouchersOnMobile,
  canRunInvoicesVouchersAutoSendOnThisDevice,
  isPhoneDevice,
  isPhoneReadOnlyMode,
  MOBILE_VOUCHER_DANGER_MESSAGE,
  MOBILE_VOUCHER_DANGER_TITLE,
} from '../../lib/appMode';
import { getPhoneOperationLabel } from '../../lib/syncEngine';
import { compareDocsNewestFirst } from '../../lib/docSorting';
import { isRecordActive } from '../../utils/balanceEngine';
import { requestSendConfirmation } from '../../lib/preSendConfirmBus';

export interface MobileSyncStatusInfo {
  isOnline: boolean;
  syncingNow: boolean;
  hasPendingWrites: boolean;
  pendingSyncCount?: number;
  realtimeConnected?: boolean;
  lastSyncedAt: string;
  isCloudAuthenticated: boolean;
  syncError?: string | null;
  syncToast?: {
    id: number;
    kind: 'success' | 'error';
    title: string;
    detail: string;
    at: string;
  } | null;
  peerSummary?: RelayPeerSummary | null;
  computerSyncResult?: ComputerSyncResult | null;
  localBalanceChecksum?: string;
}

export type MuhasibBottomTab = 'accounts' | 'movements' | 'autotext' | 'more';
type MuhasibCategoryTab = 'all' | 'customers' | 'suppliers' | 'expenses' | 'cashboxes';
type MuhasibSortMode = 'largest' | 'oldest' | 'last_payment' | 'name_asc';
type VoucherEntryDirection = 'credit_receipt' | 'debit_charge';
type AccountEditorSection = 'customer' | 'supplier' | 'expense';

interface MuhasibSoftMobileViewProps {
  parties: Party[];
  accounts: Account[];
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs?: RepairCard[];
  installments?: InstallmentContract[];
  imeis?: ImeiRecord[];
  products?: Product[];
  dailyBackup?: DailyBackupController;
  settings: WorkspaceSettings;
  partyMultiCurrencyMap: Map<string, MultiCurrencyStatementResult>;
  syncState?: MobileSyncStatusInfo;
  onTriggerSyncNow?: () => Promise<void> | void;
  onWipePhoneAndPullFromPc?: () => Promise<{
    ok: boolean;
    counts?: Record<string, number>;
    localBalanceChecksum?: string;
    remoteBalanceChecksum?: string;
    checksumMatched?: boolean;
    error?: string;
  }>;
  onDismissSyncToast?: () => void;
  bottomTab: MuhasibBottomTab;
  onChangeBottomTab: (tab: MuhasibBottomTab) => void;
  dueCount: number;
  pendingAutoTasksCount: number;
  countryCode: string;
  onSwitchToClassicView: () => void;
  onOpenAddCustomer: () => void;
  onOpenEditOpening: (party: Party) => void;
  onOpenScheduleModal: (party: Party) => void;
  onOpenStaffAlert: (party: Party) => void;
  onOpenStatementModal: (party: Party) => void;
  onPrintPartyPdf?: (party: Party) => void;
  onDownloadPartyPdf?: (party: Party) => void;
  onSendPartyPdfWhatsApp?: (party: Party) => void;
  busyPdfPartyId?: string | null;
  onOpenInstantSend: () => void;
  onOpenSmartPdf: () => void;
  onOpenAutoTextForParty: (party: Party) => void;
  onQuickFrequencyChange: (party: Party, freq: DebtReminderFrequency) => Promise<void> | void;
  onQuickSmsFrequencyChange?: (
    party: Party,
    freq: DebtReminderFrequency,
    simSlot?: 'default' | 'sim1' | 'sim2'
  ) => Promise<void> | void;
  smsAutoScheduleTime?: string;
  smsAutoScheduleSimSlot?: 'default' | 'sim1' | 'sim2';
  onUpdateSmsScheduleTime?: (time: string) => void;
  onUpdateSmsScheduleSimSlot?: (slot: 'default' | 'sim1' | 'sim2') => void;
  onDirectWhatsAppReminder: (party: Party, msg: string) => Promise<void> | void;
  onOpenWhatsAppChat: (party: Party) => void;
  buildCustomerReminderMsg: (party: Party, includeAmountOverride?: boolean) => string;
  buildCustomerSmsUrl: (party: Party, msg: string) => string;
  onMarkReminderDispatched: (party: Party) => Promise<void> | void;
  autoSendEnabled?: boolean;
  autoSendTime?: string;
  autoSendIncludeAmount?: boolean;
  autoSendRepeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
  autoSendWeekDays?: number[];
  autoSendEveryDays?: number;
  onUpdateAutoSendConfig?: (patch: {
    enabled?: boolean;
    sendTime?: string;
    includeAmount?: boolean;
    repeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
    repeatWeekDays?: number[];
    repeatEveryDays?: number;
  }) => void;
  onBulkApplyAutoSendToAllCustomers?: () => Promise<void> | void;
  onPushAutoSendSettingsToPc?: () => Promise<void> | void;
  autoSendSyncBusy?: boolean;
  autoSendSyncFeedback?: string | null;
  onCreateParty?: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onCreateAccount?: (input: {
    code: string;
    name: string;
    parentCode?: string;
    type: AccountType;
    isGroup: boolean;
    balance: number;
  }) => Promise<void>;
  onUpdateAccount?: (
    id: string,
    patch: {
      code?: string;
      name?: string;
      parentCode?: string;
      type?: AccountType;
      isGroup?: boolean;
      currency?: CurrencyCode;
    }
  ) => Promise<{ ok: boolean; error?: string } | void>;
  onRecordQuickExpense?: (input: {
    categoryId: string;
    amount: number;
    currency: CurrencyCode;
    cashbox: CashboxType;
    date?: string;
    employeeName?: string;
    beneficiaryPhone?: string;
    note?: string;
  }) => Promise<Voucher | null>;
  onCreateVoucher: (input: {
    voucherType: VoucherType;
    date: string;
    description: string;
    cashbox: CashboxType;
    currency?: CurrencyCode;
    nativeAmount?: number;
    partyId?: string;
    partyName?: string;
    partyPhone?: string;
    lines: VoucherLine[];
  }) => Promise<Voucher | null>;
  onUpdateVoucher?: (
    existingVoucher: Voucher,
    input: {
      date: string;
      description: string;
      cashbox: CashboxType;
      currency?: CurrencyCode;
      nativeAmount?: number;
      partyId?: string;
      partyName?: string;
      partyPhone?: string;
      lines: VoucherLine[];
    }
  ) => Promise<Voucher | null>;
  onWhatsAppVoucher: (voucher: Voucher, autoTriggered?: boolean) => void;
  sendingSingleBgId: string | null;
  sendingOmarReport: boolean;
  onSendOmarPdfNow: () => void;
  onDownloadOmarPdfNow: () => void;
  omarPhone: string;
}

const CURRENCY_SHORT: Record<CurrencyCode, string> = {
  YER: 'يمني',
  SAR: 'سعودي',
  USD: 'دولار',
};

function getInitials(name: string): string {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ح';
  if (parts.length === 1) return parts[0].slice(0, 2);
  return `${parts[0][0] || ''}${parts[1][0] || ''}`;
}

interface MuhasibPartyRowProps {
  party: Party;
  allParties: Party[];
  summaries: CurrencyBalanceSummary[];
  currencyTab: 'ALL' | CurrencyCode;
  sortMode: MuhasibSortMode;
  oldestDate?: string;
  lastPaymentDate?: string;
  countryCode: string;
  isPhone: boolean;
  onSelectParty: (party: Party) => void;
  onEditParty: (party: Party) => void;
  onQuickEntryParty: (party: Party) => void;
  onQuickAssignPhone: (party: Party, phone: string) => void;
  onOpenWhatsAppChat: (party: Party) => void;
  onMissingPhoneToast: (party: Party, channelLabel: string) => void;
  selectionMode?: boolean;
  isSelected?: boolean;
  onLongPressSelect?: (partyId: string) => void;
  onToggleSelect?: (partyId: string) => void;
  readOnly?: boolean;
}

const MuhasibPartyRow = memo(function MuhasibPartyRow({
  party,
  allParties,
  summaries,
  currencyTab,
  sortMode,
  oldestDate,
  lastPaymentDate,
  countryCode,
  isPhone,
  onSelectParty,
  onEditParty,
  onQuickEntryParty,
  onQuickAssignPhone,
  onOpenWhatsAppChat,
  onMissingPhoneToast,
  selectionMode = false,
  isSelected = false,
  onLongPressSelect,
  onToggleSelect,
  readOnly = false,
}: MuhasibPartyRowProps) {
  const longPress = useLongPressHandlers(() => {
    onLongPressSelect?.(party.id);
  });
  const visibleSummaries =
    currencyTab === 'ALL'
      ? summaries
      : summaries.filter((s) => s.currency === currencyTab);
  const nonZero = visibleSummaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
  const shown = nonZero.length > 0 ? nonZero : visibleSummaries.slice(0, 1);
  const primaryBal = shown[0]?.closingBalance || 0;
  const isDebit = primaryBal > 0.009;
  const isCredit = primaryBal < -0.009;
  const hasValidPhone = isValidAutoTextPhone(party.phone, countryCode);
  const normalizedPhone = hasValidPhone
    ? normalizeWhatsAppPhone(party.phone || '', countryCode)
    : '';
  const directSmsHref = normalizedPhone ? `sms:+${normalizedPhone}` : `sms:${party.phone || ''}`;
  const directCallHref = normalizedPhone ? `tel:+${normalizedPhone}` : `tel:${party.phone || ''}`;
  const freq: DebtReminderFrequency =
    party.debtReminderEnabled && party.debtReminderFrequency
      ? party.debtReminderFrequency
      : 'none';
  const smsFreq: DebtReminderFrequency =
    party.smsReminderEnabled && party.smsReminderFrequency
      ? party.smsReminderFrequency
      : 'none';

  return (
    <div
      onPointerDown={longPress.onPointerDown}
      onPointerMove={longPress.onPointerMove}
      onPointerUp={longPress.onPointerUp}
      onPointerCancel={longPress.onPointerCancel}
      onPointerLeave={longPress.onPointerLeave}
      onContextMenu={longPress.onContextMenu}
      onClick={() => {
        if (longPress.consumeTriggered()) return;
        if (selectionMode) {
          onToggleSelect?.(party.id);
          return;
        }
        onSelectParty(party);
      }}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (selectionMode) {
            onToggleSelect?.(party.id);
          } else {
            onSelectParty(party);
          }
        }
      }}
      className={`px-2.5 py-2 space-y-1.5 transition-colors cursor-pointer select-none ${
        isSelected
          ? 'bg-emerald-50/85 ring-1 ring-inset ring-emerald-400/70'
          : 'hover:bg-slate-50/90 active:bg-slate-100/80'
      }`}
    >
      {/* Row 1: Identity & Unboxed Metadata (Right) + Clean Unmixed Balances (Left — zero button collision) */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <div
            onClick={(e) => {
              if (!selectionMode) return;
              e.stopPropagation();
              onToggleSelect?.(party.id);
            }}
            className={`w-9 h-9 rounded-full flex items-center justify-center font-bold text-[11px] shrink-0 mt-0.5 transition-colors ${
              isSelected
                ? 'bg-emerald-600 text-white border border-emerald-700 shadow-xs'
                : selectionMode
                ? 'bg-white text-slate-400 border-2 border-slate-300'
                : isDebit
                ? 'bg-red-50 text-red-700 border border-red-200/80'
                : isCredit
                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200/80'
                : 'bg-slate-100 text-slate-600 border border-slate-200'
            }`}
          >
            {isSelected ? <Check className="w-4 h-4 stroke-[3]" /> : selectionMode ? null : getInitials(party.name)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-bold text-[13.5px] leading-snug text-slate-900 whitespace-normal break-words line-clamp-2">
              {party.name}
            </div>
            {(party.partyType === 'supplier' ||
              freq !== 'none' ||
              smsFreq !== 'none' ||
              (party.category && party.category !== 'عام') ||
              (sortMode === 'oldest' && oldestDate) ||
              sortMode === 'last_payment') && (
              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-[10.5px] text-slate-500">
                {party.partyType === 'supplier' && (
                  <span className="font-bold text-amber-700">مورد</span>
                )}
                {party.category && party.category !== 'عام' && (
                  <>
                    {party.partyType === 'supplier' && <span aria-hidden="true">·</span>}
                    <span>{party.category}</span>
                  </>
                )}
                {freq !== 'none' && (
                  <>
                    {(party.partyType === 'supplier' || (party.category && party.category !== 'عام')) && (
                      <span aria-hidden="true">·</span>
                    )}
                    <span className="font-semibold text-emerald-700">
                      واتساب{' '}
                      {freq === 'daily'
                        ? 'يومي'
                        : freq === 'every_2_days'
                        ? 'يومين'
                        : freq === 'weekly'
                        ? 'أسبوعي'
                        : 'مجدول'}
                    </span>
                  </>
                )}
                {smsFreq !== 'none' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-sky-700">
                      SMS{' '}
                      {smsFreq === 'daily'
                        ? 'يومي'
                        : smsFreq === 'every_2_days'
                        ? 'يومين'
                        : smsFreq === 'weekly'
                        ? 'أسبوعي'
                        : 'مجدول'}
                    </span>
                  </>
                )}
                {sortMode === 'oldest' && oldestDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num text-amber-800">أقدم: {oldestDate}</span>
                  </>
                )}
                {sortMode === 'last_payment' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={lastPaymentDate ? 'font-mono-num text-emerald-700' : 'text-slate-400'}>
                      {lastPaymentDate ? `آخر تسديد: ${lastPaymentDate}` : 'بدون تسديد'}
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col items-end justify-start gap-0.5 shrink-0 pt-0.5">
          {shown.map((s) => {
            const pos = s.closingBalance > 0.009;
            const neg = s.closingBalance < -0.009;
            return (
              <div key={s.currency} className="flex items-center gap-1 whitespace-nowrap">
                <span
                  className={`font-mono-num tabular-nums text-[13px] leading-tight font-extrabold ${
                    pos ? 'text-red-600' : neg ? 'text-emerald-600' : 'text-slate-400'
                  }`}
                  dir="ltr"
                >
                  {formatMoney(Math.abs(s.closingBalance), s.currency)}
                </span>
                <span className="text-[10px] text-slate-500 font-semibold">
                  {CURRENCY_SHORT[s.currency]}
                </span>
                <span
                  className={`text-[10px] font-bold px-1 py-px rounded ${
                    pos
                      ? 'bg-red-50 text-red-700'
                      : neg
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {pos ? 'عليه' : neg ? 'له' : 'مسدد'}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Row 2: Dedicated Phone & Thumb Action Bar (zero overlap with balances) */}
      <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100/90">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`font-mono-num tabular-nums text-[12px] truncate ${
              hasValidPhone ? 'text-slate-700 font-semibold' : 'text-slate-400'
            }`}
            dir="ltr"
          >
            {hasValidPhone ? party.phone : 'بدون رقم'}
          </span>
          {!hasValidPhone && !readOnly && (
            <ContactPickerButton
              countryCode={countryCode}
              parties={allParties}
              label="إضافة"
              compact
              className="min-h-[30px] px-2 py-0.5 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[10.5px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 touch-manipulation"
              onSelect={(picked) => {
                const first = picked[0];
                if (!first?.phone) return;
                onQuickAssignPhone(party, first.phone);
              }}
            />
          )}
        </div>

        <div className="inline-flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (hasValidPhone) {
                onOpenWhatsAppChat(party);
              } else {
                onMissingPhoneToast(party, 'لفتح محادثة واتساب');
              }
            }}
            title={hasValidPhone ? 'فتح محادثة واتساب' : 'أضف رقم لفتح واتساب'}
            aria-label="فتح محادثة واتساب"
            className={`w-9 h-9 rounded-xl border flex items-center justify-center transition-colors touch-manipulation ${
              hasValidPhone
                ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                : 'bg-slate-50 hover:bg-slate-100 text-slate-400 border-slate-200'
            }`}
          >
            <MessageCircle className="w-4 h-4" />
          </button>
          {isPhone &&
            (hasValidPhone ? (
              <a
                href={directSmsHref}
                onPointerDown={() => suppressBeforeUnloadTemporarily(3000)}
                onClick={(e) => {
                  suppressBeforeUnloadTemporarily(3000);
                  e.stopPropagation();
                }}
                title="فتح رسالة نصية SMS"
                aria-label="فتح رسالة نصية SMS"
                className="w-9 h-9 rounded-xl border bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200 flex items-center justify-center transition-colors touch-manipulation"
              >
                <MessageSquare className="w-4 h-4" />
              </a>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onMissingPhoneToast(party, 'لإرسال رسالة نصية');
                }}
                title="أضف رقم لإرسال رسالة نصية"
                aria-label="أضف رقم لإرسال رسالة نصية"
                className="w-9 h-9 rounded-xl border bg-slate-50 hover:bg-slate-100 text-slate-400 border-slate-200 flex items-center justify-center transition-colors touch-manipulation"
              >
                <MessageSquare className="w-4 h-4" />
              </button>
            ))}
          {hasValidPhone ? (
            <a
              href={directCallHref}
              onPointerDown={() => suppressBeforeUnloadTemporarily(3000)}
              onClick={(e) => {
                suppressBeforeUnloadTemporarily(3000);
                e.stopPropagation();
              }}
              title="اتصال هاتفي"
              aria-label="اتصال هاتفي"
              className="w-9 h-9 rounded-xl border bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200 flex items-center justify-center transition-colors touch-manipulation"
            >
              <PhoneCall className="w-4 h-4" />
            </a>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onMissingPhoneToast(party, 'للاتصال الهاتفي');
              }}
              title="أضف رقم للاتصال الهاتفي"
              aria-label="أضف رقم للاتصال الهاتفي"
              className="w-9 h-9 rounded-xl border bg-slate-50 hover:bg-slate-100 text-slate-400 border-slate-200 flex items-center justify-center transition-colors touch-manipulation"
            >
              <PhoneCall className="w-4 h-4" />
            </button>
          )}
          {!readOnly && (
            <>
              <button
                type="button"
                data-amh-write="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onEditParty(party);
                }}
                aria-label={`تعديل ${party.name}`}
                title="تعديل الحساب"
                className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center shrink-0 transition-colors touch-manipulation"
              >
                <Pencil className="w-4 h-4" />
              </button>
              <button
                type="button"
                data-amh-write="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickEntryParty(party);
                }}
                aria-label={`عملية لـ ${party.name}`}
                title="سند قبض / صرف سريع"
                className="h-9 px-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 inline-flex items-center justify-center gap-1 text-[11px] font-extrabold shrink-0 transition-colors touch-manipulation whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>سند</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
});

export function MuhasibSoftMobileView({
  parties,
  accounts,
  invoices,
  vouchers,
  repairs = [],
  installments = [],
  imeis = [],
  products = [],
  dailyBackup,
  settings,
  partyMultiCurrencyMap,
  syncState,
  onTriggerSyncNow,
  onWipePhoneAndPullFromPc,
  onDismissSyncToast,
  bottomTab,
  onChangeBottomTab,
  dueCount,
  pendingAutoTasksCount,
  countryCode,
  onSwitchToClassicView,
  onOpenEditOpening,
  onOpenScheduleModal,
  onOpenStaffAlert,
  onOpenStatementModal,
  onPrintPartyPdf,
  onDownloadPartyPdf,
  onSendPartyPdfWhatsApp,
  busyPdfPartyId,
  onOpenInstantSend,
  onOpenSmartPdf,
  onOpenAutoTextForParty,
  onQuickFrequencyChange,
  onQuickSmsFrequencyChange,
  smsAutoScheduleTime = '18:30',
  smsAutoScheduleSimSlot = 'default',
  onUpdateSmsScheduleTime,
  onUpdateSmsScheduleSimSlot,
  onDirectWhatsAppReminder,
  onOpenWhatsAppChat,
  buildCustomerReminderMsg,
  buildCustomerSmsUrl,
  onMarkReminderDispatched,
  autoSendEnabled = true,
  autoSendTime = '19:00',
  autoSendIncludeAmount = true,
  autoSendRepeatMode = 'daily',
  autoSendWeekDays = [6, 0, 1, 2, 3, 4],
  autoSendEveryDays = 1,
  onUpdateAutoSendConfig,
  onBulkApplyAutoSendToAllCustomers,
  onPushAutoSendSettingsToPc,
  autoSendSyncBusy = false,
  autoSendSyncFeedback = null,
  onCreateParty,
  onUpdateParty,
  onCreateAccount,
  onUpdateAccount,
  onRecordQuickExpense,
  onCreateVoucher,
  onUpdateVoucher,
  onWhatsAppVoucher,
  sendingSingleBgId,
  sendingOmarReport,
  onSendOmarPdfNow,
  onDownloadOmarPdfNow,
  omarPhone,
}: MuhasibSoftMobileViewProps) {
  const today = todayISO();
  const readOnlyPhone = isPhoneReadOnlyMode();
  const allowMobileVoucherEdit = canMutateVouchersOnMobile();
  const canEditVouchers = !readOnlyPhone || allowMobileVoucherEdit;

  // Al-Muhasib Soft Top Category Tabs (الكل · العملاء · الموردين · المصاريف · الصناديق)
  const [categoryTab, setCategoryTab] = useState<MuhasibCategoryTab>('customers');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 160);
  const [currencyTab, setCurrencyTab] = useState<'ALL' | CurrencyCode>('ALL');
  const [sortMode, setSortMode] = useState<MuhasibSortMode>('largest');
  const [visibleLimit, setVisibleLimit] = useState<number>(35);

  // Interactive Full-Screen Ledgers
  const [selectedPartyId, setSelectedPartyId] = useState<string | null>(null);
  const [ledgerCurrency, setLedgerCurrency] = useState<'ALL' | CurrencyCode>('ALL');
  const [selectedExpenseCode, setSelectedExpenseCode] = useState<string | null>(null);
  const [selectedCashboxKey, setSelectedCashboxKey] = useState<CashboxType | null>(null);
  const [cashboxLedgerCurrency, setCashboxLedgerCurrency] = useState<'ALL' | CurrencyCode>('ALL');

  // Deep-link from tapped mobile system reminder notification directly into customer & reminder drawer
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOpenReminder = (ev: Event) => {
      const detail = (ev as CustomEvent<{ partyId?: string }>).detail;
      if (detail?.partyId) {
        onChangeBottomTab('accounts');
        setSelectedPartyId(detail.partyId);
        setStatementAutoOpen(true);
      }
    };
    window.addEventListener('amh-open-customer-reminder', onOpenReminder);
    return () => window.removeEventListener('amh-open-customer-reminder', onOpenReminder);
  }, [onChangeBottomTab]);

  // Long-press / instant offline multi-select & sequential contact queue (WhatsApp / SMS / Call)
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(() => new Set());
  const [selectionPanelOpen, setSelectionPanelOpen] = useState(false);
  const seqQueue = useSequentialContactQueue();
  const multiSelectMode = multiSelectedIds.size > 0 || selectionPanelOpen;

  // Movements tab controls (Full System Ledger in APK)
  const [moveSearch, setMoveSearch] = useState('');
  const debouncedMoveSearch = useDebouncedValue(moveSearch, 160);
  const [moveTypeFilter, setMoveTypeFilter] = useState<
    'all' | 'receipt' | 'payment' | 'invoice' | 'journal' | 'repair' | 'installment'
  >('all');
  const [moveCurrencyFilter, setMoveCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [moveFromDate, setMoveFromDate] = useState('');
  const [moveToDate, setMoveToDate] = useState('');
  const [moveVisibleLimit, setMoveVisibleLimit] = useState<number>(40);
  const [inspectedMovementId, setInspectedMovementId] = useState<string | null>(null);
  const mobileBackupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingMobileBackupFile, setPendingMobileBackupFile] = useState<File | null>(null);
  const [mobileRestoreMode, setMobileRestoreMode] = useState<BackupRestoreMode>('replace_verbatim');
  const partiesLoadMoreRef = useRef<HTMLDivElement | null>(null);
  const movesLoadMoreRef = useRef<HTMLDivElement | null>(null);

  // True 100% persistent mobile sub-tabs: preserve state + scroll per sub-tab
  const [visitedSubTabs, setVisitedSubTabs] = useState<Set<MuhasibBottomTab>>(
    () => new Set([bottomTab])
  );
  const prevBottomTabRef = useRef<MuhasibBottomTab>(bottomTab);
  const subTabScrollRef = useRef<Record<string, number>>({});

  // Smooth infinite incremental scroll for long mobile accounts & movements lists
  useEffect(() => {
    if (bottomTab !== 'accounts') return;
    const node = partiesLoadMoreRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisibleLimit((prev) => prev + 40);
        }
      },
      { rootMargin: '260px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [bottomTab, categoryTab, visibleLimit]);

  useEffect(() => {
    if (bottomTab !== 'movements') return;
    const node = movesLoadMoreRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setMoveVisibleLimit((prev) => prev + 40);
        }
      },
      { rootMargin: '260px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [bottomTab, moveVisibleLimit]);

  useEffect(() => {
    const prevTab = prevBottomTabRef.current;
    if (prevTab !== bottomTab && typeof window !== 'undefined') {
      subTabScrollRef.current[prevTab] = window.scrollY;
      prevBottomTabRef.current = bottomTab;
      setVisitedSubTabs((prev) => {
        if (prev.has(bottomTab)) return prev;
        const next = new Set(prev);
        next.add(bottomTab);
        return next;
      });
      const savedY = subTabScrollRef.current[bottomTab] ?? 0;
      const rafId = window.requestAnimationFrame(() => {
        window.scrollTo({ top: savedY, behavior: 'auto' });
      });
      return () => window.cancelAnimationFrame(rafId);
    }
    setVisitedSubTabs((prev) => {
      if (prev.has(bottomTab)) return prev;
      const next = new Set(prev);
      next.add(bottomTab);
      return next;
    });
  }, [bottomTab]);

  // FAB Speed-Dial Menu & Progressive Disclosure UI States
  const [fabMenuOpen, setFabMenuOpen] = useState(false);
  const [fabCompact, setFabCompact] = useState(false);
  const sheetTouchStartYRef = useRef<number | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [statementActionsOpen, setStatementActionsOpen] = useState(true);
  const [statementAutoOpen, setStatementAutoOpen] = useState(false);
  const [smartAccountantOpen, setSmartAccountantOpen] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    let lastCompact = false;
    const onScroll = () => {
      const next = window.scrollY > 110;
      if (next !== lastCompact) {
        lastCompact = next;
        setFabCompact(next);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Quick Entry Modal (+ له قبض / + عليه صرف-دين) & Controlled Mobile Voucher Edit
  const [entryOpen, setEntryOpen] = useState(false);
  const [editingVoucher, setEditingVoucher] = useState<Voucher | null>(null);
  const [mobileVoucherDangerConfirmOpen, setMobileVoucherDangerConfirmOpen] = useState(false);
  const [entryDirection, setEntryDirection] = useState<VoucherEntryDirection>('credit_receipt');
  const [entryPartyId, setEntryPartyId] = useState<string>('');
  const [entryPartySearch, setEntryPartySearch] = useState('');
  const [entryCurrency, setEntryCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [entryAmount, setEntryAmount] = useState<string>('');
  const [entryCashbox, setEntryCashbox] = useState<CashboxType>('main');
  const [entryCashboxCurrency, setEntryCashboxCurrency] = useState<CurrencyCode>('YER');
  const [entryCashboxOverride, setEntryCashboxOverride] = useState<string>('');
  const [entryCashboxManual, setEntryCashboxManual] = useState(false);
  const [entryDate, setEntryDate] = useState(today);
  const [entryNote, setEntryNote] = useState('');
  const [entryAutoWa, setEntryAutoWa] = useState<boolean>(
    () => canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendVouchers ?? true)
  );
  const [entrySaving, setEntrySaving] = useState(false);
  const entrySubmitLockRef = useRef(false);
  const [msEntryPicker, setMsEntryPicker] = useState<'none' | 'currency' | 'cashbox' | 'menu'>('none');
  const [msEntryBoxOpen, setMsEntryBoxOpen] = useState(false);

  // Quick Expense Entry Modal (مصروف البيت وجميع المصاريف)
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [expenseCatId, setExpenseCatId] = useState<string>('home_expense');
  const [expenseAmount, setExpenseAmount] = useState<string>('');
  const [expenseCurrency, setExpenseCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [expenseCashbox, setExpenseCashbox] = useState<CashboxType>('main');
  const [expenseDate, setExpenseDate] = useState<string>(today);
  const [expenseNote, setExpenseNote] = useState<string>('');
  const [expenseSaving, setExpenseSaving] = useState(false);

  // Unified Add / Edit Account Modal (عملاء / موردين / مصاريف + تعديل!)
  const [accEditorOpen, setAccEditorOpen] = useState(false);
  const [accEditorMode, setAccEditorMode] = useState<'create' | 'edit'>('create');
  const [accEditorSection, setAccEditorSection] = useState<AccountEditorSection>('customer');
  const [accEditParty, setAccEditParty] = useState<Party | null>(null);
  const [accEditExpenseAcc, setAccEditExpenseAcc] = useState<Account | null>(null);
  const [accFormName, setAccFormName] = useState('');
  const [accFormPhone, setAccFormPhone] = useState('');
  const [accFormCategory, setAccFormCategory] = useState('عام');
  const [accFormOpeningAmt, setAccFormOpeningAmt] = useState('');
  const [accFormOpeningCur, setAccFormOpeningCur] = useState<CurrencyCode>(
    settings.baseCurrency || 'YER'
  );
  const [accFormOpeningDir, setAccFormOpeningDir] = useState<'debit' | 'credit'>('debit');
  const [accFormNotes, setAccFormNotes] = useState('');
  const [accFormSaving, setAccFormSaving] = useState(false);
  const [accFormError, setAccFormError] = useState('');
  const [accBindToQuickEntry, setAccBindToQuickEntry] = useState(false);

  const showToast = (msg: string) => {
    dispatchSystemBarNotification('المحاسب سوفت — AMH', msg, {
      kind: 'info',
      tag: 'amh-muhasib-soft',
    });
  };

  useMobileBackHandler(msEntryPicker !== 'none', () => setMsEntryPicker('none'), 35);
  useMobileBackHandler(msEntryBoxOpen, () => setMsEntryBoxOpen(false), 32);
  useMobileBackHandler(entryOpen, () => setEntryOpen(false), 24);
  useMobileBackHandler(expenseModalOpen, () => setExpenseModalOpen(false), 24);
  useMobileBackHandler(accEditorOpen, () => setAccEditorOpen(false), 24);
  useMobileBackHandler(fabMenuOpen, () => setFabMenuOpen(false), 22);
  useMobileBackHandler(Boolean(selectedPartyId), () => setSelectedPartyId(null), 12);
  useMobileBackHandler(Boolean(selectedExpenseCode), () => setSelectedExpenseCode(null), 12);
  useMobileBackHandler(Boolean(selectedCashboxKey), () => setSelectedCashboxKey(null), 12);
  useMobileBackHandler(
    bottomTab === 'accounts' && categoryTab !== 'customers',
    () => setCategoryTab('customers'),
    5
  );

  const selectedParty = useMemo(
    () => (selectedPartyId ? parties.find((p) => p.id === selectedPartyId) || null : null),
    [selectedPartyId, parties]
  );

  const getSummaries = (p: Party): CurrencyBalanceSummary[] => {
    return partyMultiCurrencyMap.get(p.id)?.currencySummaries || [];
  };

  // All Expense Items (built-in EXPENSE_CATEGORIES including مصروف البيت + any user-created expense accounts)
  const expenseItems = useMemo(() => {
    const activeAccounts = accounts.filter(isRecordActive);
    const accountByCode = new Map(activeAccounts.map((a) => [a.code, a]));
    const builtInCodes = new Set(EXPENSE_CATEGORIES.map((c) => c.accountCode));

    const computeExpenseTotals = (code: string) => {
      let totalYer = 0;
      let totalSar = 0;
      let totalUsd = 0;
      let count = 0;
      for (const v of vouchers) {
        if (!v || v.status === 'reversed' || (v as { isDeleted?: boolean }).isDeleted === true) continue;
        for (const l of v.lines || []) {
          if (l.accountCode === code && (Number(l.debit) || 0) > 0) {
            const cur = (l.currency || v.currency || settings.baseCurrency || 'YER') as CurrencyCode;
            const amt = Number(l.nativeAmount ?? l.debit) || 0;
            if (cur === 'YER') totalYer += amt;
            else if (cur === 'SAR') totalSar += amt;
            else if (cur === 'USD') totalUsd += amt;
            count += 1;
          }
        }
      }
      return {
        YER: Number(totalYer.toFixed(2)),
        SAR: Number(totalSar.toFixed(2)),
        USD: Number(totalUsd.toFixed(2)),
        count,
      };
    };

    const items = EXPENSE_CATEGORIES.map((cat) => {
      const acc = accountByCode.get(cat.accountCode);
      const totals = computeExpenseTotals(cat.accountCode);
      return {
        id: cat.id,
        code: cat.accountCode,
        name: acc?.name || cat.label,
        account: acc || null,
        isHome: cat.id === 'home_expense',
        totals,
      };
    });

    // Include custom user-created expense accounts under 5xxx
    for (const acc of activeAccounts) {
      if (
        acc.type === 'expense' &&
        !acc.isGroup &&
        acc.code !== '5101' &&
        acc.code !== '5102' &&
        !builtInCodes.has(acc.code)
      ) {
        items.push({
          id: `acc:${acc.code}`,
          code: acc.code,
          name: acc.name,
          account: acc,
          isHome: false,
          totals: computeExpenseTotals(acc.code),
        });
      }
    }

    // Put مصروف البيت first for instant thumb access!
    return items.sort((a, b) => {
      if (a.isHome && !b.isHome) return -1;
      if (!a.isHome && b.isHome) return 1;
      return b.totals.count - a.totals.count;
    });
  }, [accounts, vouchers, settings.baseCurrency]);

  const filteredExpenses = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    if (!q) return expenseItems;
    return expenseItems.filter(
      (e) => e.name.toLowerCase().includes(q) || e.code.toLowerCase().includes(q)
    );
  }, [expenseItems, debouncedSearch]);

  const selectedExpenseItem = useMemo(
    () => (selectedExpenseCode ? expenseItems.find((e) => e.code === selectedExpenseCode) || null : null),
    [selectedExpenseCode, expenseItems]
  );

  // Expense Ledger Entries for selected expense account (e.g. مصروف البيت)
  const selectedExpenseRows = useMemo(() => {
    if (!selectedExpenseCode) return [];
    const rows: Array<{
      id: string;
      date: string;
      voucherNo: string;
      description: string;
      cashboxLabel: string;
      amount: number;
      currency: CurrencyCode;
    }> = [];
    for (const v of vouchers) {
      if (!v || v.status === 'reversed' || (v as { isDeleted?: boolean }).isDeleted === true) continue;
      for (const l of v.lines || []) {
        if (l.accountCode === selectedExpenseCode && (Number(l.debit) || 0) > 0) {
          rows.push({
            id: `${v.id}_${l.accountCode}`,
            date: v.date || '',
            voucherNo: v.voucherNo || '',
            description: l.memo || v.description || '',
            cashboxLabel: CASHBOX_LABELS[v.cashbox] || 'الصندوق',
            amount: Number(l.nativeAmount ?? l.debit) || 0,
            currency: (l.currency || v.currency || settings.baseCurrency || 'YER') as CurrencyCode,
          });
        }
      }
    }
    return rows.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }, [selectedExpenseCode, vouchers, settings.baseCurrency]);

  // Cashboxes live cards — single source of truth matching Accounting Cashboxes & Statements
  const cashboxCards = useMemo(() => {
    const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
    return ALL_CASHBOXES.map((cb) => {
      const code = getCashboxAccountCode(cb);
      const acc = accounts.find((a) => a.code === code);
      const currencyMap = computeAccountMultiCurrencyBalances(
        acc,
        vouchers,
        invoices,
        settings,
        code
      );
      const currenciesToShow: CurrencyCode[] = cb === 'main' ? ['YER'] : SUPPORTED_CURRENCIES;
      const summaries = currenciesToShow.map((cur) => currencyMap[cur]);
      const primaryCur: CurrencyCode =
        cb === 'main' ? 'YER' : acc?.currency || baseCur;
      const primarySummary = currencyMap[primaryCur] || currencyMap.YER;
      return {
        key: cb,
        code,
        name: acc?.name || CASHBOX_LABELS[cb],
        balance: primarySummary?.closingBalance ?? 0,
        currency: primaryCur,
        currencyMap,
        summaries,
        account: acc || null,
      };
    });
  }, [accounts, vouchers, invoices, settings]);

  const selectedCashboxInfo = useMemo(
    () => (selectedCashboxKey ? cashboxCards.find((c) => c.key === selectedCashboxKey) || null : null),
    [selectedCashboxKey, cashboxCards]
  );

  const selectedCashboxStatement = useMemo(() => {
    if (!selectedCashboxInfo) return null;
    const virtualAcc: Account = selectedCashboxInfo.account || {
      id: `virtual-cb-${selectedCashboxInfo.code}`,
      ownerId: '',
      code: selectedCashboxInfo.code,
      name: selectedCashboxInfo.name,
      type: 'asset',
      isGroup: false,
      currency: selectedCashboxInfo.currency,
      balance: 0,
      createdAt: '',
      updatedAt: '',
    };
    return computeAccountMultiCurrencyStatement(virtualAcc, vouchers, invoices, settings, {
      currencyFilter: cashboxLedgerCurrency,
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
    });
  }, [selectedCashboxInfo, vouchers, invoices, settings, cashboxLedgerCurrency]);

  const activeParties = useMemo(
    () => parties.filter((p) => (p as { isDeleted?: boolean }).isDeleted !== true),
    [parties]
  );

  const partyMetricsMap = useMemo(() => {
    const map = new Map<string, PartySortMetrics>();
    for (const p of activeParties) {
      map.set(
        p.id,
        computePartySortMetrics(p, partyMultiCurrencyMap.get(p.id), currencyTab, settings)
      );
    }
    return map;
  }, [activeParties, partyMultiCurrencyMap, currencyTab, settings]);

  // Filtered Parties for All / Customers / Suppliers tabs
  const filteredParties = useMemo(() => {
    const baseList =
      categoryTab === 'customers'
        ? activeParties.filter((p) => p.partyType !== 'supplier')
        : categoryTab === 'suppliers'
        ? activeParties.filter((p) => p.partyType === 'supplier' || p.partyType === 'both')
        : activeParties;
    const q = debouncedSearch.trim().toLowerCase();

    return baseList
      .filter((p) => {
        const summaries = partyMultiCurrencyMap.get(p.id)?.currencySummaries || [];
        if (currencyTab !== 'ALL') {
          const s = summaries.find((x) => x.currency === currencyTab);
          if (!s || (Math.abs(s.closingBalance) < 0.01 && s.movementsCount === 0)) {
            return false;
          }
        }
        if (!q) return true;
        return (
          (p.name || '').toLowerCase().includes(q) ||
          (p.phone || '').toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          (p.notes || '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aM = partyMetricsMap.get(a.id);
        const bM = partyMetricsMap.get(b.id);
        if (sortMode === 'name_asc') {
          return (a.name || '').localeCompare(b.name || '', 'ar');
        }
        if (sortMode === 'oldest') {
          const aD = aM?.oldestDate || '9999-12-31';
          const bD = bM?.oldestDate || '9999-12-31';
          const dateDiff = aD.localeCompare(bD);
          if (dateDiff !== 0) return dateDiff;
          const balDiff = (bM?.absBalanceScore || 0) - (aM?.absBalanceScore || 0);
          if (Math.abs(balDiff) > 0.01) return balDiff;
          return (a.name || '').localeCompare(b.name || '', 'ar');
        }
        if (sortMode === 'last_payment') {
          const aP = aM?.lastPaymentDate || '';
          const bP = bM?.lastPaymentDate || '';
          if (aP && !bP) return -1;
          if (!aP && bP) return 1;
          if (aP && bP) {
            const pDiff = bP.localeCompare(aP);
            if (pDiff !== 0) return pDiff;
          }
          const balDiff = (bM?.absBalanceScore || 0) - (aM?.absBalanceScore || 0);
          if (Math.abs(balDiff) > 0.01) return balDiff;
          return (a.name || '').localeCompare(b.name || '', 'ar');
        }
        // Default ('largest')
        const diff = (bM?.absBalanceScore || 0) - (aM?.absBalanceScore || 0);
        if (Math.abs(diff) > 0.01) return diff;
        return (a.name || '').localeCompare(b.name || '', 'ar');
      });
  }, [activeParties, partyMultiCurrencyMap, partyMetricsMap, categoryTab, currencyTab, sortMode, debouncedSearch]);

  // Gallery-style swipe navigation across accounts while viewing any party ledger
  const swipeableParties = useMemo(() => {
    if (selectedPartyId && filteredParties.some((p) => p.id === selectedPartyId)) {
      return filteredParties;
    }
    return activeParties;
  }, [filteredParties, activeParties, selectedPartyId]);

  const currentSwipeIndex = useMemo(() => {
    if (!selectedPartyId) return -1;
    return swipeableParties.findIndex((p) => p.id === selectedPartyId);
  }, [swipeableParties, selectedPartyId]);

  const swipeStartRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const [swipeDragX, setSwipeDragX] = useState(0);
  const [ledgerFlipDir, setLedgerFlipDir] = useState<'next' | 'prev' | null>(null);

  const navigateAdjacentParty = (delta: -1 | 1) => {
    if (swipeableParties.length <= 1 || currentSwipeIndex < 0) return;
    const nextIdx =
      (currentSwipeIndex + delta + swipeableParties.length) % swipeableParties.length;
    const nextParty = swipeableParties[nextIdx];
    if (nextParty) {
      setLedgerFlipDir(delta > 0 ? 'next' : 'prev');
      setSelectedPartyId(nextParty.id);
    }
  };

  const handleLedgerTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
    swipeStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      active: true,
    };
    setSwipeDragX(0);
  };

  const handleLedgerTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!swipeStartRef.current.active || e.touches.length !== 1) return;
    const dx = e.touches[0].clientX - swipeStartRef.current.x;
    const dy = e.touches[0].clientY - swipeStartRef.current.y;
    if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy) * 1.35) {
      setSwipeDragX(Math.max(-95, Math.min(95, dx * 0.45)));
    } else if (Math.abs(dy) > 20 && Math.abs(dy) > Math.abs(dx)) {
      swipeStartRef.current.active = false;
      setSwipeDragX(0);
    }
  };

  const handleLedgerTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    if (!swipeStartRef.current.active) {
      setSwipeDragX(0);
      return;
    }
    swipeStartRef.current.active = false;
    const endTouch = e.changedTouches[0];
    if (endTouch) {
      const dx = endTouch.clientX - swipeStartRef.current.x;
      const dy = endTouch.clientY - swipeStartRef.current.y;
      if (Math.abs(dx) >= 52 && Math.abs(dx) > Math.abs(dy) * 1.35) {
        // Gallery swipe: swipe right-to-left (dx < 0) = next account; left-to-right (dx > 0) = previous account
        navigateAdjacentParty(dx < 0 ? 1 : -1);
      }
    }
    setSwipeDragX(0);
  };

  // Totals Ribbon per currency (updates automatically for active tab!)
  const currencyTotals = useMemo(() => {
    const totals: Record<CurrencyCode, { receivable: number; payable: number; net: number }> = {
      YER: { receivable: 0, payable: 0, net: 0 },
      SAR: { receivable: 0, payable: 0, net: 0 },
      USD: { receivable: 0, payable: 0, net: 0 },
    };

    if (categoryTab === 'expenses') {
      for (const exp of expenseItems) {
        totals.YER.receivable = Number((totals.YER.receivable + exp.totals.YER).toFixed(2));
        totals.SAR.receivable = Number((totals.SAR.receivable + exp.totals.SAR).toFixed(2));
        totals.USD.receivable = Number((totals.USD.receivable + exp.totals.USD).toFixed(2));
      }
      (['YER', 'SAR', 'USD'] as CurrencyCode[]).forEach((c) => {
        totals[c].net = totals[c].receivable;
      });
      return totals;
    }

    const baseParties =
      categoryTab === 'customers'
        ? activeParties.filter((p) => p.partyType !== 'supplier')
        : categoryTab === 'suppliers'
        ? activeParties.filter((p) => p.partyType === 'supplier' || p.partyType === 'both')
        : activeParties;

    for (const p of baseParties) {
      const summaries = partyMultiCurrencyMap.get(p.id)?.currencySummaries || [];
      for (const s of summaries) {
        if (!s || !(s.currency in totals)) continue;
        const closing = Number(s.closingBalance) || 0;
        if (closing > 0.009) {
          totals[s.currency].receivable = Number(
            (totals[s.currency].receivable + closing).toFixed(2)
          );
        } else if (closing < -0.009) {
          totals[s.currency].payable = Number(
            (totals[s.currency].payable + Math.abs(closing)).toFixed(2)
          );
        }
      }
    }
    (['YER', 'SAR', 'USD'] as CurrencyCode[]).forEach((c) => {
      totals[c].net = Number((totals[c].receivable - totals[c].payable).toFixed(2));
    });
    return totals;
  }, [categoryTab, activeParties, partyMultiCurrencyMap, expenseItems]);

  const activeTotalCurrency: CurrencyCode =
    currencyTab === 'ALL' ? settings.baseCurrency || 'YER' : currencyTab;

  // Full detailed chronological ledger for selected Customer/Supplier
  const selectedLedger = useMemo<MultiCurrencyStatementResult | null>(() => {
    if (!selectedParty) return null;
    return computePartyMultiCurrencyStatement(selectedParty, invoices, vouchers, settings, {
      currencyFilter: ledgerCurrency,
      includeInvoiceDetails: true,
      includeVoucherDetails: true,
      allParties: parties,
    });
  }, [selectedParty, invoices, vouchers, settings, ledgerCurrency, parties]);

  // Combined ALL System Movements feed (Vouchers + Opening + Transfers + All Invoices/Returns + Repairs + Installments)
  const recentMovements = useMemo(() => {
    type MovementRow = {
      id: string;
      kind: 'receipt' | 'payment' | 'journal' | 'invoice' | 'repair' | 'installment';
      badgeLabel: string;
      date: string;
      docNo: string;
      partyName: string;
      description: string;
      searchExtra: string;
      amount: number;
      currency: CurrencyCode;
      cashboxLabel?: string;
      voucher?: Voucher;
      invoice?: Invoice;
      repair?: RepairCard;
      installment?: InstallmentContract;
      sourcePlatform?: string;
      recordedBy?: string;
      createdAt?: unknown;
      updatedAt?: unknown;
    };

    const baseCur = settings.baseCurrency || 'YER';
    const items: MovementRow[] = [];

    for (const v of vouchers) {
      if (!v || !isRecordActive(v) || v.status === 'reversed') {
        continue;
      }
      const kind: MovementRow['kind'] =
        v.voucherType === 'receipt'
          ? 'receipt'
          : v.voucherType === 'payment'
          ? 'payment'
          : 'journal';
      const badgeLabel =
        v.voucherType === 'receipt'
          ? 'سند قبض'
          : v.voucherType === 'payment'
          ? 'سند صرف'
          : v.voucherType === 'opening'
          ? 'رصيد افتتاحي'
          : 'تحويل / قيد';
      items.push({
        id: `v_${v.id}`,
        kind,
        badgeLabel,
        date: v.date || '',
        docNo: v.voucherNo || '',
        partyName: v.partyName || (v.voucherType === 'opening' ? 'رصيد افتتاحي' : 'سند مباشر'),
        description: v.description || badgeLabel,
        searchExtra: (v.lines || [])
          .map((l) => `${l.accountName || ''} ${l.partyName || ''} ${l.note || ''}`)
          .join(' '),
        amount: Number(v.nativeAmount ?? v.totalAmount ?? 0),
        currency: v.currency || baseCur,
        cashboxLabel: CASHBOX_LABELS[v.cashbox] || 'الصندوق',
        voucher: v,
        sourcePlatform: v.sourcePlatform,
        recordedBy: v.recordedBy,
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
      });
    }

    for (const inv of invoices) {
      if (!inv || !isRecordActive(inv) || inv.status === 'cancelled') {
        continue;
      }
      const badgeLabel = INVOICE_TYPE_LABELS[inv.invoiceType] || 'فاتورة';
      const itemSummary = (inv.items || [])
        .map((it) => `${it.name || ''} ${it.imei || ''}`.trim())
        .filter(Boolean)
        .join(' · ');
      items.push({
        id: `i_${inv.id}`,
        kind: 'invoice',
        badgeLabel,
        date: inv.date || '',
        docNo: inv.invoiceNo || '',
        partyName: inv.partyName || 'عميل نقدي',
        description: `${badgeLabel}${itemSummary ? ` — ${itemSummary}` : ''}`,
        searchExtra: `${inv.notes || ''} ${itemSummary} ${PAYMENT_METHOD_LABELS[inv.paymentMethod] || ''}`,
        amount: Number(inv.total || 0),
        currency: inv.currency || baseCur,
        cashboxLabel: inv.cashbox ? CASHBOX_LABELS[inv.cashbox] : undefined,
        invoice: inv,
        sourcePlatform: inv.sourcePlatform,
        recordedBy: inv.recordedBy,
        createdAt: inv.createdAt,
        updatedAt: inv.updatedAt,
      });
    }

    for (const rep of repairs) {
      if (!rep || !isRecordActive(rep)) continue;
      const repDate =
        typeof rep.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(rep.createdAt)
          ? rep.createdAt.slice(0, 10)
          : rep.expectedDeliveryDate || todayISO();
      const statusLbl = REPAIR_STATUS_LABELS[rep.status] || rep.status;
      items.push({
        id: `r_${rep.id}`,
        kind: 'repair',
        badgeLabel: `صيانة · ${statusLbl}`,
        date: repDate,
        docNo: rep.ticketNo || '',
        partyName: rep.customerName || 'عميل صيانة',
        description: `${rep.deviceBrand ? `${rep.deviceBrand} ` : ''}${rep.deviceModel} — ${rep.reportedFault || ''}`.trim(),
        searchExtra: `${rep.imei || ''} ${rep.technicianName || ''} ${rep.technicalDiagnosis || ''}`,
        amount: Number(rep.totalCost || rep.estimatedCost || 0),
        currency: rep.currency || baseCur,
        repair: rep,
        recordedBy: rep.recordedBy,
        createdAt: rep.createdAt,
        updatedAt: rep.updatedAt,
      });
    }

    for (const ins of installments) {
      if (!ins || !isRecordActive(ins)) continue;
      const insDate =
        typeof ins.createdAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ins.createdAt)
          ? ins.createdAt.slice(0, 10)
          : ins.nextDueDate || todayISO();
      const statusLbl =
        ins.status === 'completed' ? 'مكتمل' : ins.status === 'overdue' ? 'متأخر' : 'نشط';
      items.push({
        id: `q_${ins.id}`,
        kind: 'installment',
        badgeLabel: `قسط · ${statusLbl}`,
        date: insDate,
        docNo: ins.contractNo || '',
        partyName: ins.customerName || 'عميل تقسيط',
        description: `${ins.deviceName || 'عقد تقسيط'} — المتبقي: ${formatMoney(Number(ins.remainingTotal || 0), baseCur)}`,
        searchExtra: `${ins.imei || ''} ${ins.invoiceNo || ''} ${ins.guarantorName || ''}`,
        amount: Number(ins.totalPrice || 0),
        currency: baseCur,
        installment: ins,
        recordedBy: ins.recordedBy,
        createdAt: ins.createdAt,
        updatedAt: ins.updatedAt,
      });
    }

    const q = debouncedMoveSearch.trim().toLowerCase();
    return items
      .filter((m) => {
        if (moveTypeFilter !== 'all' && m.kind !== moveTypeFilter) return false;
        if (moveCurrencyFilter !== 'ALL' && m.currency !== moveCurrencyFilter) return false;
        if (moveFromDate && m.date && m.date < moveFromDate) return false;
        if (moveToDate && m.date && m.date > moveToDate) return false;
        if (!q) return true;
        return (
          m.partyName.toLowerCase().includes(q) ||
          m.docNo.toLowerCase().includes(q) ||
          m.description.toLowerCase().includes(q) ||
          m.badgeLabel.toLowerCase().includes(q) ||
          m.searchExtra.toLowerCase().includes(q)
        );
      })
      .sort((a, b) =>
        compareDocsNewestFirst(
          { date: a.date, createdAt: a.createdAt, updatedAt: a.updatedAt, docNo: a.docNo },
          { date: b.date, createdAt: b.createdAt, updatedAt: b.updatedAt, docNo: b.docNo }
        )
      )
      .slice(0, 1000);
  }, [
    vouchers,
    invoices,
    repairs,
    installments,
    settings.baseCurrency,
    debouncedMoveSearch,
    moveTypeFilter,
    moveCurrencyFilter,
    moveFromDate,
    moveToDate,
  ]);

  const inspectedMovement = useMemo(
    () => (inspectedMovementId ? recentMovements.find((m) => m.id === inspectedMovementId) || null : null),
    [inspectedMovementId, recentMovements]
  );

  // Suggest next expense code under 52xx
  const suggestNextExpenseCode = () => {
    const nums = accounts
      .map((a) => a.code)
      .filter((c) => /^52\d+$/.test(c))
      .map((c) => Number(c));
    const maxCode = nums.length > 0 ? Math.max(...nums, 5211) : 5211;
    return String(maxCode + 1);
  };

  // Open Add Account Modal (choose عملاء / موردين / مصاريف)
  const openCreateAccountEditor = (
    defaultSection?: AccountEditorSection,
    initialQuery = '',
    bindToQuickEntry = false
  ) => {
    if (readOnlyPhone) return;
    const sec: AccountEditorSection =
      defaultSection ||
      (categoryTab === 'suppliers'
        ? 'supplier'
        : categoryTab === 'expenses'
        ? 'expense'
        : 'customer');
    const cleanQ = (initialQuery || '').trim();
    const digitsOnly = cleanQ.replace(/[\s+\-()]/g, '');
    const looksLikePhone = /^\d{6,15}$/.test(digitsOnly);
    setAccEditorMode('create');
    setAccEditorSection(sec);
    setAccEditParty(null);
    setAccEditExpenseAcc(null);
    setAccBindToQuickEntry(bindToQuickEntry);
    setAccFormError('');
    setAccFormName(looksLikePhone ? '' : cleanQ);
    setAccFormPhone(looksLikePhone ? cleanQ : '');
    setAccFormCategory('عام');
    setAccFormOpeningAmt('');
    setAccFormOpeningCur(settings.baseCurrency || 'YER');
    setAccFormOpeningDir(sec === 'supplier' ? 'credit' : 'debit');
    setAccFormNotes('');
    setFabMenuOpen(false);
    setAccEditorOpen(true);
  };

  // Open Edit Party Modal (عميل أو مورد)
  const openEditPartyEditor = (party: Party) => {
    if (readOnlyPhone) return;
    setAccEditorMode('edit');
    setAccEditorSection(party.partyType === 'supplier' ? 'supplier' : 'customer');
    setAccEditParty(party);
    setAccEditExpenseAcc(null);
    setAccFormName(party.name || '');
    setAccFormPhone(party.phone || '');
    setAccFormCategory(party.category || 'عام');
    setAccFormNotes(party.notes || '');
    setAccEditorOpen(true);
  };

  // Open Edit Expense Account Modal (تعديل اسم المصروف أو التصنيف)
  const openEditExpenseEditor = (acc: Account) => {
    if (readOnlyPhone) return;
    setAccEditorMode('edit');
    setAccEditorSection('expense');
    setAccEditParty(null);
    setAccEditExpenseAcc(acc);
    setAccFormName(acc.name || '');
    setAccFormPhone('');
    setAccFormCategory('مصاريف');
    setAccFormNotes('');
    setAccEditorOpen(true);
  };

  const handleSubmitAccountEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPhone) return;
    const cleanName = accFormName.trim();
    if (!cleanName) {
      setAccFormError('يرجى إدخال اسم الحساب قبل الحفظ.');
      return;
    }

    setAccFormError('');
    setAccFormSaving(true);
    try {
      if (accEditorMode === 'edit') {
        if (accEditParty) {
          await onUpdateParty(accEditParty.id, {
            name: cleanName,
            partyType: accEditorSection === 'supplier' ? 'supplier' : 'customer',
            phone: cleanPhoneForSave(accFormPhone, countryCode) || accFormPhone.trim(),
            category: accFormCategory.trim() || 'عام',
            notes: accFormNotes.trim(),
          });
          showToast(`تم تعديل حساب «${cleanName}» وحفظه سحابياً ✓`);
        } else if (accEditExpenseAcc && onUpdateAccount) {
          await onUpdateAccount(accEditExpenseAcc.id, {
            name: cleanName,
            type: 'expense',
            parentCode: accEditExpenseAcc.parentCode || '5',
          });
          showToast(`تم تعديل بند المصروف «${cleanName}» وحفظه سحابياً ✓`);
        }
      } else {
        if (accEditorSection === 'expense') {
          if (onCreateAccount) {
            const nextCode = suggestNextExpenseCode();
            await onCreateAccount({
              code: nextCode,
              name: cleanName,
              parentCode: '5',
              type: 'expense',
              isGroup: false,
              balance: 0,
            });
            setCategoryTab('expenses');
            showToast(`تمت إضافة حساب المصروف «${cleanName}» (${nextCode}) في السحابة ✓`);
          }
        } else if (onCreateParty) {
          const openNum = Math.abs(Number(accFormOpeningAmt) || 0);
          const signedOpen = accFormOpeningDir === 'credit' ? -openNum : openNum;
          const openingBalances: Record<CurrencyCode, number> = {
            YER: accFormOpeningCur === 'YER' ? signedOpen : 0,
            SAR: accFormOpeningCur === 'SAR' ? signedOpen : 0,
            USD: accFormOpeningCur === 'USD' ? signedOpen : 0,
          };
          const baseCur = settings.baseCurrency || 'YER';
          const { rates } = getEffectiveRatesForDate(settings, today);
          const fx = accFormOpeningCur === baseCur ? 1 : Number(rates[accFormOpeningCur]) || 1;
          const baseBal =
            accFormOpeningCur === baseCur ? signedOpen : convertToBase(signedOpen, fx);

          const created = await onCreateParty({
            name: cleanName,
            partyType: accEditorSection === 'supplier' ? 'supplier' : 'customer',
            category: accFormCategory.trim() || 'عام',
            phone: cleanPhoneForSave(accFormPhone, countryCode) || accFormPhone.trim(),
            accountCode: accEditorSection === 'supplier' ? '2101' : '1201',
            priceTier: 'retail',
            creditLimit: 0,
            loyaltyPoints: 0,
            balance: Number(baseBal.toFixed(2)),
            openingBalances,
            notes: accFormNotes.trim(),
          });
          if (!created) {
            setAccFormError('تعذر حفظ العميل الجديد، تحقق من الصلاحية أو الاتصال وأعد المحاولة.');
            return;
          }
          if (accBindToQuickEntry) {
            setEntryPartyId(created.id);
            setEntryPartySearch(created.name);
            setMsEntryBoxOpen(false);
            showToast(`تم إنشاء «${created.name}» وربطه بالسند فوراً ✓`);
          } else {
            setCategoryTab(accEditorSection === 'supplier' ? 'suppliers' : 'customers');
            showToast(
              `تمت إضافة ${accEditorSection === 'supplier' ? 'المورد' : 'العميل'} «${cleanName}» ومزامنته سحابياً ✓`
            );
          }
        }
      }
      setAccBindToQuickEntry(false);
      setAccEditorOpen(false);
    } catch (err) {
      setAccFormError(err instanceof Error ? err.message : 'تعذر حفظ الحساب، يرجى المحاولة مرة أخرى.');
    } finally {
      setAccFormSaving(false);
    }
  };

  // Open Quick Expense Modal (defaults to مصروف البيت or chosen expense)
  const openExpenseModal = (catId = 'home_expense') => {
    if (readOnlyPhone) return;
    setExpenseCatId(catId);
    setExpenseAmount('');
    setExpenseCurrency(settings.baseCurrency || 'YER');
    setExpenseCashbox('main');
    setExpenseDate(today);
    setExpenseNote('');
    setFabMenuOpen(false);
    setExpenseModalOpen(true);
  };

  const handleSubmitQuickExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnlyPhone) return;
    const val = Number(expenseAmount) || 0;
    if (val <= 0 || !onRecordQuickExpense) return;
    setExpenseSaving(true);
    try {
      const created = await onRecordQuickExpense({
        categoryId: expenseCatId,
        amount: val,
        currency: expenseCurrency,
        cashbox: expenseCashbox,
        date: expenseDate,
        note: expenseNote.trim(),
      });
      if (created) {
        const expLabel =
          expenseItems.find((x) => x.id === expenseCatId)?.name || 'مصروف';
        setExpenseModalOpen(false);
        showToast(
          `تم تسجيل «${expLabel}» بمبلغ ${formatMoney(val, expenseCurrency)} ومزامنته سحابياً ✓`
        );
      }
    } finally {
      setExpenseSaving(false);
    }
  };

  // Cross-currency conversion for Quick Voucher Entry modal
  const computeConvertedCashboxAmount = (
    nativeVal: number,
    srcCur: CurrencyCode,
    targetCur: CurrencyCode,
    txDate: string
  ): number => {
    if (!Number.isFinite(nativeVal) || nativeVal <= 0) return 0;
    if (srcCur === targetCur) return Number(nativeVal.toFixed(2));
    const baseCur = settings.baseCurrency || 'YER';
    const { rates } = getEffectiveRatesForDate(settings, txDate);
    const inBase =
      srcCur === baseCur ? nativeVal : convertToBase(nativeVal, Number(rates[srcCur]) || 1);
    const converted =
      targetCur === baseCur
        ? inBase
        : convertBaseToForeign(inBase, Number(rates[targetCur]) || 1);
    return Number(converted.toFixed(2));
  };

  const effectiveEntryCbCurrency: CurrencyCode =
    entryCashbox === 'main' ? 'YER' : entryCashboxCurrency;

  const autoConvertedEntryCbAmount = useMemo(() => {
    const val = Number(entryAmount) || 0;
    return computeConvertedCashboxAmount(val, entryCurrency, effectiveEntryCbCurrency, entryDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryAmount, entryCurrency, effectiveEntryCbCurrency, entryDate, settings]);

  const effectiveEntryCbAmount = entryCashboxManual
    ? Number(entryCashboxOverride) || 0
    : autoConvertedEntryCbAmount;

  const openQuickEntry = (
    direction: VoucherEntryDirection,
    party?: Party | null,
    preferredCurrency?: CurrencyCode
  ) => {
    if (!canEditVouchers) return;
    setFabMenuOpen(false);
    setEditingVoucher(null);
    setMobileVoucherDangerConfirmOpen(false);
    setEntryDirection(direction);
    setEntryPartyId(party?.id || '');
    setEntryPartySearch(party?.name || '');
    const defaultCur: CurrencyCode =
      preferredCurrency ||
      (ledgerCurrency !== 'ALL' ? ledgerCurrency : currencyTab !== 'ALL' ? currencyTab : null) ||
      (party
        ? getSummaries(party).find((s) => Math.abs(s.closingBalance) > 0.01)?.currency
        : undefined) ||
      settings.baseCurrency ||
      'YER';
    setEntryCurrency(defaultCur);
    setEntryAmount('');
    setEntryCashbox('main');
    setEntryCashboxCurrency('YER');
    setEntryCashboxManual(false);
    setEntryCashboxOverride('');
    setEntryDate(today);
    setEntryNote('');
    setEntryAutoWa(
      canRunInvoicesVouchersAutoSendOnThisDevice() && (settings.whatsappAutoSendVouchers ?? true)
    );
    setEntryOpen(true);
  };

  const openEditQuickVoucher = (voucher: Voucher, fallbackParty?: Party | null) => {
    if (!canEditVouchers || !onUpdateVoucher) return;
    if (voucher.status === 'reversed') return;
    setFabMenuOpen(false);
    setEditingVoucher(voucher);
    setMobileVoucherDangerConfirmOpen(false);
    setEntryDirection(voucher.voucherType === 'payment' ? 'debit_charge' : 'credit_receipt');
    const matchedParty =
      (voucher.partyId ? parties.find((p) => p.id === voucher.partyId) : undefined) ||
      fallbackParty ||
      (voucher.partyName
        ? parties.find((p) => String(p.name || '').trim() === String(voucher.partyName || '').trim())
        : undefined) ||
      null;
    setEntryPartyId(matchedParty?.id || voucher.partyId || '');
    setEntryPartySearch(matchedParty?.name || voucher.partyName || '');
    setEntryCurrency(voucher.currency || settings.baseCurrency || 'YER');
    const initAmt =
      typeof voucher.nativeAmount === 'number' && voucher.nativeAmount > 0
        ? voucher.nativeAmount
        : Number(voucher.totalAmount) || 0;
    setEntryAmount(initAmt > 0 ? String(initAmt) : '');
    const cb: CashboxType = voucher.cashbox && ALL_CASHBOXES.includes(voucher.cashbox)
      ? voucher.cashbox
      : 'main';
    setEntryCashbox(cb);
    const cbLine = (voucher.lines || []).find((l) =>
      ['1101', '1102', '1110', '1120', '1130', '1140'].includes(l.accountCode)
    );
    setEntryCashboxCurrency(cb === 'main' ? 'YER' : cbLine?.currency || voucher.currency || 'YER');
    setEntryCashboxManual(false);
    setEntryCashboxOverride('');
    setEntryDate(voucher.date || today);
    setEntryNote(voucher.description || '');
    setEntryAutoWa(false);
    setEntryOpen(true);
  };

  const entryPartyObj = useMemo(
    () => parties.find((p) => p.id === entryPartyId) || null,
    [parties, entryPartyId]
  );

  const entryPartyCandidates = useMemo(() => {
    const q = entryPartySearch.trim().toLowerCase();
    if (!q) return parties.slice(0, 8);
    return parties
      .filter(
        (p) =>
          (p.name || '').toLowerCase().includes(q) || (p.phone || '').toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [parties, entryPartySearch]);

  const commitQuickEntrySave = async () => {
    if (!canEditVouchers) return;
    if (entrySaving || entrySubmitLockRef.current) return;
    if (!entryPartyObj) return;
    const nativeVal = Number((Number(entryAmount) || 0).toFixed(2));
    if (nativeVal <= 0) return;

    setMobileVoucherDangerConfirmOpen(false);
    entrySubmitLockRef.current = true;
    setEntrySaving(true);
    try {
      const baseCur = settings.baseCurrency || 'YER';
      const { rates } = getEffectiveRatesForDate(settings, entryDate);
      const cbCur: CurrencyCode = entryCashbox === 'main' ? 'YER' : entryCashboxCurrency;
      const isCross = cbCur !== entryCurrency;
      const cbNativeVal = Number(
        (
          (isCross
            ? effectiveEntryCbAmount ||
              computeConvertedCashboxAmount(nativeVal, entryCurrency, cbCur, entryDate)
            : nativeVal) || 0
        ).toFixed(2)
      );
      if (cbNativeVal <= 0) return;

      const fx = entryCurrency === baseCur ? 1 : Number(rates[entryCurrency]) || 1;
      const baseVal = Number(
        (
          isCross && cbCur === baseCur
            ? cbNativeVal
            : entryCurrency === baseCur
            ? nativeVal
            : convertToBase(nativeVal, fx)
        ).toFixed(2)
      );

      const cashCode = getCashboxAccountCode(entryCashbox);
      const cashAcc = accounts.find((a) => a.code === cashCode);
      const arCode =
        entryPartyObj.accountCode || (entryPartyObj.partyType === 'supplier' ? '2101' : '1201');
      const arAcc = accounts.find((a) => a.code === arCode);
      const crossTag = isCross
        ? ` [${formatMoney(nativeVal, entryCurrency)} ⇄ ${formatMoney(cbNativeVal, cbCur)}]`
        : '';

      const isReceipt = entryDirection === 'credit_receipt';
      const defaultDesc = isReceipt
        ? `سند قبض (له) — ${entryPartyObj.name} (${CURRENCY_NAMES[entryCurrency]})`
        : `سند صرف / قيد دين (عليه) — ${entryPartyObj.name} (${CURRENCY_NAMES[entryCurrency]})`;
      const finalDesc = entryNote.trim() || defaultDesc;

      const cleanLineNote = entryNote.trim();
      const lines: VoucherLine[] = isReceipt
        ? [
            {
              accountCode: cashCode,
              accountName: cashAcc?.name || CASHBOX_LABELS[entryCashbox],
              debit: baseVal,
              credit: 0,
              currency: cbCur,
              nativeAmount: cbNativeVal,
              memo: `${entryPartyObj.name} (${formatMoney(cbNativeVal, cbCur)})${crossTag}`,
              ...(cleanLineNote ? { note: cleanLineNote } : {}),
            },
            {
              accountCode: arCode,
              accountName: arAcc?.name || 'العملاء والذمم المدينة',
              debit: 0,
              credit: baseVal,
              currency: entryCurrency,
              nativeAmount: nativeVal,
              partyId: entryPartyObj.id,
              partyName: entryPartyObj.name,
              memo: `${entryPartyObj.name} (${formatMoney(nativeVal, entryCurrency)})`,
              ...(cleanLineNote ? { note: cleanLineNote } : {}),
            },
          ]
        : [
            {
              accountCode: arCode,
              accountName: arAcc?.name || 'العملاء والذمم المدينة',
              debit: baseVal,
              credit: 0,
              currency: entryCurrency,
              nativeAmount: nativeVal,
              partyId: entryPartyObj.id,
              partyName: entryPartyObj.name,
              memo: `${entryPartyObj.name} (${formatMoney(nativeVal, entryCurrency)})`,
              ...(cleanLineNote ? { note: cleanLineNote } : {}),
            },
            {
              accountCode: cashCode,
              accountName: cashAcc?.name || CASHBOX_LABELS[entryCashbox],
              debit: 0,
              credit: baseVal,
              currency: cbCur,
              nativeAmount: cbNativeVal,
              memo: `${entryPartyObj.name} (${formatMoney(cbNativeVal, cbCur)})${crossTag}`,
              ...(cleanLineNote ? { note: cleanLineNote } : {}),
            },
          ];

      if (editingVoucher && onUpdateVoucher) {
        const updated = await onUpdateVoucher(editingVoucher, {
          date: entryDate,
          description: finalDesc,
          cashbox: entryCashbox,
          currency: entryCurrency,
          nativeAmount: nativeVal,
          partyId: entryPartyObj.id,
          partyName: entryPartyObj.name,
          partyPhone: entryPartyObj.phone || undefined,
          lines,
        });
        if (updated) {
          setEditingVoucher(null);
          setEntryOpen(false);
          showToast(
            `تم تعديل السند #${editingVoucher.voucherNo} ومزامنته مباشرة مع الكمبيوتر ✓`
          );
        } else {
          showToast('تعذر تعديل السند — يرجى المحاولة مرة أخرى.');
        }
        return;
      }

      const created = await onCreateVoucher({
        voucherType: isReceipt ? 'receipt' : 'payment',
        date: entryDate,
        description: finalDesc,
        cashbox: entryCashbox,
        currency: entryCurrency,
        nativeAmount: nativeVal,
        partyId: entryPartyObj.id,
        partyName: entryPartyObj.name,
        partyPhone: entryPartyObj.phone || undefined,
        lines,
      });

      if (created) {
        setEntryOpen(false);
        showToast(
          isReceipt
            ? `تم حفظ سند قبض (له) ${formatMoney(nativeVal, entryCurrency)} ومزامنته مباشرة ✓`
            : `تم حفظ سند صرف / دين (عليه) ${formatMoney(nativeVal, entryCurrency)} ومزامنته مباشرة ✓`
        );
        if (entryAutoWa && canRunInvoicesVouchersAutoSendOnThisDevice()) {
          onWhatsAppVoucher(created, true);
        }
      } else {
        showToast('تعذر حفظ السند — يرجى المحاولة مرة أخرى.');
      }
    } catch (err) {
      console.error('[Mobile Quick Entry Save Error]:', err);
      showToast('تعذر حفظ السند — يرجى إعادة المحاولة.');
    } finally {
      entrySubmitLockRef.current = false;
      setEntrySaving(false);
    }
  };

  const handleSubmitQuickEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEditVouchers) return;
    if (entrySaving || entrySubmitLockRef.current) return;
    if (!entryPartyObj) return;
    const nativeVal = Number((Number(entryAmount) || 0).toFixed(2));
    if (nativeVal <= 0) return;

    // MANDATORY DANGER WARNING CONFIRMATION ON MOBILE (v2.46.0)
    if (allowMobileVoucherEdit) {
      setMobileVoucherDangerConfirmOpen(true);
      return;
    }

    await commitQuickEntrySave();
  };

  // Cloud Live Sync Indicator + Computer Presence
  const pendingCount = syncState?.pendingSyncCount ?? (syncState?.hasPendingWrites ? 1 : 0);
  const pcOnlineNow = Boolean(syncState?.peerSummary?.pcOnlineNow);
  const pcPeerKnown = Boolean(syncState?.peerSummary);
  const activeComputerResult = syncState?.computerSyncResult || null;
  const activeSyncToast = syncState?.syncToast || null;
  const [dismissedMobileSyncBannerId, setDismissedMobileSyncBannerId] = useState<number | null>(
    null
  );
  const activeMobileBannerId = activeComputerResult?.id ?? activeSyncToast?.id ?? null;

  useEffect(() => {
    if (!activeMobileBannerId) return;
    if (activeComputerResult?.status === 'failed' || activeSyncToast?.kind === 'error') {
      return;
    }
    const t = window.setTimeout(() => {
      setDismissedMobileSyncBannerId(activeMobileBannerId);
    }, 15_000);
    return () => window.clearTimeout(t);
  }, [activeMobileBannerId, activeComputerResult?.status, activeSyncToast?.kind]);

  const [mobileSyncFlash, setMobileSyncFlash] = useState(false);
  const [wipingMobileSync, setWipingMobileSync] = useState(false);
  const [relayOriginLabel, setRelayOriginLabel] = useState('');
  const [syncElapsedSec, setSyncElapsedSec] = useState(0);

  useEffect(() => {
    let active = true;
    void getActiveRelayOriginLabel()
      .then((label) => {
        if (active) setRelayOriginLabel(label);
      })
      .catch(() => {
        if (active) setRelayOriginLabel('');
      });
    return () => {
      active = false;
    };
  }, [syncState?.lastSyncedAt]);

  const [mobileCloudConfigOpen, setMobileCloudConfigOpen] = useState(false);
  const [mobileCloudUrlInput, setMobileCloudUrlInput] = useState(
    () => getSavedCustomCloudOrigin() || ''
  );
  const [mobileCloudUrlStatus, setMobileCloudUrlStatus] = useState<string | null>(null);

  const isDevOriginMismatch = isDevRelayOrigin(relayOriginLabel);
  const isPreviewCloudOrigin = isPreviewAuthGateOrigin(relayOriginLabel);

  const handleSaveMobileCloudOrigin = (e: React.FormEvent) => {
    e.preventDefault();
    const raw = mobileCloudUrlInput.trim();
    if (!raw) {
      setMobileCloudUrlStatus('أدخل رابط الخادم السحابي المنشور.');
      return;
    }
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const saved = saveCustomCloudOrigin(withProto);
    if (!saved) {
      setMobileCloudUrlStatus('يرجى إدخال رابط https:// صحيح غير رابط معاينة داخلي.');
      return;
    }
    setMobileCloudUrlInput(saved);
    setRelayOriginLabel(saved);
    setMobileCloudUrlStatus(
      isPreviewAuthGateOrigin(saved)
        ? 'تم الحفظ، لكن هذا الرابط خاص بمعاينة AI Studio (استخدم رابط Publish العام).'
        : 'تم حفظ رابط الخادم السحابي بنجاح ✓ جارٍ إعادة المزامنة...'
    );
    void onTriggerSyncNow?.();
  };
  const isChecksumMismatch = Boolean(
    syncState?.localBalanceChecksum &&
      syncState?.peerSummary?.balanceChecksum &&
      syncState.localBalanceChecksum !== syncState.peerSummary.balanceChecksum
  );
  const hasSyncDriftOrError = Boolean(
    isChecksumMismatch || isDevOriginMismatch || syncState?.syncError
  );

  useEffect(() => {
    if (!syncState?.syncingNow) {
      setSyncElapsedSec(0);
      return;
    }
    const startTs = Date.now();
    const t = window.setInterval(() => {
      setSyncElapsedSec(Math.floor((Date.now() - startTs) / 1000));
    }, 1000);
    return () => window.clearInterval(t);
  }, [syncState?.syncingNow]);
  const showMobileSyncBanner = hasSyncDriftOrError;

  const syncBadge = useMemo(() => {
    if (!syncState) return null;
    if (!syncState.isOnline) {
      return {
        label: 'غير متصل',
        dot: 'bg-slate-400',
        tone: 'text-slate-600 bg-slate-100 border-slate-200',
      };
    }
    if (syncState.syncingNow) {
      return {
        label: syncElapsedSec >= 3 ? `جاري المزامنة (${syncElapsedSec}ث)` : 'جاري المزامنة...',
        dot: 'bg-amber-500 animate-pulse',
        tone: 'text-amber-800 bg-amber-50 border-amber-200',
      };
    }
    if (pendingCount > 0) {
      return {
        label: `رفع (${pendingCount})`,
        dot: 'bg-amber-500 animate-pulse',
        tone: 'text-amber-800 bg-amber-50 border-amber-200',
      };
    }
    if (syncState.realtimeConnected && syncState.isCloudAuthenticated) {
      if (pcPeerKnown) {
        return pcOnlineNow
          ? {
              label: 'الكمبيوتر متصل ✓',
              dot: 'bg-emerald-500',
              tone: 'text-emerald-800 bg-emerald-50 border-emerald-200',
            }
          : {
              label: 'مباشر · الكمبيوتر مغلق',
              dot: 'bg-amber-500',
              tone: 'text-amber-800 bg-amber-50 border-amber-200',
            };
      }
      return {
        label: 'سحابي مباشر ✓',
        dot: 'bg-emerald-500',
        tone: 'text-emerald-800 bg-emerald-50 border-emerald-200',
      };
    }
    return {
      label: syncState.isCloudAuthenticated ? 'متصل بالسحابة' : 'ربط السحابة',
      dot: syncState.isCloudAuthenticated ? 'bg-sky-500' : 'bg-amber-500',
      tone: 'text-sky-800 bg-sky-50 border-sky-200',
    };
  }, [syncState, pendingCount, pcPeerKnown, pcOnlineNow, syncElapsedSec]);

  const anyFullSheetOpen = Boolean(selectedParty || selectedExpenseItem || selectedCashboxInfo);
  const anyModalOrSheetOpen = Boolean(
    anyFullSheetOpen || accEditorOpen || expenseModalOpen || entryOpen
  );

  // Lock background page scroll with exact pixel preservation whenever a full-screen sheet/modal is active
  useEffect(() => {
    if (!anyModalOrSheetOpen || typeof document === 'undefined' || typeof window === 'undefined') {
      return;
    }
    const lockedY = window.scrollY || document.documentElement.scrollTop || 0;
    const prevOverflow = document.body.style.overflow;
    const prevPosition = document.body.style.position;
    const prevTop = document.body.style.top;
    const prevLeft = document.body.style.left;
    const prevRight = document.body.style.right;
    const prevWidth = document.body.style.width;

    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.top = `-${lockedY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';

    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.position = prevPosition;
      document.body.style.top = prevTop;
      document.body.style.left = prevLeft;
      document.body.style.right = prevRight;
      document.body.style.width = prevWidth;
      window.scrollTo({ top: lockedY, behavior: 'auto' });
      window.requestAnimationFrame(() => {
        window.scrollTo({ top: lockedY, behavior: 'auto' });
      });
    };
  }, [anyModalOrSheetOpen]);

  const handleSelectPartyRow = useCallback(
    (party: Party) => {
      setSelectedPartyId(party.id);
      setLedgerCurrency(currencyTab);
      setStatementActionsOpen(true);
      setStatementAutoOpen(false);
    },
    [currencyTab]
  );

  const handleEditPartyRow = useCallback(
    (party: Party) => {
      openEditPartyEditor(party);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleQuickEntryPartyRow = useCallback(
    (party: Party) => {
      openQuickEntry('credit_receipt', party);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleMissingPhoneRow = useCallback(
    (party: Party, channelLabel: string) => {
      showToast(`لا يوجد رقم مسجل لـ «${party.name}» — أضف رقمه ${channelLabel}`);
      openEditPartyEditor(party);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const handleQuickAssignPhone = useCallback(
    (party: Party, rawPhone: string) => {
      const cleaned = cleanPhoneForSave(rawPhone, countryCode) || rawPhone.trim();
      if (!cleaned) return;
      void Promise.resolve(onUpdateParty(party.id, { phone: cleaned })).then(() => {
        showToast(`تم حفظ رقم «${party.name}» ومزامنته مع الكمبيوتر`);
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [countryCode, onUpdateParty]
  );

  const handleLongPressSelectParty = useCallback((partyId: string) => {
    setMultiSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(partyId);
      return next;
    });
  }, []);

  const handleToggleSelectParty = useCallback((partyId: string) => {
    setMultiSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(partyId)) next.delete(partyId);
      else next.add(partyId);
      return next;
    });
  }, []);

  const handleClearMultiSelect = useCallback(() => {
    setMultiSelectedIds(new Set());
    setSelectionPanelOpen(false);
  }, []);

  const handleSelectPartySegment = useCallback(
    (segment: 'first' | 'middle' | 'last' | 'all') => {
      const total = filteredParties.length;
      if (total === 0) {
        setMultiSelectedIds(new Set());
        return;
      }
      let slice: Party[];
      if (segment === 'all' || total === 1) {
        slice = filteredParties;
      } else if (total === 2) {
        slice =
          segment === 'first'
            ? filteredParties.slice(0, 1)
            : segment === 'last'
            ? filteredParties.slice(1, 2)
            : filteredParties;
      } else {
        const size = Math.ceil(total / 3);
        const start = segment === 'first' ? 0 : segment === 'middle' ? size : Math.max(0, total - size);
        const end = segment === 'first' ? size : segment === 'middle' ? Math.min(total, size * 2) : total;
        slice = filteredParties.slice(start, end);
      }
      setSelectionPanelOpen(true);
      setMultiSelectedIds(new Set(slice.map((p) => p.id)));
    },
    [filteredParties]
  );

  const handleStartSequentialQueue = (mode: SequentialContactMode) => {
    const selectedList = filteredParties.filter((p) => multiSelectedIds.has(p.id));
    const fallbackList =
      selectedList.length > 0
        ? selectedList
        : parties.filter((p) => multiSelectedIds.has(p.id));
    const items: SequentialContactItem[] = [];
    let skippedNoPhone = 0;

    for (const p of fallbackList) {
      if (!isValidAutoTextPhone(p.phone, countryCode)) {
        skippedNoPhone += 1;
        continue;
      }
      const normalized = normalizeWhatsAppPhone(p.phone || '', countryCode);
      if (!normalized) {
        skippedNoPhone += 1;
        continue;
      }
      const msg = mode === 'call' ? '' : buildCustomerReminderMsg(p);
      let href = '';
      if (mode === 'whatsapp') {
        href = `whatsapp://send?phone=${normalized}${msg ? `&text=${encodeURIComponent(msg)}` : ''}`;
      } else if (mode === 'sms') {
        href = buildCustomerSmsUrl(p, msg) || `sms:+${normalized}${msg ? `?body=${encodeURIComponent(msg)}` : ''}`;
      } else {
        href = `tel:+${normalized}`;
      }
      if (href) {
        items.push({ id: p.id, name: p.name, phone: normalized, href, message: msg });
      }
    }

    const started = seqQueue.startQueue(mode, items, skippedNoPhone);
    if (started) {
      setMultiSelectedIds(new Set());
      setSelectionPanelOpen(false);
    }
  };

  const isPhoneNow = isPhoneDevice();

  return (
    <div className="w-full max-w-6xl mx-auto pb-36 space-y-2" dir="rtl">
      {/* ================================================================= */}
      {/* INTEGRATED NATIVE SUB-NAVIGATION TAB BAR                          */}
      {/* ================================================================= */}
      <nav
        role="tablist"
        aria-label="أقسام تحصيل الديون"
        className="amh-mobile-subtabs -mx-2 sm:mx-0"
      >
        <div className="grid grid-cols-4 items-stretch">
          {(
            [
              { id: 'accounts', label: 'الحسابات', icon: Users, badge: dueCount > 0 ? dueCount : 0 },
              { id: 'movements', label: 'الحركات', icon: History, badge: 0 },
              {
                id: 'autotext',
                label: 'التلقائي',
                icon: Zap,
                badge: pendingAutoTasksCount > 0 ? pendingAutoTasksCount : 0,
              },
              {
                id: 'more',
                label: 'المزيد',
                icon: MoreHorizontal,
                badge: pendingCount > 0 ? pendingCount : 0,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = bottomTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onChangeBottomTab(item.id)}
                className={`relative min-h-[48px] px-1 py-2 text-[11.5px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap touch-manipulation amh-mobile-subtab-btn ${
                  active ? 'amh-mobile-subtab-btn-active' : ''
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 transition-transform duration-150 ${
                    active ? 'scale-105' : 'opacity-75'
                  }`}
                />
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span
                    className={`amh-subtab-badge min-w-[17px] h-[17px] px-1 rounded-full text-[9px] font-mono-num tabular-nums font-extrabold inline-flex items-center justify-center leading-none ${
                      active ? 'amh-subtab-badge-active' : 'bg-red-600 text-white'
                    }`}
                  >
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Prominent Instant Phone <-> PC Sync Bar (compact, inline feedback, no floating popup) */}
      {(onTriggerSyncNow || (hasSyncDriftOrError && onWipePhoneAndPullFromPc)) && (
        <div
          className={`amh-sync-bar flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl border shadow-2xs ${
            hasSyncDriftOrError ? 'border-rose-300 bg-rose-50/75' : ''
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                syncState?.syncingNow || wipingMobileSync
                  ? 'bg-amber-500 animate-pulse'
                  : !syncState?.isOnline || hasSyncDriftOrError
                  ? 'bg-rose-500'
                  : pcOnlineNow
                  ? 'bg-emerald-500'
                  : 'bg-sky-500'
              }`}
            />
            {hasSyncDriftOrError && (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            )}
            <span
              className={`text-[11.5px] font-bold truncate ${
                hasSyncDriftOrError ? 'text-rose-900' : ''
              }`}
            >
              {!syncState?.isOnline
                ? 'غير متصل بالإنترنت'
                : wipingMobileSync
                ? 'جارٍ المطابقة الكاملة من الكمبيوتر...'
                : syncState?.syncingNow && isDevOriginMismatch
                ? 'جارٍ المزامنة — تنبيه: الخادم تطويري (ais-dev)'
                : syncState?.syncingNow && isChecksumMismatch
                ? 'جارٍ المزامنة — يوجد عدم تطابق في الأرصدة'
                : syncState?.syncingNow && syncState?.syncError
                ? 'جارٍ إعادة المحاولة — تعذر المزامنة السابقة'
                : syncState?.syncingNow
                ? 'جارٍ مزامنة الهاتف ↔ الكمبيوتر...'
                : isDevOriginMismatch
                ? 'تنبيه: التطبيق متصل بخادم تطويري (ais-dev)'
                : isChecksumMismatch
                ? 'تنبيه: عدم تطابق في أرصدة الهاتف والكمبيوتر — طابق الآن'
                : syncState?.syncError
                ? 'تعذر إتمام المزامنة — أعد المحاولة أو طابق من الكمبيوتر'
                : mobileSyncFlash
                ? 'تمت المزامنة الفورية بنجاح'
                : pcOnlineNow
                ? 'الكمبيوتر متصل ومباشر'
                : pendingCount > 0
                ? `تعديلات بانتظار الرفع (${pendingCount})`
                : 'مزامنة مباشرة بين الهاتف والكمبيوتر'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {hasSyncDriftOrError && onWipePhoneAndPullFromPc && (
              <button
                type="button"
                disabled={wipingMobileSync || Boolean(syncState?.syncingNow) || syncState?.isOnline === false}
                onClick={async () => {
                  setWipingMobileSync(true);
                  try {
                    const res = await onWipePhoneAndPullFromPc();
                    if (res.ok) {
                      showToast(
                        res.checksumMatched
                          ? 'تمت المطابقة من الكمبيوتر 100% (فرق 0.00 ✓)'
                          : 'تم تحديث وجلب أحدث بيانات الكمبيوتر بنجاح ✓'
                      );
                    } else {
                      showToast(res.error || 'تعذر جلب نسخة الكمبيوتر الآن');
                    }
                  } finally {
                    setWipingMobileSync(false);
                  }
                }}
                className="min-h-[38px] px-3 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap bg-rose-700 hover:bg-rose-800 border border-rose-800 text-white shadow-2xs disabled:opacity-50 touch-manipulation"
              >
                <RotateCcw className={`w-3.5 h-3.5 shrink-0 ${wipingMobileSync ? 'animate-spin' : ''}`} />
                <span>تحديث ومطابقة من الكمبيوتر الآن</span>
              </button>
            )}
            {onTriggerSyncNow && (
              <button
                type="button"
                disabled={
                  wipingMobileSync ||
                  (Boolean(syncState?.syncingNow) && syncElapsedSec < 15) ||
                  syncState?.isOnline === false
                }
                onClick={() => {
                  setMobileSyncFlash(false);
                  void Promise.resolve(onTriggerSyncNow()).finally(() => {
                    setMobileSyncFlash(true);
                    window.setTimeout(() => setMobileSyncFlash(false), 2600);
                  });
                }}
                className={`min-h-[40px] px-3.5 rounded-xl text-[11.5px] font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 border shadow-2xs disabled:opacity-50 touch-manipulation ${
                  mobileSyncFlash && !syncState?.syncingNow
                    ? 'bg-emerald-600 border-emerald-700 text-white'
                    : 'bg-gradient-to-b from-[#0E7490] to-[#0369A1] border-[#075985] text-white'
                }`}
                aria-label="مزامنة الهاتف والكمبيوتر الآن"
              >
                {mobileSyncFlash && !syncState?.syncingNow ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <RefreshCw
                    className={`w-3.5 h-3.5 shrink-0 ${syncState?.syncingNow ? 'animate-spin' : ''}`}
                  />
                )}
                <span>
                  {syncState?.syncingNow
                    ? syncElapsedSec >= 15
                      ? `فك التعليق (${syncElapsedSec}ث)`
                      : syncElapsedSec >= 3
                      ? `جارٍ... (${syncElapsedSec}ث)`
                      : 'جارٍ...'
                    : mobileSyncFlash
                    ? 'تمت المزامنة ✓'
                    : 'مزامنة الهاتف ↔ الكمبيوتر'}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {showMobileSyncBanner && (
        <div
          className={`rounded-xl border px-3 py-2.5 text-xs flex items-start justify-between gap-2 shadow-xs ${
            activeComputerResult?.status === 'failed' || activeSyncToast?.kind === 'error'
              ? 'bg-rose-50 border-rose-300 text-rose-950'
              : activeComputerResult?.status === 'queued_for_pc'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-emerald-50 border-emerald-300 text-emerald-950'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0">
            {activeComputerResult?.status === 'failed' || activeSyncToast?.kind === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            ) : activeComputerResult?.status === 'queued_for_pc' ? (
              <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            )}
            <div className="min-w-0 space-y-0.5">
              <div className="font-display font-extrabold text-[12px]">
                {activeComputerResult?.title || activeSyncToast?.title}
              </div>
              <div className="text-[11px] opacity-90 leading-relaxed">
                {activeComputerResult?.detail || activeSyncToast?.detail}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (activeMobileBannerId) setDismissedMobileSyncBannerId(activeMobileBannerId);
              onDismissSyncToast?.();
            }}
            className="p-1 rounded-lg hover:bg-black/10 shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 1: AL-MUHASIB SOFT ACCOUNTS WORKSPACE (100% PERSISTENT DOM)   */}
      {/* ================================================================= */}
      {visitedSubTabs.has('accounts') && (
        <div
          className={bottomTab === 'accounts' ? 'space-y-1.5 amh-tab-reveal' : 'hidden'}
          aria-hidden={bottomTab !== 'accounts'}
        >
          {/* 1. Exact Al-Muhasib Soft Category Tabs Bar (العملاء · الموردين · المصاريف · الصناديق · الكل) */}
          <div className="amh-mobile-seg-track rounded-2xl p-1">
            <div className="grid grid-cols-5 gap-1 items-stretch">
              {(
                [
                  { id: 'customers', label: 'العملاء', icon: Users },
                  { id: 'suppliers', label: 'الموردين', icon: Building2 },
                  { id: 'expenses', label: 'المصاريف', icon: Receipt },
                  { id: 'cashboxes', label: 'الصناديق', icon: Wallet },
                  { id: 'all', label: 'الكل', icon: LayoutGrid },
                ] as const
              ).map((tab) => {
                const Icon = tab.icon;
                const active = categoryTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setCategoryTab(tab.id);
                      setVisibleLimit(30);
                    }}
                    className={`min-h-[48px] px-1 py-1.5 rounded-xl text-[10.5px] leading-tight font-bold flex flex-col sm:flex-row items-center justify-center gap-1 whitespace-nowrap touch-manipulation amh-mobile-seg-btn ${
                      active ? 'amh-mobile-seg-btn-active' : ''
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'scale-105' : 'opacity-80'}`} />
                    <span className="truncate max-w-full">{tab.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Al-Muhasib Soft Totals Ribbon + Currency Switcher */}
          {categoryTab !== 'cashboxes' && (
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
              <div className="px-2.5 py-2 bg-slate-50 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                <div className="grid grid-cols-4 gap-1 bg-white border border-slate-200 rounded-xl p-0.5 w-full sm:w-auto">
                  {(['ALL', 'YER', 'SAR', 'USD'] as const).map((cur) => {
                    const active = currencyTab === cur;
                    return (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => {
                          setCurrencyTab(cur);
                          setVisibleLimit(30);
                        }}
                        className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold transition-colors flex items-center justify-center whitespace-nowrap touch-manipulation ${
                          active
                            ? 'bg-slate-900 text-white shadow-2xs'
                            : 'text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        {cur === 'ALL' ? 'الكل' : CURRENCY_SHORT[cur]}
                      </button>
                    );
                  })}
                </div>
                {!onTriggerSyncNow && syncBadge && (
                  <span
                    className={`inline-flex items-center gap-1.5 text-[10.5px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap self-end sm:self-auto ${syncBadge.tone}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${syncBadge.dot}`} />
                    <span>{syncBadge.label}</span>
                  </span>
                )}
              </div>

              {currencyTab === 'ALL' ? (
                <div className="grid grid-cols-3 gap-1.5 sm:gap-2 p-1.5 sm:p-2">
                  {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => {
                    const t = currencyTotals[cur];
                    return (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => {
                          setCurrencyTab(cur);
                          setVisibleLimit(30);
                        }}
                        className="min-w-0 min-h-[68px] rounded-xl border border-[#D9B23B]/25 amh-card-sub hover:border-[#D9B23B]/55 px-2 py-2 sm:px-2.5 text-right transition-colors flex flex-col gap-1 touch-manipulation"
                      >
                        <div className="flex items-center justify-between gap-1 w-full">
                          <span className="text-[10.5px] sm:text-[11px] font-extrabold text-slate-800 whitespace-nowrap truncate">
                            {CURRENCY_SHORT[cur]}
                          </span>
                          <span className="text-[9px] font-mono-num font-bold text-slate-500 shrink-0">
                            {cur}
                          </span>
                        </div>
                        <div className="flex flex-col items-stretch gap-0.5 w-full min-w-0">
                          <span className="text-[9.5px] font-bold text-red-600/85 text-right leading-none">
                            {categoryTab === 'expenses' ? 'الصرف' : 'عليه'}
                          </span>
                          <span
                            className="font-mono-num tabular-nums text-[clamp(9.5px,2.55vw,12px)] tracking-tight leading-tight font-extrabold text-red-600 text-left whitespace-nowrap"
                            dir="ltr"
                          >
                            {t.receivable.toLocaleString('en-US', {
                              maximumFractionDigits: cur === 'YER' ? 0 : 2,
                              minimumFractionDigits: cur === 'YER' ? 0 : 2,
                            })}
                          </span>
                        </div>
                        {categoryTab !== 'expenses' && t.payable > 0.01 && (
                          <div className="flex flex-col items-stretch gap-0.5 pt-1 border-t border-slate-200/60 w-full min-w-0">
                            <span className="text-[9.5px] font-bold text-emerald-700/85 text-right leading-none">
                              له
                            </span>
                            <span
                              className="font-mono-num tabular-nums text-[clamp(9.5px,2.45vw,11.5px)] tracking-tight leading-tight font-extrabold text-emerald-700 text-left whitespace-nowrap"
                              dir="ltr"
                            >
                              {t.payable.toLocaleString('en-US', {
                                maximumFractionDigits: cur === 'YER' ? 0 : 2,
                                minimumFractionDigits: cur === 'YER' ? 0 : 2,
                              })}
                            </span>
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-3 divide-x divide-x-reverse divide-slate-200">
                  <div className="px-1.5 py-1.5 sm:p-2 min-w-0 text-center">
                    <div className="text-[10.5px] font-semibold text-slate-500">
                      {categoryTab === 'expenses' ? 'إجمالي المصروفات' : 'إجمالي عليه (لنا)'}
                    </div>
                    <div
                      className="font-mono-num tabular-nums text-[clamp(11px,3.2vw,13.5px)] tracking-tight leading-tight font-extrabold text-red-600 mt-0.5 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatMoney(
                        currencyTotals[activeTotalCurrency].receivable,
                        activeTotalCurrency
                      )}
                    </div>
                  </div>
                  <div className="px-1.5 py-1.5 sm:p-2 min-w-0 text-center">
                    <div className="text-[10.5px] font-semibold text-slate-500">إجمالي له (علينا)</div>
                    <div
                      className="font-mono-num tabular-nums text-[clamp(11px,3.2vw,13.5px)] tracking-tight leading-tight font-extrabold text-emerald-600 mt-0.5 whitespace-nowrap"
                      dir="ltr"
                    >
                      {formatMoney(currencyTotals[activeTotalCurrency].payable, activeTotalCurrency)}
                    </div>
                  </div>
                  <div className="px-1.5 py-1.5 sm:p-2 min-w-0 text-center">
                    <div className="text-[10.5px] font-semibold text-slate-500">الصافي</div>
                    <div
                      className={`font-mono-num tabular-nums text-[clamp(11px,3.2vw,13.5px)] tracking-tight leading-tight font-extrabold mt-0.5 whitespace-nowrap ${
                        currencyTotals[activeTotalCurrency].net >= 0
                          ? 'text-slate-900'
                          : 'text-emerald-700'
                      }`}
                      dir="ltr"
                    >
                      {formatMoney(
                        Math.abs(currencyTotals[activeTotalCurrency].net),
                        activeTotalCurrency
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* 3. Sticky Search Bar + Add Account Button on both Mobile & Desktop */}
          <div className="sticky top-[56px] lg:top-[52px] z-20 bg-white/95 backdrop-blur-md border border-slate-200 rounded-2xl p-1.5 shadow-sm flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <ImeSafeInput
                type="text"
                dir="rtl"
                enterKeyHint="search"
                value={search}
                onChange={(e) => {
                  const next = e.target.value;
                  startTransition(() => {
                    setSearch(next);
                    setVisibleLimit(30);
                  });
                }}
                placeholder={
                  categoryTab === 'expenses'
                    ? 'ابحث في المصاريف (مثل: مصروف البيت)...'
                    : categoryTab === 'cashboxes'
                    ? 'ابحث في الصناديق والمحافظ...'
                    : 'ابحث باسم الحساب أو رقم الهاتف...'
                }
                className="w-full min-h-[42px] pr-9 pl-10 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60 focus:border-[#D9B23B]"
              />
              {search.trim() && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setVisibleLimit(30);
                  }}
                  aria-label="مسح البحث"
                  className="absolute left-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-slate-500 hover:text-slate-900 touch-manipulation"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setSmartAccountantOpen(true)}
              className="min-h-[42px] px-2.5 sm:px-3 rounded-xl bg-[#0B0D11] hover:bg-[#171C26] text-[#F3D26B] border border-[#D9B23B]/60 font-extrabold text-[11px] sm:text-[11.5px] inline-flex items-center gap-1 shrink-0 transition-colors whitespace-nowrap shadow-xs touch-manipulation"
              title="المحاسب الذكي الصوتي — اتصال، واتساب، SMS، جهات الاتصال"
              aria-label="المحاسب الذكي"
            >
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span>المحاسب الذكي</span>
            </button>

            {!readOnlyPhone && (
              <button
                type="button"
                onClick={() => openCreateAccountEditor()}
                className="min-h-[42px] px-3 btn-gold rounded-xl font-extrabold text-[11.5px] inline-flex items-center gap-1 shrink-0 transition-colors whitespace-nowrap touch-manipulation"
                title="إضافة حساب جديد (عملاء / موردين / مصاريف)"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>+ حساب</span>
              </button>
            )}
          </div>

          {/* 3B. Compact Collapsible Sort Mode Bar (frees vertical space for more accounts above the fold) */}
          {(categoryTab === 'customers' || categoryTab === 'suppliers' || categoryTab === 'all') && (
            <div className="bg-white border border-slate-200 rounded-xl px-2 py-1.5 shadow-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSortMenuOpen((v) => !v)}
                  className="min-h-[34px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold inline-flex items-center gap-1.5 whitespace-nowrap touch-manipulation transition-colors"
                >
                  <span>
                    ترتيب:{' '}
                    {sortMode === 'largest'
                      ? 'الأكبر رصيداً'
                      : sortMode === 'oldest'
                      ? 'الأقدم'
                      : sortMode === 'last_payment'
                      ? 'آخر تسديد'
                      : 'الاسم'}
                  </span>
                  {sortMenuOpen ? (
                    <ChevronUp className="w-3.5 h-3.5 opacity-70" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 opacity-70" />
                  )}
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (selectionPanelOpen || multiSelectedIds.size > 0) {
                        handleClearMultiSelect();
                      } else {
                        setSelectionPanelOpen(true);
                      }
                    }}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap touch-manipulation transition-colors border ${
                      multiSelectMode
                        ? 'bg-emerald-600 text-white border-emerald-700'
                        : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                    }`}
                  >
                    <CheckSquare className="w-3.5 h-3.5" />
                    <span>{multiSelectMode ? `محدد (${multiSelectedIds.size})` : 'تحديد'}</span>
                  </button>
                  <span className="font-mono-num tabular-nums text-[11px] font-bold text-slate-500 px-1 whitespace-nowrap">
                    {filteredParties.length} حساب
                  </span>
                </div>
              </div>

              {sortMenuOpen && (
                <div className="grid grid-cols-4 gap-1 pt-1 border-t border-slate-100 amh-disclosure-in">
                  {(
                    [
                      { id: 'largest', label: 'الأكبر رصيداً' },
                      { id: 'oldest', label: 'الأقدم' },
                      { id: 'last_payment', label: 'آخر تسديد' },
                      { id: 'name_asc', label: 'الاسم' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setSortMode(opt.id);
                        setVisibleLimit(30);
                        setSortMenuOpen(false);
                      }}
                      className={`min-h-[34px] px-1 rounded-lg text-[10.5px] font-bold transition-colors flex items-center justify-center whitespace-nowrap truncate touch-manipulation ${
                        sortMode === opt.id
                          ? 'bg-slate-900 text-[#F4D87B] shadow-2xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 4A. EXPENSES LIST (المصاريف — بما فيها مصروف البيت!) */}
          {categoryTab === 'expenses' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs divide-y divide-slate-100 amh-mobile-gpu-list">
              {filteredExpenses.map((exp) => {
                const totalMain =
                  currencyTab === 'ALL'
                    ? exp.totals[settings.baseCurrency || 'YER']
                    : exp.totals[currencyTab];
                const shownCur: CurrencyCode =
                  currencyTab === 'ALL' ? settings.baseCurrency || 'YER' : currencyTab;
                return (
                  <div
                    key={exp.code}
                    onClick={() => setSelectedExpenseCode(exp.code)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedExpenseCode(exp.code);
                      }
                    }}
                    className={`min-h-[50px] px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 cursor-pointer transition-colors ${
                      exp.isHome ? 'bg-rose-50/40' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                          exp.isHome
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {exp.isHome ? (
                          <Home className="w-3.5 h-3.5" />
                        ) : (
                          <Receipt className="w-3.5 h-3.5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-1.5">
                          <span className="font-bold text-[12.5px] leading-snug text-slate-900 whitespace-normal break-words line-clamp-2">
                            {exp.name}
                          </span>
                          <span className="text-[10px] font-mono-num text-slate-400 shrink-0 pt-0.5">
                            {exp.code}
                          </span>
                        </div>
                        <div className="text-[10.5px] text-slate-500 mt-0.5 truncate">
                          {exp.totals.count > 0
                            ? `${exp.totals.count} عملية صرف مسجلة`
                            : 'اضغط لتسجيل مصروف أو عرض السجل'}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="text-left">
                        <div
                          className={`font-mono-num tabular-nums text-[11px] font-extrabold ${
                            totalMain > 0 ? 'text-rose-700' : 'text-slate-400'
                          }`}
                          dir="ltr"
                        >
                          {formatMoney(totalMain, shownCur)}
                        </div>
                        {currencyTab === 'ALL' && (exp.totals.SAR > 0 || exp.totals.USD > 0) && (
                          <div className="text-[9.5px] font-mono-num tabular-nums text-slate-500" dir="ltr">
                            {exp.totals.SAR > 0 ? `${formatMoney(exp.totals.SAR, 'SAR')} ` : ''}
                            {exp.totals.USD > 0 ? formatMoney(exp.totals.USD, 'USD') : ''}
                          </div>
                        )}
                      </div>

                      {!readOnlyPhone && exp.account && onUpdateAccount && (
                        <button
                          type="button"
                          data-amh-write="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditExpenseEditor(exp.account!);
                          }}
                          title="تعديل اسم حساب المصروف"
                          className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center touch-manipulation active:scale-95 transition-transform"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {!readOnlyPhone && (
                        <button
                          type="button"
                          data-amh-write="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            openExpenseModal(exp.id);
                          }}
                          title={`تسجيل مصروف سريع تحت ${exp.name}`}
                          className="w-9 h-9 rounded-xl bg-rose-600 hover:bg-rose-700 text-white flex items-center justify-center shadow-2xs touch-manipulation active:scale-95 transition-transform"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 4B. CASHBOXES LIST (الصناديق والمحافظ) */}
          {categoryTab === 'cashboxes' && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs divide-y divide-slate-100 amh-mobile-gpu-list amh-tab-reveal">
              {cashboxCards
                .filter(
                  (cb) =>
                    !debouncedSearch.trim() ||
                    cb.name.toLowerCase().includes(debouncedSearch.trim().toLowerCase())
                )
                .map((cb) => {
                  const nonZeroSummaries = cb.summaries.filter(
                    (s) => Math.abs(s.closingBalance) > 0.009 || s.movementsCount > 0
                  );
                  const displaySummaries =
                    currencyTab !== 'ALL'
                      ? cb.summaries.filter((s) => s.currency === currencyTab)
                      : nonZeroSummaries.length > 0
                      ? nonZeroSummaries
                      : [cb.summaries[0]];
                  return (
                    <div
                      key={cb.key}
                      onClick={() => {
                        setCashboxLedgerCurrency(
                          cb.key === 'main' ? 'YER' : currencyTab !== 'ALL' ? currencyTab : 'ALL'
                        );
                        setSelectedCashboxKey(cb.key);
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.target !== e.currentTarget) return;
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setCashboxLedgerCurrency(
                            cb.key === 'main' ? 'YER' : currencyTab !== 'ALL' ? currencyTab : 'ALL'
                          );
                          setSelectedCashboxKey(cb.key);
                        }
                      }}
                      className={`min-h-[50px] px-2.5 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 active:scale-[0.99] transition-all cursor-pointer ${
                        cb.key === 'main' ? 'bg-amber-50/40' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                            cb.key === 'main'
                              ? 'bg-slate-900 text-[#F4D87B]'
                              : 'bg-slate-100 text-slate-700 border border-slate-200'
                          }`}
                        >
                          <Wallet className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-bold text-[12.5px] leading-snug text-slate-900 whitespace-normal break-words line-clamp-2">
                            {cb.name}
                          </div>
                          <div className="text-[10.5px] text-slate-500 truncate">
                            {cb.key === 'main'
                              ? 'الصندوق الافتراضي (ريال يمني فقط)'
                              : `كود ${cb.code} · مطابق لكشف الحساب`}
                          </div>
                        </div>
                      </div>
                      <div className="text-left shrink-0 space-y-0.5">
                        {displaySummaries.map((s) => (
                          <div key={s.currency} className="flex items-center justify-end gap-1">
                            <span
                              className={`font-mono-num tabular-nums text-[11px] font-extrabold ${
                                s.closingBalance > 0.009
                                  ? 'text-emerald-700'
                                  : s.closingBalance < -0.009
                                  ? 'text-red-600'
                                  : 'text-slate-400'
                              }`}
                              dir="ltr"
                            >
                              {formatMoney(s.closingBalance, s.currency)}
                            </span>
                            <span className="text-[9.5px] text-slate-400 font-semibold min-w-[24px] text-right">
                              {CURRENCY_SHORT[s.currency]}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {/* 4C. CUSTOMERS / SUPPLIERS / ALL ACCOUNTS LIST */}
          {(categoryTab === 'customers' || categoryTab === 'suppliers' || categoryTab === 'all') && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs amh-tab-reveal">
              {filteredParties.length === 0 ? (
                <div className="py-10 px-4 text-center space-y-2">
                  <Users className="w-8 h-8 text-slate-300 mx-auto" />
                  <div className="text-xs font-bold text-slate-700">لا توجد حسابات مطابقة</div>
                  {!readOnlyPhone && (
                    <button
                      type="button"
                      data-amh-write="true"
                      onClick={() => openCreateAccountEditor()}
                      className="mt-1 px-3 py-1.5 btn-gold text-[11px] font-bold rounded-lg"
                    >
                      + إضافة حساب جديد الآن
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-100 amh-mobile-gpu-list">
                  {multiSelectMode && (
                    <div className="px-2.5 py-2 bg-emerald-50 border-b border-emerald-200 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-emerald-900">
                          محدد: <span className="font-mono-num">{multiSelectedIds.size}</span> من{' '}
                          <span className="font-mono-num">{filteredParties.length}</span>
                        </span>
                        <button
                          type="button"
                          onClick={handleClearMultiSelect}
                          className="px-2.5 py-1 rounded-lg bg-emerald-700 text-white font-bold touch-manipulation"
                        >
                          إلغاء التحديد
                        </button>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        <button
                          type="button"
                          onClick={() => handleSelectPartySegment('first')}
                          className="min-h-[32px] px-1.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-900 font-extrabold active:bg-emerald-100 touch-manipulation whitespace-nowrap"
                        >
                          الأولى
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectPartySegment('middle')}
                          className="min-h-[32px] px-1.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-900 font-extrabold active:bg-emerald-100 touch-manipulation whitespace-nowrap"
                        >
                          الوسط
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectPartySegment('last')}
                          className="min-h-[32px] px-1.5 py-1 rounded-lg bg-white border border-emerald-300 text-emerald-900 font-extrabold active:bg-emerald-100 touch-manipulation whitespace-nowrap"
                        >
                          الأخيرة
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectPartySegment('all')}
                          className="min-h-[32px] px-1.5 py-1 rounded-lg bg-slate-900 text-[#F4D87B] font-extrabold touch-manipulation whitespace-nowrap"
                        >
                          الكل
                        </button>
                      </div>
                    </div>
                  )}
                  {filteredParties.slice(0, visibleLimit).map((party) => {
                    const metrics = partyMetricsMap.get(party.id);
                    return (
                      <MuhasibPartyRow
                        key={party.id}
                        party={party}
                        allParties={parties}
                        summaries={getSummaries(party)}
                        currencyTab={currencyTab}
                        sortMode={sortMode}
                        oldestDate={metrics?.oldestDate}
                        lastPaymentDate={metrics?.lastPaymentDate}
                        countryCode={countryCode}
                        isPhone={isPhoneNow}
                        onSelectParty={handleSelectPartyRow}
                        onEditParty={handleEditPartyRow}
                        onQuickEntryParty={handleQuickEntryPartyRow}
                        onQuickAssignPhone={handleQuickAssignPhone}
                        onOpenWhatsAppChat={onOpenWhatsAppChat}
                        onMissingPhoneToast={handleMissingPhoneRow}
                        selectionMode={multiSelectMode}
                        isSelected={multiSelectedIds.has(party.id)}
                        onLongPressSelect={handleLongPressSelectParty}
                        onToggleSelect={handleToggleSelectParty}
                        readOnly={readOnlyPhone}
                      />
                    );
                  })}

                  {filteredParties.length > visibleLimit && (
                    <div
                      ref={partiesLoadMoreRef}
                      className="p-2 bg-slate-50 text-center flex items-center justify-center gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => setVisibleLimit((prev) => prev + 40)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-[#F4D87B] text-[11px] font-bold whitespace-nowrap"
                      >
                        عرض المزيد ({filteredParties.length - visibleLimit} متبقي)
                      </button>
                      <button
                        type="button"
                        onClick={() => setVisibleLimit(filteredParties.length)}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 text-[11px] font-bold whitespace-nowrap"
                      >
                        عرض الكل ({filteredParties.length})
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 2: MOVEMENTS & CASHBOXES (سجل الحركات اليومية — 100% PERSISTENT) */}
      {/* ================================================================= */}
      {visitedSubTabs.has('movements') && (
        <div
          className={bottomTab === 'movements' ? 'space-y-2 amh-tab-reveal' : 'hidden'}
          aria-hidden={bottomTab !== 'movements'}
        >
          <div className="sticky top-[56px] lg:top-[52px] z-20 bg-[#12161F]/95 backdrop-blur-md border border-[#D9B23B]/25 rounded-2xl p-2 shadow-sm space-y-2">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5 text-[11.5px] font-extrabold text-[#F4D87B]">
                <History className="w-4 h-4 shrink-0" />
                <span>سجل كل حركات النظام</span>
              </div>
              <div className="flex items-center gap-1.5 text-[10px] font-mono-num text-slate-400">
                <span>{recentMovements.length} حركة</span>
                {(imeis.length > 0 || products.length > 0) && (
                  <span className="px-1.5 py-0.5 rounded bg-[#1E2434] border border-[#D9B23B]/20 text-slate-300">
                    {products.length} صنف · {imeis.filter((i) => i.status === 'in_stock').length} IMEI
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <ImeSafeInput
                  type="text"
                  dir="rtl"
                  enterKeyHint="search"
                  value={moveSearch}
                  onChange={(e) => {
                    const next = e.target.value;
                    startTransition(() => {
                      setMoveSearch(next);
                      setMoveVisibleLimit(40);
                    });
                  }}
                  placeholder="ابحث بالاسم، الرقم، الصنف، IMEI، أو نوع الحركة..."
                  className="w-full min-h-[44px] pr-9 pl-9 py-1.5 text-xs font-medium bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60 focus:border-[#D9B23B]"
                />
                {moveSearch.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoveSearch('');
                      setMoveVisibleLimit(40);
                    }}
                    aria-label="مسح البحث"
                    className="absolute left-1 top-1/2 -translate-y-1/2 w-9 h-9 rounded-lg flex items-center justify-center text-slate-400 hover:text-white touch-manipulation"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              {canEditVouchers && (
                <button
                  type="button"
                  data-amh-write="true"
                  onClick={() => openQuickEntry('credit_receipt')}
                  className="min-h-[44px] px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-[11px] font-bold inline-flex items-center gap-1 shrink-0 whitespace-nowrap touch-manipulation"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>سند</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
              {(
                [
                  { id: 'all', label: 'الكل' },
                  { id: 'invoice', label: 'الفواتير والمرتجع' },
                  { id: 'receipt', label: 'سندات القبض' },
                  { id: 'payment', label: 'سندات الصرف' },
                  { id: 'journal', label: 'التحويل/افتتاحي' },
                  { id: 'repair', label: 'الصيانة' },
                  { id: 'installment', label: 'الأقساط' },
                ] as const
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setMoveTypeFilter(t.id);
                    setMoveVisibleLimit(40);
                  }}
                  className={`min-h-[36px] px-2.5 rounded-lg text-[10.5px] font-bold inline-flex items-center justify-center whitespace-nowrap shrink-0 touch-manipulation transition-colors ${
                    moveTypeFilter === t.id
                      ? 'bg-[#D9B23B] text-[#0B0D11] shadow-2xs'
                      : 'bg-[#1A2030] text-slate-300 hover:bg-[#232A3C] border border-[#D9B23B]/15'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 items-center">
              <div className="grid grid-cols-4 gap-1 bg-[#0B0D11] border border-[#D9B23B]/20 rounded-xl p-0.5">
                {(['ALL', 'YER', 'SAR', 'USD'] as const).map((cur) => (
                  <button
                    key={cur}
                    type="button"
                    onClick={() => {
                      setMoveCurrencyFilter(cur);
                      setMoveVisibleLimit(40);
                    }}
                    className={`min-h-[34px] px-2 rounded-lg text-[10.5px] font-bold transition-colors ${
                      moveCurrencyFilter === cur
                        ? 'bg-[#D9B23B] text-[#0B0D11]'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {cur === 'ALL' ? 'كل العملات' : CURRENCY_SHORT[cur]}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1">
                <input
                  type="date"
                  value={moveFromDate}
                  onChange={(e) => {
                    setMoveFromDate(e.target.value);
                    setMoveVisibleLimit(40);
                  }}
                  title="من تاريخ"
                  className="min-h-[34px] px-2 py-1 text-[10.5px] font-mono-num rounded-lg bg-[#0B0D11] border border-[#D9B23B]/20 text-slate-200"
                />
                <input
                  type="date"
                  value={moveToDate}
                  onChange={(e) => {
                    setMoveToDate(e.target.value);
                    setMoveVisibleLimit(40);
                  }}
                  title="إلى تاريخ"
                  className="min-h-[34px] px-2 py-1 text-[10.5px] font-mono-num rounded-lg bg-[#0B0D11] border border-[#D9B23B]/20 text-slate-200"
                />
              </div>
            </div>
          </div>

          <div className="bg-[#12161F] border border-[#D9B23B]/20 rounded-xl overflow-hidden shadow-xs divide-y divide-[#D9B23B]/10 amh-mobile-gpu-list">
            {recentMovements.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">
                لا توجد حركات مسجلة مطابقة للبحث أو الفلتر.
              </div>
            ) : (
              <>
                {recentMovements.slice(0, moveVisibleLimit).map((m) => (
                  <div
                    key={m.id}
                    onClick={() => setInspectedMovementId(m.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setInspectedMovementId(m.id);
                      }
                    }}
                    className="min-h-[60px] px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-[#1A2030] cursor-pointer transition-colors touch-manipulation"
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          m.kind === 'receipt'
                            ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                            : m.kind === 'payment'
                            ? 'bg-red-500/15 text-red-400 border border-red-500/30'
                            : m.kind === 'repair'
                            ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            : m.kind === 'installment'
                            ? 'bg-indigo-500/15 text-indigo-300 border border-indigo-500/30'
                            : m.kind === 'journal'
                            ? 'bg-purple-500/15 text-purple-300 border border-purple-500/30'
                            : 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                        }`}
                      >
                        {m.kind === 'receipt' ? (
                          <ArrowDownLeft className="w-4 h-4" />
                        ) : m.kind === 'payment' ? (
                          <ArrowUpRight className="w-4 h-4" />
                        ) : m.kind === 'repair' ? (
                          <Wrench className="w-4 h-4" />
                        ) : m.kind === 'installment' ? (
                          <CalendarClock className="w-4 h-4" />
                        ) : (
                          <BookOpen className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-[12.5px] text-white truncate">
                            {m.partyName}
                          </span>
                          <span className="text-[10px] font-mono-num text-[#F4D87B] shrink-0">
                            {m.docNo}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-[#1E2434] text-slate-200 border border-[#D9B23B]/20 text-[9.5px] font-bold shrink-0">
                            {m.badgeLabel}
                          </span>
                          {getPhoneOperationLabel(m) && (
                            <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[9.5px] font-bold shrink-0">
                              {getPhoneOperationLabel(m)}
                            </span>
                          )}
                        </div>
                        <div className="text-[10.5px] text-slate-300 truncate mt-0.5">
                          {m.description}
                          {m.cashboxLabel ? ` · ${m.cashboxLabel}` : ''}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span className="text-[10px] font-mono-num text-slate-400">{m.date}</span>
                          <OperationTimeBadge
                            createdAt={m.createdAt}
                            updatedAt={m.updatedAt}
                            referenceDate={m.date}
                          />
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <div className="text-left">
                        <div
                          className={`font-mono-num tabular-nums text-[12px] font-extrabold ${
                            m.kind === 'receipt'
                              ? 'text-emerald-400'
                              : m.kind === 'payment'
                              ? 'text-red-400'
                              : 'text-[#F4D87B]'
                          }`}
                          dir="ltr"
                        >
                          {formatMoney(m.amount, m.currency)}
                        </div>
                        <div className="text-[9.5px] text-slate-400 text-left inline-flex items-center gap-1">
                          <Eye className="w-3 h-3" />
                          <span>تفاصيل</span>
                        </div>
                      </div>
                      {m.voucher && canEditVouchers && onUpdateVoucher && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditQuickVoucher(m.voucher!);
                          }}
                          className="w-9 h-9 rounded-lg bg-[#1E2434] text-[#F4D87B] border border-[#D9B23B]/25 hover:bg-[#D9B23B] hover:text-[#0B0D11] flex items-center justify-center transition-colors touch-manipulation"
                          title="تعديل السند"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {m.voucher && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onWhatsAppVoucher(m.voucher!, false);
                          }}
                          className="w-9 h-9 rounded-lg bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-600 hover:text-white flex items-center justify-center transition-colors touch-manipulation"
                          title="إرسال السند عبر واتساب"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}

                {recentMovements.length > moveVisibleLimit && (
                  <div
                    ref={movesLoadMoreRef}
                    className="p-2.5 bg-[#0B0D11] text-center flex items-center justify-center gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => setMoveVisibleLimit((prev) => prev + 60)}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#D9B23B] text-[#0B0D11] text-[11px] font-bold whitespace-nowrap"
                    >
                      عرض المزيد ({recentMovements.length - moveVisibleLimit} متبقي)
                    </button>
                    <button
                      type="button"
                      onClick={() => setMoveVisibleLimit(recentMovements.length)}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#171C28] border border-[#D9B23B]/30 text-slate-200 text-[11px] font-bold whitespace-nowrap"
                    >
                      عرض الكل ({recentMovements.length})
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* TAB 4: MORE, CLOUD SYNC, BACKUP RESTORE & REPORTS (PERSISTENT)     */}
      {/* ================================================================= */}
      {visitedSubTabs.has('more') && (
        <div
          className={bottomTab === 'more' ? 'space-y-3 amh-tab-reveal' : 'hidden'}
          aria-hidden={bottomTab !== 'more'}
        >
          {/* Unified Mobile Reminders Center (Call & WhatsApp alerts across all customers) */}
          <MobileRemindersCenterCard
            parties={parties}
            onOpenParty={(p) => {
              onChangeBottomTab('accounts');
              setSelectedPartyId(p.id);
              setStatementAutoOpen(true);
            }}
            onDirectWhatsAppReminder={(p, inc) =>
              void onDirectWhatsAppReminder(p, buildCustomerReminderMsg(p, inc))
            }
            onUpdateParty={onUpdateParty}
          />

          {/* Mobile Auto-Send Settings Card (Hidden in strict view & review mode on phone) */}
          {!readOnlyPhone &&
            onUpdateAutoSendConfig &&
            onBulkApplyAutoSendToAllCustomers &&
            onPushAutoSendSettingsToPc && (
            <MobileAutoSendSettingsCard
              enabled={autoSendEnabled}
              sendTime={autoSendTime}
              includeAmount={autoSendIncludeAmount}
              repeatMode={autoSendRepeatMode}
              repeatWeekDays={autoSendWeekDays}
              repeatEveryDays={autoSendEveryDays}
              onUpdateConfig={onUpdateAutoSendConfig}
              onBulkApplyAll={onBulkApplyAutoSendToAllCustomers}
              onPushToPc={onPushAutoSendSettingsToPc}
              syncBusy={autoSendSyncBusy}
              syncFeedback={autoSendSyncFeedback}
            />
          )}

          {/* Cloud-Only Authoritative Sync Status Card */}
          <div className="bg-white border border-slate-200 rounded-2xl p-4 shadow-xs space-y-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                  syncState?.realtimeConnected
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                {syncState?.isOnline ? (
                  <Cloud className="w-5 h-5" />
                ) : (
                  <CloudOff className="w-5 h-5" />
                )}
              </div>
              <div>
                <div className="font-display text-sm font-bold text-slate-900">
                  المزامنة السحابية المباشرة (الهاتف ⇄ الكمبيوتر)
                </div>
                <div className="text-[11px] text-slate-500">
                  البيانات سحابية معتمدة ومشتركة لحظياً بدون إلغاء جلسة الكمبيوتر أبداً
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] text-slate-500">آخر تحديث سحابي</div>
                <div className="font-mono-num tabular-nums font-bold text-slate-800 mt-0.5" dir="ltr">
                  {syncState?.lastSyncedAt || '—'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] text-slate-500">حالة التطابق</div>
                <div
                  className={`font-mono-num tabular-nums font-bold mt-0.5 ${
                    pendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {pendingCount === 0 ? 'متطابق 0.00 ✓' : `بانتظار رفع ${pendingCount}`}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                  <Laptop className="w-3 h-3 text-slate-500" />
                  <span>حالة الكمبيوتر الآن</span>
                </div>
                <div
                  className={`font-bold mt-0.5 ${
                    !pcPeerKnown
                      ? 'text-slate-600'
                      : pcOnlineNow
                      ? 'text-emerald-700'
                      : 'text-amber-700'
                  }`}
                >
                  {!pcPeerKnown
                    ? 'جاري الفحص...'
                    : pcOnlineNow
                    ? `${syncState?.peerSummary?.pcDeviceName || 'الكمبيوتر'} متصل ومفتوح ✓`
                    : 'غير مفتوح حالياً'}
                </div>
              </div>
            </div>

            {activeComputerResult && (
              <div
                className={`rounded-xl border p-3 text-xs space-y-1 ${
                  activeComputerResult.status === 'failed'
                    ? 'bg-rose-50 border-rose-200 text-rose-950'
                    : activeComputerResult.status === 'queued_for_pc'
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-display font-extrabold">
                  <span className="inline-flex items-center gap-1.5">
                    {activeComputerResult.status === 'failed' ? (
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    ) : activeComputerResult.status === 'queued_for_pc' ? (
                      <Clock className="w-4 h-4 text-amber-600 shrink-0" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                    <span>{activeComputerResult.title}</span>
                  </span>
                  <span className="text-[10px] font-mono-num opacity-75" dir="ltr">
                    {activeComputerResult.at.slice(11, 19)}
                  </span>
                </div>
                <div className="text-[11px] opacity-90 leading-relaxed">
                  {activeComputerResult.detail}
                </div>
              </div>
            )}

            <button
              type="button"
              disabled={syncState?.syncingNow}
              onClick={() => {
                setDismissedMobileSyncBannerId(null);
                void onTriggerSyncNow?.();
              }}
              className="w-full min-h-[44px] px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 ${syncState?.syncingNow ? 'animate-spin' : ''}`} />
              <span>
                {syncState?.syncingNow ? 'جارٍ التحديث والمزامنة مع الكمبيوتر...' : 'تحديث ومزامنة فورية الآن'}
              </span>
            </button>

            <div className="pt-2 border-t border-slate-100 space-y-2">
              <button
                type="button"
                onClick={() => setMobileCloudConfigOpen((v) => !v)}
                className={`w-full flex items-center justify-between gap-2 text-[11px] font-bold px-2.5 py-1.5 rounded-lg border ${
                  isPreviewCloudOrigin || isDevOriginMismatch
                    ? 'bg-amber-50 border-amber-300 text-amber-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <span>
                  {isPreviewCloudOrigin || isDevOriginMismatch
                    ? 'تنبيه: ضبط رابط الخادم السحابي العام'
                    : 'إعداد رابط الخادم السحابي (للهاتف)'}
                </span>
                <span className="font-mono-num text-[10px] opacity-75 truncate max-w-[140px]" dir="ltr">
                  {relayOriginLabel ? relayOriginLabel.replace(/^https?:\/\//i, '') : 'افتراضي'}
                </span>
              </button>

              {(mobileCloudConfigOpen || isPreviewCloudOrigin || isDevOriginMismatch) && (
                <form onSubmit={handleSaveMobileCloudOrigin} className="space-y-1.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={mobileCloudUrlInput}
                      onChange={(e) => {
                        setMobileCloudUrlInput(e.target.value);
                        setMobileCloudUrlStatus(null);
                      }}
                      placeholder="https://your-app.run.app"
                      className="flex-1 min-w-0 px-2.5 py-2 text-[11px] font-mono-num rounded-lg border border-slate-300 bg-white text-slate-900"
                    />
                    <button
                      type="submit"
                      className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold shrink-0"
                    >
                      حفظ وتحديث
                    </button>
                  </div>
                  {mobileCloudUrlStatus && (
                    <div className="text-[11px] font-bold text-emerald-700">{mobileCloudUrlStatus}</div>
                  )}
                </form>
              )}
            </div>
          </div>

          {/* Mobile Backup Restore: Offline Bluetooth / WhatsApp File + Google Drive (محاسب AMH) */}
          {dailyBackup && (
            <div className="bg-[#12161F] border border-[#D9B23B]/35 rounded-2xl p-4 shadow-xs space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/40 text-[#F4D87B] flex items-center justify-center shrink-0">
                    <HardDrive className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-display text-sm font-extrabold text-[#F4D87B]">
                      استعادة النسخ الاحتياطية (بلوتوث / جوجل درايف)
                    </div>
                    <div className="text-[11px] text-slate-300">
                      استعادة كاملة بحذافيرها من أي ملف (.json.gz / .json) على الهاتف أو من مجلد «{AMH_DRIVE_FOLDER_NAME}»
                    </div>
                  </div>
                </div>
              </div>

              {dailyBackup.statusMessage && (
                <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs font-bold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{dailyBackup.statusMessage}</span>
                </div>
              )}
              {(dailyBackup.errorMessage || dailyBackup.driveError) && (
                <div className="p-2.5 rounded-xl bg-red-500/15 border border-red-500/35 text-red-300 text-xs font-bold flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{dailyBackup.errorMessage || dailyBackup.driveError}</span>
                </div>
              )}

              <input
                ref={mobileBackupFileInputRef}
                type="file"
                accept=".json,.amh-backup.json,.gz,.json.gz,application/json,application/gzip,application/x-gzip,*/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setPendingMobileBackupFile(f);
                    setMobileRestoreMode('replace_verbatim');
                  }
                  e.target.value = '';
                }}
              />

              <button
                type="button"
                disabled={dailyBackup.restoring}
                onClick={() => mobileBackupFileInputRef.current?.click()}
                className="w-full min-h-[48px] px-4 py-3 btn-gold rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 touch-manipulation"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>
                  {dailyBackup.restoring
                    ? 'جارٍ فك الضغط والاستعادة وحساب الأرصدة...'
                    : 'استعادة نسخة من ملف بالهاتف (بلوتوث / واتساب / ملفات)'}
                </span>
              </button>

              {pendingMobileBackupFile && (
                <div className="p-3 rounded-xl bg-[#1A2030] border border-[#D9B23B]/50 space-y-2.5">
                  <div className="text-xs font-extrabold text-[#F4D87B]">
                    تأكيد استعادة الملف: {pendingMobileBackupFile.name}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setMobileRestoreMode('replace_verbatim')}
                      className={`min-h-[40px] px-2 py-1.5 rounded-lg text-[11px] font-bold border ${
                        mobileRestoreMode === 'replace_verbatim'
                          ? 'bg-[#D9B23B] text-[#0B0D11] border-[#F4D87B]'
                          : 'bg-[#12161F] text-slate-300 border-[#D9B23B]/20'
                      }`}
                    >
                      استعادة بحذافيرها 100%
                    </button>
                    <button
                      type="button"
                      onClick={() => setMobileRestoreMode('smart_merge')}
                      className={`min-h-[40px] px-2 py-1.5 rounded-lg text-[11px] font-bold border ${
                        mobileRestoreMode === 'smart_merge'
                          ? 'bg-[#D9B23B] text-[#0B0D11] border-[#F4D87B]'
                          : 'bg-[#12161F] text-slate-300 border-[#D9B23B]/20'
                      }`}
                    >
                      دمج ذكي بدون تكرار
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={dailyBackup.restoring}
                      onClick={() => {
                        const chosen = pendingMobileBackupFile;
                        setPendingMobileBackupFile(null);
                        if (chosen) {
                          void dailyBackup.restoreFromFile(chosen, mobileRestoreMode);
                        }
                      }}
                      className="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold"
                    >
                      تنفيذ الاستعادة الآن
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingMobileBackupFile(null)}
                      className="min-h-[44px] px-3 rounded-xl bg-[#12161F] border border-slate-700 text-slate-200 text-xs font-bold"
                    >
                      إلغاء
                    </button>
                  </div>
                </div>
              )}

              {/* Google Drive (محاسب AMH) Link & Restore List on Mobile APK */}
              <div className="pt-2 border-t border-[#D9B23B]/20 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                    <Cloud className="w-4 h-4 text-[#F4D87B]" />
                    <span>Google Drive ({AMH_DRIVE_FOLDER_NAME})</span>
                  </div>
                  {!dailyBackup.driveConnected ? (
                    <button
                      type="button"
                      disabled={dailyBackup.driveBusy || dailyBackup.restoring}
                      onClick={() => void dailyBackup.connectGoogleDrive()}
                      className="min-h-[38px] px-3 rounded-lg bg-[#1E2434] border border-[#D9B23B]/40 text-[#F4D87B] text-[11px] font-extrabold"
                    >
                      {dailyBackup.driveBusy ? 'جارٍ الربط...' : 'ربط Google Drive'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={dailyBackup.driveBusy}
                      onClick={() => void dailyBackup.refreshDriveBackups()}
                      className="min-h-[38px] px-3 rounded-lg bg-[#1E2434] border border-[#D9B23B]/30 text-slate-200 text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${dailyBackup.driveBusy ? 'animate-spin' : ''}`} />
                      <span>تحديث القائمة ({dailyBackup.driveBackups.length})</span>
                    </button>
                  )}
                </div>

                {dailyBackup.driveConnected && dailyBackup.driveBackups.length > 0 && (
                  <div className="max-h-48 overflow-y-auto divide-y divide-[#D9B23B]/10 rounded-xl border border-[#D9B23B]/20 bg-[#0B0D11]">
                    {dailyBackup.driveBackups.slice(0, 8).map((df) => (
                      <div key={df.id} className="p-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono-num text-[11px] font-bold text-slate-100 truncate" dir="ltr">
                            {df.name}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono-num" dir="ltr">
                            {df.modifiedTime ? df.modifiedTime.slice(0, 16).replace('T', ' ') : ''} ·{' '}
                            {Math.max(1, Math.round((df.sizeBytes || 0) / 1024))} KB
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={dailyBackup.driveBusy || dailyBackup.restoring}
                          onClick={() => void dailyBackup.restoreFromGoogleDrive(df, 'replace_verbatim')}
                          className="min-h-[38px] px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-extrabold shrink-0"
                        >
                          استعادة بحذافيرها
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void dailyBackup.exportCurrentToGzipFile()}
                    className="min-h-[42px] px-3 rounded-xl bg-[#1A2030] border border-[#D9B23B]/25 text-slate-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5 text-[#F4D87B]" />
                    <span>تصدير .json.gz</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void dailyBackup.shareCurrentToFile()}
                    className="min-h-[42px] px-3 rounded-xl bg-[#1A2030] border border-[#D9B23B]/25 text-slate-200 text-[11px] font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <Share2 className="w-3.5 h-3.5 text-[#F4D87B]" />
                    <span>مشاركة / بلوتوث</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {!readOnlyPhone && (
              <button
                type="button"
                data-amh-write="true"
                onClick={() => openExpenseModal('home_expense')}
                className="p-3.5 bg-white border border-rose-200 hover:border-rose-400 rounded-2xl text-right flex items-center gap-3 shadow-xs transition-colors"
              >
                <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-700 flex items-center justify-center shrink-0">
                  <Home className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-xs sm:text-sm text-slate-900">
                    تسجيل مصروف البيت السريع
                  </div>
                  <div className="text-[11px] text-slate-500">
                    يُخصم فوراً من الصندوق ويظهر في الكمبيوتر
                  </div>
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={onSendOmarPdfNow}
              disabled={sendingOmarReport}
              className="p-3.5 bg-white border border-slate-200 hover:border-emerald-400 rounded-2xl text-right flex items-center gap-3 shadow-xs transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                {sendingOmarReport ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Send className="w-5 h-5" />
                )}
              </div>
              <div className="min-w-0">
                <div className="font-bold text-xs sm:text-sm text-slate-900">
                  إرسال ملف PDF العملاء إلى عمر
                </div>
                <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                  {omarPhone}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={onDownloadOmarPdfNow}
              disabled={sendingOmarReport}
              className="p-3.5 bg-white border border-slate-200 hover:border-[#D9B23B]/60 rounded-2xl text-right flex items-center gap-3 shadow-xs transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-slate-900 text-[#F4D87B] flex items-center justify-center shrink-0">
                <FileDown className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-xs sm:text-sm text-slate-900">
                  تحميل كشف أرصدة كل العملاء PDF
                </div>
                <div className="text-[11px] text-slate-500">تقرير PDF شامل لكل الحسابات</div>
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenInstantSend}
              className="p-3.5 bg-white border border-slate-200 hover:border-emerald-400 rounded-2xl text-right flex items-center gap-3 shadow-xs transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <MessageCircle className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-xs sm:text-sm text-slate-900">
                  إرسال رسالة فورية مخصصة
                </div>
                <div className="text-[11px] text-slate-500">واتساب أو SMS لعميل أو مجموعة</div>
              </div>
            </button>

            {!readOnlyPhone && (
              <button
                type="button"
                data-amh-write="true"
                onClick={onOpenSmartPdf}
                className="p-3.5 bg-white border border-slate-200 hover:border-amber-400 rounded-2xl text-right flex items-center gap-3 shadow-xs transition-colors"
              >
                <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-bold text-xs sm:text-sm text-slate-900">
                    استيراد حسابات من ملف PDF
                  </div>
                  <div className="text-[11px] text-slate-500">استيراد ذكي للعملاء والأرصدة</div>
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={onSwitchToClassicView}
              className="p-3.5 bg-white border border-slate-200 hover:border-slate-400 rounded-2xl text-right flex items-center gap-3 shadow-xs transition-colors"
            >
              <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <LayoutGrid className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-xs sm:text-sm text-slate-900">
                  إعدادات التنبيهات والعرض الكلاسيكي
                </div>
                <div className="text-[11px] text-slate-500">
                  التحديد الجماعي، أرقام المدير، ولوحة واتساب الخلفية
                </div>
              </div>
            </button>
          </div>
        </div>
      )}

      {/* ================================================================= */}
      {/* FULL-SCREEN CUSTOMER/SUPPLIER LEDGER SHEET (شاشة الحساب)          */}
      {/* ================================================================= */}
      {selectedParty &&
        selectedLedger &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-x-0 top-0 bottom-[calc(66px+env(safe-area-inset-bottom))] lg:inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden amh-sheet-push"
            dir="rtl"
            onTouchStart={handleLedgerTouchStart}
            onTouchMove={handleLedgerTouchMove}
            onTouchEnd={handleLedgerTouchEnd}
          >
            <header className="shrink-0 amh-voucher-topbar px-3 sm:px-5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-2.5 flex items-center justify-between gap-2 shadow-sm">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <button
                  type="button"
                  onClick={() => {
                    setLedgerFlipDir(null);
                    setSelectedPartyId(null);
                  }}
                  aria-label="رجوع"
                  className="w-9 h-9 rounded-xl amh-header-btn border flex items-center justify-center shrink-0 active:scale-95 transition-transform touch-manipulation"
                >
                  <ArrowRight className="w-4 h-4 amh-gold-ink" />
                </button>
                <div className="min-w-0 flex-1">
                  <h2 className="font-display text-[15px] sm:text-base font-extrabold amh-gold-ink truncate leading-tight">
                    {selectedParty.name}
                  </h2>
                  <div className="flex items-center gap-1.5 text-[10.5px] opacity-90 mt-0.5 flex-nowrap overflow-hidden">
                    <span className="shrink-0">{selectedParty.partyType === 'supplier' ? 'مورد' : 'عميل'}</span>
                    <span className="shrink-0 opacity-60">·</span>
                    <span className="font-mono-num tabular-nums truncate" dir="ltr">
                      {selectedParty.phone || 'بدون رقم'}
                    </span>
                    {!readOnlyPhone && !isValidAutoTextPhone(selectedParty.phone, countryCode) && (
                      <ContactPickerButton
                        countryCode={countryCode}
                        parties={parties}
                        label="إضافة"
                        compact
                        className="min-h-[26px] px-2 py-0.5 rounded-lg border border-amber-300/60 bg-amber-400/20 hover:bg-amber-400/30 text-amber-200 text-[10px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 touch-manipulation"
                        onSelect={(picked) => {
                          const first = picked[0];
                          if (!first?.phone) return;
                          handleQuickAssignPhone(selectedParty, first.phone);
                        }}
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {!readOnlyPhone && (
                  <>
                    <button
                      type="button"
                      data-amh-write="true"
                      onClick={() => openEditPartyEditor(selectedParty)}
                      className="w-9 h-9 rounded-xl amh-header-btn border flex items-center justify-center touch-manipulation"
                      title="تعديل بيانات الحساب"
                      aria-label="تعديل بيانات الحساب"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      data-amh-write="true"
                      onClick={() => onOpenEditOpening(selectedParty)}
                      className="w-9 h-9 rounded-xl amh-header-btn border flex items-center justify-center touch-manipulation"
                      title="الرصيد الافتتاحي"
                      aria-label="الرصيد الافتتاحي"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      data-amh-write="true"
                      onClick={() => onOpenScheduleModal(selectedParty)}
                      className="w-9 h-9 rounded-xl amh-header-btn border flex items-center justify-center touch-manipulation"
                      title="إعدادات التذكير"
                      aria-label="إعدادات التذكير"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => onOpenStatementModal(selectedParty)}
                  className="px-2.5 h-9 rounded-xl btn-gold text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap touch-manipulation"
                  title="تصدير أو مشاركة كشف الحساب PDF"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>PDF</span>
                </button>
              </div>
            </header>

            {/* Studio / Gallery Account Flipping Bar (Swipe Left/Right or Tap Arrows) */}
            {swipeableParties.length > 1 && currentSwipeIndex >= 0 && (
              <div className="shrink-0 bg-[#14161A] text-slate-200 px-2.5 sm:px-5 py-1.5 flex items-center justify-between gap-2 text-[10.5px] border-b border-slate-700/70 select-none">
                <button
                  type="button"
                  onClick={() => navigateAdjacentParty(-1)}
                  className="min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center gap-1 font-bold transition-colors whitespace-nowrap touch-manipulation"
                >
                  <ChevronRight className="w-3.5 h-3.5 text-[#ECCB5F]" />
                  <span>السابق</span>
                </button>
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono-num font-extrabold text-[#ECCB5F] px-2.5 py-1 rounded-lg bg-white/10 whitespace-nowrap">
                    {currentSwipeIndex + 1} / {swipeableParties.length}
                  </span>
                  <span className="truncate opacity-80 hidden sm:inline">
                    اسحب يميناً أو يساراً لتقليب الحسابات
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => navigateAdjacentParty(1)}
                  className="min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-white/20 inline-flex items-center gap-1 font-bold transition-colors whitespace-nowrap touch-manipulation"
                >
                  <span>التالي</span>
                  <ChevronLeft className="w-3.5 h-3.5 text-[#ECCB5F]" />
                </button>
              </div>
            )}

            {/* Top Action Bar (+له / +عليه + PDF + Communication) & Currency Summary Strip */}
            <div
              className="shrink-0 bg-white border-b border-slate-200 px-2.5 sm:px-5 py-1.5 space-y-1.5 transition-transform duration-150 shadow-xs"
              style={swipeDragX ? { transform: `translateX(${swipeDragX}px)` } : undefined}
            >
              <div className="max-w-5xl mx-auto space-y-2">
                {/* Row 1: + له (سند قبض) | + عليه (سند صرف) — Allowed on PC and guarded Mobile */}
                {canEditVouchers && (
                  <div className="grid grid-cols-2 gap-2" data-amh-write="true">
                    <button
                      type="button"
                      onClick={() => openQuickEntry('credit_receipt', selectedParty)}
                      className="min-h-[44px] px-3 py-2 bg-gradient-to-b from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white rounded-xl font-extrabold text-xs whitespace-nowrap inline-flex items-center justify-center gap-1.5 shadow-sm border border-emerald-400/30 touch-manipulation active:scale-[0.98] transition-all"
                    >
                      <ArrowDownLeft className="w-4 h-4 shrink-0" />
                      <span>+ له (سند قبض)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openQuickEntry('debit_charge', selectedParty)}
                      className="min-h-[44px] px-3 py-2 bg-gradient-to-b from-rose-500 to-red-600 hover:from-red-600 hover:to-red-700 text-white rounded-xl font-extrabold text-xs whitespace-nowrap inline-flex items-center justify-center gap-1.5 shadow-sm border border-rose-400/30 touch-manipulation active:scale-[0.98] transition-all"
                    >
                      <ArrowUpRight className="w-4 h-4 shrink-0" />
                      <span>
                        + عليه (<span className="hidden sm:inline">صرف / دين</span>
                        <span className="sm:hidden">سند صرف</span>)
                      </span>
                    </button>
                  </div>
                )}

                {/* Row 2: 3-Currency Balance Summary Cards (always immediately visible) */}
                <div className="grid grid-cols-3 gap-1.5">
                  {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => {
                    const s = selectedLedger.currencySummaries.find((x) => x.currency === cur);
                    const bal = s?.closingBalance || 0;
                    const active = ledgerCurrency === cur;
                    return (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => setLedgerCurrency(active ? 'ALL' : cur)}
                        className={`px-2.5 py-2 rounded-xl border text-right flex flex-col justify-between gap-1 transition-all touch-manipulation ${
                          active
                            ? 'bg-slate-900 text-[#F4D87B] border-[#D9B23B]/60 shadow-2xs'
                            : 'bg-slate-50 text-slate-800 border-slate-200/90 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1 text-[10px] font-bold whitespace-nowrap">
                          <span className="opacity-90">{CURRENCY_SHORT[cur]}</span>
                          <span
                            className={
                              active
                                ? 'text-[#F4D87B]/90'
                                : bal > 0.009
                                ? 'text-rose-600'
                                : bal < -0.009
                                ? 'text-emerald-600'
                                : 'text-slate-400'
                            }
                          >
                            {bal > 0.009 ? 'عليه' : bal < -0.009 ? 'له' : 'مسدد'}
                          </span>
                        </div>
                        <div
                          className={`font-mono-num tabular-nums text-[12px] sm:text-sm font-extrabold truncate leading-none ${
                            active
                              ? 'text-[#F4D87B]'
                              : bal > 0.009
                              ? 'text-red-600'
                              : bal < -0.009
                              ? 'text-emerald-600'
                              : 'text-slate-400'
                          }`}
                          dir="ltr"
                        >
                          {formatMoney(Math.abs(bal), cur)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Row 3: Progressive Disclosure Toggle Bar (frees +250px for the ledger table!) */}
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setStatementActionsOpen((v) => !v);
                      if (!statementActionsOpen) setStatementAutoOpen(false);
                    }}
                    className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center justify-between gap-1.5 transition-colors touch-manipulation ${
                      statementActionsOpen
                        ? 'bg-slate-900 text-[#F4D87B] border-[#D9B23B]/60'
                        : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5 truncate">
                      <Send className="w-3.5 h-3.5 shrink-0" />
                      <span>خيارات الإرسال وPDF</span>
                    </span>
                    {statementActionsOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 shrink-0 opacity-80" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
                    )}
                  </button>

                  {(() => {
                    const waOn = Boolean(
                      selectedParty.debtReminderEnabled && selectedParty.debtReminderFrequency
                    );
                    const smsOn = Boolean(
                      selectedParty.smsReminderEnabled && selectedParty.smsReminderFrequency
                    );
                    const anyOn = waOn || smsOn;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setStatementAutoOpen((v) => !v);
                          if (!statementAutoOpen) setStatementActionsOpen(false);
                        }}
                        className={`min-h-[38px] px-2.5 rounded-xl border text-[11px] font-bold inline-flex items-center justify-between gap-1.5 transition-colors touch-manipulation ${
                          statementAutoOpen
                            ? 'bg-slate-900 text-[#F4D87B] border-[#D9B23B]/60'
                            : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              anyOn ? 'bg-emerald-500' : 'bg-slate-400/70'
                            }`}
                          />
                          <span>التذكير التلقائي</span>
                        </span>
                        {statementAutoOpen ? (
                          <ChevronUp className="w-3.5 h-3.5 shrink-0 opacity-80" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
                        )}
                      </button>
                    );
                  })()}
                </div>

                {/* Collapsible Drawer A: PDF & Communication Actions */}
                {statementActionsOpen && (
                  <div className="space-y-1.5 pt-0.5 amh-disclosure-in">
                    {/* PDF Row */}
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={busyPdfPartyId === selectedParty.id}
                        onClick={() =>
                          onPrintPartyPdf
                            ? onPrintPartyPdf(selectedParty)
                            : onOpenStatementModal(selectedParty)
                        }
                        className="min-h-[40px] px-2 py-1.5 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white border border-slate-700 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                      >
                        <Printer className="w-3.5 h-3.5 shrink-0 text-[#ECCB5F]" />
                        <span>طباعة PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyPdfPartyId === selectedParty.id}
                        onClick={() =>
                          onDownloadPartyPdf
                            ? onDownloadPartyPdf(selectedParty)
                            : onOpenStatementModal(selectedParty)
                        }
                        className="min-h-[40px] px-2 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[#F4D87B] border border-[#D9B23B]/45 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                      >
                        <FileDown className="w-3.5 h-3.5 shrink-0" />
                        <span>تحميل PDF</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyPdfPartyId === selectedParty.id}
                        onClick={() =>
                          onSendPartyPdfWhatsApp
                            ? onSendPartyPdfWhatsApp(selectedParty)
                            : onOpenStatementModal(selectedParty)
                        }
                        className="min-h-[40px] px-2 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white border border-emerald-500/40 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                      >
                        {busyPdfPartyId === selectedParty.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          واتساب PDF<span className="hidden sm:inline"> تفصيلي</span>
                        </span>
                      </button>
                    </div>

                    {/* Comms Row: تذكير | واتساب | SMS | اتصال */}
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          const msg = buildCustomerReminderMsg(selectedParty);
                          void onDirectWhatsAppReminder(selectedParty, msg);
                        }}
                        className="flex-1 min-h-[38px] px-1.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                      >
                        {sendingSingleBgId === selectedParty.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        ) : (
                          <Send className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>تذكير</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenWhatsAppChat(selectedParty)}
                        className="flex-1 min-h-[38px] px-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-emerald-800 border border-slate-200 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                      >
                        <MessageCircle className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                        <span>واتساب</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const msg = buildCustomerReminderMsg(selectedParty);
                          const smsHref = buildCustomerSmsUrl(selectedParty, msg);
                          void requestSendConfirmation({
                            channel: 'sms',
                            channelLabel: 'رسالة نصية SMS',
                            title: `هل تريد إرسال رسالة SMS إلى ${selectedParty.name}؟`,
                            recipientLabel: selectedParty.name,
                            recipientPhone: selectedParty.phone || '',
                            previewText: msg,
                            isAutomatic: false,
                          }).then((approved) => {
                            if (!approved) return;
                            suppressBeforeUnloadTemporarily(3000);
                            void onMarkReminderDispatched(selectedParty);
                            window.location.href = smsHref;
                          });
                        }}
                        className="flex-1 min-h-[38px] px-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                      >
                        <MessageSquare className="w-3.5 h-3.5 shrink-0 text-[#D9B23B]" />
                        <span>SMS</span>
                      </button>
                      {isValidAutoTextPhone(selectedParty.phone, countryCode) ? (
                        <a
                          href={`tel:${selectedParty.phone}`}
                          onPointerDown={() => suppressBeforeUnloadTemporarily(3000)}
                          onClick={() => suppressBeforeUnloadTemporarily(3000)}
                          className="flex-1 min-h-[38px] px-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                        >
                          <PhoneCall className="w-3.5 h-3.5 shrink-0 text-[#D9B23B]" />
                          <span>اتصال</span>
                        </a>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onOpenStatementModal(selectedParty)}
                          className="flex-1 min-h-[38px] px-1.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 border border-slate-200 rounded-xl text-[11px] font-bold whitespace-nowrap inline-flex items-center justify-center gap-1 touch-manipulation"
                        >
                          <FileSpreadsheet className="w-3.5 h-3.5 shrink-0 text-[#D9B23B]" />
                          <span>كشف</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Collapsible Drawer B: Auto-Schedule Cards (WhatsApp + SMS + AutoText) */}
                {statementAutoOpen && (
                  <div className="space-y-1.5 pt-0.5 amh-disclosure-in">
                    {/* WhatsApp Auto-Schedule Card */}
                    <div className="bg-emerald-50/70 border border-emerald-200/80 rounded-xl p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-extrabold text-emerald-900 inline-flex items-center gap-1 whitespace-nowrap">
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>واتساب تلقائي</span>
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => onOpenAutoTextForParty(selectedParty)}
                            className="min-h-[28px] px-2.5 rounded-lg text-[10.5px] font-extrabold bg-[#D9B23B] text-[#111214] hover:bg-[#F4D87B] inline-flex items-center gap-1 whitespace-nowrap touch-manipulation"
                          >
                            <Zap className="w-3 h-3" />
                            <span>AutoText</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenStaffAlert(selectedParty)}
                            className="min-h-[28px] w-8 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 inline-flex items-center justify-center touch-manipulation"
                            title="تنبيه المدير"
                            aria-label="تنبيه المدير"
                          >
                            <BellRing className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {(
                          [
                            { id: 'daily', label: 'كل يوم' },
                            { id: 'every_2_days', label: 'كل يومين' },
                            { id: 'weekly', label: 'كل أسبوع' },
                            { id: 'none', label: 'إيقاف' },
                          ] as const
                        ).map((opt) => {
                          const curFreq: DebtReminderFrequency =
                            selectedParty.debtReminderEnabled && selectedParty.debtReminderFrequency
                              ? selectedParty.debtReminderFrequency
                              : 'none';
                          const active = curFreq === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                void onQuickFrequencyChange(selectedParty, opt.id);
                              }}
                              className={`min-h-[34px] px-1 rounded-lg text-[10.5px] font-bold border transition-colors whitespace-nowrap touch-manipulation ${
                                active
                                  ? opt.id === 'none'
                                    ? 'bg-slate-800 text-white border-slate-700'
                                    : 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
                                  : 'bg-white text-slate-700 border-emerald-200/80 hover:bg-emerald-100/70'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* SMS Auto-Schedule Card */}
                    {onQuickSmsFrequencyChange && (
                      <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-extrabold text-slate-800 inline-flex items-center gap-1 whitespace-nowrap">
                            <MessageSquare className="w-3.5 h-3.5 text-[#D9B23B] shrink-0" />
                            <span>SMS تلقائي (لهذا الحساب فقط)</span>
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isPhoneNow && onUpdateSmsScheduleTime && (
                              <input
                                type="time"
                                aria-label="وقت الإرسال التلقائي لرسائل SMS"
                                value={smsAutoScheduleTime}
                                onChange={(e) => onUpdateSmsScheduleTime(e.target.value || '18:30')}
                                className="min-h-[28px] px-1.5 text-[10.5px] font-mono-num font-bold bg-white text-slate-900 border border-slate-200 rounded-lg focus:outline-none"
                              />
                            )}
                            {onUpdateSmsScheduleSimSlot && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateSmsScheduleSimSlot(
                                    smsAutoScheduleSimSlot === 'default'
                                      ? 'sim1'
                                      : smsAutoScheduleSimSlot === 'sim1'
                                      ? 'sim2'
                                      : 'default'
                                  )
                                }
                                className="min-h-[28px] px-2 text-[10px] font-bold bg-white text-slate-800 border border-slate-200 rounded-lg whitespace-nowrap touch-manipulation"
                                title="تبديل شريحة SIM"
                              >
                                {smsAutoScheduleSimSlot === 'sim1'
                                  ? 'SIM 1'
                                  : smsAutoScheduleSimSlot === 'sim2'
                                  ? 'SIM 2'
                                  : 'SIM'}
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="grid grid-cols-4 gap-1">
                          {(
                            [
                              { id: 'daily', label: 'كل يوم' },
                              { id: 'every_2_days', label: 'كل يومين' },
                              { id: 'weekly', label: 'كل أسبوع' },
                              { id: 'none', label: 'إيقاف' },
                            ] as const
                          ).map((opt) => {
                            const curSmsFreq: DebtReminderFrequency =
                              selectedParty.smsReminderEnabled && selectedParty.smsReminderFrequency
                                ? selectedParty.smsReminderFrequency
                                : 'none';
                            const active = curSmsFreq === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => {
                                  void onQuickSmsFrequencyChange(
                                    selectedParty,
                                    opt.id,
                                    smsAutoScheduleSimSlot
                                  );
                                }}
                                className={`min-h-[34px] px-1 rounded-lg text-[10.5px] font-bold border transition-colors whitespace-nowrap touch-manipulation ${
                                  active
                                    ? opt.id === 'none'
                                      ? 'bg-slate-800 text-white border-slate-700'
                                      : 'bg-slate-900 text-[#F4D87B] border-[#D9B23B]/60 shadow-2xs'
                                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Per-Customer Call & WhatsApp Reminders + With/Without Amount Toggle */}
                    <CustomerCardReminderPanel
                      party={selectedParty}
                      globalIncludeAmount={autoSendIncludeAmount}
                      onUpdateParty={onUpdateParty}
                      onDirectWhatsAppReminder={(p, inc) =>
                        void onDirectWhatsAppReminder(p, buildCustomerReminderMsg(p, inc))
                      }
                      disabled={false}
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Exact Al-Muhasib Soft Running-Balance Ledger Table */}
            <div
              key={`ledger-body-${selectedParty.id}-${ledgerCurrency}`}
              className={`flex-1 overflow-y-auto px-2 sm:px-5 py-2 ${
                ledgerFlipDir === 'next'
                  ? 'amh-flip-next'
                  : ledgerFlipDir === 'prev'
                  ? 'amh-flip-prev'
                  : 'amh-tab-reveal'
              }`}
            >
              <div className="max-w-5xl mx-auto bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-sky-50 text-sky-950 border-b border-sky-200">
                        <th className="py-2 px-2 text-right font-bold whitespace-nowrap">التاريخ</th>
                        <th className="py-2 px-2 text-right font-bold">البيان</th>
                        <th className="py-2 px-2 text-center font-bold text-emerald-700 whitespace-nowrap">
                          له
                        </th>
                        <th className="py-2 px-2 text-center font-bold text-red-700 whitespace-nowrap">
                          عليه
                        </th>
                        <th className="py-2 px-2 text-left font-bold whitespace-nowrap">الرصيد</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedLedger.rows.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-12 px-4 text-center">
                            <div className="flex flex-col items-center justify-center gap-2 text-slate-500">
                              <div className="w-11 h-11 rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center">
                                <History className="w-5 h-5 text-slate-400" />
                              </div>
                              <div className="text-xs font-bold text-slate-700">
                                لا توجد حركات مسجلة لهذا الحساب في العملة المحددة
                              </div>
                              <div className="text-[11px] text-slate-400">
                                اضغط (+ له) أو (+ عليه) بالأعلى لإضافة أول سند لهذا الحساب
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : (
                        selectedLedger.rows.map((row, idx) => (
                          <tr
                            key={`${row.docNo}_${idx}`}
                            className={idx % 2 === 1 ? 'bg-slate-50/50' : 'bg-white'}
                          >
                            <td className="py-2 px-2 font-mono-num text-[11px] text-slate-500 whitespace-nowrap align-top">
                              {row.date}
                            </td>
                            <td className="py-2 px-2 align-top">
                              <div className="font-semibold text-slate-900 leading-snug">
                                {row.description}
                              </div>
                              <div className="text-[10px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-1.5">
                                <span>{row.docTypeLabel}</span>
                                {row.docNo && <span className="font-mono-num">#{row.docNo}</span>}
                                <span className="px-1 rounded bg-slate-100 text-slate-600 font-bold">
                                  {CURRENCY_SHORT[row.currency]}
                                </span>
                                {getPhoneOperationLabel(row.linkedVoucher || row.linkedInvoice) && (
                                  <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[9.5px] font-bold">
                                    {getPhoneOperationLabel(row.linkedVoucher || row.linkedInvoice)}
                                  </span>
                                )}
                                {canEditVouchers &&
                                  onUpdateVoucher &&
                                  row.linkedVoucher &&
                                  row.linkedVoucher.status !== 'reversed' &&
                                  row.linkedVoucher.sourceModule !== 'invoice' && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openEditQuickVoucher(row.linkedVoucher!, selectedParty);
                                      }}
                                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 text-[9.5px] font-extrabold touch-manipulation"
                                      title="تعديل هذا السند"
                                    >
                                      <Pencil className="w-2.5 h-2.5" />
                                      <span>تعديل</span>
                                    </button>
                                  )}
                              </div>
                            </td>
                            <td
                              className="py-2 px-2 text-center font-mono-num tabular-nums font-bold text-emerald-700 whitespace-nowrap align-top"
                              dir="ltr"
                            >
                              {row.credit > 0.009 ? formatMoney(row.credit, row.currency) : '—'}
                            </td>
                            <td
                              className="py-2 px-2 text-center font-mono-num tabular-nums font-bold text-red-600 whitespace-nowrap align-top"
                              dir="ltr"
                            >
                              {row.debit > 0.009 ? formatMoney(row.debit, row.currency) : '—'}
                            </td>
                            <td
                              className={`py-2 px-2 text-left font-mono-num tabular-nums font-extrabold whitespace-nowrap align-top ${
                                row.runningBalance > 0.009
                                  ? 'text-red-700'
                                  : row.runningBalance < -0.009
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                              }`}
                              dir="ltr"
                            >
                              {formatMoney(Math.abs(row.runningBalance), row.currency)}
                              <span className="text-[9px] font-sans font-bold mr-1">
                                {row.runningBalance > 0.009
                                  ? 'عليه'
                                  : row.runningBalance < -0.009
                                  ? 'له'
                                  : ''}
                              </span>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* FULL-SCREEN EXPENSE LEDGER SHEET (مثل كشف مصروف البيت)            */}
      {/* ================================================================= */}
      {selectedExpenseItem &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-x-0 top-0 bottom-[calc(66px+env(safe-area-inset-bottom))] lg:inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden amh-sheet-push"
            dir="rtl"
          >
            <header className="shrink-0 amh-voucher-topbar px-3 sm:px-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2 shadow-sm">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedExpenseCode(null)}
                  className="w-8 h-8 rounded-xl amh-header-btn border active:scale-95 transition-transform flex items-center justify-center shrink-0"
                >
                  <ArrowRight className="w-4 h-4 text-[#ECCB5F]" />
                </button>
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-extrabold text-[#ECCB5F] truncate">
                    {selectedExpenseItem.name}
                  </h2>
                  <div className="text-[10px] text-slate-300 font-mono-num">
                    حساب مصروف رقم {selectedExpenseItem.code}
                  </div>
                </div>
              </div>
              {!readOnlyPhone && selectedExpenseItem.account && onUpdateAccount && (
                <button
                  type="button"
                  data-amh-write="true"
                  onClick={() => openEditExpenseEditor(selectedExpenseItem.account!)}
                  className="px-2.5 h-8 rounded-lg amh-header-btn border text-xs font-bold inline-flex items-center gap-1"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>تعديل</span>
                </button>
              )}
            </header>

            <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2 space-y-2">
              {!readOnlyPhone && (
                <button
                  type="button"
                  data-amh-write="true"
                  onClick={() => openExpenseModal(selectedExpenseItem.id)}
                  className="w-full max-w-4xl mx-auto min-h-[40px] px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl font-extrabold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-2xs"
                >
                  <Plus className="w-4 h-4" />
                  <span>تسجيل صرف جديد تحت «{selectedExpenseItem.name}»</span>
                </button>
              )}
              <div className="grid grid-cols-3 gap-1.5">
                {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => (
                  <div
                    key={cur}
                    className="p-1.5 rounded-xl bg-rose-50/50 border border-rose-200 text-center"
                  >
                    <div className="text-[10px] font-bold text-slate-500">{CURRENCY_SHORT[cur]}</div>
                    <div
                      className="font-mono-num text-xs sm:text-sm font-extrabold text-rose-700 mt-0.5 truncate"
                      dir="ltr"
                    >
                      {formatMoney(selectedExpenseItem.totals[cur], cur)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-2.5">
              <div className="max-w-4xl mx-auto bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-xs">
                {selectedExpenseRows.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    لا توجد عمليات صرف مسجلة تحت «{selectedExpenseItem.name}» بعد.
                  </div>
                ) : (
                  selectedExpenseRows.map((row) => (
                    <div key={row.id} className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-bold text-xs sm:text-sm text-slate-900">
                          {row.description}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                          <span className="font-mono-num">{row.date}</span>
                          <span>·</span>
                          <span>{row.cashboxLabel}</span>
                          <span>·</span>
                          <span className="font-mono-num">#{row.voucherNo}</span>
                        </div>
                      </div>
                      <div
                        className="font-mono-num text-sm font-extrabold text-rose-700 shrink-0"
                        dir="ltr"
                      >
                        {formatMoney(row.amount, row.currency)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* FULL-SCREEN CASHBOX LEDGER SHEET (كشف حركة الصندوق)               */}
      {/* ================================================================= */}
      {selectedCashboxInfo &&
        selectedCashboxStatement &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-x-0 top-0 bottom-[calc(66px+env(safe-area-inset-bottom))] lg:inset-0 z-50 bg-slate-50 flex flex-col overflow-hidden amh-sheet-push"
            dir="rtl"
          >
            <header className="shrink-0 amh-voucher-topbar px-3 sm:px-5 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setSelectedCashboxKey(null)}
                  className="w-8 h-8 rounded-xl amh-header-btn border active:scale-95 transition-transform flex items-center justify-center shrink-0"
                >
                  <ArrowRight className="w-4 h-4 text-[#ECCB5F]" />
                </button>
                <div className="min-w-0">
                  <h2 className="font-display text-sm sm:text-base font-extrabold text-[#ECCB5F] truncate">
                    {selectedCashboxInfo.name}
                  </h2>
                  <div className="text-[10px] text-slate-300 font-mono-num" dir="ltr">
                    كود {selectedCashboxInfo.code} · الرصيد مطابق للكشف
                  </div>
                </div>
              </div>
            </header>

            {/* 3-Currency Summary Strip (Click to Filter) */}
            <div className="shrink-0 bg-white border-b border-slate-200 px-3 sm:px-5 py-2">
              <div className="max-w-4xl mx-auto flex flex-wrap items-center gap-1.5">
                {selectedCashboxInfo.key !== 'main' && (
                  <button
                    type="button"
                    onClick={() => setCashboxLedgerCurrency('ALL')}
                    className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all whitespace-nowrap ${
                      cashboxLedgerCurrency === 'ALL'
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    كل العملات
                  </button>
                )}
                {selectedCashboxInfo.summaries.map((s) => {
                  const active = cashboxLedgerCurrency === s.currency;
                  return (
                    <button
                      key={s.currency}
                      type="button"
                      onClick={() => setCashboxLedgerCurrency(s.currency)}
                      className={`flex-1 min-w-[95px] px-2.5 py-1.5 rounded-xl border text-right transition-all ${
                        active
                          ? 'bg-slate-900 text-[#F4D87B] border-[#D9B23B]/60 shadow-2xs'
                          : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <div className="text-[10px] font-bold text-slate-500">
                        {CURRENCY_NAMES[s.currency]}
                      </div>
                      <div
                        className={`font-mono-num text-xs sm:text-sm font-extrabold truncate ${
                          s.closingBalance > 0.009
                            ? 'text-emerald-700'
                            : s.closingBalance < -0.009
                            ? 'text-red-600'
                            : 'text-slate-500'
                        }`}
                        dir="ltr"
                      >
                        {formatMoney(s.closingBalance, s.currency)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-2.5">
              <div className="max-w-4xl mx-auto space-y-2">
                {/* Opening Balances Banner */}
                {selectedCashboxStatement.currencySummaries
                  .filter(
                    (s) =>
                      (cashboxLedgerCurrency === 'ALL' || s.currency === cashboxLedgerCurrency) &&
                      Math.abs(s.openingBalance) > 0.009
                  )
                  .map((s) => (
                    <div
                      key={`open-${s.currency}`}
                      className="bg-amber-50/80 border border-amber-200 rounded-xl px-3.5 py-2 flex items-center justify-between text-xs"
                    >
                      <span className="font-bold text-amber-900">
                        رصيد افتتاحي ({CURRENCY_NAMES[s.currency]})
                      </span>
                      <span className="font-mono-num font-extrabold text-amber-950" dir="ltr">
                        {formatMoney(s.openingBalance, s.currency)}
                      </span>
                    </div>
                  ))}

                <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden divide-y divide-slate-100 shadow-xs">
                  {selectedCashboxStatement.rows.length === 0 ? (
                    <div className="py-12 text-center text-xs text-slate-500">
                      لا توجد حركات مسجلة في هذا الصندوق لهذه العملة بعد.
                    </div>
                  ) : (
                    selectedCashboxStatement.rows
                      .slice()
                      .reverse()
                      .map((r) => (
                        <div
                          key={r.id}
                          className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-xs sm:text-sm text-slate-900 truncate">
                              {r.description}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                              {r.date} · #{r.docNo}
                            </div>
                          </div>
                          <div className="text-left shrink-0">
                            <div
                              className={`font-mono-num text-xs sm:text-sm font-extrabold ${
                                r.debit > 0 ? 'text-emerald-700' : 'text-red-600'
                              }`}
                              dir="ltr"
                            >
                              {r.debit > 0
                                ? `+ ${formatMoney(r.debit, r.currency)}`
                                : `- ${formatMoney(r.credit, r.currency)}`}
                            </div>
                            <div className="text-[10px] font-mono-num text-slate-400" dir="ltr">
                              الرصيد: {formatMoney(r.runningBalance, r.currency)}
                            </div>
                          </div>
                        </div>
                      ))
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* ================================================================= */}
      {/* ADD / EDIT ACCOUNT MODAL (تحت بند عملاء أو موردين أو مصاريف)      */}
      {/* ================================================================= */}
      {accEditorOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setAccEditorOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto amh-backdrop-fade"
          dir="rtl"
        >
          <form
            onSubmit={handleSubmitAccountEditor}
            className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl w-full sm:max-w-md max-h-[92dvh] overflow-y-auto shadow-2xl amh-sheet-up pb-[env(safe-area-inset-bottom)]"
          >
            <div
              onTouchStart={(e) => {
                sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
              }}
              onTouchEnd={(e) => {
                const startY = sheetTouchStartYRef.current;
                const endY = e.changedTouches[0]?.clientY ?? null;
                sheetTouchStartYRef.current = null;
                if (startY !== null && endY !== null && endY - startY > 65) {
                  setAccEditorOpen(false);
                }
              }}
              className="px-4 pt-2.5 pb-3 border-b border-slate-200 select-none"
            >
              <div className="w-10 h-1 rounded-full bg-slate-400/50 mx-auto mb-2.5 sm:hidden" />
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900">
                  {accEditorMode === 'edit'
                    ? 'تعديل بيانات الحساب'
                    : 'إضافة حساب جديد (عملاء · موردين · مصاريف)'}
                </h3>
                <button
                  type="button"
                  onClick={() => setAccEditorOpen(false)}
                  className="w-9 h-9 rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center touch-manipulation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              {/* Section Picker: عملاء | موردين | مصاريف */}
              {(!accEditExpenseAcc || accEditorMode === 'create') && (
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700">تحت أي بند يندرج الحساب؟ *</label>
                  <div className="grid grid-cols-3 gap-1.5 bg-slate-100 p-1 rounded-xl">
                    {(
                      [
                        { id: 'customer', label: 'عملاء' },
                        { id: 'supplier', label: 'موردين' },
                        { id: 'expense', label: 'مصاريف' },
                      ] as const
                    )
                      .filter((s) => !(accEditParty && s.id === 'expense'))
                      .map((sec) => {
                        const active = accEditorSection === sec.id;
                        return (
                          <button
                            key={sec.id}
                            type="button"
                            onClick={() => setAccEditorSection(sec.id)}
                            className={`min-h-[40px] rounded-lg text-xs font-extrabold transition-all ${
                              active
                                ? sec.id === 'expense'
                                  ? 'bg-rose-600 text-white shadow-xs'
                                  : sec.id === 'supplier'
                                  ? 'bg-[#D9B23B] text-[#111214] shadow-xs'
                                  : 'bg-slate-900 text-[#F4D87B] shadow-xs'
                                : 'text-slate-700 hover:bg-white/70'
                            }`}
                          >
                            {sec.label}
                          </button>
                        );
                      })}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">اسم الحساب *</label>
                <ImeSafeInput
                  type="text"
                  dir="rtl"
                  required
                  autoFocus
                  value={accFormName}
                  onChange={(e) => setAccFormName(e.target.value)}
                  placeholder={
                    accEditorSection === 'expense'
                      ? 'مثال: مصروف البيت، وقود، إيجار...'
                      : accEditorSection === 'supplier'
                      ? 'مثال: شركة التوريدات التجارية...'
                      : 'مثال: محمد أحمد...'
                  }
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl text-sm"
                />
              </div>

              {accEditorSection !== 'expense' && (
                <>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">رقم الهاتف</label>
                      <div className="flex items-stretch gap-1.5">
                        <input
                          type="tel"
                          dir="ltr"
                          value={accFormPhone}
                          onChange={(e) => setAccFormPhone(e.target.value)}
                          placeholder="+96777..."
                          className="min-w-0 flex-1 min-h-[42px] px-3 py-2 font-mono-num border border-slate-300 rounded-xl"
                        />
                        <ContactPickerButton
                          countryCode={countryCode}
                          parties={parties}
                          label="إضافة"
                          compact
                          className="min-h-[42px] px-2.5 rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors touch-manipulation"
                          onSelect={(picked) => {
                            const first = picked[0];
                            if (!first?.phone) return;
                            const cleaned = cleanPhoneForSave(first.phone, countryCode) || first.phone;
                            setAccFormPhone(cleaned);
                            if (!accFormName.trim() && first.name) {
                              setAccFormName(first.name.trim());
                            }
                          }}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">التصنيف الفرعي</label>
                      <ImeSafeInput
                        type="text"
                        dir="rtl"
                        value={accFormCategory}
                        onChange={(e) => setAccFormCategory(e.target.value)}
                        placeholder="عام"
                        className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl"
                      />
                    </div>
                  </div>

                  {accEditorMode === 'create' && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                      <div className="font-bold text-slate-700">رصيد افتتاحي (اختياري)</div>
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.01"
                          min={0}
                          placeholder="0.00"
                          dir="ltr"
                          value={accFormOpeningAmt}
                          onChange={(e) => setAccFormOpeningAmt(e.target.value)}
                          className="min-h-[40px] px-2.5 font-mono-num font-bold bg-white border border-slate-300 rounded-lg"
                        />
                        <select
                          value={accFormOpeningCur}
                          onChange={(e) => setAccFormOpeningCur(e.target.value as CurrencyCode)}
                          className="min-h-[40px] px-2 bg-white border border-slate-300 rounded-lg font-bold"
                        >
                          {ALL_CURRENCIES.map((c) => (
                            <option key={c} value={c}>
                              {CURRENCY_SHORT[c]}
                            </option>
                          ))}
                        </select>
                        <select
                          value={accFormOpeningDir}
                          onChange={(e) =>
                            setAccFormOpeningDir(e.target.value as 'debit' | 'credit')
                          }
                          className="min-h-[40px] px-2 bg-white border border-slate-300 rounded-lg font-bold"
                        >
                          <option value="debit">عليه (مدين)</option>
                          <option value="credit">له (دائن)</option>
                        </select>
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block font-bold text-slate-700 mb-1">ملاحظات</label>
                    <ImeSafeInput
                      type="text"
                      dir="rtl"
                      value={accFormNotes}
                      onChange={(e) => setAccFormNotes(e.target.value)}
                      placeholder="اختياري..."
                      className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl"
                    />
                  </div>
                </>
              )}

              {accFormError && (
                <div className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
                  {accFormError}
                </div>
              )}

              <button
                type="submit"
                disabled={accFormSaving || !accFormName.trim()}
                className="w-full min-h-[48px] btn-gold font-extrabold text-sm rounded-xl shadow-sm disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {accFormSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {accFormSaving
                    ? 'جارٍ الحفظ في السحابة...'
                    : accEditorMode === 'edit'
                    ? 'حفظ التعديلات'
                    : 'حفظ الحساب'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* QUICK EXPENSE MODAL (مصروف البيت وجميع بنود المصاريف)             */}
      {/* ================================================================= */}
      {expenseModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setExpenseModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto amh-backdrop-fade"
          dir="rtl"
        >
          <form
            onSubmit={handleSubmitQuickExpense}
            className="bg-white border border-slate-200 rounded-t-3xl sm:rounded-2xl w-full sm:max-w-md max-h-[92dvh] overflow-y-auto shadow-2xl amh-sheet-up pb-[env(safe-area-inset-bottom)]"
          >
            <div
              onTouchStart={(e) => {
                sheetTouchStartYRef.current = e.touches[0]?.clientY ?? null;
              }}
              onTouchEnd={(e) => {
                const startY = sheetTouchStartYRef.current;
                const endY = e.changedTouches[0]?.clientY ?? null;
                sheetTouchStartYRef.current = null;
                if (startY !== null && endY !== null && endY - startY > 65) {
                  setExpenseModalOpen(false);
                }
              }}
              className="px-4 pt-2.5 pb-3 border-b border-slate-200 select-none"
            >
              <div className="w-10 h-1 rounded-full bg-slate-400/50 mx-auto mb-2.5 sm:hidden" />
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm sm:text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-rose-600" />
                  <span>تسجيل مصروف سريع</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setExpenseModalOpen(false)}
                  className="w-9 h-9 rounded-xl text-slate-500 hover:bg-slate-100 flex items-center justify-center touch-manipulation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">بند المصروف *</label>
                <select
                  value={expenseCatId}
                  onChange={(e) => setExpenseCatId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-xl bg-white font-bold text-sm"
                >
                  {expenseItems.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  المبلغ ({CURRENCY_NAMES[expenseCurrency]}) *
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min={0.01}
                  required
                  autoFocus
                  placeholder="0.00"
                  value={expenseAmount}
                  onChange={(e) => setExpenseAmount(e.target.value)}
                  dir="ltr"
                  className="w-full min-h-[52px] px-4 py-2 text-center font-mono-num text-2xl font-extrabold border-2 border-rose-300 focus:border-rose-600 text-rose-700 bg-rose-50/30 rounded-xl focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">العملة</label>
                  <select
                    value={expenseCurrency}
                    onChange={(e) => setExpenseCurrency(e.target.value as CurrencyCode)}
                    className="w-full min-h-[42px] px-2 border border-slate-300 rounded-xl bg-white font-bold"
                  >
                    {ALL_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {CURRENCY_SHORT[c]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">الصندوق</label>
                  <select
                    value={expenseCashbox}
                    onChange={(e) => setExpenseCashbox(e.target.value as CashboxType)}
                    className="w-full min-h-[42px] px-2 border border-slate-300 rounded-xl bg-white font-bold"
                  >
                    {Object.entries(CASHBOX_LABELS).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">التاريخ</label>
                  <div className="flex items-stretch min-h-[42px] border border-slate-300 rounded-xl bg-white overflow-hidden">
                    <input
                      type="date"
                      value={expenseDate}
                      onChange={(e) => setExpenseDate(e.target.value)}
                      className="flex-1 min-w-0 px-2 font-mono-num border-0 bg-transparent"
                    />
                    <div className="flex flex-col border-r border-slate-200 bg-slate-50 w-7 shrink-0">
                      <button
                        type="button"
                        onClick={() => setExpenseDate(addDaysISO(expenseDate || today, 1))}
                        title="تقديم التاريخ يوماً (+1)"
                        aria-label="تقديم تاريخ المصروف يوماً"
                        className="flex-1 flex items-center justify-center text-slate-700 active:bg-slate-200 border-b border-slate-200"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setExpenseDate(addDaysISO(expenseDate || today, -1))}
                        title="ترجيع التاريخ يوماً (-1)"
                        aria-label="ترجيع تاريخ المصروف يوماً"
                        className="flex-1 flex items-center justify-center text-slate-600 active:bg-slate-200"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">البيان / التفاصيل</label>
                <ImeSafeInput
                  type="text"
                  dir="rtl"
                  value={expenseNote}
                  onChange={(e) => setExpenseNote(e.target.value)}
                  placeholder="مثال: مقاضي البيت اليومية..."
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <button
                type="submit"
                disabled={expenseSaving || !(Number(expenseAmount) > 0)}
                className="w-full min-h-[48px] bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm rounded-xl shadow-sm disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                {expenseSaving && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{expenseSaving ? 'جارٍ الحفظ سحابياً...' : 'حفظ المصروف'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================================================================= */}
      {/* QUICK AL-MUHASIB SOFT VOUCHER ENTRY MODAL (+ له / + عليه)          */}
      {/* ================================================================= */}
      {entryOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/65 flex items-stretch sm:items-center justify-center p-0 sm:p-4 overflow-y-auto amh-backdrop-fade"
          dir="rtl"
        >
          <form
            onSubmit={handleSubmitQuickEntry}
            className="ms-voucher-sheet w-full sm:max-w-lg h-dvh sm:h-auto sm:min-h-[680px] sm:max-h-[92dvh] sm:rounded-2xl overflow-y-auto sm:overflow-hidden shadow-2xl flex flex-col relative amh-sheet-up pb-[env(safe-area-inset-bottom)]"
          >
            {/* 1. ROYAL-BLUE GRADIENT TOP BAR */}
            <div
              dir="ltr"
              className="ms-voucher-topbar h-14 px-2 sm:px-3.5 flex items-center justify-between gap-2 shrink-0 select-none relative z-30"
            >
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => {
                    setMsEntryPicker('none');
                    setEntryOpen(false);
                  }}
                  title="رجوع"
                  className="w-11 h-11 rounded-full hover:bg-white/15 flex items-center justify-center shrink-0"
                >
                  <ArrowLeft className="w-6 h-6 text-white" />
                </button>
                <span className="font-display text-lg font-extrabold text-white truncate">
                  {editingVoucher
                    ? `تعديل سند #${editingVoucher.voucherNo}`
                    : entryDirection === 'credit_receipt'
                    ? 'سند قبض'
                    : 'سند صرف'}
                </span>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    if (entryPartyObj) {
                      showToast(`سيتم تجهيز سند ${entryDirection === 'credit_receipt' ? 'القبض' : 'الصرف'} لـ ${entryPartyObj.name} فور الحفظ`);
                    } else {
                      setMsEntryBoxOpen(true);
                    }
                  }}
                  title="معاينة PDF بعد الحفظ"
                  className="w-9 h-9 rounded-full bg-gradient-to-b from-[#EF4444] via-[#DC2626] to-[#991B1B] border-2 border-white/85 shadow-md flex items-center justify-center"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="w-4 h-4 text-white"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2.2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M12 4c-1.1 3.8-2.9 7.8-6.4 11.4" />
                    <path d="M12 4c1.3 4.2 3.4 7.7 6.8 10.6" />
                    <path d="M5.5 15.2c4.2-1.8 9.2-2.2 13.3-0.7" />
                  </svg>
                </button>

                <button
                  type="submit"
                  disabled={entrySaving || !entryPartyObj || !(Number(entryAmount) > 0)}
                  title="حفظ السند"
                  className="w-11 h-11 rounded-full hover:bg-white/15 disabled:opacity-45 flex items-center justify-center"
                >
                  {entrySaving ? (
                    <Loader2 className="w-5 h-5 text-white animate-spin" />
                  ) : (
                    <Save className="w-6 h-6 text-white" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setMsEntryPicker((prev) => (prev === 'menu' ? 'none' : 'menu'))
                  }
                  title="خيارات إضافية"
                  className="w-10 h-11 rounded-full hover:bg-white/15 flex items-center justify-center"
                >
                  <MoreVertical className="w-6 h-6 text-white" />
                </button>
              </div>

              {msEntryPicker === 'menu' && (
                <div
                  dir="rtl"
                  className="ms-voucher-popover absolute top-14 right-2 w-64 rounded-xl p-3 z-50 space-y-2.5 text-xs"
                >
                  <div className="flex items-center justify-between pb-1.5 border-b border-slate-200">
                    <span className="font-extrabold text-slate-900">خيارات السند</span>
                    <button
                      type="button"
                      onClick={() => setMsEntryPicker('none')}
                      className="p-1"
                    >
                      <X className="w-4 h-4 text-slate-700" />
                    </button>
                  </div>
                  {canRunInvoicesVouchersAutoSendOnThisDevice() ? (
                    <label className="flex items-center gap-2 cursor-pointer font-bold text-slate-800">
                      <input
                        type="checkbox"
                        checked={entryAutoWa}
                        onChange={(e) => setEntryAutoWa(e.target.checked)}
                        className="w-4 h-4 accent-emerald-600"
                      />
                      <span>إرسال السند عبر واتساب تلقائياً</span>
                    </label>
                  ) : (
                    <div className="text-[11px] font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                      الإرسال التلقائي عبر واتساب يعمل من الكمبيوتر فقط.
                    </div>
                  )}
                </div>
              )}
            </div>

            {msEntryPicker !== 'none' && (
              <div
                onClick={() => setMsEntryPicker('none')}
                className="fixed inset-0 z-20"
              />
            )}

            {/* MANDATORY MOBILE DANGER BANNER (v2.46.0) */}
            {allowMobileVoucherEdit && (
              <div
                role="alert"
                className="mx-2 mt-2 rounded-xl border-2 border-red-500 bg-gradient-to-l from-red-50 via-amber-50 to-red-50 px-3.5 py-2.5 text-red-950 shadow-sm flex items-start gap-2.5"
              >
                <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div className="text-[11.5px] leading-relaxed font-bold">
                  {MOBILE_VOUCHER_DANGER_MESSAGE}
                </div>
              </div>
            )}

            {/* 2. ORDERED VOUCHER ENTRY CARD: 1. التاريخ -> 2. الاسم -> 3. إضافة قيد -> 4. العملة -> 5. الملاحظة -> 6. إضافة وترحيل */}
            <div className="ms-voucher-card mx-2 mt-2 rounded-xl px-3.5 pt-2.5 pb-3.5 space-y-3 relative z-25">
              {/* STEP 1: التاريخ + نوع السند (قبض/صرف) + الصندوق */}
              <div className="space-y-2 pb-2.5 border-b border-slate-200">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-[#0E6BB3]">1. تاريخ السند</span>
                  <span className="font-mono-num text-xs font-extrabold text-slate-500">
                    {editingVoucher ? `تعديل #${editingVoucher.voucherNo}` : `سند رقم #${vouchers.length + 1}`}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  {/* Date picker + ▲/▼ day arrows */}
                  <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1">
                    <label className="relative inline-flex items-center gap-1.5 cursor-pointer py-0.5">
                      <Pin className="w-4 h-4 text-[#0E6BB3] -rotate-45 fill-[#0E6BB3]" />
                      <span className="font-mono-num text-base font-extrabold text-slate-950" dir="ltr">
                        {entryDate.split('-').length === 3
                          ? `${entryDate.split('-')[2]}-${entryDate.split('-')[1]}-${entryDate.split('-')[0]}`
                          : entryDate}
                      </span>
                      <input
                        type="date"
                        value={entryDate}
                        onChange={(e) => {
                          setEntryDate(e.target.value);
                          setEntryCashboxManual(false);
                        }}
                        className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                      />
                    </label>
                    <div className="inline-flex flex-col border border-slate-300 rounded-lg overflow-hidden bg-white shadow-2xs">
                      <button
                        type="button"
                        onClick={() => {
                          setEntryDate(addDaysISO(entryDate || today, 1));
                          setEntryCashboxManual(false);
                        }}
                        title="تقديم التاريخ يوماً (+1)"
                        aria-label="تقديم تاريخ السند يوماً"
                        className="w-6 h-4 flex items-center justify-center text-[#0E6BB3] hover:bg-sky-100 active:bg-sky-200 border-b border-slate-300"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEntryDate(addDaysISO(entryDate || today, -1));
                          setEntryCashboxManual(false);
                        }}
                        title="ترجيع التاريخ يوماً (-1)"
                        aria-label="ترجيع تاريخ السند يوماً"
                        className="w-6 h-4 flex items-center justify-center text-slate-600 hover:bg-sky-100 active:bg-sky-200"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Toggle [قبض/صرف] + Cashbox */}
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={entryDirection === 'debit_charge'}
                        onClick={() =>
                          setEntryDirection((prev) =>
                            prev === 'credit_receipt' ? 'debit_charge' : 'credit_receipt'
                          )
                        }
                        className={`relative w-11 h-6 rounded-full transition-colors flex items-center px-0.5 ${
                          entryDirection === 'debit_charge' ? 'bg-rose-600' : 'bg-emerald-600'
                        }`}
                      >
                        <span
                          className={`w-5 h-5 rounded-full bg-white shadow-md transform transition-transform ${
                            entryDirection === 'debit_charge' ? '-translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setEntryDirection((prev) =>
                            prev === 'credit_receipt' ? 'debit_charge' : 'credit_receipt'
                          )
                        }
                        className={`text-sm font-extrabold ${
                          entryDirection === 'debit_charge' ? 'text-rose-700' : 'text-emerald-700'
                        }`}
                      >
                        {entryDirection === 'credit_receipt' ? 'قبض' : 'صرف'}
                      </button>
                    </div>

                    {/* Underlined Cashbox */}
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setMsEntryPicker((prev) => (prev === 'cashbox' ? 'none' : 'cashbox'))
                        }
                        className="min-h-[34px] px-2 text-sm font-extrabold text-slate-950 underline decoration-2 underline-offset-4 max-w-[130px] truncate"
                      >
                        {entryCashbox === 'main' ? 'الصندوق' : CASHBOX_LABELS[entryCashbox]}
                      </button>
                      {msEntryPicker === 'cashbox' && (
                        <div className="ms-voucher-popover absolute top-9 left-0 w-64 rounded-xl p-2 z-50 space-y-1.5 max-h-72 overflow-y-auto">
                          {(Object.entries(CASHBOX_LABELS) as [CashboxType, string][]).map(
                            ([k, label]) => (
                              <button
                                key={k}
                                type="button"
                                onClick={() => {
                                  setEntryCashbox(k);
                                  if (k === 'main') {
                                    setEntryCashboxCurrency('YER');
                                    setEntryCashboxManual(false);
                                    setMsEntryPicker('none');
                                  }
                                }}
                                className={`w-full px-2.5 py-2 rounded-lg text-right text-xs font-bold ${
                                  entryCashbox === k
                                    ? 'bg-[#0E6BB3] text-white'
                                    : 'text-slate-900 ms-voucher-hover'
                                }`}
                              >
                                {label}
                              </button>
                            )
                          )}
                          {entryCashbox !== 'main' && (
                            <div className="border-t border-slate-200 pt-2">
                              <div className="text-[11px] font-bold text-slate-600 mb-1">
                                عملة المحفظة:
                              </div>
                              <div className="grid grid-cols-3 gap-1">
                                {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => (
                                  <button
                                    key={cur}
                                    type="button"
                                    onClick={() => {
                                      setEntryCashboxCurrency(cur);
                                      setEntryCashboxManual(false);
                                      setMsEntryPicker('none');
                                    }}
                                    className={`py-1.5 rounded-lg text-xs font-bold border ${
                                      entryCashboxCurrency === cur
                                        ? 'bg-[#0E6BB3] text-white border-[#0E6BB3]'
                                        : 'bg-slate-50 text-slate-800 border-slate-200'
                                    }`}
                                  >
                                    {cur === 'YER' ? 'محلي' : cur === 'SAR' ? 'سعودي' : 'دولار'}
                                  </button>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* STEP 2: الاسم (الحساب / العميل / المورد) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-extrabold text-[#0E6BB3]">2. الاسم (الحساب / العميل)</span>
                  {entryPartyObj && (
                    <button
                      type="button"
                      onClick={() => {
                        setEntryPartyId('');
                        setEntryPartySearch('');
                        setMsEntryBoxOpen(true);
                      }}
                      className="text-[11px] font-bold text-[#0E6BB3] underline"
                    >
                      تغيير الاسم
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <ImeSafeInput
                      type="text"
                      dir="rtl"
                      value={entryPartyObj ? entryPartyObj.name : entryPartySearch}
                      onFocus={() => setMsEntryBoxOpen(true)}
                      onChange={(e) => {
                        if (entryPartyObj) setEntryPartyId('');
                        setEntryPartySearch(e.target.value);
                        setMsEntryBoxOpen(true);
                      }}
                      placeholder="ابحث أو اختر الاسم..."
                      className="ms-voucher-entry-input w-full py-2 px-3 text-right text-base font-bold text-slate-950 rounded-xl border border-slate-300"
                    />
                  </div>
                  {!readOnlyPhone && onCreateParty && (
                    <button
                      type="button"
                      onClick={() =>
                        openCreateAccountEditor(
                          entryDirection === 'debit_charge' ? 'customer' : 'customer',
                          entryPartyObj ? '' : entryPartySearch,
                          true
                        )
                      }
                      title="إضافة عميل جديد سريع"
                      className="h-[42px] px-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-[#0E6BB3]/40 text-[#0E6BB3] font-extrabold text-xs inline-flex items-center justify-center gap-1 shrink-0 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span className="hidden xs:inline">عميل</span>
                    </button>
                  )}
                </div>
                {!entryPartyObj && (
                  <div className="max-h-40 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-white">
                    {entryPartyCandidates.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setEntryPartyId(p.id);
                          setEntryPartySearch(p.name);
                          setMsEntryBoxOpen(false);
                        }}
                        className="w-full px-3 py-2 text-right ms-voucher-hover flex items-center justify-between gap-2"
                      >
                        <span className="font-bold text-slate-950 truncate">{p.name}</span>
                        <span className="text-[11px] font-mono-num text-slate-500" dir="ltr">
                          {p.phone || ''}
                        </span>
                      </button>
                    ))}
                    {!readOnlyPhone && onCreateParty &&
                      (() => {
                        const qTrim = entryPartySearch.trim();
                        const hasExact =
                          qTrim.length > 0 &&
                          entryPartyCandidates.some(
                            (p) =>
                              (p.name || '').trim().toLowerCase() === qTrim.toLowerCase() ||
                              (p.phone || '').trim() === qTrim
                          );
                        if (entryPartyCandidates.length > 0 && (hasExact || !qTrim)) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => openCreateAccountEditor('customer', qTrim, true)}
                            className="w-full px-3 py-2.5 text-right bg-sky-50/90 hover:bg-sky-100 text-[#0E6BB3] font-extrabold text-xs flex items-center justify-between gap-2"
                          >
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <UserPlus className="w-4 h-4 shrink-0" />
                              <span className="truncate">
                                {qTrim ? `إضافة عميل جديد: «${qTrim}»` : 'إضافة عميل جديد'}
                              </span>
                            </span>
                            <Plus className="w-4 h-4 shrink-0" />
                          </button>
                        );
                      })()}
                  </div>
                )}
              </div>

              {/* STEP 3: إضافة قيد (المبلغ) */}
              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#0E6BB3]">
                  3. إضافة قيد — المبلغ
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.01"
                    min={0.01}
                    required
                    placeholder={`أدخل مبلغ القيد (${CURRENCY_NAMES[entryCurrency]})`}
                    value={entryAmount}
                    onChange={(e) => {
                      setEntryAmount(e.target.value);
                      setEntryCashboxManual(false);
                    }}
                    dir="ltr"
                    className="ms-voucher-select flex-1 h-11 px-3 text-center font-mono-num text-xl font-extrabold border-2 border-[#0E6BB3] rounded-xl text-slate-950"
                  />
                </div>
              </div>

              {/* STEP 4: العملة */}
              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#0E6BB3]">
                  4. العملة
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['YER', 'SAR', 'USD'] as CurrencyCode[]).map((cur) => (
                    <button
                      key={cur}
                      type="button"
                      onClick={() => {
                        setEntryCurrency(cur);
                        setEntryCashboxManual(false);
                      }}
                      className={`py-2 px-2 rounded-xl text-xs font-extrabold border transition-all ${
                        entryCurrency === cur
                          ? 'bg-[#0E6BB3] text-white border-[#0E6BB3] shadow-xs'
                          : 'bg-slate-50 text-slate-800 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {cur === 'YER' ? 'محلي (ر.ي)' : cur === 'SAR' ? 'سعودي (ر.س)' : 'دولار ($)'}
                    </button>
                  ))}
                </div>

                {effectiveEntryCbCurrency !== entryCurrency && Number(entryAmount) > 0 && (
                  <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-sky-900">
                      في {CASHBOX_LABELS[entryCashbox]} ({CURRENCY_SHORT[effectiveEntryCbCurrency]}):
                    </span>
                    <input
                      type="number"
                      step="0.01"
                      min={0.01}
                      value={
                        entryCashboxManual
                          ? entryCashboxOverride
                          : effectiveEntryCbAmount || ''
                      }
                      onChange={(e) => {
                        setEntryCashboxOverride(e.target.value);
                        setEntryCashboxManual(true);
                      }}
                      dir="ltr"
                      className="ms-voucher-select w-28 h-8 px-2 font-mono-num font-bold text-xs border border-sky-300 rounded-md"
                    />
                  </div>
                )}
              </div>

              {/* STEP 5: الملاحظة / البيان */}
              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#0E6BB3]">
                  5. الملاحظة / البيان
                </label>
                <ImeSafeInput
                  type="text"
                  dir="rtl"
                  value={entryNote}
                  onChange={(e) => setEntryNote(e.target.value)}
                  placeholder="اكتب الملاحظة أو البيان (اختياري)..."
                  className="ms-voucher-input w-full border border-slate-300 rounded-xl px-3 py-2 text-sm font-bold text-slate-950 text-right"
                />
              </div>

              {/* STEP 6: إضافة وترحيل */}
              <div className="pt-1">
                <button
                  type="submit"
                  disabled={entrySaving || !entryPartyObj || !(Number(entryAmount) > 0)}
                  className="w-full py-3 rounded-xl bg-[#0E6BB3] hover:bg-[#0B518C] text-white text-sm font-extrabold disabled:opacity-40 flex items-center justify-center gap-2 shadow-sm"
                >
                  {entrySaving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>6. إضافة وترحيل</span>
                </button>
              </div>
            </div>

            {/* 4. CLEAN 3-COLUMN TABLE (الحساب | المبلغ | ملاحظات) */}
            <div className="mt-2 flex-1 flex flex-col ms-voucher-surface">
              <div className="grid grid-cols-[1.45fr_0.95fr_1.15fr] items-center px-4 py-2.5 border-b border-slate-300 text-sm font-extrabold text-slate-950">
                <div className="text-right">الحساب</div>
                <div className="text-center">المبلغ</div>
                <div className="text-left">ملاحظات</div>
              </div>

              <div className="flex-1 min-h-[100px] divide-y divide-slate-200">
                {entryPartyObj && Number(entryAmount) > 0 && (
                  <div className="grid grid-cols-[1.45fr_0.95fr_1.15fr] items-center gap-2 px-4 py-3">
                    <div className="text-right font-extrabold text-sm text-slate-950 truncate">
                      {entryPartyObj.name}
                    </div>
                    <div className="text-center font-mono-num font-extrabold text-sm text-slate-950" dir="ltr">
                      {Number(entryAmount).toLocaleString('en-US', { maximumFractionDigits: 2 })}
                    </div>
                    <div className="text-left text-xs font-semibold text-slate-700 truncate">
                      {entryNote.trim() || '—'}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* 5. PINNED BLUE-RULED TOTAL BAR */}
            <div className="ms-voucher-totalbar px-4 py-3 mt-auto shrink-0">
              <div className="grid grid-cols-[1.45fr_0.95fr_1.15fr] items-center gap-2">
                <div className="text-right text-base font-extrabold text-slate-600">المجموع</div>
                <div className="text-center font-mono-num text-lg font-extrabold text-slate-950" dir="ltr">
                  {Number(entryAmount) > 0
                    ? Number(entryAmount).toLocaleString('en-US', { maximumFractionDigits: 2 })
                    : '0'}
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={entrySaving || !entryPartyObj || !(Number(entryAmount) > 0)}
                    className="px-4 py-1.5 rounded-lg bg-[#0E6BB3] hover:bg-[#0B518C] text-white text-xs font-extrabold disabled:opacity-40 inline-flex items-center gap-1"
                  >
                    {entrySaving ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>إضافة وترحيل</span>
                  </button>
                </div>
              </div>
            </div>
            {/* MANDATORY DANGER WARNING CONFIRMATION DIALOG ON MOBILE (v2.46.0) */}
            {mobileVoucherDangerConfirmOpen && (
              <div
                className="fixed inset-0 z-[70] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
                role="alertdialog"
                aria-modal="true"
                aria-labelledby="mobile-voucher-danger-title"
                dir="rtl"
              >
                <div className="w-full max-w-sm max-h-[92dvh] flex flex-col bg-white rounded-2xl border-2 border-red-500 shadow-2xl overflow-hidden my-auto">
                  <div className="bg-gradient-to-l from-red-600 via-red-700 to-amber-700 px-4 py-3 text-white flex items-center gap-2">
                    <AlertTriangle className="w-5 h-5 shrink-0" />
                    <h3 id="mobile-voucher-danger-title" className="font-display font-extrabold text-sm">
                      {MOBILE_VOUCHER_DANGER_TITLE}
                    </h3>
                  </div>
                  <div className="p-4 space-y-3 text-right">
                    <p className="text-xs font-bold leading-relaxed text-red-950 bg-red-50 border border-red-200 rounded-xl p-3">
                      {MOBILE_VOUCHER_DANGER_MESSAGE}
                    </p>
                    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-1 text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-semibold">العملية:</span>
                        <span className="font-extrabold text-slate-900">
                          {editingVoucher
                            ? `تعديل سند #${editingVoucher.voucherNo}`
                            : entryDirection === 'credit_receipt'
                            ? 'إضافة سند قبض (له)'
                            : 'إضافة سند صرف / دين (عليه)'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-semibold">الحساب / الطرف:</span>
                        <span className="font-extrabold text-slate-900 truncate">{entryPartyObj?.name || '—'}</span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-semibold">المبلغ والعملة:</span>
                        <span className="font-mono-num font-extrabold text-red-700" dir="ltr">
                          {formatMoney(Number(entryAmount) || 0, entryCurrency)}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-slate-500 font-semibold">الصندوق:</span>
                        <span className="font-extrabold text-slate-900">{CASHBOX_LABELS[entryCashbox]}</span>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        disabled={entrySaving}
                        onClick={() => void commitQuickEntrySave()}
                        className="py-2.5 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold disabled:opacity-50 inline-flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>تأكيد الحفظ والمزامنة</span>
                      </button>
                      <button
                        type="button"
                        disabled={entrySaving}
                        onClick={() => setMobileVoucherDangerConfirmOpen(false)}
                        className="py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold"
                      >
                        إلغاء ومراجعة
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </form>
        </div>
      )}

      {!anyFullSheetOpen && (bottomTab === 'accounts' || bottomTab === 'movements') && (
        <SequentialQueueBar
          selectedCount={multiSelectedIds.size}
          onClearSelection={handleClearMultiSelect}
          onStartQueue={handleStartSequentialQueue}
          activeQueue={seqQueue.queue}
          onAdvanceNext={seqQueue.advanceNext}
          onReopenCurrent={seqQueue.reopenCurrent}
          onStopQueue={seqQueue.stopQueue}
          notice={seqQueue.notice}
          onDismissNotice={seqQueue.dismissNotice}
          bottomOffsetClass="bottom-[74px]"
        />
      )}

      {/* ================================================================= */}
      {/* FLOATING AL-MUHASIB SOFT SPEED-DIAL FAB (+ عملية / مصروف / حساب)   */}
      {/* On Mobile: ONLY + سند قبض (له) and + سند صرف / دين (عليه) shown    */}
      {/* ================================================================= */}
      {canEditVouchers &&
        !anyFullSheetOpen &&
        !multiSelectMode &&
        !seqQueue.queue &&
        (bottomTab === 'accounts' || bottomTab === 'movements') && (
        <>
          {fabMenuOpen && (
            <div
              onClick={() => setFabMenuOpen(false)}
              className="fixed inset-0 z-30 bg-slate-900/35"
            />
          )}
          <div className="no-print fixed bottom-[76px] left-3.5 z-30 flex flex-col items-end gap-2">
            {fabMenuOpen && (
              <div className="flex flex-col items-end gap-2 mb-1 amh-disclosure-in">
                {!readOnlyPhone && (
                  <>
                    <button
                      type="button"
                      onClick={() => openCreateAccountEditor()}
                      className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-900 shadow-lg text-xs font-extrabold inline-flex items-center gap-2"
                    >
                      <UserPlus className="w-4 h-4 text-[#B89122]" />
                      <span>+ إضافة حساب (عميل / مورد / مصروف)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openExpenseModal('home_expense')}
                      className="px-4 py-2.5 rounded-xl bg-rose-600 text-white shadow-lg text-xs font-extrabold inline-flex items-center gap-2"
                    >
                      <Home className="w-4 h-4" />
                      <span>+ تسجيل مصروف (مصروف البيت / مصاريف)</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => openQuickEntry('debit_charge')}
                  className="px-4 py-2.5 rounded-xl bg-red-600 text-white shadow-lg text-xs font-extrabold inline-flex items-center gap-2"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>+ سند صرف / دين (عليه)</span>
                </button>
                <button
                  type="button"
                  onClick={() => openQuickEntry('credit_receipt')}
                  className="px-4 py-2.5 rounded-xl bg-emerald-600 text-white shadow-lg text-xs font-extrabold inline-flex items-center gap-2"
                >
                  <ArrowDownLeft className="w-4 h-4" />
                  <span>+ سند قبض (له)</span>
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setFabMenuOpen((v) => !v)}
              aria-label={fabMenuOpen ? 'إغلاق القائمة' : 'عملية جديدة'}
              className={`shadow-lg font-extrabold text-xs inline-flex items-center justify-center gap-1.5 transition-all duration-200 active:scale-95 touch-manipulation ${
                fabMenuOpen
                  ? 'h-11 px-4 rounded-xl bg-slate-900 text-white border border-slate-700'
                  : fabCompact
                  ? 'w-12 h-12 rounded-full btn-gold shadow-[0_8px_22px_-4px_rgba(217,178,59,0.6)]'
                  : 'h-11 px-4 rounded-xl btn-gold shadow-[0_8px_20px_-6px_rgba(217,178,59,0.55)]'
              }`}
              title="عملية جديدة"
            >
              {fabMenuOpen ? (
                <X className="w-4 h-4" />
              ) : (
                <Plus className={fabCompact ? 'w-5 h-5' : 'w-4 h-4'} />
              )}
              {(fabMenuOpen || !fabCompact) && (
                <span>{fabMenuOpen ? 'إغلاق' : 'عملية جديدة'}</span>
              )}
            </button>
          </div>
        </>
      )}

      {/* ================================================================= */}
      {/* FULL MOVEMENT DETAIL MODAL IN APK (INVOICES / REPAIRS / INSTALLMENTS / VOUCHERS) */}
      {/* ================================================================= */}
      {inspectedMovement &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[72] bg-slate-950/80 backdrop-blur-xs flex items-end sm:items-center justify-center p-2 sm:p-4 overflow-y-auto"
            dir="rtl"
            onClick={() => setInspectedMovementId(null)}
          >
            <div
              className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-[#12161F] border border-[#D9B23B]/45 rounded-2xl shadow-2xl overflow-hidden text-slate-100 my-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 bg-[#171C28] border-b border-[#D9B23B]/30 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-display font-extrabold text-sm text-[#F4D87B] truncate">
                    {inspectedMovement.badgeLabel} · #{inspectedMovement.docNo || '—'}
                  </div>
                  <div className="text-[11px] text-slate-300 truncate">
                    {inspectedMovement.partyName} · {inspectedMovement.date}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectedMovementId(null)}
                  className="w-9 h-9 rounded-xl bg-[#0B0D11] border border-[#D9B23B]/25 text-slate-200 flex items-center justify-center shrink-0"
                  aria-label="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 overflow-y-auto space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div className="p-2.5 rounded-xl bg-[#171C28] border border-[#D9B23B]/20">
                    <div className="text-[10px] text-slate-400">الإجمالي</div>
                    <div className="font-mono-num tabular-nums font-extrabold text-sm text-[#F4D87B] mt-0.5" dir="ltr">
                      {formatMoney(inspectedMovement.amount, inspectedMovement.currency)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-[#171C28] border border-[#D9B23B]/20">
                    <div className="text-[10px] text-slate-400">القناة / الصندوق</div>
                    <div className="font-bold text-slate-100 mt-0.5 truncate">
                      {inspectedMovement.cashboxLabel ||
                        (inspectedMovement.invoice
                          ? PAYMENT_METHOD_LABELS[inspectedMovement.invoice.paymentMethod]
                          : 'النظام الموحد')}
                    </div>
                  </div>
                </div>

                {inspectedMovement.invoice && (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="p-2 rounded-lg bg-[#0B0D11] border border-slate-800 flex justify-between">
                        <span className="text-slate-400">المدفوع:</span>
                        <span className="font-mono-num font-bold text-emerald-400" dir="ltr">
                          {formatMoney(
                            Number(inspectedMovement.invoice.paidAmount || 0),
                            inspectedMovement.currency
                          )}
                        </span>
                      </div>
                      <div className="p-2 rounded-lg bg-[#0B0D11] border border-slate-800 flex justify-between">
                        <span className="text-slate-400">المتبقي (آجل):</span>
                        <span className="font-mono-num font-bold text-red-400" dir="ltr">
                          {formatMoney(
                            Number(inspectedMovement.invoice.remainingAmount || 0),
                            inspectedMovement.currency
                          )}
                        </span>
                      </div>
                    </div>
                    <div className="text-[11px] font-bold text-[#F4D87B] pt-1">
                      الأصناف والـ IMEI ({inspectedMovement.invoice.items?.length || 0})
                    </div>
                    <div className="divide-y divide-[#D9B23B]/10 rounded-xl border border-[#D9B23B]/20 bg-[#0B0D11]">
                      {(inspectedMovement.invoice.items || []).map((it, idx) => (
                        <div key={`${it.productId}_${idx}`} className="p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-100 truncate">{it.name}</div>
                            <div className="text-[10.5px] text-slate-400 font-mono-num">
                              الكمية: {it.qty} × {formatMoney(it.unitPrice, inspectedMovement.currency)}
                              {it.imei ? ` · IMEI: ${it.imei}` : ''}
                            </div>
                          </div>
                          <div className="font-mono-num tabular-nums font-bold text-[#F4D87B] shrink-0" dir="ltr">
                            {formatMoney(it.total, inspectedMovement.currency)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {inspectedMovement.voucher && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold text-[#F4D87B]">بنود القيد المحاسبي</div>
                    <div className="divide-y divide-[#D9B23B]/10 rounded-xl border border-[#D9B23B]/20 bg-[#0B0D11]">
                      {(inspectedMovement.voucher.lines || []).map((ln, idx) => (
                        <div key={idx} className="p-2.5 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-bold text-slate-100 truncate">
                              {ln.accountName} {ln.partyName ? `(${ln.partyName})` : ''}
                            </div>
                            <div className="text-[10px] text-slate-400 truncate">
                              {ln.note || ln.memo || ln.accountCode}
                            </div>
                          </div>
                          <div className="font-mono-num tabular-nums text-[11px] font-bold shrink-0" dir="ltr">
                            {ln.debit > 0 ? (
                              <span className="text-red-400">
                                مدين {formatMoney(ln.nativeAmount ?? ln.debit, ln.currency || inspectedMovement.currency)}
                              </span>
                            ) : (
                              <span className="text-emerald-400">
                                دائن {formatMoney(ln.nativeAmount ?? ln.credit, ln.currency || inspectedMovement.currency)}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      {canEditVouchers && onUpdateVoucher && (
                        <button
                          type="button"
                          onClick={() => {
                            const targetV = inspectedMovement.voucher!;
                            setInspectedMovementId(null);
                            openEditQuickVoucher(targetV);
                          }}
                          className="min-h-[44px] px-3 rounded-xl bg-[#D9B23B] text-[#0B0D11] font-extrabold inline-flex items-center justify-center gap-1.5"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>تعديل السند</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onWhatsAppVoucher(inspectedMovement.voucher!, false)}
                        className="min-h-[44px] px-3 rounded-xl bg-emerald-600 text-white font-extrabold inline-flex items-center justify-center gap-1.5"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>إرسال واتساب</span>
                      </button>
                    </div>
                  </div>
                )}

                {inspectedMovement.repair && (
                  <div className="space-y-2 p-3 rounded-xl bg-[#0B0D11] border border-[#D9B23B]/20">
                    <div>
                      <span className="text-slate-400">الجهاز: </span>
                      <strong className="text-slate-100">
                        {inspectedMovement.repair.deviceBrand} {inspectedMovement.repair.deviceModel}
                      </strong>
                    </div>
                    {inspectedMovement.repair.imei && (
                      <div className="font-mono-num">
                        <span className="text-slate-400">IMEI: </span>
                        <span className="text-[#F4D87B]">{inspectedMovement.repair.imei}</span>
                      </div>
                    )}
                    <div>
                      <span className="text-slate-400">العطل المبلغ عنه: </span>
                      <span>{inspectedMovement.repair.reportedFault}</span>
                    </div>
                    {inspectedMovement.repair.technicalDiagnosis && (
                      <div>
                        <span className="text-slate-400">التشخيص الفني: </span>
                        <span>{inspectedMovement.repair.technicalDiagnosis}</span>
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <div>
                        <span className="text-slate-400">العربون: </span>
                        <strong className="font-mono-num text-emerald-400" dir="ltr">
                          {formatMoney(inspectedMovement.repair.advancePaid || 0, inspectedMovement.currency)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">المتبقي: </span>
                        <strong className="font-mono-num text-red-400" dir="ltr">
                          {formatMoney(inspectedMovement.repair.remainingAmount || 0, inspectedMovement.currency)}
                        </strong>
                      </div>
                    </div>
                  </div>
                )}

                {inspectedMovement.installment && (
                  <div className="space-y-2 p-3 rounded-xl bg-[#0B0D11] border border-[#D9B23B]/20">
                    <div>
                      <span className="text-slate-400">الجهاز: </span>
                      <strong className="text-slate-100">{inspectedMovement.installment.deviceName}</strong>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <span className="text-slate-400">المدفوع: </span>
                        <strong className="font-mono-num text-emerald-400" dir="ltr">
                          {formatMoney(inspectedMovement.installment.paidTotal, inspectedMovement.currency)}
                        </strong>
                      </div>
                      <div>
                        <span className="text-slate-400">المتبقي: </span>
                        <strong className="font-mono-num text-red-400" dir="ltr">
                          {formatMoney(inspectedMovement.installment.remainingTotal, inspectedMovement.currency)}
                        </strong>
                      </div>
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-800 border-t border-slate-800 pt-1">
                      {(inspectedMovement.installment.schedule || []).slice(0, 24).map((sc) => (
                        <div key={sc.index} className="py-1 flex justify-between font-mono-num text-[11px]">
                          <span>
                            قسط #{sc.index} ({sc.dueDate})
                          </span>
                          <span className={sc.status === 'paid' ? 'text-emerald-400' : 'text-amber-300'} dir="ltr">
                            {formatMoney(sc.amount, inspectedMovement.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      <MobileSmartAccountantModal
        open={smartAccountantOpen}
        onClose={() => setSmartAccountantOpen(false)}
        parties={parties}
        cashboxCards={cashboxCards}
        invoices={invoices}
        vouchers={vouchers}
        countryCode={countryCode}
        partyMultiCurrencyMap={partyMultiCurrencyMap}
        buildCustomerReminderMsg={buildCustomerReminderMsg}
        onOpenStatementModal={onOpenStatementModal}
        preferredWhatsAppApp={
          settings.autoSchedule?.whatsappChannel === 'whatsapp_business'
            ? 'whatsapp_business'
            : 'whatsapp'
        }
      />
    </div>
  );
}
