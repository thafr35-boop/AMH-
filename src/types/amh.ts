export type CurrencyCode = 'YER' | 'SAR' | 'USD';
export type WarehouseCode = 'main' | 'mohsen';

export function normalizeWarehouseCode(raw: unknown): WarehouseCode {
  return raw === 'mohsen' ? 'mohsen' : 'main';
}

export function getStockTransferTitle(
  from: WarehouseCode,
  to: WarehouseCode
): 'قبض مخزني' | 'صرف مخزني' {
  if (from === 'mohsen' && to === 'main') return 'قبض مخزني';
  if (from === 'main' && to === 'mohsen') return 'صرف مخزني';
  return to === 'main' ? 'قبض مخزني' : 'صرف مخزني';
}

export interface StockTransferSlipItem {
  productId: string;
  productName: string;
  sku?: string;
  barcode?: string;
  unit?: string;
  qty: number;
  costPrice: number;
  retailPrice: number;
}

export interface StockTransferSlip {
  transferRef: string;
  transferTitle: 'قبض مخزني' | 'صرف مخزني';
  fromWarehouse: WarehouseCode;
  toWarehouse: WarehouseCode;
  date: string;
  note?: string;
  items: StockTransferSlipItem[];
  totalQty: number;
  totalCostValue: number;
}
export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
export type PartyType = 'customer' | 'supplier' | 'both';
export type PriceTier = 'retail' | 'semi_wholesale' | 'wholesale';
export type ProductCategory = 'smartphone' | 'electronics' | 'spare_part' | 'accessory';
export type ImeiStatus = 'in_stock' | 'sold' | 'in_repair' | 'returned' | 'defective';
export type InvoiceType = 'sale' | 'purchase' | 'sale_return' | 'purchase_return';
export type PaymentMethod = 'cash' | 'card' | 'credit' | 'installment';
export type InvoiceTemplateStyle = 'crystal' | 'classic' | 'modern' | 'thermal';
export type RepairCardType = 'device' | 'part' | 'warranty_return';
export type RepairStatus =
  | 'received'
  | 'diagnosing'
  | 'waiting_parts'
  | 'in_progress'
  | 'ready'
  | 'delivered'
  | 'unrepairable';
export type VoucherType = 'receipt' | 'payment' | 'journal' | 'opening';
export type CashboxType =
  | 'main'
  | 'jeeb'
  | 'jawali'
  | 'jawali_customer'
  | 'onecash'
  | 'flousak'
  | 'abuomar'
  | 'kuraimi'
  | 'bank';

export type DebtReminderFrequency = 'none' | 'daily' | 'every_2_days' | 'weekly' | 'monthly';
export type DebtReminderChannel = 'whatsapp' | 'sms' | 'both';

export interface AppUpdateEntry {
  id: string;
  version: string;
  date: string;
  title: string;
  details: string;
  target: 'all' | 'apk' | 'exe' | 'web';
}

export type RuntimePlatform = 'web' | 'apk' | 'exe';

export interface SyncedDeviceEntry {
  deviceId: string;
  platform: RuntimePlatform;
  deviceName: string;
  appVersion: string;
  lastSyncedAt: string;
  autoSyncEnabled: boolean;
}

export type NavSection =
  | 'dashboard'
  | 'smart_accountant'
  | 'invoices'
  | 'inventory'
  | 'imeis'
  | 'maintenance'
  | 'installments'
  | 'collections'
  | 'parties'
  | 'accounting'
  | 'statement'
  | 'reports'
  | 'downloads'
  | 'staff'
  | 'settings';

export type StaffRole = 'manager' | 'employee';

export interface StaffActionPermissions {
  canDelete: boolean;
  canEditPosted: boolean;
  canViewCostAndProfit: boolean;
  canManageCashboxes: boolean;
}

export interface StaffAccount {
  id: string;
  name: string;
  role: StaffRole;
  passwordSalt?: string;
  passwordHash?: string;
  allowedNavs: NavSection[];
  permissions?: StaffActionPermissions;
  active: boolean;
  createdAt?: string;
  lastLoginAt?: string;
}

export type AuditActionType =
  | 'create'
  | 'update'
  | 'delete'
  | 'shift_close'
  | 'stock_audit'
  | 'stock_transfer'
  | 'expense'
  | 'transfer'
  | 'quotation'
  | 'inventory_wac_recalculate';

export interface AuditLogEntry {
  id: string;
  ownerId: string;
  action: AuditActionType;
  module: string;
  docRef?: string;
  summary: string;
  actorName: string;
  actorRole: StaffRole;
  date: string;
  time: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ShiftCloseCashboxItem {
  cashbox: CashboxType;
  accountCode: string;
  label: string;
  bookBalance: number;
  actualBalance: number;
  variance: number;
}

export interface ShiftCloseRecord {
  id: string;
  ownerId: string;
  shiftNo: string;
  date: string;
  closedBy: string;
  currency: CurrencyCode;
  items: ShiftCloseCashboxItem[];
  totalBook: number;
  totalActual: number;
  totalVariance: number;
  varianceVoucherNo?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type QuotationStatus = 'open' | 'converted' | 'expired' | 'cancelled';

export interface Quotation {
  id: string;
  ownerId: string;
  quotationNo: string;
  date: string;
  validUntil?: string;
  partyId?: string;
  partyName: string;
  partyPhone?: string;
  currency: CurrencyCode;
  exchangeRate: number;
  items: InvoiceItem[];
  subtotal: number;
  discount: number;
  taxRate: number;
  tax: number;
  total: number;
  status: QuotationStatus;
  convertedInvoiceNo?: string;
  notes?: string;
  recordedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Account {
  id: string;
  ownerId: string;
  code: string;
  name: string;
  parentCode?: string;
  type: AccountType;
  isGroup: boolean;
  currency: CurrencyCode;
  balance: number;
  openingBalances?: Partial<Record<CurrencyCode, number>>; // isolated per-currency opening balances (YER / SAR / USD), positive or negative
  creditLimits?: Partial<Record<CurrencyCode, number>>; // isolated per-currency credit ceilings (YER / SAR / USD) >= 0
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Party {
  id: string;
  ownerId: string;
  name: string;
  partyType: PartyType;
  category?: string;
  phone?: string;
  email?: string;
  address?: string;
  accountCode?: string;
  priceTier: PriceTier;
  creditLimit: number;
  creditLimits?: Partial<Record<CurrencyCode, number>>; // isolated per-currency credit ceilings (YER / SAR / USD) >= 0
  loyaltyPoints: number;
  balance: number; // positive = customer owes us, negative = we owe supplier
  openingBalances?: Partial<Record<CurrencyCode, number>>; // isolated per-currency opening balances (YER / SAR / USD)
  notes?: string;
  debtReminderEnabled?: boolean;
  debtReminderFrequency?: DebtReminderFrequency;
  debtReminderChannel?: DebtReminderChannel;
  debtNotifyStaff?: boolean;
  nextReminderDate?: string;
  lastReminderSentAt?: string;
  debtReminderNote?: string;
  smsReminderEnabled?: boolean;
  smsReminderFrequency?: DebtReminderFrequency;
  smsReminderSimSlot?: 'default' | 'sim1' | 'sim2';
  nextSmsReminderDate?: string;
  lastSmsSentAt?: string;
  debtReminderIncludeAmount?: boolean;
  customReminders?: CustomerReminderItem[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type CustomerReminderKind = 'call' | 'whatsapp';
export type CustomerReminderRepeat = 'none' | 'daily' | 'weekly' | 'custom_days';

export interface CustomerReminderItem {
  id: string;
  kind: CustomerReminderKind;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM 24h */
  time: string;
  repeat: CustomerReminderRepeat;
  /** Used when repeat === 'custom_days' (every N days) */
  repeatDays?: number;
  /** For WhatsApp reminders: true = include exact balance, false = no monetary figure */
  includeAmount?: boolean;
  note?: string;
  enabled: boolean;
  snoozedUntilMs?: number;
  lastFiredAtMs?: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface Product {
  id: string;
  ownerId: string;
  sku: string;
  barcode?: string;
  name: string;
  category: ProductCategory;
  brand?: string;
  warehouse: WarehouseCode;
  unit?: string;
  supplierId?: string;
  supplierName?: string;
  requiresImei: boolean;
  costPrice: number;
  retailPrice: number;
  semiWholesalePrice?: number;
  wholesalePrice?: number;
  stockQty: number;
  minStock: number;
  warrantyMonths?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ImeiRecord {
  id: string;
  ownerId: string;
  imei: string;
  imei2?: string;
  productId: string;
  productName: string;
  brand?: string;
  color?: string;
  storage?: string;
  status: ImeiStatus;
  supplierName?: string;
  purchaseInvoiceNo?: string;
  purchaseDate?: string;
  purchasePrice: number;
  customerName?: string;
  saleInvoiceNo?: string;
  saleDate?: string;
  salePrice?: number;
  warrantyExpiry?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceItem {
  productId: string;
  name: string;
  sku?: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  imei?: string;
  imeiId?: string;
  note?: string;
  total: number;
}

export interface Invoice {
  id: string;
  ownerId: string;
  invoiceNo: string;
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  partyId?: string;
  partyName: string;
  partyPhone?: string;
  partyEmail?: string;
  warehouse: WarehouseCode;
  cashbox?: CashboxType;
  currency: CurrencyCode;
  exchangeRate?: number;
  exchangeRateAtTime?: number;
  exchangeRatesSnapshot?: ExchangeRatesMap;
  isDeleted?: boolean;
  deletedAt?: string;
  rev?: number;
  items: InvoiceItem[];
  subtotal?: number;
  discount?: number;
  taxRate?: number;
  tax?: number;
  total: number;
  paidAmount: number;
  remainingAmount: number;
  templateStyle?: InvoiceTemplateStyle;
  emailSentAt?: string;
  whatsappSentAt?: string;
  status: 'posted' | 'draft' | 'cancelled';
  sourcePlatform?: RuntimePlatform;
  lastEditedByDeviceId?: string;
  originalNo?: string;
  renumberedAt?: string;
  recordedBy?: string;
  notes?: string;
  date: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RepairPart {
  productId: string;
  name: string;
  qty: number;
  cost: number;
  price: number;
}

export interface RepairCard {
  id: string;
  ownerId: string;
  ticketNo: string;
  cardType: RepairCardType;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  deviceBrand?: string;
  deviceModel: string;
  imei?: string;
  passcode?: string;
  accessoriesReceived?: string;
  reportedFault: string;
  technicalDiagnosis?: string;
  technicianName?: string;
  status: RepairStatus;
  estimatedCost?: number;
  partsCost?: number;
  laborCost?: number;
  totalCost: number;
  advancePaid: number;
  remainingAmount: number;
  currency?: CurrencyCode;
  exchangeRate?: number;
  warrantyDays: number;
  partsUsed: RepairPart[];
  expectedDeliveryDate?: string;
  deliveredAt?: string;
  parentTicketNo?: string;
  smsNotified?: boolean;
  recordedBy?: string;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InstallmentScheduleItem {
  index: number;
  dueDate: string;
  amount: number;
  paidAmount: number;
  status: 'pending' | 'paid' | 'overdue';
  paidDate?: string;
}

export interface InstallmentContract {
  id: string;
  ownerId: string;
  contractNo: string;
  invoiceNo?: string;
  customerId?: string;
  customerName: string;
  customerPhone?: string;
  guarantorName?: string;
  guarantorPhone?: string;
  deviceName: string;
  imei?: string;
  totalPrice: number;
  downPayment: number;
  financedAmount: number;
  monthsCount: number;
  monthlyAmount: number;
  paidTotal: number;
  remainingTotal: number;
  nextDueDate?: string;
  status: 'active' | 'completed' | 'overdue';
  schedule: InstallmentScheduleItem[];
  recordedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VoucherLine {
  accountCode: string;
  accountName: string;
  debit: number;
  credit: number;
  currency?: CurrencyCode;
  nativeAmount?: number;
  partyId?: string;
  partyName?: string;
  memo?: string;
  note?: string;
}

export function getVoucherLineNote(line: Pick<VoucherLine, 'note' | 'memo' | 'partyName'>): string {
  const explicitNote = String(line.note || '').trim();
  if (explicitNote) return explicitNote;
  const legacyMemo = String(line.memo || '').trim();
  if (legacyMemo && legacyMemo !== String(line.partyName || '').trim()) {
    return legacyMemo;
  }
  return '';
}

export interface Voucher {
  id: string;
  ownerId: string;
  voucherNo: string;
  voucherType: VoucherType;
  sourceModule: 'manual' | 'invoice' | 'repair' | 'installment';
  sourceRef?: string;
  date: string;
  currency: CurrencyCode;
  exchangeRateAtTime?: number;
  exchangeRatesSnapshot?: ExchangeRatesMap;
  isDeleted?: boolean;
  deletedAt?: string;
  rev?: number;
  totalAmount: number;
  nativeAmount?: number;
  description: string;
  cashbox: CashboxType;
  partyId?: string;
  partyName?: string;
  partyPhone?: string;
  whatsappSentAt?: string;
  lines: VoucherLine[];
  status: 'posted' | 'reversed';
  sourcePlatform?: RuntimePlatform;
  originalNo?: string;
  renumberedAt?: string;
  recordedBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ExchangeRatesMap = Record<CurrencyCode, number>;

export interface ExchangeRateHistoryEntry {
  date: string; // Effective date YYYY-MM-DD
  baseCurrency: CurrencyCode;
  rates: ExchangeRatesMap;
  updatedAt?: string;
}

export interface WorkspaceSettings {
  ownerId: string;
  companyName: string;
  companyLogo?: string;
  companyPhone?: string;
  companyEmail?: string;
  companyAddress?: string;
  taxNumber?: string;
  baseCurrency: CurrencyCode;
  exchangeRates?: ExchangeRatesMap;
  exchangeRatesUpdatedAt?: string;
  exchangeRateHistory?: ExchangeRateHistoryEntry[];
  taxRate: number;
  warrantyTerms?: string;
  invoiceTemplate: InvoiceTemplateStyle;
  invoiceHeaderNote?: string;
  invoiceFooterNote?: string;
  invoiceAccentColor?: string;
  showTaxOnInvoice?: boolean;
  showImeiOnInvoice?: boolean;
  technicians: string[];
  separateMaintenanceCashbox: boolean;
  whatsappAutoSendInvoices?: boolean;
  whatsappAutoSendVouchers?: boolean;
  whatsappAutoSendRepairReady?: boolean;
  whatsappCountryCode?: string;
  whatsappFallbackPhone?: string;
  whatsappInvoiceTemplate?: string;
  whatsappVoucherTemplate?: string;
  whatsappDebtReminderTemplate?: string;
  managerReminderPhone?: string;
  staffReminderPhones?: string[];
  apkDownloadUrl?: string;
  exeDownloadUrl?: string;
  appVersion?: string;
  appUpdates?: AppUpdateEntry[];
  autoSyncEnabled?: boolean;
  autoSyncApk?: boolean;
  autoSyncExe?: boolean;
  autoSyncOfflineCache?: boolean;
  autoSyncIntervalSec?: number;
  lastCloudSyncAt?: string;
  syncedDevices?: SyncedDeviceEntry[];
  customerCategories?: string[];
  supplierCategories?: string[];
  autoDailyBackupEnabled?: boolean;
  autoDailyBackupRetentionDays?: number;
  lastDailyBackupDate?: string;
  lastDailyBackupAt?: string;
  staffLoginEnabled?: boolean;
  staffAccounts?: StaffAccount[];
  pinnedDateEnabled?: boolean;
  pinnedDate?: string;
  dailyAutoExpenses?: DailyAutoExpenseRule[];
  shareholders?: ShareholderRecord[];
  whatsappGroupBot?: WhatsAppGroupBotSettings;
  autoSchedule?: AutoScheduleSettings;
  autoBackupToWhatsAppGroup?: boolean;
  backupWhatsAppGroupJid?: string;
  lastWhatsAppGroupBackupDate?: string;
  lastBackupIntegrityStatus?: BackupIntegrityStatus;
  lastBackupChecksumSha256?: string;
  supervisorAlertsEnabled?: boolean;
  supervisorAlertMaxDiscountPct?: number;
  supervisorAlertOnDelete?: boolean;
  supervisorAlertOnBelowCost?: boolean;
  supervisorAlertOnOpeningBalance?: boolean;
  supervisorAlertToGroup?: boolean;
  /** Automatically send a copy of EVERY operation (invoice, voucher, repair, installment, transfer, expense, shift) to the System WhatsApp Group */
  autoMirrorOperationsToGroup?: boolean;
  lastSelfAuditAt?: string;
  lastSelfAuditDate?: string;
  lastBackupRestoreAt?: string;
  lastBackupRestoreBy?: string;
  updatedAt?: unknown;
}

export interface AutoScheduleSettings {
  whatsappEnabled: boolean;
  whatsappSendTime: string;
  whatsappChannel: 'whatsapp' | 'whatsapp_business';
  whatsappDelaySec: number;
  whatsappIncludeAmount?: boolean;
  whatsappRepeatMode?: 'daily' | 'weekly_days' | 'every_x_days';
  whatsappRepeatWeekDays?: number[];
  whatsappRepeatEveryDays?: number;
  omarEnabled: boolean;
  omarSendTime: string;
  omarRecipientPhone: string;
  omarIncludeZeroBalance: boolean;
  dailyReportEnabled: boolean;
  dailyReportScheduleTime: string;
  dailyReportTargetPhone: string;
  dailyReportAutoDownload: boolean;
  smsEnabled?: boolean;
  smsSendTime?: string;
  smsSimSlot?: 'default' | 'sim1' | 'sim2';
  smsDelaySec?: number;
  smsTargetMode?: 'due_scheduled' | 'all_debtors';
  smsMessageTemplate?: string;
  autoTextStateJson?: string;
  updatedAtMs?: number;
}

export const DEFAULT_AUTO_SCHEDULE_SETTINGS: AutoScheduleSettings = {
  whatsappEnabled: true,
  whatsappSendTime: '19:00',
  whatsappChannel: 'whatsapp',
  whatsappDelaySec: 6,
  whatsappIncludeAmount: true,
  whatsappRepeatMode: 'daily',
  whatsappRepeatWeekDays: [6, 0, 1, 2, 3, 4],
  whatsappRepeatEveryDays: 1,
  omarEnabled: true,
  omarSendTime: '20:00',
  omarRecipientPhone: '777853253',
  omarIncludeZeroBalance: true,
  dailyReportEnabled: true,
  dailyReportScheduleTime: '23:59',
  dailyReportTargetPhone: '+967771418679',
  dailyReportAutoDownload: true,
  smsEnabled: false,
  smsSendTime: '18:30',
  smsSimSlot: 'default',
  smsDelaySec: 6,
  smsTargetMode: 'due_scheduled',
  smsMessageTemplate: 'أخي {{customerName}} عليكم {{balance}} نرجو السداد-AMH',
  autoTextStateJson: '',
  updatedAtMs: 0,
};

function sanitizeScheduleTimeStr(val: unknown, fallback: string): string {
  const s = typeof val === 'string' ? val.trim() : '';
  return /^\d{2}:\d{2}$/.test(s) ? s : fallback;
}

export function normalizeAutoScheduleSettings(
  raw: unknown,
  fallback: AutoScheduleSettings = DEFAULT_AUTO_SCHEDULE_SETTINGS
): AutoScheduleSettings {
  const src = raw && typeof raw === 'object' ? (raw as Partial<AutoScheduleSettings>) : {};
  const delayNum = Number(src.whatsappDelaySec);
  const smsDelayNum = Number(src.smsDelaySec);
  const updatedMsNum = Number(src.updatedAtMs);
  return {
    whatsappEnabled:
      typeof src.whatsappEnabled === 'boolean' ? src.whatsappEnabled : fallback.whatsappEnabled,
    whatsappSendTime: sanitizeScheduleTimeStr(src.whatsappSendTime, fallback.whatsappSendTime),
    whatsappChannel:
      src.whatsappChannel === 'whatsapp_business' ? 'whatsapp_business' : 'whatsapp',
    whatsappDelaySec: Number.isFinite(delayNum)
      ? Math.min(120, Math.max(1, Math.round(delayNum)))
      : fallback.whatsappDelaySec,
    whatsappIncludeAmount:
      typeof src.whatsappIncludeAmount === 'boolean'
        ? src.whatsappIncludeAmount
        : fallback.whatsappIncludeAmount !== false,
    whatsappRepeatMode:
      src.whatsappRepeatMode === 'weekly_days' || src.whatsappRepeatMode === 'every_x_days'
        ? src.whatsappRepeatMode
        : 'daily',
    whatsappRepeatWeekDays: Array.isArray(src.whatsappRepeatWeekDays)
      ? Array.from(
          new Set(
            src.whatsappRepeatWeekDays
              .map((d) => Number(d))
              .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
          )
        )
      : fallback.whatsappRepeatWeekDays || [6, 0, 1, 2, 3, 4],
    whatsappRepeatEveryDays: Number.isFinite(Number(src.whatsappRepeatEveryDays))
      ? Math.min(90, Math.max(1, Math.round(Number(src.whatsappRepeatEveryDays))))
      : fallback.whatsappRepeatEveryDays || 1,
    omarEnabled: typeof src.omarEnabled === 'boolean' ? src.omarEnabled : fallback.omarEnabled,
    omarSendTime: sanitizeScheduleTimeStr(src.omarSendTime, fallback.omarSendTime),
    omarRecipientPhone:
      typeof src.omarRecipientPhone === 'string' && src.omarRecipientPhone.trim()
        ? src.omarRecipientPhone.trim().slice(0, 40)
        : fallback.omarRecipientPhone,
    omarIncludeZeroBalance:
      typeof src.omarIncludeZeroBalance === 'boolean'
        ? src.omarIncludeZeroBalance
        : fallback.omarIncludeZeroBalance,
    dailyReportEnabled:
      typeof src.dailyReportEnabled === 'boolean'
        ? src.dailyReportEnabled
        : fallback.dailyReportEnabled,
    dailyReportScheduleTime: sanitizeScheduleTimeStr(
      src.dailyReportScheduleTime,
      fallback.dailyReportScheduleTime
    ),
    dailyReportTargetPhone:
      typeof src.dailyReportTargetPhone === 'string' && src.dailyReportTargetPhone.trim()
        ? src.dailyReportTargetPhone.trim().slice(0, 40)
        : fallback.dailyReportTargetPhone,
    dailyReportAutoDownload:
      typeof src.dailyReportAutoDownload === 'boolean'
        ? src.dailyReportAutoDownload
        : fallback.dailyReportAutoDownload,
    smsEnabled:
      typeof src.smsEnabled === 'boolean'
        ? src.smsEnabled
        : Boolean(fallback.smsEnabled),
    smsSendTime: sanitizeScheduleTimeStr(
      src.smsSendTime,
      fallback.smsSendTime || '18:30'
    ),
    smsSimSlot:
      src.smsSimSlot === 'sim1' || src.smsSimSlot === 'sim2' ? src.smsSimSlot : 'default',
    smsDelaySec: Number.isFinite(smsDelayNum)
      ? Math.min(120, Math.max(1, Math.round(smsDelayNum)))
      : fallback.smsDelaySec || 6,
    smsTargetMode: src.smsTargetMode === 'all_debtors' ? 'all_debtors' : 'due_scheduled',
    smsMessageTemplate:
      typeof src.smsMessageTemplate === 'string' && src.smsMessageTemplate.trim()
        ? src.smsMessageTemplate.trim().slice(0, 600)
        : fallback.smsMessageTemplate || 'أخي {{customerName}} عليكم {{balance}} نرجو السداد-AMH',
    autoTextStateJson:
      typeof src.autoTextStateJson === 'string'
        ? src.autoTextStateJson.slice(0, 80000)
        : fallback.autoTextStateJson || '',
    updatedAtMs:
      Number.isFinite(updatedMsNum) && updatedMsNum >= 0
        ? Math.floor(updatedMsNum)
        : fallback.updatedAtMs || 0,
  };
}

export interface ShareholderRecord {
  id: string;
  name: string;
  phone?: string;
  /** Share percentage from 0 to 100 (explicitly supports 0% non-profit-sharing / nominal contributor) */
  sharePercentage: number;
  capitalAmount: number;
  capitalCurrency?: CurrencyCode;
  accountCode?: string;
  notes?: string;
  createdAt?: string;
}

export type WhatsAppGroupBotTriggerMode = 'wake_word' | 'keywords' | 'all';

export const DEFAULT_WHATSAPP_GROUP_BOT_WAKE_WORDS: string[] = [
  'يامحاسب',
  'يا محاسب',
  'المحاسب',
  '@محاسب',
  '@المحاسب',
];

export interface WhatsAppGroupBotSettings {
  enabled: boolean;
  inviteUrl: string;
  groupJid?: string;
  groupName?: string;
  autoDailyBriefing: boolean;
  briefingTime: string;
  replyToAllMessages: boolean;
  triggerMode?: WhatsAppGroupBotTriggerMode;
  wakeWords?: string[];
  lastBriefingDate?: string;
}

export const DEFAULT_WHATSAPP_GROUP_INVITE_URL =
  'https://chat.whatsapp.com/FQcfoLD8eQvJntWWLzc5wf?s=cl&p=a&iam=2';

export const DEFAULT_WHATSAPP_GROUP_BOT_SETTINGS: WhatsAppGroupBotSettings = {
  enabled: true,
  inviteUrl: DEFAULT_WHATSAPP_GROUP_INVITE_URL,
  groupJid: '120363413979792664@g.us',
  groupName: 'مجموعة النظام',
  autoDailyBriefing: true,
  briefingTime: '09:30',
  replyToAllMessages: true,
  triggerMode: 'all',
  wakeWords: DEFAULT_WHATSAPP_GROUP_BOT_WAKE_WORDS,
  lastBriefingDate: '',
};

export type DailyAutoExpenseRuleType = 'salary' | 'maintenance_cost' | 'other_expense';

export interface DailyAutoExpenseRule {
  id: string;
  title: string;
  ruleType: DailyAutoExpenseRuleType;
  categoryId: string;
  employeeName?: string;
  monthlySalary?: number;
  dailyAmount: number;
  currency: CurrencyCode;
  accountCode: string;
  accountName: string;
  cashbox: CashboxType;
  enabled: boolean;
  lastPostedDate?: string;
  notes?: string;
}

export type BackupTriggerType = 'auto_daily' | 'manual' | 'pre_restore';
export type BackupRestoreMode = 'smart_merge' | 'replace' | 'replace_verbatim';

export interface RestoreWorkspaceStats {
  mode: BackupRestoreMode;
  addedRecords: number;
  updatedRecords: number;
  skippedDuplicates: number;
  renumberedConflicts: number;
  removedDuplicatesCount: number;
  totalFinalRecords: number;
  balanceChecksumBefore?: string;
  balanceChecksumAfter?: string;
  balanceChecksumMatched?: boolean;
}

export interface BackupCounts {
  accounts: number;
  parties: number;
  products: number;
  imeis: number;
  invoices: number;
  repairs: number;
  installments: number;
  vouchers: number;
  shiftCloses?: number;
  quotations?: number;
  auditLogs?: number;
  trashItems?: number;
}

export interface BackupManifestHeader {
  appVersion: string;
  createdAt: string;
  recordCounts: BackupCounts;
  totalRecords: number;
  balanceChecksum: string;
  includesAllCollections: boolean;
}

export type BackupIntegrityStatus = 'verified' | 'warning' | 'missing' | 'unknown';

export interface FullBackupPayload {
  schemaVersion: number;
  manifest?: BackupManifestHeader;
  exportedAt: string;
  backupDate: string;
  googleEmail?: string;
  platform: RuntimePlatform;
  deviceName?: string;
  appVersion?: string;
  checksumSha256?: string;
  balanceChecksum?: string;
  counts: BackupCounts;
  settings: Partial<WorkspaceSettings> | null;
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  shiftCloses?: ShiftCloseRecord[];
  quotations?: Quotation[];
  auditLogs?: AuditLogEntry[];
  trashItems?: TrashItem[];
  autoTextTemplates?: Record<string, string>;
  documentSequences?: Record<string, number>;
}

export interface CloudBackupManifest {
  id: string;
  ownerId: string;
  backupDate: string;
  backupTime: string;
  triggerType: BackupTriggerType;
  platform: RuntimePlatform;
  deviceName?: string;
  googleEmail?: string;
  appVersion?: string;
  checksumSha256?: string;
  integrityStatus?: BackupIntegrityStatus;
  counts: BackupCounts;
  sectionKeys: string[];
  totalRecords: number;
  status: 'completed';
  storageSource?: 'firestore' | 'relay' | 'unified';
  unifiedBackup?: boolean;
  sizeBytes?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LocalBackupSnapshot {
  id: string;
  ownerId: string;
  backupDate: string;
  backupTime: string;
  triggerType: BackupTriggerType;
  platform: RuntimePlatform;
  deviceName?: string;
  googleEmail?: string;
  appVersion?: string;
  checksumSha256?: string;
  integrityStatus?: BackupIntegrityStatus;
  counts: BackupCounts;
  totalRecords: number;
  sizeBytes: number;
  cloudSynced: boolean;
  cloudBackupId?: string;
  createdAtMs: number;
  payload: FullBackupPayload;
}

export type TrashEntityType =
  | 'invoice'
  | 'voucher'
  | 'party'
  | 'product'
  | 'repair'
  | 'installment'
  | 'account'
  | 'quotation';

export interface TrashItem {
  id: string;
  ownerId: string;
  entityType: TrashEntityType;
  originalId: string;
  title: string;
  subtitle?: string;
  amountSummary?: string;
  deletedBy: string;
  deletedAt: string;
  expiresAtMs: number;
  payload: Record<string, unknown>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type SelfAuditSeverity = 'critical' | 'warning' | 'info';

export interface SelfAuditFinding {
  id: string;
  category:
    | 'duplicates'
    | 'party_balance'
    | 'cashbox_balance'
    | 'inventory'
    | 'invoice_math'
    | 'repair_math';
  severity: SelfAuditSeverity;
  title: string;
  details: string;
  entityType?: 'party' | 'account' | 'product' | 'invoice' | 'voucher' | 'repair';
  entityId?: string;
  currency?: CurrencyCode;
  expectedValue?: number;
  actualValue?: number;
  autoFixable?: boolean;
  duplicateIds?: string[];
  duplicateKind?: 'duplicate_voucher' | 'duplicate_invoice' | 'orphan_voucher' | 'misposted_cashbox';
  accountCode?: string;
}

export interface SelfAuditReport {
  checkedAt: string;
  totalChecks: number;
  criticalCount: number;
  warningCount: number;
  findings: SelfAuditFinding[];
}

export interface EditConflictPending {
  id: string;
  collection: 'products' | 'parties' | 'accounts' | 'invoices' | 'vouchers' | 'repairs';
  docId: string;
  recordLabel: string;
  localEditedAtMs: number;
  remoteUpdatedAtMs: number;
  summary: string;
}

export interface NumberConflictEvent {
  id: string;
  entityType: 'invoice' | 'voucher';
  docId: string;
  oldNo: string;
  newNo: string;
  sourcePlatform: RuntimePlatform;
  resolvedAt: string;
}

// Arabic Display Labels & Helpers
export const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  YER: 'ر.ي',
  SAR: 'ر.س',
  USD: '$',
};

export const CURRENCY_NAMES: Record<CurrencyCode, string> = {
  YER: 'ريال يمني (YER)',
  SAR: 'ريال سعودي (SAR)',
  USD: 'دولار أمريكي (USD)',
};

export const WAREHOUSE_LABELS: Record<WarehouseCode, string> = {
  main: 'المستودع الرئيسي',
  mohsen: 'مخزن محسن',
};

export const CATEGORY_LABELS: Record<ProductCategory, string> = {
  smartphone: 'هواتف ذكية',
  electronics: 'إلكترونيات وأجهزة',
  spare_part: 'قطع غيار صيانة',
  accessory: 'إكسسوارات وشواحن',
};

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  asset: 'الأصول',
  liability: 'الخصوم والالتزامات',
  equity: 'حقوق الملكية',
  revenue: 'الإيرادات',
  expense: 'المصروفات والتكاليف',
};

export const PRICE_TIER_LABELS: Record<PriceTier, string> = {
  retail: 'مفرق (تجزئة)',
  semi_wholesale: 'نصف جملة',
  wholesale: 'جملة',
};

export const IMEI_STATUS_LABELS: Record<ImeiStatus, string> = {
  in_stock: 'متوفر بالمخزون',
  sold: 'تم البيع',
  in_repair: 'في ورشة الصيانة',
  returned: 'مرتجع',
  defective: 'تالف / عطل مصنعي',
};

export const INVOICE_TYPE_LABELS: Record<InvoiceType, string> = {
  sale: 'فاتورة مبيعات',
  purchase: 'فاتورة مشتريات',
  sale_return: 'مرتجع مبيعات',
  purchase_return: 'مرتجع مشتريات',
};

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'نقدي',
  card: 'بطاقة / تحويل بنكي',
  credit: 'آجل (ذمم)',
  installment: 'تقسيط شهري',
};

export const REPAIR_CARD_TYPE_LABELS: Record<RepairCardType, string> = {
  device: 'بطاقة صيانة جهاز',
  part: 'بطاقة صيانة قطعة',
  warranty_return: 'بطاقة مرتجع ضمان',
};

export const REPAIR_STATUS_LABELS: Record<RepairStatus, string> = {
  received: 'تم الاستلام',
  diagnosing: 'قيد الفحص الفني',
  waiting_parts: 'بانتظار قطع غيار',
  in_progress: 'قيد الإصلاح',
  ready: 'جاهز للتسليم',
  delivered: 'تم التسليم',
  unrepairable: 'غير قابل للإصلاح',
};

export const VOUCHER_TYPE_LABELS: Record<VoucherType, string> = {
  receipt: 'سند قبض',
  payment: 'سند دفع',
  journal: 'سند قيد يومية',
  opening: 'قيد افتتاحي',
};

export interface ExpenseCategoryDef {
  id: string;
  label: string;
  accountCode: string;
  accountName: string;
  isPayroll?: boolean;
}

export const EXPENSE_CATEGORIES: ExpenseCategoryDef[] = [
  { id: 'salary', label: 'رواتب الموظفين', accountCode: '5201', accountName: 'رواتب وأجور الموظفين', isPayroll: true },
  { id: 'advance', label: 'سلفة موظف', accountCode: '5205', accountName: 'سلف وعهد الموظفين', isPayroll: true },
  { id: 'maintenance_costs', label: 'تكاليف الصيانة', accountCode: '5210', accountName: 'تكاليف الصيانة' },
  { id: 'home_expense', label: 'مصروف البيت', accountCode: '5211', accountName: 'مصروف البيت' },
  { id: 'rent', label: 'إيجار المحل', accountCode: '5202', accountName: 'إيجار ومرافق المحل' },
  { id: 'electricity', label: 'كهرباء ومياه', accountCode: '5203', accountName: 'مصاريف الكهرباء والمياه' },
  { id: 'internet', label: 'إنترنت واتصالات', accountCode: '5204', accountName: 'مصاريف الإنترنت والاتصالات' },
  { id: 'shop_maint', label: 'صيانة وتشغيل المحل', accountCode: '5206', accountName: 'صيانة وتشغيل المحل' },
  { id: 'transport', label: 'مواصلات ونقل وشحن', accountCode: '5207', accountName: 'مصاريف النقل والمواصلات' },
  { id: 'marketing', label: 'دعاية وتسويق', accountCode: '5208', accountName: 'مصاريف الدعاية والتسويق' },
  { id: 'misc', label: 'مصروفات نثرية وأخرى', accountCode: '5209', accountName: 'مصروفات عمومية ونثرية' },
];

export const DEFAULT_DAILY_AUTO_EXPENSES: DailyAutoExpenseRule[] = [
  {
    id: 'emp_omar',
    title: 'راتب الموظف عمر (سحب يومي)',
    ruleType: 'salary',
    categoryId: 'salary',
    employeeName: 'عمر',
    monthlySalary: 120000,
    dailyAmount: 4000,
    currency: 'YER',
    accountCode: '5201',
    accountName: 'رواتب وأجور الموظفين',
    cashbox: 'main',
    enabled: true,
    lastPostedDate: '',
    notes: 'راتب شهري 120,000 ر.ي — يسحب يومياً 4,000 ر.ي تلقائياً',
  },
  {
    id: 'emp_iyad',
    title: 'معاش الموظف إياد (سحب يومي)',
    ruleType: 'salary',
    categoryId: 'salary',
    employeeName: 'إياد',
    monthlySalary: 30000,
    dailyAmount: 1000,
    currency: 'YER',
    accountCode: '5201',
    accountName: 'رواتب وأجور الموظفين',
    cashbox: 'main',
    enabled: true,
    lastPostedDate: '',
    notes: 'معاش شهري 30,000 ر.ي — يسحب يومياً 1,000 ر.ي تلقائياً',
  },
  {
    id: 'mnt_dinner',
    title: 'عشاء — تكاليف الصيانة',
    ruleType: 'maintenance_cost',
    categoryId: 'maintenance_costs',
    employeeName: '',
    monthlySalary: 0,
    dailyAmount: 1300,
    currency: 'YER',
    accountCode: '5210',
    accountName: 'تكاليف الصيانة',
    cashbox: 'main',
    enabled: true,
    lastPostedDate: '',
    notes: 'مصروف عشاء يومي ضمن تكاليف الصيانة',
  },
];

export function normalizeDailyAutoExpenses(
  raw: unknown,
  useDefaultsIfMissing = true
): DailyAutoExpenseRule[] {
  if (!Array.isArray(raw)) {
    return useDefaultsIfMissing ? DEFAULT_DAILY_AUTO_EXPENSES.map((r) => ({ ...r })) : [];
  }
  const seen = new Set<string>();
  const out: DailyAutoExpenseRule[] = [];
  for (let i = 0; i < Math.min(raw.length, 40); i++) {
    const item = raw[i] as Partial<DailyAutoExpenseRule> | null | undefined;
    if (!item || typeof item !== 'object') continue;
    const rawId = String(item.id || `auto_rule_${i + 1}`)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 32);
    const id = rawId || `auto_rule_${i + 1}`;
    if (seen.has(id)) continue;
    seen.add(id);

    const ruleType: DailyAutoExpenseRuleType =
      item.ruleType === 'salary' || item.ruleType === 'maintenance_cost' || item.ruleType === 'other_expense'
        ? item.ruleType
        : item.categoryId === 'salary'
        ? 'salary'
        : item.categoryId === 'maintenance_costs'
        ? 'maintenance_cost'
        : 'other_expense';

    const matchedCat =
      EXPENSE_CATEGORIES.find((c) => c.id === item.categoryId) ||
      EXPENSE_CATEGORIES.find((c) => c.accountCode === item.accountCode) ||
      (ruleType === 'salary'
        ? EXPENSE_CATEGORIES.find((c) => c.id === 'salary')
        : ruleType === 'maintenance_cost'
        ? EXPENSE_CATEGORIES.find((c) => c.id === 'maintenance_costs')
        : EXPENSE_CATEGORIES[EXPENSE_CATEGORIES.length - 1]) ||
      EXPENSE_CATEGORIES[0];

    const currency: CurrencyCode =
      item.currency === 'YER' || item.currency === 'SAR' || item.currency === 'USD'
        ? item.currency
        : 'YER';

    const cashbox: CashboxType = isCashboxType(item.cashbox) ? item.cashbox : 'main';
    const dailyAmount = Math.max(0, Number(item.dailyAmount) || 0);
    const monthlySalary = Math.max(0, Number(item.monthlySalary) || 0);

    out.push({
      id,
      title: String(item.title || matchedCat.label).trim().slice(0, 120) || matchedCat.label,
      ruleType,
      categoryId: matchedCat.id,
      employeeName: String(item.employeeName || '').trim().slice(0, 80),
      monthlySalary: Number(monthlySalary.toFixed(2)),
      dailyAmount: Number(dailyAmount.toFixed(2)),
      currency,
      accountCode: String(item.accountCode || matchedCat.accountCode).trim().slice(0, 20) || matchedCat.accountCode,
      accountName: String(item.accountName || matchedCat.accountName).trim().slice(0, 100) || matchedCat.accountName,
      cashbox,
      enabled: item.enabled !== false,
      lastPostedDate:
        typeof item.lastPostedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.lastPostedDate)
          ? item.lastPostedDate
          : '',
      notes: String(item.notes || '').trim().slice(0, 200),
    });
  }
  return out;
}

export const QUOTATION_STATUS_LABELS: Record<QuotationStatus, string> = {
  open: 'ساري / مفتوح',
  converted: 'تم التحويل لفاتورة',
  expired: 'منتهي الصلاحية',
  cancelled: 'ملغي',
};

export const AUDIT_ACTION_LABELS: Record<AuditActionType, string> = {
  create: 'إنشاء',
  update: 'تعديل',
  delete: 'حذف',
  shift_close: 'إقفال وردية',
  stock_audit: 'جرد مخزون',
  stock_transfer: 'تحويل مخزني',
  expense: 'مصروف / راتب',
  transfer: 'تحويل حسابات',
  quotation: 'عرض سعر',
  inventory_wac_recalculate: 'احتساب متوسط التكلفة المرجح',
};

export const ALL_CASHBOXES: CashboxType[] = [
  'main',
  'jeeb',
  'jawali',
  'jawali_customer',
  'onecash',
  'flousak',
  'abuomar',
  'kuraimi',
  'bank',
];

export const CASHBOX_LABELS: Record<CashboxType, string> = {
  main: 'الصندوق',
  jeeb: 'جيب',
  jawali: 'تاجر جوالي',
  jawali_customer: 'عميل جوالي',
  onecash: 'ون كاش',
  flousak: 'فلوسك',
  abuomar: 'أبو عمر للصرافة',
  kuraimi: 'الكريمي',
  bank: 'الذيب للصرافة',
};

export const CASHBOX_ACCOUNT_CODES: Record<CashboxType, string> = {
  main: '1101',
  bank: '1103',
  jeeb: '1104',
  jawali: '1105',
  jawali_customer: '1110',
  onecash: '1106',
  flousak: '1107',
  abuomar: '1108',
  kuraimi: '1109',
};

const LEGACY_BANK_ACCOUNT_NAMES = new Set([
  'الحساب البنكي ونقاط البيع',
  'الحساب البنكي / الشبكة',
  'الحساب البنكي / الشبكه',
  'الحساب البنكي الشبكة',
  'الحساب البنكي الشبكه',
  'الحساب البنكي',
  'الشبكة',
  'الشبكه',
  'البنك',
]);

export function isLegacyBankAccountName(name?: string): boolean {
  const norm = String(name || '').trim().replace(/\s+/g, ' ');
  return LEGACY_BANK_ACCOUNT_NAMES.has(norm);
}

export function isDheebExchangeAccountName(name?: string): boolean {
  const norm = String(name || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/أ|إ|آ/g, 'ا')
    .replace(/ه$/g, 'ة');
  return norm === 'الذيب للصرافة' || norm === 'الذيب للصرافه' || norm === 'صندوق الذيب للصرافة' || norm === 'الذيب';
}

export function isCashboxType(val: unknown): val is CashboxType {
  return typeof val === 'string' && (ALL_CASHBOXES as string[]).includes(val);
}

export function getCashboxAccountCode(cashbox?: CashboxType | string): string {
  if (cashbox && isCashboxType(cashbox)) {
    return CASHBOX_ACCOUNT_CODES[cashbox];
  }
  return '1101';
}

export function getCashboxByAccountCode(code: string): CashboxType | undefined {
  return ALL_CASHBOXES.find((cb) => CASHBOX_ACCOUNT_CODES[cb] === code);
}

export const DEBT_FREQUENCY_LABELS: Record<DebtReminderFrequency, string> = {
  none: 'متوقف',
  daily: 'كل يوم',
  every_2_days: 'كل يومين',
  weekly: 'كل أسبوع',
  monthly: 'كل شهر',
};

export const DEBT_CHANNEL_LABELS: Record<DebtReminderChannel, string> = {
  whatsapp: 'واتساب',
  sms: 'رسائل نصية SMS',
  both: 'واتساب + رسائل نصية',
};

export const LATEST_APP_VERSION = '2.51.0';

function getRuntimeLiveAppVersion(): string {
  try {
    if (
      typeof __AMH_BUILD_VERSION__ === 'string' &&
      __AMH_BUILD_VERSION__.trim().length > 0
    ) {
      return __AMH_BUILD_VERSION__.trim();
    }
  } catch {
    // Node/script runtime without Vite define
  }
  return LATEST_APP_VERSION;
}

function compareSemverStrings(a: string, b: string): number {
  const pa = a.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function resolveLatestAppVersion(stored?: string): string {
  const live = getRuntimeLiveAppVersion();
  const clean = (stored || '').trim();
  if (!clean) return live;
  return compareSemverStrings(clean, live) >= 0 ? clean : live;
}

export const BUILTIN_APP_UPDATES: AppUpdateEntry[] = [
  {
    id: 'upd-2510',
    version: '2.51.0',
    date: '2026-12-26',
    title: 'توحيد السيرفر للكمبيوتر والهاتف + استعادة النسخ عبر البلوتوث و Google Drive + عرض كل حركات النظام في الـ APK',
    details:
      '• قفل الكمبيوتر (EXE) والهاتف (APK) على نفس سيرفر البيانات الموحد ومزامنة حية عبر Relay المضغوط بدون الاعتماد على حصة Firestore.\n• تفعيل استعادة النسخ الاحتياطية (.json.gz و .json) بحذافيرها 100% من مجلد «محاسب AMH» في Google Drive ومن ملفات الهاتف المستلمة عبر البلوتوث أو واتساب أو التنزيلات (حتى بدون إنترنت) مع حساب فوري للأرصدة بدقة 0.00.\n• إظهار كل حركات النظام في تطبيق الأندرويد (مبيعات، مشتريات، مرتجع، قبض، صرف، تحويل، افتتاحي، صيانة، أقساط) مع شاشة تفاصيل كاملة، وتعديل آمن للسندات بتأكيد الخطر، وتحسين ثبات إغلاق الويندوز EXE وتجديد واتساب التلقائي.',
    target: 'all',
  },
  {
    id: 'upd-2500',
    version: '2.50.0',
    date: '2026-12-25',
    title: 'تغليف ويندوز EXE مستقل 100% + تخزين دائم موحّد + إصلاح جذري لرفع Google Drive والتنظيف الذكي',
    details:
      '• تحويل برنامج AMH للمحاسبة إلى نافذة ويندوز مستقلة بالكامل (Win32 + WebView2 بأيقونة AMH وهوية شريط المهام وخلفية #0B0D11 بدون أدوات متصفح أو قوائم DevTools أو نوافذ تأكيد المغادرة) مع ضبط حدود النافذة تلقائياً داخل مساحة الشاشة.\n• توحيد التخزين الدائم وملف WebView2 والنسخ الاحتياطية المضغوطة (.json.gz) داخل %LOCALAPPDATA%\\AMH-Accounting\\Data مع ترحيل آمن وغير تدميري من المسارات السابقة وحفظ فوري عند إغلاق البرنامج عبر keepalive/sendBeacon.\n• إضافة نقطة /oauth-callback للعودة السلسة من متصفح Google، وفصل رفع النسخ إلى مجلد «محاسب AMH» على Google Drive تماماً عن حصة Firestore ووضع السحابة، مع منع مسح الرمز الصالح وتفعيل التنظيف الذكي (24 ساعية + 14 يومية + شهرية مع حماية _PINNED_).',
    target: 'all',
  },
  {
    id: 'upd-2490',
    version: '2.49.0',
    date: '2026-12-25',
    title: 'تبويبات وواجهات مدمجة 100% في تطبيق الويندوز EXE + مزامنة البيانات فقط سحابياً + إصلاح جذري لربط Google و Drive',
    details:
      '• تضمين كافة التبويبات والواجهات والأصول والخطوط محلياً بنسبة 100% داخل حزمة Windows EXE (تشغيل لحظي بدون أي جلب للصفحات من الخادم)، مع حصر حركة الشبكة في مزامنة البيانات المضغوطة فقط وبث SSE فوري بدون تقطيع (/api/sync/events و /api/relay/events).\n• إصلاح شامل لربط حساب Google و Google Drive («محاسب AMH») داخل نسخة الكمبيوتر عبر جسر المتصفح الخارجي وحفظ حالة الرمز وتجديده صامتاً قبل الانتهاء بـ 10 دقائق مع إعادة محاولة تلقائية عند 401/403 ومنع عودة التركيز الخاطئ لتبويب المتصفح.\n• توحيد أناقة ووضوح شاشات تسجيل الدخول والجسر السحابي بنظام Obsidian-Gold Pro بدون تنافر لوني مع رسائل تشخيصية عربية واضحة وزر إعادة محاولة مباشر.',
    target: 'all',
  },
  {
    id: 'upd-2480',
    version: '2.48.0',
    date: '2026-12-25',
    title: 'التصميم التنفيذي Obsidian-Gold Pro + شريط جانبي ذكي ولوحة أوامر Ctrl+K وغلاف Windows 11 أصلي',
    details:
      '• ترقية غلاف تطبيق Windows EXE ليعمل بشاشة ترحيب فورية وتنسيق داكن أصلي في Windows 11 بدون أي وميض أبيض مع حفظ موضع وحجم النافذة ودعم دقة العرض العالية PerMonitorV2 وتسريع GPU.\n• اعتماد نظام التصميم Obsidian-Gold Pro (#0B0D11 / #12161F / #D4AF37) مع محاذاة الأرقام الدقيقة tabular-nums وترويسات الجداول الثابتة وتأثيرات التحميل والتنبيهات السريعة.\n• إضافة الشريط الجانبي القابل للطي على سطح المكتب، شريط الحالة السفلي الحي، ولوحة الأوامر السريعة Ctrl+K للتنقل الفوري والبحث عن العملاء والموردين والأصناف.\n• دعم كامل لإغلاق النوافذ المنبثقة والمعاينات عبر مفتاح Esc مع الحفاظ على جميع اختصارات F1–F12.',
    target: 'all',
  },
  {
    id: 'upd-2465',
    version: '2.46.5',
    date: '2026-12-25',
    title: 'بوابة تأكيد الإرسال «نعم / لا» + مطابقة الأرصدة 0.00 + تحصين النماذج ونوافذ الهاتف',
    details:
      '• إضافة نافذة تأكيد تفاعلية («نعم، إرسال» / «لا، إلغاء») مع معاينة المستلم والنص عبر كافة مسارات إرسال الواتساب والرسائل النصية والتذكير التلقائي وكشوف الحسابات والفواتير قبل تنفيذ أي إرسال.\n• القضاء على تذبذب المزامنة وتوحيد مطابقة الأرصدة بدقة 0.00 عبر التقارير والكشوفات ومحرك الحسابات مع خفض عتبة المدقق الذاتي إلى 0.01 واستبعاد السجلات المحذوفة ناعماً وحفظ لقطة سعر الصرف التاريخي.\n• التحقق الصارم من صحة المدخلات في الفواتير والمخزون والأقساط والصيانة وتحصيل الديون ومنع القيم السالبة أو الفارغة.\n• تحسين كافة النوافذ المنبثقة على الهاتف والطباعة الحرارية لتعمل بتمرير داخلي مريح وأزرار إغلاق متجاوبة، ومزامنة إصدار الخادم والحزم.',
    target: 'all',
  },
  {
    id: 'upd-2430',
    version: '2.43.0',
    date: '2026-12-23',
    title: 'المعمارية المحلية بالكامل (Local-First) + نسخ سحابي تلقائي كل ساعة إلى Google Drive + مزامنة أحادية بدون تكرار',
    details:
      '• تشغيل محلي فوري بالكامل لكل التبويبات والواجهات والأصول عبر ذاكرة PWA المحلية (StaleWhileRevalidate) وقاعدة IndexedDB لتصفح لحظي (0ms) بدون انتظار الإنترنت.\n• فرض مزامنة أحادية صارمة (الكمبيوتر → الهاتف فقط): حظر الكتابة من الهاتف نهائياً على خادم المزامنة، ومنع الكمبيوتر من سحب أي بيانات قديمة من الهاتف إلا في حالة الاستعادة الكارثية عند فراغ الكمبيوتر.\n• إضافة زر «حذف بيانات الهاتف وجلب الكمبيوتر فقط» مع نافذة تأكيد داخل التطبيق ومحرك منع التكرار الصارم (Map<id> + رقم المستند ونوعه) بحيث لا تتكرر أي فاتورة أو سند أو عميل مهما تكرر الجلب.\n• استبدال ذري آمن على خادم Relay عند الدفع من الكمبيوتر (/api/relay/replace-snapshot) لضمان تطابق الخادم والهاتف 100% مع نسخة الكمبيوتر.\n• نسخ احتياطي سحابي تلقائي كل ساعة (60 دقيقة) من الكمبيوتر إلى مجلد «محاسب AMH» في Google Drive مع إظهار وقت آخر نسخة، زر «نسخ احتياطي الآن»، وقائمة «استعادة من جوجل درايف» مرتبة من الأحدث مع نسخة أمان تلقائية قبل الاستعادة.',
    target: 'all',
  },
  {
    id: 'upd-2420',
    version: '2.42.0',
    date: '2026-12-23',
    title: 'محرك الأرصدة الموحد عالي الدقة (Single Source of Truth) + تسوية تلقائية صامتة + بصمة مطابقة الهاتف والكمبيوتر',
    details:
      '• إنشاء محرك أرصدة مركزي واحد (src/utils/balanceEngine.ts) بحسابات الأعداد الصحيحة الدقيقة (Fixed-Point Cents) لإلغاء أي تراكم كسور عشرية أو انجراف في الأرصدة عبر كل الشاشات.\n• فصل كامل وصارم للعملات (YER / SAR / USD) في كل حساب وعميل ومورد وصندوق، مع تمييز أي إجمالي مجمّع بعبارة «المعادل التقديري»، واستبعاد السجلات المحذوفة ناعماً (isDeleted) في جميع الحسابات والكشوفات والتقارير.\n• عرض بطاقات «لنا — ذمم العملاء» و«علينا — ذمم الموردين والدائنين» بعملات مفصولة مباشرة في لوحة التحكم، وإظهار «الرصيد السابق» و«الرصيد الحالي» في معاينة الفواتير والسندات مباشرة من المحرك الموحد.\n• تشغيل تسوية وإعادة وزن الأرصدة تلقائياً وبصمت في الخلفية على الكمبيوتر عند التشغيل وبعد أي تعديل أو حذف أو استعادة نسخة احتياطية (بدون زر يدوي ودون استهلاك حصة Firestore).\n• مزامنة بصمة مطابقة الأرصدة (balanceChecksum) عبر خادم Relay للتأكد من تطابق الكمبيوتر والهاتف بدقة 0.00.',
    target: 'all',
  },
  {
    id: 'upd-2414',
    version: '2.41.4',
    date: '2026-12-23',
    title: 'ترقية مجانية بالكامل: تخزين مضغوط غير متزامن، مزامنة الفروقات (Delta Sync)، إعادة تنشيط تلقائية، وحماية المسارات',
    details:
      '• استبدال كتابة ملف relay-state.json المتزامنة بتخزين مضغوط (gzip) غير متزامن وذري بفترة تجميع 3 ثوانٍ مع ترحيل تلقائي آمن للملف القديم.\n• تفعيل ضغط HTTP gzip للطلبات والاستجابات وإضافة رقم المراجعة التصاعدي (rev) لمزامنة الفروقات فقط عبر /api/relay/delta وتوفير أكثر من 90% من الباندويث.\n• إعادة تنشيط تلقائية للخادم من الكمبيوتر عند إعادة تشغيل الحاوية (serverRev === 0) مع إشعار هادئ، وتقليل الفحوصات التلقائية الثقيلة على Firestore للحفاظ على الباقة المجانية.\n• إضافة زر نسخة احتياطية يومية مضغوطة (.json.gz) مع دعم الاستعادة المباشرة للملفات المضغوطة، وتأمين مسارات المزامنة والنسخ الاحتياطي بالتحقق من الرمز أو المفتاح السري.\n• عرض تحذير واضح باللون الأحمر عند الاتصال برابط تطوير (ais-dev) مع التوصية بالرابط الدائم الموحد (ais-pre)، وإضافة حقول الحذف الناعم (isDeleted/deletedAt) ولقطة سعر الصرف التاريخية (exchangeRateAtTime) للفواتير والسندات.',
    target: 'all',
  },
  {
    id: 'upd-2400',
    version: '2.40.0',
    date: '2026-12-23',
    title: 'إصلاح جذري للنسخ الاحتياطي الموحد ودفع بيانات الكمبيوتر وجلب البيانات على الهاتف',
    details:
      '• إصلاح رفض قواعد Firestore للنسخ الاحتياطي (حذف الحقول غير المعتمدة من الحمولة وكتابة الفهرس في الدفعة الأولى) مع إظهار تفاصيل الخطأ الحقيقية بدلاً من التجاهل الصامت.\n• تفعيل النسخ الاحتياطي المتوازي على الخادم المباشر (Relay) وتحديث CORS لدعم الحذف الموحد، ومنع القفل اليومي المبكر عند فشل الرفع.\n• جعل زر الدفع في الكمبيوتر يدفع كامل البيانات (بما فيها التعديلات وسجلات الحذف والإعدادات) إلى الخادم المباشر دائماً حتى لو توقفت حصة Firestore.\n• تحسين جلب البيانات في الهاتف (وضع القراءة فقط) ليطلب لقطة حديثة كاملة عند الطلب ويعتمد بيانات الكمبيوتر مع إخفاء أزرار الرفع والتعديل.\n• عرض عنوان خادم المزامنة الفعلي داخل نافذة الحالة لكشف أي اختلاف رابط بين تطبيق الكمبيوتر (EXE) وتطبيق الهاتف (APK).',
    target: 'all',
  },
  {
    id: 'upd-2390',
    version: '2.39.0',
    date: '2026-12-23',
    title: 'ضبط ومطابقة أرصدة الحسابات عبر الكشوفات والتحصيل والهاتف وتأمين وضع العرض فقط وحماية تعديل السندات',
    details:
      '• توحيد مصدر أرصدة الحسابات عبر كشف الحساب، تحصيل الديون، العملاء والموردين، وشاشة الهاتف بالاعتماد الكامل على دفتر الأستاذ متعدد العملات وإزالة أي قراءات قديمة.\n• فصل أوراق الصيانة غير المرحّلة كصفوف معلوماتية في كشف العميل الفردي حتى يطابق الرصيد النهائي رصيد التحصيل والهاتف تماماً، مع تمييز «صافي الحركات المفلترة» عن «الرصيد الفعلي للحساب».\n• إصلاح اكتشاف الهاتف لمنع تفعيل وضع القراءة فقط على أجهزة الكمبيوتر ذات الشاشات اللمسية أو النوافذ الصغيرة، وتعزيز حماية النسخ الاحتياطي.\n• حماية التعديل السريع للسندات المركبة ومتعددة العملات داخل كشف الحساب وموازنة فروقات التقريب تلقائياً، وإخفاء أزرار الإنشاء والاستيراد على الهاتف.\n• إضافة تنبيه اقتطاع واضح في الطباعة الحرارية عند تجاوز 150 حركة وإرشاد بحث الأصناف عند تجاوز 200 صنف وإزالة تثبيت لوحة الفلاتر الكاملة على الشاشات القصيرة.',
    target: 'all',
  },
  {
    id: 'upd-2380',
    version: '2.38.0',
    date: '2026-12-23',
    title: 'تفعيل وضع العرض فقط على الهاتف (جلب وعرض البيانات فقط بدون أي إضافة أو تعديل أو حذف)',
    details:
      '• تحويل الهاتف وتطبيق الأندرويد ومتصفح الجوال إلى وضع قراءة وجلب فقط بحيث لا يُسمح بأي إضافة أو تعديل أو حذف أو رفع نسخ احتياطية أو تشغيل مهام محاسبية تلقائية من الهاتف.\n• منع أي إرسال بيانات صادر من الهاتف إلى خادم المزامنة المباشرة أو السحابة مع إبقاء الجلب اللحظي وتحديث البيانات من الكمبيوتر فعّالين بالكامل.\n• إضافة شريط واضح «وضع العرض فقط على الهاتف» مع زر تحديث فوري للبيانات وإشعار تنبيهي عند أي محاولة تعديل، وإخفاء زر التعديل داخل نافذة عرض المستندات في كشف الحساب على الهاتف مع الإبقاء على الطباعة وPDF.',
    target: 'all',
  },
  {
    id: 'upd-2370',
    version: '2.37.0',
    date: '2026-12-23',
    title: 'ترقية تبويب كشف الحساب الشامل بالفلاتر المتكاملة وفتح وتعديل الفواتير والسندات والصيانة مباشرة داخل الكشف',
    details:
      '• توسيع نطاق الحساب في تبويب «كشف الحساب» ليشمل كل الحسابات، كل العملاء، عميل محدد، كل الصناديق، صندوق محدد، كل الموردين، مورد محدد، المصروفات وتكاليف الصيانة والرواتب، أو حساب عام محدد مع بحث عربي مرن (توحيد أ/إ/آ، ة/ه، ى/ي).\n• إضافة فلاتر متعددة الاختيار لأنواع الحركات (فواتير البيع، فواتير الشراء، المرتجعات، السندات، حركات الأصناف مع اختيار صنف محدد، تحصيل الديون، أوراق الصيانة)، بالإضافة إلى فلتر نوع الدفع (نقداً/آجل)، العملة، والفترة الزمنية السريعة (اليوم، هذا الأسبوع، هذا الشهر، الشهر الماضي، الكل).\n• فتح ومعاينة وتعديل وطباعة (A4 وحراري وPDF) أي فاتورة أو مرتجع أو سند أو ورقة صيانة مباشرة في نافذة داخل الكشف دون مغادرة التبويب أو فقدان الفلاتر أو موضع التمرير، مع تحديث الأرصدة والجدول تلقائياً فور الحفظ.',
    target: 'all',
  },
  {
    id: 'upd-2360',
    version: '2.36.0',
    date: '2026-12-23',
    title: 'تبويب كشف الحساب الكامل + تحميل PDF شامل لكل الأقسام وإصلاح PDF للهاتف + مزامنة مستمرة ونسخة جوجل موحدة',
    details:
      '• إضافة تبويب مستقل وكامل «كشف الحساب» بجميع الفلاتر (العملاء، الموردون، الصناديق، الحسابات العامة، الفترة السريعة، العملة، نوع المستند، مدين/دائن، نطاق المبلغ، البحث والترتيب) مع فتح الفاتورة أو السند مباشرة من أي صف.\n• إضافة تحميل PDF عربي RTL مباشر لكل التقارير والحركات والمبيعات والفواتير والمخزون والأطراف والسندات والصيانة والأقساط وIMEI مع إبقاء الأرباح مخفية في حركة الأصناف.\n• إصلاح تحميل وحفظ ملفات PDF على الهاتف وتطبيقات APK ومتصفحات الجوال (إصلاح اكتشاف WebView، مهلة آمنة للروابط، وتفريغ ذاكرة الرسم لكل صفحة).\n• تقوية المزامنة المباشرة بين الهاتف والكمبيوتر لتستمر كل 10 ثوانٍ حتى عند توقف حصة Firestore، وتوحيد النسخ الاحتياطية لحساب جوجل مع مرآة مباشرة تتيح الاستعادة بالدمج الذكي على جميع الأجهزة دون مسح أي بيانات.',
    target: 'all',
  },
  {
    id: 'upd-2350',
    version: '2.35.0',
    date: '2026-12-22',
    title: 'تطبيق سطح المكتب الأصلي C++ بنفس واجهة الويب + تسريع البيانات الضخمة + ترقية Setup وتوحيد البيانات',
    details:
      '• حذف مشروع C# بالكامل واستبداله بحزمة C++17 أصلية (Win32 + WebView2) تعرض نفس واجهة وتصميم تطبيق الويب الرئيسي مباشرة مع خادم محلي متعدد الخيوط ومحرك طباعة حرارية ومكتبية Winspool.\n• تسريع الجداول والأداء على البيانات الضخمة: تفعيل ذاكرة قراءة مخزّنة حسب رقم الإصدار، تأجيل الحفظ الخلفي على القرص خارج خيط الواجهة، وإضافة الترقيم التدريجي والبحث المؤجل في الصيانة والأرقام التسلسلية والتقارير والأقساط لمنع أي تشنج.\n• توحيد قاعدة بيانات Setup EXE ونسخة C++ (%LOCALAPPDATA%\\Programs\\AMH-Accounting\\data و %LOCALAPPDATA%\\AMH-Edge-Direct) مع تطبيق الويب وحماية السجلات المسحوبة عبر خادم المزامنة المباشرة من الحذف قبل رفعها لـ Firestore.\n• ترقية مُنشئ AMH-Accounting-Setup.exe ليقرأ الإصدار تلقائياً ويعمل بمسارات خلفية غير مجمّدة للنافذة مع ترشيد كتابة النسخ اليومية على القرص.',
    target: 'all',
  },
  {
    id: 'upd-2340',
    version: '2.34.0',
    date: '2026-12-22',
    title: 'إصلاح شامل لمزامنة الكمبيوتر والهاتف (الكمبيوتر أساسي والهاتف يجلب جميع البيانات تلقائياً)',
    details:
      '• توجيه تطبيق الأندرويد (APK) وتطبيق سطح المكتب (EXE) مباشرة إلى الخادم السحابي الحقيقي لمسارات المزامنة بدلاً من المسار المحلي المغلق، مع رفض ردود HTML الخاطئة قبل حذف عمليات صندوق الإرسال.\n• إصلاح بذرة خادم المزامنة (Relay) لتتحقق من عدد السجلات في كل قسم على حدة (الفواتير، السندات، الأصناف، الحسابات، الأطراف، الصيانة، التقسيط، IMEI) ودفع الأقسام الناقصة تلقائياً من الكمبيوتر الأساسي.\n• ترقية سحب الهاتف (Pull) ليكتشف أي نقص في الأعداد على الهاتف أو السحابة عبر فحص الأعداد الخفيف وسحب لقطة كاملة فورية من الكمبيوتر وFirestore، مع تفعيل المزامنة التلقائية عند فتح التطبيق والعودة من الخلفية وعودة الإنترنت.\n• توسيع حماية الكمبيوتر الأساسي في خادم المزامنة وقاعدة سطح المكتب لتشمل كافة السجلات المالية عند تعارض التوقيت أو الحذف، وتحديث تطبيق الويندوز C# لختم طابع المزامنة ودعم 150 بنداً وتجديد رمز الدخول تلقائياً.',
    target: 'all',
  },
  {
    id: 'upd-2330',
    version: '2.33.0',
    date: '2026-12-22',
    title: 'تطوير واجهة الهاتف لتكون أكثر سلاسة ووضوحاً بدون تداخل أرقام + شبكة العملات الثلاث الكاملة',
    details:
      '• إعادة هيكلة صفوف الحسابات في واجهة الهاتف بفصل الأرصدة بوضوح في الأعلى عن شريط الهاتف وأزرار الإجراءات السريعة (واتساب، SMS، اتصال، تعديل، + سند) لمنع أي تداخل بصري مع الأرقام.\n• استبدال شريط العملات المنزلِق بشبكة ثلاثية متساوية (يمني / سعودي / دولار) لعرض جميع العملات بالكامل دفعة واحدة دون قص على الشاشات الصغيرة.\n• تخفيف حدة التكدس في الشريط العلوي وشريط المزامنة، وتقليص زر العملية السريعة تلقائياً إلى زر دائري أنيق أثناء التمرير مع زيادة المسافة السفلية فوق شريط التنقل.\n• دعم السحب للأسفل لإغلاق القوائم والنوافذ السفلية بسلاسة عالية وحركات متسارعة عبر معالج الرسوميات.',
    target: 'all',
  },
  {
    id: 'upd-2320',
    version: '2.32.0',
    date: '2026-12-22',
    title: 'إصلاح شامل لموثوقية المزامنة ومنع فقدان السجلات + تأمين مسارات الذكاء الاصطناعي وSSE + رفع سعة بنود الفواتير والمخازن',
    details:
      '• حماية السجلات المالية المعلّقة (الفواتير، السندات، الصيانة، التقسيط، الحسابات، الأطراف، الأصناف) من انتهاء المهلة أو الحذف التلقائي مهما طالت مدة انقطاع الإنترنت.\n• توسيع سماحية فرق ساعة الأجهزة بين الهاتف والكمبيوتر إلى 5 دقائق مع إظهار تنبيه واضح لأي تعديل متعارض، وتحويل حفظ خادم المزامنة إلى كتابة لا متزامنة سريعة لا تعطّل الطلبات.\n• تمرير حقل lastEditedByDeviceId في مزامنة الفواتير، ورفع الحد الأقصى لبنود الفواتير وعروض الأسعار من 50 إلى 150 بنداً في قواعد الأمان والنسخ الاحتياطي، وحفظ كافة المخازن المعتمدة دون تقليص.\n• تأمين مسارات المحاسب الذكي واستيراد PDF بتوثيق Firebase Bearer Token واستبدال التوكن المباشر في روابط البث الحي SSE بتذكرة أحادية الاستخدام، ودعم صندوق الصيانة داخل أدوات المحاسب الذكي.',
    target: 'all',
  },
  {
    id: 'upd-2230',
    version: '2.23.0',
    date: '2026-12-19',
    title: 'إظهار رقم الإصدار أعلى القائمة وتحديثه ورفعه تلقائياً مع كل تعديل أو بناء جديد',
    details:
      '• عرض شارة رقم الإصدار الحالي بوضوح أعلى القائمة الرئيسية (كمبيوتر وجوال) وفي الشريط العلوي مع إمكانية الضغط عليها لفتح صفحة التحديثات.\n• تفعيل رفع رقم الإصدار تلقائياً مع كل تعديل وبناء جديد للنظام دون الحاجة لأي تعديل يدوي.\n• الحفاظ الكامل على جميع البيانات والفواتير والسندات السابقة دون أي حذف أو تغيير.',
    target: 'all',
  },
  {
    id: 'upd-2220',
    version: '2.22.0',
    date: '2026-12-19',
    title: 'ضبط وموازنة الطباعة الحرارية BIXOLON + إظهار إجمالي باقي الحساب الفعلي بجميع العملات + إخفاء إشعارات المزامنة المزعجة',
    details:
      '• ضبط توسيط ووزن الفواتير والسندات الحرارية على طابعات BIXOLON (80mm / 58mm) بهوامش أمان متساوية من اليمين واليسار لمنع أي قص في الأطراف، مع التفاف تلقائي للنصوص الطويلة وشريط أسود عالي الوضوح للإجمالي.\n• إظهار «إجمالي باقي الحساب (لكم/عليكم)» الفعلي للعميل أو المورد من كامل الحساب بجميع العملات (دولار/سعودي/يمني منفصلة) في الفواتير والسندات الحرارية والمعاينة.\n• إخفاء إشعارات ونوافذ المزامنة المزعجة على الكمبيوتر والهاتف مع استمرار المزامنة بهدوء في الخلفية وإمكانية الاطلاع على حالتها من أيقونة المزامنة عند الحاجة.\n• الحفاظ الكامل على جميع البيانات والفواتير والسندات والحسابات السابقة دون أي حذف أو تغيير.',
    target: 'all',
  },
  {
    id: 'upd-2210',
    version: '2.21.0',
    date: '2026-12-19',
    title: 'تحديث شامل: مزامنة AutoText الذكية وتجاوز امتلاء السحابة + استيراد الصنف السالب + تحسين الطباعة الحرارية وتقرير العملاء وإصلاح قيود الآجل والمطابقة',
    details:
      '• مزامنة فورية وقوية بين الهاتف والكمبيوتر حتى عند امتلاء حصة السحابة اليومية، مع مزامنة فورية لأي تعديل في AutoText أو جدولة الإرسال اليومي/الأسبوعي للواتساب والرسائل النصية وتطبيق التعديل مباشرة على الكمبيوتر.\n• استيراد سريع للمنتج عند بيع صنف رصيده بالسالب (رسالة نعم/لا → نافذة المورد والتاريخ والكمية والسعر → حفظ وإدراج فوري في الفاتورة).\n• تحسين تصميم الفواتير والسندات الحرارية وإظهار «إجمالي الفاتورة» و«إجمالي باقي الحساب» بوضوح.\n• إشعار لحظي لمدة ثانيتين بالرصيد المتبقي عند اختيار أي حساب أو عميل أو صندوق في سندات القبض والصرف.\n• تحسين فلترة وتقرير «إجمالي حسب العميل» في حركة الصنف وفصل العملات (دولار/يمني/سعودي) دون خلط.\n• إصلاح ترحيل المرتجعات والمبيعات الآجلة إلى ذمم العملاء بدلاً من الصندوق، واستبعاد القيود المعكوسة وإظهار تشخيص فارق مطابقة الصندوق، مع الحفاظ التام على جميع البيانات والحركات السابقة.\n• استكمال شجرة الحسابات وتعديل مكان وتفاصيل الحسابات والقيود الاحترافية والتحويل بين الحسابات والصناديق.',
    target: 'all',
  },
  {
    id: 'upd-2200',
    version: '2.20.0',
    date: '2026-12-18',
    title: 'إضافة صندوق «الذيب للصرافة» بين الصناديق وتعديل اسم الحساب البنكي / الشبكة إليه مع الحفاظ التام على جميع الحركات',
    details:
      'جعل «الذيب للصرافة» صندوقاً معتمداً يظهر مباشرة ضمن الصناديق والمحافظ والصرافة في جميع الشاشات والسندات والفواتير والتقارير واستيراد PDF، وتعديل مسمى «الحساب البنكي / الشبكة» (1103) إلى «الذيب للصرافة» تلقائياً مع الحفاظ الكامل على جميع الحركات والأرصدة والسندات السابقة دون حذف أو تعديل أي معاملة.',
    target: 'all',
  },
  {
    id: 'upd-2190',
    version: '2.19.0',
    date: '2026-12-18',
    title: 'توحيد المخزن الرئيسي عند البيع والشراء + مخزن محسن مستقل بالتحويل والطباعة الحرارية (قبض/صرف مخزني) + تسريع الحفظ الفوري والسلاسة',
    details:
      'إلغاء جميع المستودعات الفرعية وتوحيد البيع والشراء والصيانة في المستودع الرئيسي، مع إضافة مخزن مستقل باسم «مخزن محسن» مخصص للتحويل المخزني فقط ولا يدخل في البيع أو الشراء، ودعم الطباعة الحرارية الكاملة 80mm/58mm لسندات التحويل باسم «قبض مخزني» (من مخزن محسن إلى الرئيسي) و«صرف مخزني» (من الرئيسي إلى مخزن محسن)، بالإضافة إلى تسريع الحفظ الفوري، ونقل البروقرس العرضي لأعلى الشاشة وربطه بشاشة اختيار الأصناف، وتصفية مبيعات العميل بالمرتجع، وتكبير الحروف الإنجليزية للأصناف وبحث الكلمات دون ترتيب.',
    target: 'all',
  },
  {
    id: 'upd-2180',
    version: '2.18.0',
    date: '2026-12-18',
    title: 'إصلاح خطأ Failed to fetch في استيراد ملفات PDF + إضافة زر فتح الفاتورة الأصلية أو السند في تقارير الصنف',
    details:
      'إصلاح جذري لمشكلة Failed to fetch في استيراد الحسابات والمنتجات والفواتير والسندات من ملفات PDF عبر المعالجة السريعة بحدود زمنية آمنة والانتقال التلقائي للنص المحلي والخادم عند كبر الملف أو ضعف الشبكة، مع إضافة زر «فتح الفاتورة» و«فتح السند» و«فتح البطاقة» داخل تقارير حركة الصنف والأرباح ومطابقة الصندوق والتقرير اليومي مع نافذة معاينة كاملة وزر تعديل مباشر في الشاشة الأصلية.',
    target: 'all',
  },
  {
    id: 'upd-2170',
    version: '2.17.0',
    date: '2026-12-17',
    title: 'مزامنة فورية مباشرة حتى عند توقف السحابة + خيار SMS التلقائي بكشف الديون + تطوير الجدولة مثل AutoText.apk ومزامنة الإرسال التلقائي من الهاتف للكمبيوتر',
    details:
      'تفعيل محرك مزامنة لحظي مباشر (SSE + Delta Relay) يعمل فورياً بين الهاتف والكمبيوتر والويب حتى عند انتهاء الحصة اليومية للسحابة، مزامنة تلقائية فورية لتعديلات الإرسال التلقائي وجدولة الديون من الهاتف إلى الكمبيوتر، إضافة خيار صغير ومستقل لجدولة الرسائل النصية SMS (يومي / كل يومين / أسبوعي / متوقف) بجانب الإرسال في كشف الديون على الهاتف، وترقية تبويب الجدولة بتجربة AutoText.apk الكاملة مع تحسين سرعة وسلاسة تطبيق الهاتف.',
    target: 'all',
  },
  {
    id: 'upd-2160',
    version: '2.16.0',
    date: '2026-12-16',
    title: 'السماح بإضافة القطع والأصناف في الصيانة من أي مستودع وبكميات سالبة',
    details:
      'فتح اختيار وإضافة قطع الغيار والأصناف في ورشة الصيانة من جميع المستودعات (المستودع الرئيسي، مستودع قطع الغيار، صالة العرض) مع إظهار اسم المستودع والكمية المتوفرة والسماح بالإضافة والخصم من المخزون حتى لو كان الرصيد صفراً أو بالسالب.',
    target: 'all',
  },
  {
    id: 'upd-2150',
    version: '2.15.0',
    date: '2026-12-16',
    title: 'تحسين تصميم وتكبير خط جميع التقارير + إصلاح اختصار F9 لسند القبض + ترتيب الانتقال التلقائي بالإنتر داخل السندات',
    details:
      'تكبير الخطوط وتحسين تباين وتصميم جميع التقارير وكشوفات الحساب والتقرير اليومي الشامل في الشاشة والطباعة وملفات PDF، إصلاح اختصار F9 لفتح سند قبض من أي شاشة فوراً دون تعارض مع التبويبات المخفية أو قوائم البحث، وتفعيل التركيز التلقائي المباشر على حقل العميل عند فتح السند مع ترتيب الانتقال بالإنتر خطوة بخطوة (العميل ← المبلغ ← عملة العميل ← عملة الصندوق ← ملاحظات ← حفظ).',
    target: 'all',
  },
  {
    id: 'upd-2140',
    version: '2.14.0',
    date: '2026-12-16',
    title: 'إصلاح جذري لمشكلة تسجيل الدخول بحساب Google في نسخة الكمبيوتر Setup (بوابة السحابة الآمنة + إزالة شريط التحذير + تحسين تناسق شاشة الدخول)',
    details:
      'إصلاح فشل فتح نافذة Google المباشرة داخل تطبيق الكمبيوتر AMH-Accounting-Setup.exe (localhost:45731) عبر تفعيل جسر المصادقة السحابي المباشر (HTTPS Auth Bridge + postMessage + الاستطلاع الآلي الفوري)، تحديث النطاق السحابي النشط لجسر المصادقة، إزالة علامة التحذير الأمنية في أعلى نافذة Edge، وتنسيق بطاقة تسجيل الدخول ومربع AMH-PAIR ليظهر بالكامل دون قصّ على شاشات اللابتوب.',
    target: 'all',
  },
  {
    id: 'upd-2130',
    version: '2.13.0',
    date: '2026-12-11',
    title: 'إعادة بناء ملف التثبيت AMH-Accounting-Setup.exe بتبويبات احترافية وربط سحابي مباشر + إرسال كل عملية تلقائياً للحساب ومجموعة النظام + تحسين الألوان وتوقيت العمليات بالساعة والدقيقة',
    details:
      'إعادة بناء معالج تثبيت الويندوز AMH-Accounting-Setup.exe من الصفر بواجهة عربية احترافية متعددة التبويبات (التثبيت السريع، الربط السحابي وفحص الاتصال المباشر، سجل المميزات المدمجة، الفحص والصيانة)، تفعيل إرسال نسخة تلقائية فورية من كل عملية (فاتورة، سند، صيانة، تقسيط، تحويل، مصروف، إقفال وردية) إلى الحساب وإلى مجموعة النظام في واتساب مع توثيق الوقت بالساعة والدقيقة، توحيد وتحسين الألوان والتبويبات في المظهرين الداكن والفاتح، ودمج كامل الاستعادة السحابية العميقة للفواتير والسندات وسلة المحذوفات ومدقق المطابقة الذاتي.',
    target: 'all',
  },
  {
    id: 'upd-2122',
    version: '2.12.2',
    date: '2026-11-25',
    title: 'إصلاح نهائي لخطأ Error Page بعد الدخول بحساب Google + قاعدة بيانات محلية مدمجة على القرص + محرك طباعة مزدوج RAW/GDI',
    details:
      'إلغاء أي تحويل خارجي لروابط سحابية مؤقتة عند تسجيل الدخول بحساب Google داخل برنامج الويندوز EXE لإنهاء خطأ Error: Page not found نهائياً، بناء قاعدة بيانات محلية مدمجة بالكامل داخل البرنامج تحفظ جميع الفواتير والمخزون والصيانة والسندات والحسابات تلقائياً على القرص الصلب (%LOCALAPPDATA%\\AMH-Accounting\\data\\amh-database.json) مع فتح البرنامج مباشرة بكامل أزراره وتبويباته دون توقف، وإصلاح محرك الطباعة الحرارية وA4 (RAW + XPS_PASS + GDI) ومنع الطابعات الوهمية.',
    target: 'all',
  },
  {
    id: 'upd-2121',
    version: '2.12.1',
    date: '2026-11-25',
    title: 'إصلاح جذري لمشكلة عدم الطباعة في برنامج الويندوز EXE والمتصفح (محرك طباعة مدمج RAW + GDI ومنع الطابعات الوهمية)',
    details:
      'دمج محرك طباعة ويندوز مزدوج مباشرة داخل خادم الأداة المحلي (localhost:45731/__amh_print/*) يدعم الطباعة الحرارية الصامتة RAW ESC/POS للطابعات الحرارية (BIXOLON / Xprinter / Rongta / Epson) مع التحويل التلقائي للطباعة التصويرية GDI لطابعات المكتب، حظر الطابعات الوهمية (Microsoft Print to PDF / OneNote / Fax) حتى لا تبتلع أوامر الطباعة بصمت، إزالة وضع --kiosk-printing لإظهار نافذة الطابعة الحقيقية عند طباعة A4 أو الطباعة البديلة، وإصلاح توقيت نافذة الطباعة في المتصفح.',
    target: 'all',
  },
  {
    id: 'upd-2120',
    version: '2.12.0',
    date: '2026-11-25',
    title: 'إصلاح جذري لبرنامج الويندوز EXE (دمج كامل لجميع التبويبات والأزرار محلياً بلا Page not found) + إقفال الوردية + المصاريف + جرد الباركود + عروض الأسعار وصلاحيات الموظفين',
    details:
      'إعادة بناء أداة الويندوز AMH-Accounting-Setup.exe بالكامل لتشغيل جميع التبويبات والأزرار والشاشات والطباعة الحرارية محلياً 100% من داخل الأداة عبر خادم مدمج متعدد المسارات (http://localhost:45731) مع مزامنة البيانات فقط سحابياً وإنهاء خطأ Page not found نهائياً، مع إضافة إقفال الوردية وجرد الصناديق التسعة، المصاريف اليومية والرواتب، جرد المخزون بالباركود وتحويل المستودعات، عروض الأسعار القابلة للتحويل لفاتورة، باركود Code-128B، وصلاحيات الموظفين المفصّلة وسجل المراقبة.',
    target: 'all',
  },
  {
    id: 'upd-2110',
    version: '2.11.0',
    date: '2026-11-23',
    title: 'تسهيل بطاقة الصيانة بقوالب جاهزة وتبويبات حالات وإضافة حساب جديد + تكلفة سرية بالماوس في فاتورة البيع + إضافة قوالب رسائل مجدولة جديدة وحزم التطبيقات',
    details:
      'تطوير ورشة الصيانة بالكامل: إضافة زر «إضافة حساب جديد» مباشرة من ورشة الصيانة وبطاقة الصيانة، وتسهيل فتح البطاقة بقوالب جاهزة لأنواع الأجهزة (سامسونج، ال جي، ريدمي، ال تيوام، أو تخطي كـ «جهاز افتراضي») وقوالب جاهزة للأعطال (شاشة، برمجة، تخطي، فك شفرة، صيانة عامة، بيت شاحن، فلاتة) مع إضافة تفاصيل واختيار الرقم من جهات الاتصال، وإضافة تبويبات مستقلة للحالات (لا زال في الورشة / الجاهز / الغير جاهز / تم التسليم / المتأخرة)، بالإضافة إلى خيار التكلفة السري في طرف فاتورة البيع وأسعار الأصناف يظهر فقط عند تمرير الماوس ولا يُطبع أبداً، وإضافة إنشاء وحفظ قوالب رسائل مجدولة جديدة مباشرة من الإرسال الفوري و AutoText، وإعادة حزم برنامج AMH-Accounting.exe.',
    target: 'all',
  },
  {
    id: 'upd-2100',
    version: '2.10.0',
    date: '2026-11-23',
    title: 'إرسال تلقائي بدون تدخل عند الموعد (واتساب + SMS) + إرسال فوري بصيغة مخصّصة لعملاء محددين + استيراد الحسابات والأرصدة الافتتاحية ذكياً من PDF',
    details:
      'تفعيل المجدول التلقائي الصامت للمواعيد في تطبيق تحصيل الديون لإرسال رسائل واتساب و SMS تلقائياً عند حلول الموعد بدون تدخل، إضافة نافذة «إرسال فوري أو مجدول بصيغة مخصّصة» لتحديد أي مجموعة عملاء وكتابة صيغة رسالة حرة مع معاينة حية لكل عميل، وإضافة الاستيراد الذكي للحسابات والأرصدة الافتتاحية من ملفات PDF بالذكاء الاصطناعي مع فصل كامل للعملات (يمني/سعودي/دولار) بدون خلط ومطابقة الحسابات الموجودة.',
    target: 'all',
  },
  {
    id: 'upd-2910',
    version: '2.9.10',
    date: '2026-11-23',
    title: 'إشعارات نصية فقط بدون حفظ صور + فتح تطبيق واتساب المثبّت تلقائياً بدلاً من كروم',
    details:
      'حذف جميع الإشعارات والبطاقات الصورية ومنع حفظ أي صور PNG تلقائياً عند الإرسال في الصيانة والفواتير والسندات وتحصيل الديون وتحويلها إلى إشعارات نصية صافية، وتوجيه جميع أزرار واتساب لفتح تطبيق واتساب المثبّت مباشرةً (whatsapp://) دون فتح متصفح كروم، مع تحديث الكاش وحزمة سطح المكتب EXE.',
    target: 'all',
  },
  {
    id: 'upd-299',
    version: '2.9.9',
    date: '2026-11-23',
    title: 'إصلاح مزامنة العملاء السحابية، خدمة إمكانية الوصول الحقيقية (Accessibility) وطلب رمز قفل الشاشة في تطبيق تحصيل الديون APK',
    details:
      'إصلاح قواعد Firestore للسماح بحفظ الأرصدة الافتتاحية المنفصلة (openingBalances) بحيث يظهر كل عميل فوراً بين المتصفح وتطبيق تحصيل الديون، إضافة خدمة AccessibilityService حقيقية داخل AMH-Debt-Collector.apk ليظهر التطبيق في إعدادات «إمكانية الوصول» بالهاتف ويوقظ الشاشة ويطلب رمز القفل (أو يدخل PIN المحفوظ محلياً) ويفتح واتساب ويكتب الرسالة ويضغط على زر الإرسال تلقائياً، وإصلاح تباين بطاقة الموردين وتنسيق تبويبات الهاتف.',
    target: 'all',
  },
  {
    id: 'upd-298',
    version: '2.9.8',
    date: '2026-11-22',
    title: 'واجهة فواتير أونكس برو الموسّعة (أصناف/عدد/سعر أكبر + بحث بـ Enter)، التبديل بين الداكن الذهبي والملوّن، وإصلاح حظر إشعارات أندرويد في حزم APK و EXE',
    details:
      'تطوير واجهة الفواتير بأسلوب أونكس برو مع تكبير واضح لمساحة الأصناف والعدد والسعر وتصغير الخيارات الثانوية، فتح نافذة البحث واختيار الصنف تلقائياً عند الضغط على Enter أو F9 داخل عمود الصنف والباركود، إضافة زر تبديل فوري بين التصميم الداكن الذهبي والتصميم الملوّن الفاتح، إصلاح مشكلة حظر الإشعارات في تطبيقات الأندرويد (تفعيل إذن POST_NOTIFICATIONS والكاميرا وجهات الاتصال وتوقيع v1+v2 مع محاذاة 4-byte لأندرويد 11–16)، وتحديث وحزم كافة التطبيقات AMH-Accounting.exe و AMH-Accounting.apk و AMH-Debt-Collector.apk.',
    target: 'all',
  },
  {
    id: 'upd-295',
    version: '2.9.5',
    date: '2026-11-22',
    title: 'طباعة لاصق الباركود الحراري مباشرة وقص تلقائي، فصل الأرصدة الافتتاحية لكل عملة، وتطبيق تحصيل الديون التلقائي Auto-Text مع تحديث APK و EXE',
    details:
      'طباعة لاصق الباركود الحراري من ورشة الصيانة مباشرة على طابعة BIXOLON SRP-350V مع القص التلقائي بدون فتح نافذة الطابعة وبدون فراغ، إصلاح جذري لتضارب العملات والأرصدة الافتتاحية (YER / SAR / USD) بفصل رصيد أول المدة لكل عملة على حدة، إخفاء شريط المزامنة الأخضر، تطوير تطبيق تحصيل الديون ليعمل كبرنامج Auto-Text لإرسال الرسائل التلقائية المجدولة من الهاتف، وتحديث ملفات AMH-Accounting.exe و AMH-Accounting.apk و AMH-Debt-Collector.apk.',
    target: 'all',
  },
  {
    id: 'upd-290',
    version: '2.9.0',
    date: '2026-11-22',
    title: 'إصلاح تسجيل الدخول في برنامج EXE، فصل العملات في الكشوفات وتحصيل الديون، تحسين تقرير الأرباح، وقارئ باركود داخل عمود الصنف (كريستال)',
    details:
      'إصلاح جذري لتسجيل الدخول في برنامج الويندوز AMH-Accounting.exe عبر بوابة المصادقة السحابية المعتمدة (بنقرة واحدة بدون خطأ unauthorized-domain أو Page not found أو تعليق aistudio) مع دعم الدخول الفوري ورمز الربط السريع، طباعة كشوفات الحساب وتحصيل الديون بكل العملات (YER / SAR / USD) في جداول مستقلة دون خلط العملات، تطوير تقرير الأرباح التفصيلي لكل عملة ولكل صنف وفاتورة، إضافة قارئ الباركود والبحث الفوري بـ Enter داخل عمود الصنف في فواتير كريستال، ومزامنة كافة الإصلاحات في حزمتي APK و EXE.',
    target: 'all',
  },
  {
    id: 'upd-280',
    version: '2.8.0',
    date: '2026-11-20',
    title: 'المحاسب الذكي (Google Gemini)، الريال اليمني كعملة افتراضية، تحسين استيراد PDF الصافي، وتحديث حزم APK و EXE',
    details:
      'إضافة تبويب «المحاسب الذكي» المربوط أونلاين بـ Google Gemini لتنفيذ كل أوامر النظام مع إشعار تأكيد الحفظ (نعم / لا)، اعتماد الريال اليمني (YER) تلقائياً كعملة الإدخال الافتراضية، تحسين استيراد جداول PDF لاستخراج اسم الصنف والعدد والسعر فقط وإلغاء أي بيانات أخرى، إضافة نظام المدير والموظفين وصلاحيات التبويبات وإظهار اسم المسجّل أمام كل حركة، إضافة خيار تسليم جهاز الصيانة وإبقاء المتبقي آجل، حصر تذكيرات الديون في تطبيق تحصيل الديون فقط، وتحديث حزم APK و EXE لأحدث إصدار v2.8.0.',
    target: 'all',
  },
  {
    id: 'upd-270',
    version: '2.7.0',
    date: '2026-11-20',
    title: 'الحماية اليومية التلقائية (محلياً + حساب جوجل) وحل تعارض أرقام الفواتير والسندات عند المزامنة',
    details:
      'نسخ احتياطي يومي تلقائي مزدوج يُحفظ محلياً على الجهاز وفي حساب جوجل السحابي مع استعادة كاملة بنقرة واحدة في حال ضياع أو تلف الجهاز، بالإضافة إلى حل تلقائي لتعارض أرقام الفواتير والسندات بين الهاتف والكمبيوتر بحيث يحتفظ الكمبيوتر برقمه ويُحفظ سجل الهاتف برقم جديد متسلسل عند المزامنة.',
    target: 'all',
  },
  {
    id: 'upd-260',
    version: '2.6.0',
    date: '2026-11-20',
    title: 'تسريع فائق للنظام وتسجيل الدخول في EXE + دعم العمل الكامل أوفلاين وقارئ الباركود بالكاميرا',
    details:
      'تقسيم ذكي للوحدات لتسريع فتح التطبيق وتسجيل الدخول، تحديث ملف الويندوز AMH-Accounting.exe للتشغيل الفوري وحفظ الجلسة، دعم كامل للعمل بدون إنترنت (أوفلاين) ومزامنة تلقائية فور عودة الاتصال، مع قارئ باركود بالكاميرا في المخزون والفواتير.',
    target: 'all',
  },
  {
    id: 'upd-250',
    version: '2.5.0',
    date: '2026-11-19',
    title: 'إضافة مركز تحميل APK و EXE والمزامنة الحية للحركات',
    details:
      'روابط تحميل مباشرة لتطبيق الأندرويد (APK) وبرنامج الويندوز (EXE) مع سجل مباشر لكل الحركات والتحديثات ومزامنة فورية عبر السحابة.',
    target: 'all',
  },
  {
    id: 'upd-240',
    version: '2.4.0',
    date: '2026-11-19',
    title: 'قسم تحصيل الديون وتذكيرات الواتساب والرسائل النصية',
    details:
      'عرض حسابات كل العملاء، ضبط جدول التذكير لكل عميل لحاله (كل يوم / كل يومين / كل أسبوع / كل شهر)، وتذكير هاتف المدير والموظفين عبر واتساب أو SMS.',
    target: 'all',
  },
  {
    id: 'upd-230',
    version: '2.3.0',
    date: '2026-11-18',
    title: 'تحديث العملات والشعار وقوالب الواتساب وتعديل الفواتير',
    details:
      'اعتماد الريال اليمني والريال السعودي والدولار، رفع الشعار، تخصيص قوالب واتساب للفواتير والسندات، تعديل الفواتير نقدي/آجل، والرمز التلقائي +967.',
    target: 'all',
  },
];

export const ALL_CURRENCIES: CurrencyCode[] = ['YER', 'SAR', 'USD'];

// Value of 1 unit of each currency in YER (so 1 USD = 533 YER, 1 SAR = 140 YER, 1 YER = 1 YER)
const YER_PER_UNIT: ExchangeRatesMap = {
  YER: 1,
  SAR: 140,
  USD: 533,
};

/**
 * Normalizes a stored exchange rate (which may have been saved as a legacy tiny inverse
 * like 0.0019 for USD or 0.0071 for SAR when baseCurrency is YER) into the direct
 * market rate: how many units of baseCurrency equal 1 unit of foreign currency
 * (e.g., 533 YER per 1 USD, 140 YER per 1 SAR).
 */
export function normalizeExchangeRateValue(
  rate: number | undefined,
  currency: CurrencyCode,
  baseCurrency: CurrencyCode = 'YER'
): number {
  if (currency === baseCurrency) return 1;
  const num = Number(rate);
  if (!Number.isFinite(num) || num <= 0) {
    return getDefaultRatesForBase(baseCurrency)[currency] || 1;
  }
  // Auto-convert legacy tiny inverse rates when baseCurrency is YER (e.g. 0.0019 -> 533, 0.0071 -> 140)
  if (baseCurrency === 'YER') {
    if (num < 1 && num > 0) {
      const inverted = Math.round(1 / num);
      if (currency === 'USD' && inverted >= 500 && inverted <= 560) return 533;
      if (currency === 'SAR' && inverted >= 135 && inverted <= 148) return 140;
      return Number((1 / num).toFixed(2));
    }
    // Heal legacy 526 / 526.32 (1 / 0.0019) artifact so USD stays pinned at 533
    if (currency === 'USD' && (Math.round(num) === 526 || (num >= 525.5 && num <= 527))) {
      return 533;
    }
    if (currency === 'SAR' && num > 140.5 && num < 141.2) {
      return 140;
    }
  }
  return num;
}

export function getDefaultRatesForBase(base: CurrencyCode): ExchangeRatesMap {
  const yerPerBase = YER_PER_UNIT[base] || 1;
  const result = {} as ExchangeRatesMap;
  for (const c of ALL_CURRENCIES) {
    if (c === base) {
      result[c] = 1;
    } else {
      // How many units of `base` equal 1 unit of `c`
      // e.g. when base = YER: result.USD = 533 / 1 = 533, result.SAR = 140 / 1 = 140
      const raw = YER_PER_UNIT[c] / yerPerBase;
      result[c] = raw >= 10 ? Number(raw.toFixed(2)) : Number(raw.toFixed(4));
    }
  }
  return result;
}

export function getEffectiveRates(
  settings: Pick<WorkspaceSettings, 'baseCurrency' | 'exchangeRates'>
): ExchangeRatesMap {
  const base = settings.baseCurrency || 'YER';
  const defaults = getDefaultRatesForBase(base);
  const merged = { ...defaults };
  if (settings.exchangeRates) {
    for (const c of ALL_CURRENCIES) {
      if (c === base) {
        merged[c] = 1;
        continue;
      }
      const val = Number(settings.exchangeRates[c]);
      if (Number.isFinite(val) && val > 0) {
        merged[c] = normalizeExchangeRateValue(val, c, base);
      }
    }
  }
  merged[base] = 1;
  return merged;
}

/**
 * Resolves the active pinned exchange rates from workspace settings.
 * Always keeps the user's pinned exchangeRates authoritative (e.g. USD = 533, SAR = 140)
 * so historical entries can never revert the active exchange rate back to a stale value like 526.
 */
export function getEffectiveRatesForDate(
  settings: Pick<WorkspaceSettings, 'baseCurrency' | 'exchangeRates' | 'exchangeRateHistory'>,
  dateISO?: string
): { rates: ExchangeRatesMap; effectiveDate?: string } {
  const pinnedRates = getEffectiveRates(settings);
  const targetDate = (dateISO || todayISO()).slice(0, 10);
  const history = (settings.exchangeRateHistory || [])
    .filter((h) => h && h.date && h.baseCurrency === settings.baseCurrency)
    .sort((a, b) => b.date.localeCompare(a.date));

  const match = history.find((h) => h.date <= targetDate);
  return {
    rates: pinnedRates,
    effectiveDate: match?.date || history[0]?.date,
  };
}

function resolveMultiplierRate(exchangeRate?: number): number {
  const raw = exchangeRate && Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate : 1;
  if (raw === 1) return 1;
  if (raw < 0.05) {
    const inv = Math.round(1 / raw);
    if (inv >= 500 && inv <= 560) return 533;
    if (inv >= 135 && inv <= 148) return 140;
    return 1 / raw;
  }
  if (Math.round(raw) === 526 || (raw >= 525.5 && raw <= 527)) {
    return 533;
  }
  return raw;
}

export function roundExact(amount: number, decimals = 6): number {
  const safe = Number.isFinite(amount) ? amount : 0;
  const d = Math.min(8, Math.max(0, Math.floor(decimals)));
  const factor = Math.pow(10, d);
  const rounded = Math.round((safe + Math.sign(safe) * 1e-12) * factor) / factor;
  const r = Number(rounded.toFixed(d));
  return Object.is(r, -0) ? 0 : r;
}

/**
 * Exact scaled-integer decimal arithmetic matching C# System.Decimal ("بالملي")
 * so JS and .NET desktop calculations produce identical ledger balances with 0 float drift.
 */
export function exactDecimalAdd(a: number, b: number, decimals = 4): number {
  const factor = Math.pow(10, Math.min(6, Math.max(0, Math.floor(decimals))));
  const ia = Math.round((Number.isFinite(a) ? a : 0) * factor);
  const ib = Math.round((Number.isFinite(b) ? b : 0) * factor);
  const res = (ia + ib) / factor;
  return Object.is(res, -0) ? 0 : res;
}

export function exactDecimalSub(a: number, b: number, decimals = 4): number {
  return exactDecimalAdd(a, -(Number.isFinite(b) ? b : 0), decimals);
}

export function exactDecimalMul(a: number, b: number, decimals = 2): number {
  const na = Number.isFinite(a) ? a : 0;
  const nb = Number.isFinite(b) ? b : 0;
  return roundExact(na * nb, decimals);
}

/**
 * Converts an amount from a foreign currency into baseCurrency using direct market rate
 * (where `exchangeRate` = how many baseCurrency units equal 1 unit of foreign currency, e.g. 533 or 140).
 * Also transparently handles any legacy stored tiny inverse rates (< 0.05) or 526 on old invoices.
 */
export function convertToBase(amount: number, exchangeRate?: number): number {
  const numeric = Number(amount);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const effectiveMultiplier = resolveMultiplierRate(exchangeRate);
  if (effectiveMultiplier === 1) return Number(safe.toFixed(2));
  return Number((safe * effectiveMultiplier).toFixed(2));
}

export function convertToBaseExact(
  amount: number,
  exchangeRate?: number,
  decimals = 6
): number {
  const numeric = Number(amount);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const effectiveMultiplier = resolveMultiplierRate(exchangeRate);
  if (effectiveMultiplier === 1) return roundExact(safe, decimals);
  return roundExact(safe * effectiveMultiplier, decimals);
}

/**
 * Converts an amount from baseCurrency into a target foreign currency using direct market rate
 * (where `exchangeRate` = how many baseCurrency units equal 1 unit of foreign currency, e.g. 533 or 140).
 */
export function convertBaseToForeign(amountInBase: number, exchangeRate?: number): number {
  const numeric = Number(amountInBase);
  const safe = Number.isFinite(numeric) ? numeric : 0;
  const effectiveDivisor = resolveMultiplierRate(exchangeRate);
  if (effectiveDivisor === 1) return Number(safe.toFixed(2));
  return Number((safe / effectiveDivisor).toFixed(2));
}

export function convertBaseToForeignExact(
  amountInBase: number,
  exchangeRate?: number,
  decimals = 6
): number {
  const safe = Number.isFinite(amountInBase) ? amountInBase : 0;
  const effectiveDivisor = resolveMultiplierRate(exchangeRate);
  if (effectiveDivisor === 1) return roundExact(safe, decimals);
  return roundExact(safe / effectiveDivisor, decimals);
}

export const DEFAULT_SETTINGS: Omit<WorkspaceSettings, 'ownerId'> = {
  companyName: 'AMH — عبدالرحمن ظافر للهواتف الذكية ومستلزماتها',
  companyLogo: '',
  companyPhone: '+967771418679',
  companyEmail: 'billing@amh-tech.com',
  companyAddress: 'الشارع التجاري الرئيسي — مركز الإلكترونيات',
  taxNumber: '310482910400003',
  baseCurrency: 'YER',
  exchangeRates: getDefaultRatesForBase('YER'),
  exchangeRatesUpdatedAt: '',
  exchangeRateHistory: [],
  taxRate: 0,
  warrantyTerms: 'الضمان يشمل العطل الذي تم إصلاحه فقط ولا يشمل الكسر أو السوائل أو سوء الاستخدام. يرجى إحضار هذا الإيصال عند الاستلام.',
  invoiceTemplate: 'crystal',
  invoiceHeaderNote: 'وكيل معتمد للهواتف الذكية ومركز الصيانة المتخصص',
  invoiceFooterNote: 'شكراً لتعاملكم مع AMH — البضاعة المباعة ترد وتستبدل خلال 7 أيام بحالتها الأصلية مع الرقم التسلسلي IMEI.',
  invoiceAccentColor: '#0369A1',
  showTaxOnInvoice: true,
  showImeiOnInvoice: true,
  technicians: ['المهندس عبدالرحمن ظافر'],
  separateMaintenanceCashbox: false,
  whatsappAutoSendInvoices: true,
  whatsappAutoSendVouchers: true,
  whatsappAutoSendRepairReady: true,
  whatsappCountryCode: '967',
  whatsappFallbackPhone: '+967771418679',
  whatsappInvoiceTemplate: '',
  whatsappVoucherTemplate: '',
  whatsappDebtReminderTemplate: '',
  managerReminderPhone: '+967771418679',
  staffReminderPhones: ['+967777853253'],
  apkDownloadUrl: '',
  exeDownloadUrl: '',
  appVersion: LATEST_APP_VERSION,
  appUpdates: [],
  autoSyncEnabled: true,
  autoSyncApk: true,
  autoSyncExe: true,
  autoSyncOfflineCache: true,
  autoSyncIntervalSec: 0,
  lastCloudSyncAt: '',
  syncedDevices: [],
  customerCategories: ['عام', 'جملة', 'تجزئة', 'VIP'],
  supplierCategories: ['عام', 'وكلاء جوالات', 'موردو قطع غيار', 'إكسسوارات'],
  autoDailyBackupEnabled: true,
  autoDailyBackupRetentionDays: 30,
  lastDailyBackupDate: '',
  lastDailyBackupAt: '',
  staffLoginEnabled: false,
  staffAccounts: [],
  pinnedDateEnabled: false,
  pinnedDate: '',
  dailyAutoExpenses: DEFAULT_DAILY_AUTO_EXPENSES.map((r) => ({ ...r })),
  shareholders: [],
  whatsappGroupBot: { ...DEFAULT_WHATSAPP_GROUP_BOT_SETTINGS },
  autoSchedule: { ...DEFAULT_AUTO_SCHEDULE_SETTINGS },
  autoBackupToWhatsAppGroup: true,
  backupWhatsAppGroupJid: '',
  supervisorAlertsEnabled: true,
  supervisorAlertMaxDiscountPct: 5,
  supervisorAlertOnDelete: true,
  supervisorAlertOnBelowCost: true,
  supervisorAlertOnOpeningBalance: true,
  supervisorAlertToGroup: false,
  autoMirrorOperationsToGroup: false,
  lastSelfAuditAt: '',
  lastBackupRestoreAt: '',
  lastBackupRestoreBy: '',
};

export const DEFAULT_CUSTOMER_CATEGORIES = ['عام', 'جملة', 'تجزئة', 'VIP'];
export const DEFAULT_SUPPLIER_CATEGORIES = ['عام', 'وكلاء جوالات', 'موردو قطع غيار', 'إكسسوارات'];

export function formatMoney(amount: number, currency: CurrencyCode = 'YER'): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: currency === 'YER' ? 0 : 2,
    maximumFractionDigits: currency === 'YER' ? 0 : 2,
  }).format(safe);
  return `${formatted} ${CURRENCY_SYMBOLS[currency] || 'ر.ي'}`;
}

export function formatExactCost(
  amount: number,
  currency: CurrencyCode = 'YER',
  maxDecimals = 4
): string {
  const rawSafe = Number.isFinite(amount) ? amount : 0;
  const minDec = currency === 'YER' ? 0 : 2;
  const effectiveMax =
    Math.abs(rawSafe) > 0 && Math.abs(rawSafe) < 0.01
      ? 6
      : Math.min(6, Math.max(minDec, maxDecimals));
  const cleaned = roundExact(rawSafe, effectiveMax);
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: minDec,
    maximumFractionDigits: effectiveMax,
  }).format(cleaned);
  return `${formatted} ${CURRENCY_SYMBOLS[currency] || 'ر.ي'}`;
}

export interface PinnedTransactionDateState {
  enabled: boolean;
  date: string;
}

const PINNED_DATE_STORAGE_KEY = 'amh_pinned_transaction_date_v1';
const PINNED_DATE_EVENT_NAME = 'amh:pinned-date-changed';

export function realTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

let cachedPinnedDateState: PinnedTransactionDateState | null = null;

export function loadPinnedTransactionDateState(): PinnedTransactionDateState {
  if (cachedPinnedDateState) return cachedPinnedDateState;
  const fallback: PinnedTransactionDateState = {
    enabled: false,
    date: realTodayISO(),
  };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(PINNED_DATE_STORAGE_KEY);
    if (!raw) {
      cachedPinnedDateState = fallback;
      return fallback;
    }
    const parsed = JSON.parse(raw) as Partial<PinnedTransactionDateState>;
    const validDate =
      typeof parsed.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
        ? parsed.date
        : realTodayISO();
    cachedPinnedDateState = {
      enabled: Boolean(parsed.enabled),
      date: validDate,
    };
    return cachedPinnedDateState;
  } catch {
    cachedPinnedDateState = fallback;
    return fallback;
  }
}

export function savePinnedTransactionDateState(
  patch: Partial<PinnedTransactionDateState>
): PinnedTransactionDateState {
  const prev = loadPinnedTransactionDateState();
  const nextDate =
    typeof patch.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.date)
      ? patch.date
      : prev.date || realTodayISO();
  const next: PinnedTransactionDateState = {
    enabled: typeof patch.enabled === 'boolean' ? patch.enabled : prev.enabled,
    date: nextDate,
  };
  const changed = prev.enabled !== next.enabled || prev.date !== next.date;
  cachedPinnedDateState = next;
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(PINNED_DATE_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    if (changed) {
      window.dispatchEvent(new CustomEvent(PINNED_DATE_EVENT_NAME, { detail: next }));
    }
  }
  return next;
}

export function subscribePinnedTransactionDate(
  listener: (state: PinnedTransactionDateState) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (e: Event) => {
    const ce = e as CustomEvent<PinnedTransactionDateState>;
    listener(ce.detail || loadPinnedTransactionDateState());
  };
  window.addEventListener(PINNED_DATE_EVENT_NAME, handler);
  return () => window.removeEventListener(PINNED_DATE_EVENT_NAME, handler);
}

export function todayISO(): string {
  const pinned = loadPinnedTransactionDateState();
  if (pinned.enabled && /^\d{4}-\d{2}-\d{2}$/.test(pinned.date)) {
    return pinned.date;
  }
  return realTodayISO();
}

function parseLocalNoonDate(dateStr: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((dateStr || '').trim());
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
  }
  const fallback = new Date(dateStr || todayISO());
  if (Number.isNaN(fallback.getTime())) {
    const tm = /^(\d{4})-(\d{2})-(\d{2})/.exec(todayISO());
    if (tm) return new Date(Number(tm[1]), Number(tm[2]) - 1, Number(tm[3]), 12, 0, 0, 0);
    return new Date();
  }
  return new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate(), 12, 0, 0, 0);
}

function formatLocalDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addMonthsISO(dateStr: string, months: number): string {
  const d = parseLocalNoonDate(dateStr || todayISO());
  d.setMonth(d.getMonth() + months);
  return formatLocalDateISO(d);
}

export function addDaysISO(dateStr: string, days: number): string {
  const d = parseLocalNoonDate(dateStr || todayISO());
  d.setDate(d.getDate() + days);
  return formatLocalDateISO(d);
}

export function isFridayISO(dateStr: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr || '');
  if (!m) return false;
  const local = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0);
  return !Number.isNaN(local.getTime()) && local.getDay() === 5;
}

export function skipFridayISO(dateStr: string): string {
  if (!dateStr) return '';
  return isFridayISO(dateStr) ? addDaysISO(dateStr, 1) : dateStr;
}

export function computeNextReminderDate(fromISO: string, freq: DebtReminderFrequency): string {
  const base = fromISO || todayISO();
  switch (freq) {
    case 'daily':
      return skipFridayISO(addDaysISO(base, 1));
    case 'every_2_days':
      return skipFridayISO(addDaysISO(base, 2));
    case 'weekly':
      return skipFridayISO(addDaysISO(base, 7));
    case 'monthly':
      return skipFridayISO(addMonthsISO(base, 1));
    case 'none':
    default:
      return '';
  }
}

export function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function triggerSafeBrowserDownload(
  filename: string,
  content: string | Blob,
  mimeType = 'application/octet-stream',
  options?: { preferShareOnMobileWebView?: boolean }
): 'native' | 'share' | 'download' {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'download';

  const cleanMime = String(mimeType || 'application/octet-stream')
    .split(';')[0]
    .trim() || 'application/octet-stream';

  const win = window as unknown as {
    AMHNativeFiles?: {
      saveFile?: (name: string, mime: string, content: string) => boolean;
      saveBase64File?: (name: string, mime: string, base64: string) => boolean;
    };
    AMHNativeSms?: unknown;
    Capacitor?: { isNativePlatform?: () => boolean };
  };

  if (typeof content === 'string' && win.AMHNativeFiles?.saveFile) {
    try {
      if (win.AMHNativeFiles.saveFile(filename, cleanMime, content)) {
        return 'native';
      }
    } catch {
      // Fall through to saveBase64File / browser download
    }
  }

  if (typeof content === 'string' && win.AMHNativeFiles?.saveBase64File) {
    try {
      const utf8Bytes = new TextEncoder().encode(content);
      let bin = '';
      for (let i = 0; i < utf8Bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...utf8Bytes.subarray(i, i + 0x8000));
      }
      const b64 = btoa(bin);
      if (b64 && win.AMHNativeFiles.saveBase64File(filename, cleanMime, b64)) {
        return 'native';
      }
    } catch {
      // Fall through to browser download
    }
  }

  const isTextLike =
    cleanMime.startsWith('text/') ||
    cleanMime === 'application/csv' ||
    cleanMime === 'application/json';
  const blob =
    content instanceof Blob
      ? content
      : new Blob([content], { type: isTextLike ? `${cleanMime};charset=utf-8` : cleanMime });

  if (content instanceof Blob && win.AMHNativeFiles?.saveBase64File) {
    try {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const dataUrl = String(reader.result || '');
          const b64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
          if (b64) {
            win.AMHNativeFiles?.saveBase64File?.(filename, cleanMime, b64);
          }
        } catch {
          // Ignore native bridge error
        }
      };
      reader.readAsDataURL(blob);
      return 'native';
    } catch {
      // Fall through
    }
  }

  const triggerAnchorDownload = () => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      try {
        link.remove();
      } catch {
        // Ignore cleanup error
      }
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup error
      }
    }, 60_000);
  };

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(ua);
  const isEmbeddedApkOrWebView =
    isMobileDevice &&
    (Boolean(win.Capacitor?.isNativePlatform?.()) ||
      Boolean(win.AMHNativeFiles) ||
      Boolean(win.AMHNativeSms) ||
      /\bwv\b|Capacitor/i.test(ua) ||
      window.location.hostname === 'localhost' ||
      window.location.protocol === 'capacitor:');

  // For CSV/text on Android Chrome or iOS Safari, standard <a download> works reliably;
  // only try Web Share on WebView when explicitly preferred and not text/csv (which Android Share often rejects),
  // and always fall back to <a download> if Web Share fails.
  const canUseShareSheet =
    options?.preferShareOnMobileWebView === true ||
    (options?.preferShareOnMobileWebView !== false &&
      isEmbeddedApkOrWebView &&
      cleanMime !== 'text/csv');

  if (
    canUseShareSheet &&
    isEmbeddedApkOrWebView &&
    !win.AMHNativeFiles?.saveFile &&
    !win.AMHNativeFiles?.saveBase64File &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const file = new File([blob], filename, { type: cleanMime });
      const navShare = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (!navShare.canShare || navShare.canShare({ files: [file] })) {
        void navigator.share({ files: [file], title: filename }).catch((err: unknown) => {
          const errName = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
          if (errName !== 'AbortError') {
            triggerAnchorDownload();
          }
        });
        return 'share';
      }
    } catch {
      // Fall through to anchor download
    }
  }

  triggerAnchorDownload();
  return 'download';
}

export function exportToCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (val: string | number) => {
    const str = String(val ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent =
    '\uFEFF' +
    [headers.map(escapeCell).join(','), ...rows.map((r) => r.map(escapeCell).join(','))].join('\r\n');
  triggerSafeBrowserDownload(filename, csvContent, 'text/csv', {
    preferShareOnMobileWebView: false,
  });
}

export function sanitizeCreditLimits(
  raw?: Partial<Record<CurrencyCode, number | string | null | undefined>> | null,
  legacyLimit?: number,
  baseCurrency: CurrencyCode = 'YER'
): Record<CurrencyCode, number> {
  const cleanNum = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : 0;
  };
  const baseObj: Record<CurrencyCode, number> = {
    YER: cleanNum(raw?.YER),
    SAR: cleanNum(raw?.SAR),
    USD: cleanNum(raw?.USD),
  };
  if (
    (!raw || (raw.YER === undefined && raw.SAR === undefined && raw.USD === undefined)) &&
    typeof legacyLimit === 'number' &&
    legacyLimit > 0
  ) {
    baseObj[baseCurrency] = cleanNum(legacyLimit);
  }
  return baseObj;
}

export function resolveCurrencyCreditLimit(
  entity:
    | { creditLimit?: number; creditLimits?: Partial<Record<CurrencyCode, number>> | null }
    | null
    | undefined,
  currency: CurrencyCode,
  baseCurrency: CurrencyCode = 'YER'
): number {
  if (!entity) return 0;
  const map = entity.creditLimits;
  if (map && typeof map === 'object') {
    const val = Number(map[currency]);
    if (Number.isFinite(val) && val > 0) return Number(val.toFixed(2));
    if (map[currency] === 0) return 0;
  }
  if (currency === baseCurrency) {
    const legacy = Number(entity.creditLimit);
    if (Number.isFinite(legacy) && legacy > 0) return Number(legacy.toFixed(2));
  }
  return 0;
}
