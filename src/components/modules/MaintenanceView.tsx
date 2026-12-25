import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Clock,
  Cpu,
  CreditCard,
  Eye,
  FileDown,
  KeyRound,
  Layers,
  MessageCircle,
  Pencil,
  PlugZap,
  Plus,
  Printer,
  Scissors,
  Search,
  Smartphone,
  Trash2,
  Usb,
  UserPlus,
  Wrench,
  X,
} from 'lucide-react';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import {
  ALL_CURRENCIES,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CURRENCY_SYMBOLS,
  CurrencyCode,
  formatMoney,
  getEffectiveRatesForDate,
  normalizeExchangeRateValue,
  Party,
  PartyType,
  PriceTier,
  Product,
  REPAIR_CARD_TYPE_LABELS,
  REPAIR_STATUS_LABELS,
  RepairCard,
  RepairCardType,
  RepairPart,
  RepairStatus,
  sanitizeCreditLimits,
  todayISO,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../../types/amh';
import { BarcodeSvg } from '../BarcodeSvg';
import { BrandLogo } from '../BrandLogo';
import { ContactPickerButton } from '../ContactPickerButton';
import { RepairBarcodeLabelModal } from '../RepairBarcodeLabelModal';
import { SearchableSelect, SearchableSelectHandle } from '../SearchableSelect';
import { OperationTimeBadge } from '../OperationTimeBadge';
import { focusAndSelectField } from '../../lib/enterKeyNavigation';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';
import { canRunInvoicesVouchersAutoSendOnThisDevice } from '../../lib/appMode';
import { getPhoneOperationLabel } from '../../lib/syncEngine';
import { cleanPhoneForSave, getCountryPrefix, getDefaultPhonePrefix } from '../../lib/whatsapp';
import {
  BixolonDeviceStatus,
  BixolonPrinterPreferences,
  detectConnectedBixolonPrinter,
  downloadWindowsSilentPrintBridge,
  loadBixolonPreferences,
  pairBixolonPrinterInteractive,
  printBarcodeStickerBixolon,
  printRepairCardBixolon,
  probeLocalRawBridgeNow,
  saveBixolonPreferences,
  sendSilentTestPrintToBridge,
  subscribeAutoPrintSettings,
  subscribeBixolonBridgeStatus,
  ThermalCutMode,
  ThermalPaperWidth,
} from '../../lib/bixolonThermalPrinter';

interface Props {
  repairs: RepairCard[];
  products: Product[];
  parties: Party[];
  settings: WorkspaceSettings;
  onCreateRepair: (input: {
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
    estimatedCost: number;
    laborCost: number;
    advancePaid: number;
    warrantyDays: number;
    partsUsed: RepairPart[];
    expectedDeliveryDate?: string;
    parentTicketNo?: string;
    notes?: string;
    currency?: CurrencyCode;
    exchangeRate?: number;
    deliveredToCustomer?: boolean;
    deliveryPaymentMode?: 'cash' | 'credit';
  }) => Promise<unknown>;
  onUpdateRepair: (
    repair: RepairCard,
    patch: {
      cardType?: RepairCardType;
      customerId?: string;
      customerName?: string;
      customerPhone?: string;
      deviceBrand?: string;
      deviceModel?: string;
      imei?: string;
      passcode?: string;
      accessoriesReceived?: string;
      reportedFault?: string;
      status?: RepairStatus;
      technicalDiagnosis?: string;
      technicianName?: string;
      estimatedCost?: number;
      laborCost?: number;
      advancePaid?: number;
      partsUsed?: RepairPart[];
      warrantyDays?: number;
      expectedDeliveryDate?: string;
      deliveredAt?: string;
      parentTicketNo?: string;
      smsNotified?: boolean;
      notes?: string;
      currency?: CurrencyCode;
      exchangeRate?: number;
      deliveryPaymentMode?: 'cash' | 'credit';
      deliveryPaidAmount?: number;
    },
    newlyAddedPart?: RepairPart
  ) => Promise<void>;
  onDeleteRepair?: (repair: RepairCard) => Promise<void>;
  onCreateParty?: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onWhatsAppRepair: (repair: RepairCard, autoTriggered?: boolean) => void;
  onOpenMaintenanceCosts?: () => void;
  quickOpenNewRepairNonce?: number;
  scannedTicketAction?: { ticketNo: string; nonce: number } | null;
  openRepairAction?: { repair: RepairCard; nonce: number } | null;
}

const QUICK_DEVICE_BRANDS: Array<{ label: string; brand: string; defaultModel: string }> = [
  { label: 'سامسونج', brand: 'سامسونج', defaultModel: 'سامسونج' },
  { label: 'آيفون', brand: 'Apple', defaultModel: 'iPhone' },
  { label: 'ريدمي', brand: 'ريدمي', defaultModel: 'ريدمي' },
  { label: 'شاومي', brand: 'شاومي', defaultModel: 'شاومي' },
  { label: 'ال جي', brand: 'ال جي', defaultModel: 'ال جي' },
  { label: 'تكنو / إنفنكس', brand: 'تكنو', defaultModel: 'تكنو' },
  { label: 'موتورولا', brand: 'موتورولا', defaultModel: 'موتورولا' },
  { label: 'ال تيوام', brand: 'ال تيوام', defaultModel: 'ال تيوام' },
  { label: 'افتراضي', brand: '', defaultModel: 'جهاز افتراضي' },
];

type RepairServiceTabId =
  | 'print_pull'
  | 'maintenance'
  | 'software'
  | 'bypass'
  | 'charging'
  | 'other';

const REPAIR_SERVICE_TABS: Array<{
  id: RepairServiceTabId;
  label: string;
  defaultTitle: string;
  defaultPrice?: number;
  icon: typeof Wrench;
  color: string;
  activeClass: string;
  quickItems: string[];
}> = [
  {
    id: 'print_pull',
    label: 'سحب الطبعة',
    defaultTitle: 'سحب الطبعة',
    defaultPrice: 500,
    icon: Printer,
    color: 'text-emerald-700',
    activeClass: 'bg-emerald-600 text-white border-emerald-700 shadow-xs',
    quickItems: ['سحب الطبعة'],
  },
  {
    id: 'maintenance',
    label: 'صيانة',
    defaultTitle: 'صيانة عامة',
    icon: Wrench,
    color: 'text-sky-700',
    activeClass: 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50 shadow-xs',
    quickItems: [
      'صيانة عامة',
      'آي سي شحن / باور',
      'عطل شبكة / واي فاي',
      'تنظيف رطوبة / سائل',
      'إصلاح بورد / لحام',
      'مايك / سماعة',
    ],
  },
  {
    id: 'software',
    label: 'برمجة',
    defaultTitle: 'برمجة / سوفتوير',
    icon: Cpu,
    color: 'text-indigo-700',
    activeClass: 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50 shadow-xs',
    quickItems: [
      'برمجة / سوفتوير',
      'فك شفرة',
      'تعريب',
      'تحديث نظام',
      'إصلاح توقف على الشعار',
      'نقل بيانات',
    ],
  },
  {
    id: 'bypass',
    label: 'تخطي حساب',
    defaultTitle: 'تخطي حساب',
    icon: KeyRound,
    color: 'text-amber-700',
    activeClass: 'bg-amber-600 text-white border-amber-700 shadow-xs',
    quickItems: [
      'تخطي حساب جوجل FRP',
      'تخطي آيكلاود iCloud',
      'تخطي حساب شاومي Mi',
      'فك قفل شاشة',
      'إزالة حساب سامسونج',
    ],
  },
  {
    id: 'charging',
    label: 'بيت شاحن',
    defaultTitle: 'تغيير بيت شاحن',
    icon: PlugZap,
    color: 'text-rose-700',
    activeClass: 'bg-rose-600 text-white border-rose-700 shadow-xs',
    quickItems: [
      'تغيير بيت شاحن',
      'فلاتة / بورد شحن',
      'إصلاح مسار شحن',
      'تنظيف مدخل الشحن',
    ],
  },
  {
    id: 'other',
    label: 'شاشة / بطارية',
    defaultTitle: 'تغيير شاشة',
    icon: Smartphone,
    color: 'text-slate-700',
    activeClass: 'bg-slate-800 text-white border-slate-900 shadow-xs',
    quickItems: [
      'تغيير شاشة',
      'تغيير باغة / زجاج',
      'تغيير بطارية',
      'سماعة / جرس',
      'كاميرا',
      'أزرار باور / صوت',
      'فلاتة / ظهر جهاز',
    ],
  },
];

const QUICK_PULLED_PARTS: string[] = [
  'شاشة',
  'بيت شاحن',
  'بطارية',
  'فلاتة شحن',
  'بوردة',
  'سماعة / جرس',
  'كاميرا',
  'أزرار',
];

const QUICK_FAULT_TEMPLATES: string[] = [
  'سحب الطبعة',
  'شاشة',
  'برمجة',
  'تخطي حساب',
  'فك شفرة',
  'صيانة عامة',
  'بيت شاحن',
  'فلاتة',
  'بطارية',
  'سماعة / مايك',
  'آي سي شحن / باور',
];

const PRESET_REPAIR_SERVICE_TILES: Array<{
  id: string;
  title: string;
  basePrice: number;
  category: RepairServiceTabId;
}> = [
  { id: 'srv_print_pull', title: 'سحب الطبعة', basePrice: 500, category: 'print_pull' },
  { id: 'srv_diag', title: 'فحص وتشخيص عطل', basePrice: 500, category: 'maintenance' },
  { id: 'srv_general', title: 'صيانة عامة', basePrice: 2000, category: 'maintenance' },
  { id: 'srv_ic', title: 'آي سي شحن / باور', basePrice: 6000, category: 'maintenance' },
  { id: 'srv_network', title: 'عطل شبكة / واي فاي', basePrice: 4000, category: 'maintenance' },
  { id: 'srv_liquid', title: 'تنظيف رطوبة / سائل', basePrice: 2500, category: 'maintenance' },
  { id: 'srv_board', title: 'إصلاح بورد / لحام', basePrice: 4500, category: 'maintenance' },
  { id: 'srv_mic', title: 'مايك / سماعة', basePrice: 1500, category: 'maintenance' },
  { id: 'srv_charge_port', title: 'تغيير بيت شاحن', basePrice: 2000, category: 'charging' },
  { id: 'srv_charge_flex', title: 'فلاتة / بورد شحن', basePrice: 3000, category: 'charging' },
  { id: 'srv_charge_path', title: 'إصلاح مسار شحن', basePrice: 2500, category: 'charging' },
  { id: 'srv_charge_clean', title: 'تنظيف مدخل الشحن', basePrice: 500, category: 'charging' },
  { id: 'srv_screen', title: 'تغيير شاشة', basePrice: 12000, category: 'other' },
  { id: 'srv_glass', title: 'تغيير باغة / زجاج', basePrice: 5000, category: 'other' },
  { id: 'srv_battery', title: 'تغيير بطارية', basePrice: 4000, category: 'other' },
  { id: 'srv_speaker', title: 'سماعة / جرس', basePrice: 1500, category: 'other' },
  { id: 'srv_camera', title: 'إصلاح / تغيير كاميرا', basePrice: 3000, category: 'other' },
  { id: 'srv_buttons', title: 'أزرار باور / صوت', basePrice: 1500, category: 'other' },
  { id: 'srv_software', title: 'برمجة / سوفتوير', basePrice: 2000, category: 'software' },
  { id: 'srv_unlock', title: 'فك شفرة', basePrice: 2000, category: 'software' },
  { id: 'srv_arab', title: 'تعريب جهاز', basePrice: 1500, category: 'software' },
  { id: 'srv_update', title: 'تحديث نظام', basePrice: 1500, category: 'software' },
  { id: 'srv_logo', title: 'إصلاح توقف على الشعار', basePrice: 2000, category: 'software' },
  { id: 'srv_data', title: 'نقل بيانات', basePrice: 1500, category: 'software' },
  { id: 'srv_frp', title: 'تخطي حساب جوجل FRP', basePrice: 2500, category: 'bypass' },
  { id: 'srv_icloud', title: 'تخطي آيكلاود iCloud', basePrice: 5000, category: 'bypass' },
  { id: 'srv_mi', title: 'تخطي حساب شاومي Mi', basePrice: 3000, category: 'bypass' },
  { id: 'srv_lock', title: 'فك قفل شاشة', basePrice: 1500, category: 'bypass' },
  { id: 'srv_samsung_acc', title: 'إزالة حساب سامسونج', basePrice: 2000, category: 'bypass' },
];

const SERVICE_CATEGORY_DOT: Record<RepairServiceTabId, string> = {
  print_pull: 'bg-emerald-500',
  maintenance: 'bg-sky-500',
  software: 'bg-indigo-500',
  bypass: 'bg-amber-500',
  charging: 'bg-rose-500',
  other: 'bg-slate-600',
};

type MaintenanceSubTab =
  | 'cards'
  | 'in_workshop'
  | 'ready'
  | 'unrepairable'
  | 'delivered'
  | 'delayed'
  | 'technicians';

export function MaintenanceView({
  repairs,
  products,
  parties,
  settings,
  onCreateRepair,
  onUpdateRepair,
  onDeleteRepair,
  onCreateParty,
  onWhatsAppRepair,
  onOpenMaintenanceCosts,
  quickOpenNewRepairNonce = 0,
  scannedTicketAction,
  openRepairAction,
}: Props) {
  const [subTab, setSubTab] = useState<MaintenanceSubTab>('cards');
  const [statusFilter, setStatusFilter] = useState<'all' | RepairStatus>('all');
  const [partyTypeFilter, setPartyTypeFilter] = useState<'all' | 'customer' | 'supplier'>('all');
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const [visibleRepairsCount, setVisibleRepairsCount] = useState(80);
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    setVisibleRepairsCount(80);
  }, [deferredSearch, subTab, statusFilter, partyTypeFilter]);
  const [createError, setCreateError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [deleteConfirmRepair, setDeleteConfirmRepair] = useState<RepairCard | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingRepair, setDeletingRepair] = useState(false);

  useEffect(() => {
    setDeleteError(null);
  }, [deleteConfirmRepair?.id]);
  const [unrepairableError, setUnrepairableError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [detailSaving, setDetailSaving] = useState(false);

  const toFriendlyError = (err: unknown, fallback: string): string =>
    err instanceof Error && err.message.trim() ? err.message.trim() : fallback;

  const handleConfirmDeleteRepair = async () => {
    if (!deleteConfirmRepair || !onDeleteRepair) return;
    setDeletingRepair(true);
    setDeleteError(null);
    try {
      await onDeleteRepair(deleteConfirmRepair);
      if (selectedRepair?.id === deleteConfirmRepair.id) {
        setSelectedRepair(null);
      }
      setDeleteConfirmRepair(null);
    } catch (err) {
      setDeleteError(toFriendlyError(err, 'تعذر حذف بطاقة الصيانة — يرجى المحاولة مرة أخرى.'));
    } finally {
      setDeletingRepair(false);
    }
  };

  useEffect(() => {
    if (quickOpenNewRepairNonce > 0) {
      setCreateOpen(true);
    }
  }, [quickOpenNewRepairNonce]);
  const [selectedRepair, setSelectedRepair] = useState<RepairCard | null>(null);

  useEffect(() => {
    if (!scannedTicketAction?.ticketNo) return;
    const q = String(scannedTicketAction.ticketNo || '').trim().toLowerCase();
    setSubTab('cards');
    setStatusFilter('all');
    setSearch(String(scannedTicketAction.ticketNo || '').trim());
    const found = repairs.find(
      (r) =>
        String(r?.ticketNo || '').trim().toLowerCase() === q ||
        (r?.imei && String(r.imei).trim().toLowerCase() === q)
    );
    if (found) {
      setSelectedRepair(found);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scannedTicketAction?.nonce]);
  const [printRepair, setPrintRepair] = useState<RepairCard | null>(null);
  const [barcodeRepair, setBarcodeRepair] = useState<RepairCard | null>(null);
  const [unrepairableTarget, setUnrepairableTarget] = useState<RepairCard | null>(null);
  const [unrepairableReason, setUnrepairableReason] = useState('');
  const [unrepairableSendWhatsApp, setUnrepairableSendWhatsApp] = useState(true);
  const [savingUnrepairable, setSavingUnrepairable] = useState(false);

  // Quick New Account (Customer / Supplier) modal directly from Maintenance Workshop
  const [newPartyOpen, setNewPartyOpen] = useState(false);

  useMobileBackHandler(Boolean(deleteConfirmRepair), () => setDeleteConfirmRepair(null), 28);
  useMobileBackHandler(Boolean(barcodeRepair), () => setBarcodeRepair(null), 24);
  useMobileBackHandler(Boolean(printRepair), () => setPrintRepair(null), 24);
  useMobileBackHandler(Boolean(unrepairableTarget), () => setUnrepairableTarget(null), 22);
  useMobileBackHandler(newPartyOpen, () => setNewPartyOpen(false), 22);
  useMobileBackHandler(createOpen, () => setCreateOpen(false), 20);
  useMobileBackHandler(Boolean(selectedRepair), () => setSelectedRepair(null), 12);
  useMobileBackHandler(subTab !== 'cards', () => setSubTab('cards'), 7);
  const [newPartyName, setNewPartyName] = useState('');
  const [newPartyType, setNewPartyType] = useState<PartyType>('customer');
  const [newPartyCategory, setNewPartyCategory] = useState('عملاء الصيانة');
  const [newPartyPhone, setNewPartyPhone] = useState(() =>
    getDefaultPhonePrefix(settings.whatsappCountryCode)
  );
  const [newPartyAddress, setNewPartyAddress] = useState('');
  const [newPartyPriceTier, setNewPartyPriceTier] = useState<PriceTier>('retail');
  const [newPartyCreditLimits, setNewPartyCreditLimits] = useState<Record<CurrencyCode, string>>({
    YER: '',
    SAR: '',
    USD: '',
  });
  const [newPartyNotes, setNewPartyNotes] = useState('');
  const [newPartyOpenBal, setNewPartyOpenBal] = useState<Record<CurrencyCode, string>>({
    YER: '',
    SAR: '',
    USD: '',
  });
  const [newPartyOpenDir, setNewPartyOpenDir] = useState<Record<CurrencyCode, 'debit' | 'credit'>>({
    YER: 'debit',
    SAR: 'debit',
    USD: 'debit',
  });
  const [savingNewParty, setSavingNewParty] = useState(false);

  const openNewPartyModal = (prefillName = '', defaultType?: PartyType) => {
    const inferredType: PartyType =
      defaultType ||
      (editRepairTarget
        ? editPartyFilter === 'supplier'
          ? 'supplier'
          : 'customer'
        : createPartyFilter === 'supplier'
        ? 'supplier'
        : 'customer');
    const sourceName = editRepairTarget ? editCustomerName : customerName;
    const sourcePhone = editRepairTarget ? editCustomerPhone : customerPhone;
    setNewPartyName(prefillName.trim() || sourceName.trim());
    setNewPartyType(inferredType);
    setNewPartyCategory(inferredType === 'supplier' ? 'موردو الصيانة' : 'عملاء الصيانة');
    setNewPartyPhone(
      sourcePhone.trim() || getDefaultPhonePrefix(settings.whatsappCountryCode)
    );
    setNewPartyAddress('');
    setNewPartyPriceTier('retail');
    setNewPartyCreditLimits({ YER: '', SAR: '', USD: '' });
    setNewPartyNotes('');
    setNewPartyOpenBal({ YER: '', SAR: '', USD: '' });
    setNewPartyOpenDir({ YER: 'debit', SAR: 'debit', USD: 'debit' });
    setNewPartyOpen(true);
  };

  const handleSaveNewParty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateParty || !newPartyName.trim()) return;
    setSavingNewParty(true);
    try {
      const openingBalances: Record<CurrencyCode, number> = {
        YER: 0,
        SAR: 0,
        USD: 0,
      };
      ALL_CURRENCIES.forEach((cur) => {
        const raw = Math.abs(Number(newPartyOpenBal[cur]) || 0);
        openingBalances[cur] = newPartyOpenDir[cur] === 'credit' ? -raw : raw;
      });
      const baseCur = settings.baseCurrency || 'YER';
      const sanitizedLimits = sanitizeCreditLimits(
        {
          YER: Math.max(0, Number(newPartyCreditLimits.YER) || 0),
          SAR: Math.max(0, Number(newPartyCreditLimits.SAR) || 0),
          USD: Math.max(0, Number(newPartyCreditLimits.USD) || 0),
        },
        undefined,
        baseCur
      );
      const cleanedPhone = cleanPhoneForSave(newPartyPhone, settings.whatsappCountryCode);
      const created = await onCreateParty({
        name: newPartyName.trim(),
        partyType: newPartyType,
        category: newPartyCategory.trim() || 'عام',
        phone: cleanedPhone,
        email: '',
        address: newPartyAddress.trim(),
        accountCode: newPartyType === 'supplier' ? '2101' : '1201',
        priceTier: newPartyPriceTier,
        creditLimit: sanitizedLimits[baseCur] || 0,
        creditLimits: sanitizedLimits,
        loyaltyPoints: 0,
        balance: openingBalances[baseCur] || 0,
        openingBalances,
        notes: newPartyNotes.trim(),
      });
      if (created) {
        if (editRepairTarget) {
          if (
            editPartyFilter !== 'all' &&
            created.partyType !== 'both' &&
            created.partyType !== editPartyFilter
          ) {
            setEditPartyFilter('all');
          }
          setEditCustomerId(created.id);
          setEditCustomerName(created.name);
          setEditCustomerPhone(
            created.phone || getDefaultPhonePrefix(settings.whatsappCountryCode)
          );
        } else {
          if (
            createPartyFilter !== 'all' &&
            created.partyType !== 'both' &&
            created.partyType !== createPartyFilter
          ) {
            setCreatePartyFilter('all');
          }
          setCustomerId(created.id);
          setCustomerName(created.name);
          setCustomerPhone(
            created.phone || getDefaultPhonePrefix(settings.whatsappCountryCode)
          );
        }
        const typeLabel =
          created.partyType === 'supplier'
            ? 'المورد'
            : created.partyType === 'both'
            ? 'العميل والمورد'
            : 'العميل';
        setBixolonNotice(
          `تم إنشاء حساب ${typeLabel} «${created.name}» وربطه ببطاقة الصيانة بنجاح ✓`
        );
        setNewPartyOpen(false);
      }
    } finally {
      setSavingNewParty(false);
    }
  };
  const [saving, setSaving] = useState(false);

  // BIXOLON Thermal Printer & Auto-Cut state
  const [bixolonPrefs, setBixolonPrefs] = useState<BixolonPrinterPreferences>(() =>
    loadBixolonPreferences()
  );
  const [bixolonStatus, setBixolonStatus] = useState<BixolonDeviceStatus>({
    connected: false,
    silentReady: false,
    method: 'auto_driver',
    deviceName: 'غير جاهز للطباعة الصامتة (يفحص...)',
    message: 'جارٍ فحص جسر الطباعة الصامتة (AMH-Direct-Print.bat)...',
  });
  const [bixolonNotice, setBixolonNotice] = useState<string | null>(null);
  const [bixolonNoticeTone, setBixolonNoticeTone] = useState<'success' | 'warning'>('success');
  const [printingThermal, setPrintingThermal] = useState(false);

  const [silentBridgeReady, setSilentBridgeReady] = useState(false);

  useEffect(() => {
    void detectConnectedBixolonPrinter().then((status) => {
      setBixolonStatus(status);
      setSilentBridgeReady(status.silentReady);
    });
    const unsub = subscribeBixolonBridgeStatus((st) => {
      const ready = st.bridgeAvailable || st.usbConnected || st.serialConnected;
      setSilentBridgeReady(ready);
      if (st.bridgeAvailable) {
        setBixolonStatus({
          connected: true,
          silentReady: true,
          method: 'windows_raw_spooler',
          deviceName: `${st.printerName || 'BIXOLON SRP-350V'} (طباعة صامتة بدون نافذة ✓)`,
          message: 'جاهز ✓ — متصل بجسر الطباعة الحرارية الصامتة — يطبع ويقص فوراً بدون فتح نافذة الطابعة أبداً',
        });
      } else if (!ready) {
        setBixolonStatus({
          connected: false,
          silentReady: false,
          method: 'auto_driver',
          deviceName: 'غير جاهز للطباعة الصامتة (AMH-Direct-Print.bat غير مشغّل)',
          message:
            'اضغط «تفعيل بدون نافذة» وشغّل AMH-Direct-Print.bat مرة واحدة ليطبع فوراً بدون نافذة المتصفح أبداً.',
        });
      }
    });
    const unsubAutoPrint = subscribeAutoPrintSettings((nextAuto) => {
      setBixolonPrefs((prev) => ({
        ...prev,
        autoPrintOnCreate: nextAuto.autoPrintRepairsOnSave,
      }));
    });
    return () => {
      unsub();
      unsubAutoPrint();
    };
  }, []);

  const updateBixolonPref = (patch: Partial<BixolonPrinterPreferences>) => {
    setBixolonPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveBixolonPreferences(next);
      return next;
    });
  };

  const handlePairBixolon = async (mode: 'webusb' | 'webserial') => {
    try {
      const st = await pairBixolonPrinterInteractive(mode);
      setBixolonStatus(st);
      setSilentBridgeReady(st.silentReady);
      updateBixolonPref({ connectionMethod: st.method });
      setBixolonNoticeTone(st.silentReady ? 'success' : 'warning');
      setBixolonNotice(st.message);
    } catch (err) {
      setBixolonNoticeTone('warning');
      setBixolonNotice(err instanceof Error ? err.message : 'تعذر الاقتران بالطابعة.');
    }
  };

  const handleExecuteBixolonPrint = async (
    targetRepair: RepairCard,
    overridePrefs?: Partial<BixolonPrinterPreferences>,
    allowDialogFallback?: boolean
  ) => {
    setPrintingThermal(true);
    setBixolonNotice(null);
    setBixolonNoticeTone('success');
    try {
      const effectivePrefs: BixolonPrinterPreferences = {
        ...bixolonPrefs,
        ...(overridePrefs || {}),
      };
      const res = await printRepairCardBixolon(
        targetRepair,
        settings,
        effectivePrefs,
        (stageMsg) => setBixolonNotice(stageMsg),
        allowDialogFallback !== undefined ? { allowBrowserDialogFallback: allowDialogFallback } : undefined
      );
      if (!res.ok || res.modeUsed === 'bridge_required') {
        setBixolonNoticeTone('warning');
        setBixolonNotice(res.message);
      } else if (res.modeUsed === 'auto_driver') {
        setBixolonNoticeTone('warning');
        setBixolonNotice(
          'تم الإرسال عبر المتصفح (بصفحة واحدة). لإلغاء نافذة الطابعة نهائياً، فعّل AMH-Direct-Print.bat مرة واحدة.'
        );
      } else {
        setBixolonNoticeTone('success');
        setBixolonNotice(res.message);
      }
    } catch (err) {
      setBixolonNoticeTone('warning');
      setBixolonNotice(
        err instanceof Error ? `تعذر تنفيذ الطباعة المباشرة: ${err.message}` : 'تعذر تنفيذ الطباعة المباشرة.'
      );
    } finally {
      setPrintingThermal(false);
    }
  };

  const handleDirectBarcodeStickerPrint = async (
    targetRepair: RepairCard,
    allowDialogFallback?: boolean
  ) => {
    setPrintingThermal(true);
    setBixolonNotice(null);
    setBixolonNoticeTone('success');
    try {
      const res = await printBarcodeStickerBixolon(targetRepair, settings, {
        paperWidth: bixolonPrefs.paperWidth,
        barcodeValue: targetRepair.ticketNo,
        copies: 1,
        showPasscode: true,
        showAccessories: true,
        showFinancials: true,
        autoCut: bixolonPrefs.autoCut,
        fullCut: bixolonPrefs.cutMode === 'full',
        allowBrowserDialogFallback: allowDialogFallback,
      });
      if (!res.ok || res.modeUsed === 'bridge_required') {
        setBixolonNoticeTone('warning');
        setBixolonNotice(res.message);
      } else if (res.modeUsed === 'auto_driver') {
        setBixolonNoticeTone('warning');
        setBixolonNotice(
          'تم إرسال اللاصق عبر المتصفح. للطباعة الصامتة المباشرة بدون فتح نافذة الطابعة، فعّل AMH-Direct-Print.bat.'
        );
      } else {
        setBixolonNoticeTone('success');
        setBixolonNotice(res.message);
      }
    } catch (err) {
      setBixolonNoticeTone('warning');
      setBixolonNotice(
        err instanceof Error ? `تعذر طباعة لاصق الباركود: ${err.message}` : 'تعذر طباعة لاصق الباركود.'
      );
    } finally {
      setPrintingThermal(false);
    }
  };

  const handleTriggerSilentBridgeDownload = () => {
    downloadWindowsSilentPrintBridge();
    setBixolonNoticeTone('success');
    setBixolonNotice(
      'تم تحميل AMH-Direct-Print.bat — اضغط عليه مرتين مرة واحدة فقط! سيقوم تلقائياً بتشغيل جسر الطباعة الصامتة وفتح نافذة AMH-Direct-Print بدون نافذة الطابعة نهائياً.'
    );
  };

  const handleSilentTestPrint = async () => {
    setPrintingThermal(true);
    try {
      const res = await sendSilentTestPrintToBridge(settings.companyName);
      setBixolonNoticeTone(res.ok ? 'success' : 'warning');
      setBixolonNotice(res.message);
    } finally {
      setPrintingThermal(false);
    }
  };

  // Create form state (Simple Service-Invoice style)
  const [activeServiceTab, setActiveServiceTab] = useState<RepairServiceTabId>('maintenance');
  const [createModalTab, setCreateModalTab] = useState<'quick' | 'device_parts' | 'details'>('quick');
  const [createPaymentMode, setCreatePaymentMode] = useState<'credit' | 'cash'>('credit');
  const [autoSendWhatsappOnSave, setAutoSendWhatsappOnSave] = useState<boolean>(true);
  const [deliveredToCustomer, setDeliveredToCustomer] = useState<boolean>(false);
  const priceAutoSetByTabRef = useRef<boolean>(false);
  const directCustomerInputRef = useRef<HTMLInputElement>(null);
  const registeredCustomerSelectRef = useRef<SearchableSelectHandle>(null);
  const faultInputRef = useRef<HTMLInputElement>(null);
  const priceInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (createOpen) {
      setCreateModalTab('quick');
      setCreateError(null);
    }
  }, [createOpen]);

  useEffect(() => {
    if (!createOpen || newPartyOpen || createModalTab !== 'quick') return;
    const timer = window.setTimeout(() => {
      focusAndSelectField(directCustomerInputRef.current);
    }, 40);
    return () => window.clearTimeout(timer);
  }, [createOpen, newPartyOpen, createModalTab]);

  const [cardType, setCardType] = useState<RepairCardType>('device');
  const [createPartyFilter, setCreatePartyFilter] = useState<'all' | 'customer' | 'supplier'>('all');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [deviceBrand, setDeviceBrand] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [imei, setImei] = useState('');
  const [passcode, setPasscode] = useState('');
  const [accessoriesReceived, setAccessoriesReceived] = useState('');
  const [reportedFault, setReportedFault] = useState('');
  const [technicalDiagnosis, setTechnicalDiagnosis] = useState('');
  const [technicianName, setTechnicianName] = useState(settings.technicians[0] || '');
  const [estimatedCost, setEstimatedCost] = useState(0);
  const [laborCost, setLaborCost] = useState(0);
  const [advancePaid, setAdvancePaid] = useState(0);
  const [warrantyDays, setWarrantyDays] = useState(30);
  const [expectedDeliveryDate, setExpectedDeliveryDate] = useState(todayISO());
  const [parentTicketNo, setParentTicketNo] = useState('');
  const [notes, setNotes] = useState('');
  const [createCurrency, setCreateCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [createExchangeRate, setCreateExchangeRate] = useState<number>(1);
  const [selectedParts, setSelectedParts] = useState<RepairPart[]>([]);
  const [partPickerId, setPartPickerId] = useState('');
  const [partSourceMode, setPartSourceMode] = useState<'pulled' | 'stock'>('pulled');
  const [pulledPartName, setPulledPartName] = useState('');
  const [pulledFromDevice, setPulledFromDevice] = useState('');
  const [pulledPartPrice, setPulledPartPrice] = useState<number>(0);
  const [tileCategoryFilter, setTileCategoryFilter] = useState<'all' | RepairServiceTabId>('all');
  const [tileSourceMode, setTileSourceMode] = useState<'services' | 'stock'>('services');
  const [customServiceName, setCustomServiceName] = useState('');
  const [customServicePrice, setCustomServicePrice] = useState<string>('');
  const [editShowServiceTiles, setEditShowServiceTiles] = useState(false);

  // Detail Drawer Part Adder & Delivery Payment
  const [detailPartId, setDetailPartId] = useState('');
  const [detailPartMode, setDetailPartMode] = useState<'pulled' | 'stock'>('pulled');
  const [detailPulledName, setDetailPulledName] = useState('');
  const [detailPulledSource, setDetailPulledSource] = useState('');
  const [detailPulledPrice, setDetailPulledPrice] = useState<number>(0);
  const [detailDiagnosis, setDetailDiagnosis] = useState('');
  const [detailLabor, setDetailLabor] = useState(0);
  const [detailCreditPartialPaid, setDetailCreditPartialPaid] = useState(0);

  // Full Repair Card Edit Modal State (edit ALL fields of any repair ticket)
  const [editRepairTarget, setEditRepairTarget] = useState<RepairCard | null>(null);
  const [editCardType, setEditCardType] = useState<RepairCardType>('device');
  const [editStatus, setEditStatus] = useState<RepairStatus>('received');
  const [editPartyFilter, setEditPartyFilter] = useState<'all' | 'customer' | 'supplier'>('all');
  const [editCustomerId, setEditCustomerId] = useState('');
  const [editCustomerName, setEditCustomerName] = useState('');
  const [editCustomerPhone, setEditCustomerPhone] = useState('');
  const [editDeviceBrand, setEditDeviceBrand] = useState('');
  const [editDeviceModel, setEditDeviceModel] = useState('');
  const [editImei, setEditImei] = useState('');
  const [editPasscode, setEditPasscode] = useState('');
  const [editAccessories, setEditAccessories] = useState('');
  const [editReportedFault, setEditReportedFault] = useState('');
  const [editTechnicalDiagnosis, setEditTechnicalDiagnosis] = useState('');
  const [editTechnicianName, setEditTechnicianName] = useState('');
  const [editEstimatedCost, setEditEstimatedCost] = useState(0);
  const [editLaborCost, setEditLaborCost] = useState(0);
  const [editAdvancePaid, setEditAdvancePaid] = useState(0);
  const [editCurrency, setEditCurrency] = useState<CurrencyCode>(settings.baseCurrency || 'YER');
  const [editExchangeRate, setEditExchangeRate] = useState<number>(1);
  const [editWarrantyDays, setEditWarrantyDays] = useState(30);
  const [editExpectedDeliveryDate, setEditExpectedDeliveryDate] = useState('');
  const [editDeliveredAt, setEditDeliveredAt] = useState('');
  const [editParentTicketNo, setEditParentTicketNo] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPartsUsed, setEditPartsUsed] = useState<RepairPart[]>([]);
  const [editPartPickerId, setEditPartPickerId] = useState('');
  const [savingEditRepair, setSavingEditRepair] = useState(false);

  const resolveRepairRate = (cur: CurrencyCode, customRate?: number): number => {
    const baseCur = settings.baseCurrency || 'YER';
    if (cur === baseCur) return 1;
    const { rates } = getEffectiveRatesForDate(settings, todayISO());
    const normRate = Number(normalizeExchangeRateValue(customRate ?? rates[cur], cur, baseCur));
    return Number((Number.isFinite(normRate) ? normRate : 1).toFixed(4));
  };

  useEffect(() => {
    if (!createOpen) {
      const baseCur = settings.baseCurrency || 'YER';
      setCreateCurrency(baseCur);
      setCreateExchangeRate(1);
    }
  }, [settings.baseCurrency, createOpen]);

  const handleChangeCreateCurrency = (nextCur: CurrencyCode) => {
    const baseCur = settings.baseCurrency || 'YER';
    const prevRate =
      createCurrency === baseCur
        ? 1
        : normalizeExchangeRateValue(createExchangeRate, createCurrency, baseCur);
    const nextRate = resolveRepairRate(nextCur);
    const ratio = nextRate > 0 ? prevRate / nextRate : 1;

    setCreateCurrency(nextCur);
    setCreateExchangeRate(nextRate);

    if (Number.isFinite(ratio) && ratio > 0 && ratio !== 1) {
      const nextParts = selectedParts.map((sp) => ({
        ...sp,
        price: Number((sp.price * ratio).toFixed(2)),
      }));
      const nextPartsSum = Number(
        nextParts.reduce((s, p) => s + p.qty * p.price, 0).toFixed(2)
      );
      const nextLabor = laborCost > 0 ? Number((laborCost * ratio).toFixed(2)) : 0;
      const nextEst = estimatedCost > 0 ? Number((estimatedCost * ratio).toFixed(2)) : 0;
      const nextSum = Number((nextPartsSum + nextLabor).toFixed(2));
      const nextGrand = nextSum > 0 ? nextSum : nextEst;

      setSelectedParts(nextParts);
      if (laborCost > 0) setLaborCost(nextLabor);
      if (estimatedCost > 0) setEstimatedCost(nextEst);
      if (pulledPartPrice > 0) setPulledPartPrice(Number((pulledPartPrice * ratio).toFixed(2)));
      if (createPaymentMode === 'cash') {
        setAdvancePaid(nextGrand);
      } else if (advancePaid > 0) {
        setAdvancePaid(Number((advancePaid * ratio).toFixed(2)));
      }
    }
  };

  const handleChangeEditCurrency = (nextCur: CurrencyCode) => {
    const baseCur = settings.baseCurrency || 'YER';
    const prevRate =
      editCurrency === baseCur
        ? 1
        : normalizeExchangeRateValue(editExchangeRate, editCurrency, baseCur);
    const nextRate = resolveRepairRate(nextCur);
    const ratio = nextRate > 0 ? prevRate / nextRate : 1;

    setEditCurrency(nextCur);
    setEditExchangeRate(nextRate);

    if (Number.isFinite(ratio) && ratio > 0 && ratio !== 1) {
      setEditPartsUsed((prev) =>
        prev.map((sp) => ({
          ...sp,
          price: Number((sp.price * ratio).toFixed(2)),
        }))
      );
      if (editLaborCost > 0) setEditLaborCost(Number((editLaborCost * ratio).toFixed(2)));
      if (editEstimatedCost > 0) setEditEstimatedCost(Number((editEstimatedCost * ratio).toFixed(2)));
      if (editAdvancePaid > 0) setEditAdvancePaid(Number((editAdvancePaid * ratio).toFixed(2)));
    }
  };

  const openFullEditRepairModal = (rep: RepairCard) => {
    setSelectedRepair(null);
    setEditError(null);
    setEditRepairTarget(rep);
    setEditCardType(rep.cardType || 'device');
    setEditStatus(rep.status);
    setEditPartyFilter('all');
    setEditCustomerId(rep.customerId || '');
    setEditCustomerName(rep.customerName || '');
    setEditCustomerPhone(rep.customerPhone || '');
    setEditDeviceBrand(rep.deviceBrand || '');
    setEditDeviceModel(rep.deviceModel || '');
    setEditImei(rep.imei || '');
    setEditPasscode(rep.passcode || '');
    setEditAccessories(rep.accessoriesReceived || '');
    setEditReportedFault(rep.reportedFault || '');
    setEditTechnicalDiagnosis(rep.technicalDiagnosis || '');
    setEditTechnicianName(rep.technicianName || settings.technicians[0] || '');
    setEditEstimatedCost(rep.estimatedCost ?? 0);
    setEditLaborCost(rep.laborCost ?? 0);
    setEditAdvancePaid(rep.advancePaid ?? 0);
    const repCur = rep.currency || settings.baseCurrency || 'YER';
    setEditCurrency(repCur);
    setEditExchangeRate(resolveRepairRate(repCur, rep.exchangeRate));
    setEditWarrantyDays(rep.warrantyDays ?? 30);
    setEditExpectedDeliveryDate(rep.expectedDeliveryDate || '');
    setEditDeliveredAt(rep.deliveredAt || '');
    setEditParentTicketNo(rep.parentTicketNo || '');
    setEditNotes(rep.notes || '');
    setEditPartsUsed((rep.partsUsed || []).map((p) => ({ ...p })));
    setEditPartPickerId('');
  };

  useEffect(() => {
    if (!openRepairAction?.repair || !openRepairAction.nonce) return;
    openFullEditRepairModal(openRepairAction.repair);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRepairAction?.nonce]);

  const toggleEditFaultTemplate = (tpl: string) => {
    setEditReportedFault((prev) => {
      const parts = prev
        .split(' + ')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.includes(tpl)) {
        return parts.filter((p) => p !== tpl).join(' + ');
      }
      return [...parts, tpl].join(' + ');
    });
  };

  const handleAddEditPart = () => {
    const prod = spareParts.find((p) => p.id === editPartPickerId);
    if (!prod) return;
    const baseCur = settings.baseCurrency || 'YER';
    const partPrice =
      editCurrency === baseCur
        ? prod.retailPrice
        : convertBaseToForeign(prod.retailPrice, editExchangeRate);
    setEditPartsUsed((prev) => [
      ...prev,
      { productId: prod.id, name: prod.name, qty: 1, cost: prod.costPrice, price: partPrice },
    ]);
    setEditPartPickerId('');
  };

  const handleSaveFullEditRepair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editRepairTarget) return;
    if (!editCustomerName.trim()) {
      setEditError('يرجى إدخال اسم العميل أو المورد قبل حفظ البطاقة.');
      return;
    }
    if (
      (Number(editEstimatedCost) || 0) < 0 ||
      (Number(editLaborCost) || 0) < 0 ||
      (Number(editAdvancePaid) || 0) < 0
    ) {
      setEditError('التكاليف وأجور الصيانة والدفعة المقدمة لا يمكن أن تكون قيماً سالبة.');
      return;
    }
    setSavingEditRepair(true);
    setEditError(null);
    try {
      await onUpdateRepair(editRepairTarget, {
        cardType: editCardType,
        status: editStatus,
        customerId: editCustomerId,
        customerName: editCustomerName.trim(),
        customerPhone: cleanPhoneForSave(editCustomerPhone, settings.whatsappCountryCode),
        deviceBrand: editDeviceBrand.trim(),
        deviceModel: editDeviceModel.trim() || editDeviceBrand.trim() || editRepairTarget.deviceModel,
        imei: editImei.trim(),
        passcode: editPasscode.trim(),
        accessoriesReceived: editAccessories.trim(),
        reportedFault: editReportedFault.trim() || editRepairTarget.reportedFault,
        technicalDiagnosis: editTechnicalDiagnosis.trim(),
        technicianName: editTechnicianName.trim(),
        estimatedCost: Math.max(0, Number(editEstimatedCost) || 0),
        laborCost: Math.max(0, Number(editLaborCost) || 0),
        advancePaid: Math.max(0, Number(editAdvancePaid) || 0),
        partsUsed: editPartsUsed,
        currency: editCurrency,
        exchangeRate: editCurrency === settings.baseCurrency ? 1 : editExchangeRate,
        warrantyDays: Math.max(0, Number(editWarrantyDays) || 0),
        expectedDeliveryDate: editExpectedDeliveryDate,
        deliveredAt: editStatus === 'delivered' ? editDeliveredAt || todayISO() : '',
        parentTicketNo: editParentTicketNo.trim(),
        notes: editNotes.trim(),
      });
      setBixolonNoticeTone('success');
      setBixolonNotice(
        `تم حفظ كافة تعديلات بطاقة الصيانة ${editRepairTarget.ticketNo} (${editCustomerName.trim()}) بنجاح ✓`
      );
      setEditRepairTarget(null);
    } catch (err) {
      setEditError(toFriendlyError(err, 'تعذر حفظ تعديلات بطاقة الصيانة — يرجى المحاولة مرة أخرى.'));
    } finally {
      setSavingEditRepair(false);
    }
  };

  const spareParts = useMemo(() => {
    const isPreferredPart = (p: Product) => p.category === 'spare_part';
    return products
      .filter((p) => p.warehouse !== 'mohsen')
      .sort((a, b) => {
        const aPref = isPreferredPart(a) ? 0 : 1;
        const bPref = isPreferredPart(b) ? 0 : 1;
        return aPref - bPref;
      });
  }, [products]);

  const partiesById = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of parties) {
      if (p?.id) map.set(p.id, p);
    }
    return map;
  }, [parties]);

  const partiesByName = useMemo(() => {
    const map = new Map<string, Party>();
    for (const p of parties) {
      const k = String(p?.name || '').trim().toLowerCase();
      if (k && !map.has(k)) map.set(k, p);
    }
    return map;
  }, [parties]);

  const getRepairPartyInfo = (rep: RepairCard) => {
    const party =
      (rep.customerId ? partiesById.get(rep.customerId) : undefined) ||
      partiesByName.get(String(rep.customerName || '').trim().toLowerCase());
    const isSupplier = party?.partyType === 'supplier';
    const isBoth = party?.partyType === 'both';
    return {
      party,
      isSupplier,
      isBoth,
      badgeLabel: isSupplier ? 'مورد' : isBoth ? 'عميل ومورد' : null,
    };
  };

  const buildPartyOptions = (filter: 'all' | 'customer' | 'supplier') =>
    parties
      .filter((p) => {
        if (filter === 'customer') return p.partyType !== 'supplier';
        if (filter === 'supplier') return p.partyType === 'supplier' || p.partyType === 'both';
        return true;
      })
      .map((p) => ({
        value: p.id,
        label: p.name,
        subLabel: p.phone || p.email || undefined,
        meta:
          p.partyType === 'supplier'
            ? 'مورد'
            : p.partyType === 'both'
            ? 'عميل ومورد'
            : 'عميل',
        keywords: `${p.name} ${p.phone || ''} ${p.email || ''} ${
          p.partyType === 'supplier' ? 'مورد' : 'عميل'
        }`,
      }));

  const createPartyOptions = useMemo(
    () => buildPartyOptions(createPartyFilter),
    [parties, createPartyFilter]
  );

  const editPartyOptions = useMemo(
    () => buildPartyOptions(editPartyFilter),
    [parties, editPartyFilter]
  );

  const selectedCreateParty = useMemo(
    () => (customerId ? partiesById.get(customerId) : undefined),
    [customerId, partiesById]
  );

  const sparePartOptions = useMemo(
    () =>
      spareParts.map((sp) => {
        const warehouseLabel = WAREHOUSE_LABELS[sp.warehouse] || sp.warehouse || '';
        return {
          value: sp.id,
          label: sp.name,
          subLabel: [warehouseLabel, sp.sku, sp.brand].filter(Boolean).join(' · '),
          meta: `متوفر: ${sp.stockQty} · ${formatMoney(sp.retailPrice, settings.baseCurrency)}`,
          keywords: `${sp.name} ${warehouseLabel} ${sp.sku} ${sp.barcode || ''} ${sp.brand || ''}`,
        };
      }),
    [spareParts, settings.baseCurrency]
  );

  const today = todayISO();

  const delayedRepairs = useMemo(
    () =>
      repairs.filter(
        (r) =>
          r.status !== 'delivered' &&
          r.status !== 'unrepairable' &&
          r.expectedDeliveryDate &&
          r.expectedDeliveryDate < today
      ),
    [repairs, today]
  );

  const technicianStats = useMemo(() => {
    const legacySet = new Set(['م. أحمد المنصور', 'م. خالد العلي', 'م. سامر الحسن']);
    const map = new Map<
      string,
      { name: string; total: number; delivered: number; active: number; revenue: number; labor: number }
    >();
    const activeTechs =
      settings.technicians && settings.technicians.length > 0
        ? settings.technicians.filter((t) => !legacySet.has(t))
        : ['المهندس عبدالرحمن ظافر'];
    for (const tech of activeTechs) {
      map.set(tech, {
        name: tech,
        total: 0,
        delivered: 0,
        active: 0,
        revenue: 0,
        labor: 0,
      });
    }
    const baseCur = settings.baseCurrency || 'YER';
    const { rates } = getEffectiveRatesForDate(settings, today);
    for (const r of repairs) {
      const rawName = (r.technicianName || '').trim();
      const name =
        !rawName || legacySet.has(rawName) ? 'المهندس عبدالرحمن ظافر' : rawName;
      const cur = map.get(name) || {
        name,
        total: 0,
        delivered: 0,
        active: 0,
        revenue: 0,
        labor: 0,
      };
      const repCur = r.currency || baseCur;
      const fx =
        repCur === baseCur
          ? 1
          : normalizeExchangeRateValue(r.exchangeRate ?? rates[repCur], repCur, baseCur);
      cur.total += 1;
      if (r.status === 'delivered') cur.delivered += 1;
      else if (r.status !== 'unrepairable') cur.active += 1;
      cur.revenue = Number((cur.revenue + convertToBase(r.totalCost, fx)).toFixed(2));
      cur.labor = Number((cur.labor + convertToBase(r.laborCost ?? 0, fx)).toFixed(2));
      map.set(name, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [repairs, settings, today]);

  const inWorkshopRepairs = useMemo(
    () =>
      repairs.filter(
        (r) =>
          r.status === 'received' ||
          r.status === 'diagnosing' ||
          r.status === 'waiting_parts' ||
          r.status === 'in_progress'
      ),
    [repairs]
  );

  const readyRepairs = useMemo(
    () => repairs.filter((r) => r.status === 'ready'),
    [repairs]
  );

  const unrepairableRepairs = useMemo(
    () => repairs.filter((r) => r.status === 'unrepairable'),
    [repairs]
  );

  const deliveredRepairs = useMemo(
    () => repairs.filter((r) => r.status === 'delivered'),
    [repairs]
  );

  const filtered = useMemo(() => {
    const base =
      subTab === 'delayed'
        ? delayedRepairs
        : subTab === 'in_workshop'
        ? inWorkshopRepairs
        : subTab === 'ready'
        ? readyRepairs
        : subTab === 'unrepairable'
        ? unrepairableRepairs
        : subTab === 'delivered'
        ? deliveredRepairs
        : repairs;
    const q = deferredSearch.trim().toLowerCase();
    return base.filter((r) => {
      if (subTab === 'cards' && statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (partyTypeFilter !== 'all') {
        const { party } = getRepairPartyInfo(r);
        if (partyTypeFilter === 'supplier') {
          if (party?.partyType !== 'supplier' && party?.partyType !== 'both') return false;
        } else if (partyTypeFilter === 'customer') {
          if (party?.partyType === 'supplier') return false;
        }
      }
      if (!q) return true;
      return (
        r.ticketNo.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        (r.customerPhone || '').toLowerCase().includes(q) ||
        r.deviceModel.toLowerCase().includes(q) ||
        (r.deviceBrand || '').toLowerCase().includes(q) ||
        r.reportedFault.toLowerCase().includes(q) ||
        (r.imei || '').toLowerCase().includes(q)
      );
    });
  }, [
    repairs,
    delayedRepairs,
    inWorkshopRepairs,
    readyRepairs,
    unrepairableRepairs,
    deliveredRepairs,
    subTab,
    statusFilter,
    partyTypeFilter,
    partiesById,
    partiesByName,
    deferredSearch,
  ]);

  const toggleFaultTemplate = (tpl: string) => {
    setReportedFault((prev) => {
      const parts = prev
        .split(' + ')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.includes(tpl)) {
        return parts.filter((p) => p !== tpl).join(' + ');
      }
    if (tpl === 'سحب الطبعة' && laborCost === 0) {
      const defaultInCur =
        createCurrency === settings.baseCurrency
          ? 500
          : convertBaseToForeign(500, createExchangeRate);
      setLaborCost(defaultInCur);
      priceAutoSetByTabRef.current = true;
    }
    return [...parts, tpl].join(' + ');
  });
};

  const handleSelectServiceTab = (tabId: RepairServiceTabId) => {
    setActiveServiceTab(tabId);
    const tab = REPAIR_SERVICE_TABS.find((t) => t.id === tabId);
    if (!tab) return;
    const defaultTitles = REPAIR_SERVICE_TABS.map((t) => t.defaultTitle);
    setReportedFault((prev) => {
      const trimmed = prev.trim();
      if (!trimmed || defaultTitles.includes(trimmed)) {
        return tab.defaultTitle;
      }
      return prev;
    });
    if (typeof tab.defaultPrice === 'number' && tab.defaultPrice > 0) {
      if (laborCost === 0 || priceAutoSetByTabRef.current) {
        const priceInCur =
          createCurrency === settings.baseCurrency
            ? tab.defaultPrice
            : convertBaseToForeign(tab.defaultPrice, createExchangeRate);
        setLaborCost(priceInCur);
        priceAutoSetByTabRef.current = true;
        if (createPaymentMode === 'cash') {
          setAdvancePaid(Number((createPartsTotal + priceInCur).toFixed(2)));
        }
      }
    } else if (priceAutoSetByTabRef.current) {
      setLaborCost(0);
      priceAutoSetByTabRef.current = false;
      if (createPaymentMode === 'cash') {
        setAdvancePaid(createPartsTotal);
      }
    }
  };

  const handleAddCreatePart = () => {
    const prod = spareParts.find((p) => p.id === partPickerId);
    if (!prod) return;
    const baseCur = settings.baseCurrency || 'YER';
    const partPrice =
      createCurrency === baseCur
        ? prod.retailPrice
        : convertBaseToForeign(prod.retailPrice, createExchangeRate);
    setSelectedParts((prev) => [
      ...prev,
      { productId: prod.id, name: prod.name, qty: 1, cost: prod.costPrice, price: partPrice },
    ]);
    setPartPickerId('');
  };

  const handleAddPulledPart = () => {
    const cleanPart = pulledPartName.trim();
    if (!cleanPart) return;
    const cleanSource = pulledFromDevice.trim();
    const displayName = cleanSource
      ? `${cleanPart} (سحب من جهاز: ${cleanSource})`
      : `${cleanPart} (سحب من جهاز)`;
    setSelectedParts((prev) => [
      ...prev,
      {
        productId: '',
        name: displayName,
        qty: 1,
        cost: 0,
        price: Math.max(0, Number(pulledPartPrice) || 0),
      },
    ]);
    setPulledPartName('');
    setPulledFromDevice('');
    setPulledPartPrice(0);
  };

  const getTilePriceInCurrency = (basePrice: number, targetCurrency: CurrencyCode, targetRate: number) =>
    targetCurrency === settings.baseCurrency
      ? basePrice
      : convertBaseToForeign(basePrice, targetRate);

  const handleAddOrIncrementServiceTile = (title: string, basePrice: number, productId = '', cost = 0) => {
    const unitPrice = getTilePriceInCurrency(basePrice, createCurrency, createExchangeRate);
    setSelectedParts((prev) => {
      const idx = prev.findIndex((p) =>
        productId ? p.productId === productId : !p.productId && p.name === title
      );
      if (idx >= 0) {
        return prev.map((item, i) => (i === idx ? { ...item, qty: item.qty + 1 } : item));
      }
      if (prev.length >= 20) return prev;
      return [...prev, { productId, name: title, qty: 1, cost, price: unitPrice }];
    });
    setReportedFault((prev) => {
      const parts = prev
        .split(' + ')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.includes(title)) return prev;
      return [...parts, title].join(' + ');
    });
    if (createPaymentMode === 'cash') {
      setAdvancePaid((prev) => Number((prev + unitPrice).toFixed(2)));
    }
  };

  const handleDecrementServiceTile = (title: string, productId = '') => {
    setSelectedParts((prev) => {
      const idx = prev.findIndex((p) =>
        productId ? p.productId === productId : !p.productId && p.name === title
      );
      if (idx < 0) return prev;
      const item = prev[idx];
      if (createPaymentMode === 'cash') {
        setAdvancePaid((ap) => Number(Math.max(0, ap - item.price).toFixed(2)));
      }
      if (item.qty <= 1) {
        return prev.filter((_, i) => i !== idx);
      }
      return prev.map((it, i) => (i === idx ? { ...it, qty: it.qty - 1 } : it));
    });
  };

  const handleAddCustomServiceItem = () => {
    const cleanName = customServiceName.trim();
    if (!cleanName) return;
    const priceNum = Math.max(0, Number(customServicePrice) || 0);
    setSelectedParts((prev) => {
      if (prev.length >= 20) return prev;
      return [...prev, { productId: '', name: cleanName, qty: 1, cost: 0, price: priceNum }];
    });
    setReportedFault((prev) => {
      const parts = prev
        .split(' + ')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.includes(cleanName)) return prev;
      return [...parts, cleanName].join(' + ');
    });
    if (createPaymentMode === 'cash') {
      setAdvancePaid((prev) => Number((prev + priceNum).toFixed(2)));
    }
    setCustomServiceName('');
    setCustomServicePrice('');
  };

  const createPartsTotal = useMemo(
    () => Number(selectedParts.reduce((s, p) => s + p.qty * p.price, 0).toFixed(2)),
    [selectedParts]
  );

  const createGrandTotal = useMemo(() => {
    const sum = Number((createPartsTotal + Math.max(0, Number(laborCost) || 0)).toFixed(2));
    return sum > 0 ? sum : Math.max(0, Number(estimatedCost) || 0);
  }, [createPartsTotal, laborCost, estimatedCost]);

  const createRemainingPreview = useMemo(
    () => Number(Math.max(0, createGrandTotal - Math.max(0, Number(advancePaid) || 0)).toFixed(2)),
    [createGrandTotal, advancePaid]
  );

  const createSubmitModeRef = useRef<'default' | 'print_now' | 'save_only'>('default');

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedCustomerName = customerName.trim() || 'عميل مباشر';
    const activeTabObj = REPAIR_SERVICE_TABS.find((t) => t.id === activeServiceTab);
    const resolvedBrand = deviceBrand.trim();
    const resolvedModel = deviceModel.trim() || resolvedBrand || 'جهاز افتراضي';
    const resolvedFault = reportedFault.trim() || activeTabObj?.defaultTitle || 'صيانة عامة';
    const resolvedEstimated = createGrandTotal;
    const submitMode = createSubmitModeRef.current;
    createSubmitModeRef.current = 'default';
    const shouldPrint =
      submitMode === 'print_now'
        ? true
        : submitMode === 'save_only'
        ? false
        : bixolonPrefs.autoPrintOnCreate;

    setSaving(true);
    setCreateError(null);
    try {
      const resolvedAdvance =
        createPaymentMode === 'cash'
          ? resolvedEstimated
          : Math.min(resolvedEstimated, Math.max(0, Number(advancePaid) || 0));

      const created = (await onCreateRepair({
        cardType,
        customerId: customerId || undefined,
        customerName: resolvedCustomerName,
        customerPhone: cleanPhoneForSave(customerPhone, settings.whatsappCountryCode),
        deviceBrand: resolvedBrand,
        deviceModel: resolvedModel,
        imei: imei.trim(),
        passcode: passcode.trim(),
        accessoriesReceived: accessoriesReceived.trim(),
        reportedFault: resolvedFault,
        technicalDiagnosis: technicalDiagnosis.trim(),
        technicianName: technicianName || settings.technicians[0] || '',
        estimatedCost: resolvedEstimated,
        laborCost: Number(laborCost) || 0,
        advancePaid: resolvedAdvance,
        warrantyDays: Number(warrantyDays) || 30,
        partsUsed: selectedParts,
        expectedDeliveryDate,
        parentTicketNo: parentTicketNo.trim(),
        notes: notes.trim(),
        currency: createCurrency,
        exchangeRate: createCurrency === settings.baseCurrency ? 1 : createExchangeRate,
        deliveredToCustomer,
        deliveryPaymentMode:
          resolvedAdvance >= resolvedEstimated && resolvedEstimated > 0 ? 'cash' : 'credit',
      })) as RepairCard | undefined;
      setCreateOpen(false);
      setCreateError(null);
      setActiveServiceTab('maintenance');
      setCreateModalTab('quick');
      setCreatePaymentMode('credit');
      setCreateCurrency(settings.baseCurrency || 'YER');
      setCreateExchangeRate(1);
      setAutoSendWhatsappOnSave(true);
      setDeliveredToCustomer(false);
      priceAutoSetByTabRef.current = false;
      setCardType('device');
      setCreatePartyFilter('all');
      setCustomerId('');
      setCustomerName('');
      setCustomerPhone('');
      setDeviceBrand('');
      setDeviceModel('');
      setImei('');
      setPasscode('');
      setAccessoriesReceived('');
      setReportedFault('');
      setTechnicalDiagnosis('');
      setEstimatedCost(0);
      setLaborCost(0);
      setAdvancePaid(0);
      setSelectedParts([]);
      setPulledPartName('');
      setPulledFromDevice('');
      setPulledPartPrice(0);
      setCustomServiceName('');
      setCustomServicePrice('');
      setTileCategoryFilter('all');
      setTileSourceMode('services');
      setParentTicketNo('');
      setNotes('');
      if (created && autoSendWhatsappOnSave) {
        onWhatsAppRepair(created, true);
      }
      if (created && shouldPrint) {
        // Strictly print: 1) Barcode Sticker + Auto-Cut FIRST, then 2) Maintenance Invoice + Auto-Cut SECOND
        void (async () => {
          setPrintingThermal(true);
          setBixolonNotice('جاري إرسال البطاقة إلى طابعة BIXOLON بدون نافذة...');
          try {
            const res = await printRepairCardBixolon(
              created,
              settings,
              {
                ...bixolonPrefs,
                cutMode: 'dual_customer_and_tag',
                autoCut: true,
              },
              (stageMsg) => setBixolonNotice(stageMsg)
            );
            setBixolonNoticeTone(!res.ok || res.modeUsed === 'auto_driver' ? 'warning' : 'success');
            setBixolonNotice(res.message);
          } catch (err) {
            setBixolonNoticeTone('warning');
            setBixolonNotice(
              err instanceof Error ? `تعذر الطباعة التلقائية: ${err.message}` : 'تعذر الطباعة التلقائية.'
            );
          } finally {
            setPrintingThermal(false);
          }
        })();
      }
    } catch (err) {
      setCreateError(toFriendlyError(err, 'تعذر حفظ بطاقة الصيانة — يرجى التحقق من البيانات والمحاولة مرة أخرى.'));
    } finally {
      setSaving(false);
    }
  };

  const openDetail = (rep: RepairCard) => {
    setSelectedRepair(rep);
    setDetailError(null);
    setDetailDiagnosis(rep.technicalDiagnosis || '');
    setDetailLabor(rep.laborCost ?? 0);
    setDetailPartId('');
    setDetailCreditPartialPaid(0);
  };

  const handleMarkRepairReady = async (
    rep: RepairCard,
    extraPatch?: { technicalDiagnosis?: string; laborCost?: number }
  ): Promise<boolean> => {
    const nextLabor = extraPatch?.laborCost !== undefined ? extraPatch.laborCost : rep.laborCost ?? 0;
    const nextPartsCost = rep.partsCost ?? 0;
    const nextTotal =
      nextPartsCost + nextLabor > 0 ? Number((nextPartsCost + nextLabor).toFixed(2)) : rep.totalCost;
    const nextRemaining = Number(Math.max(0, nextTotal - rep.advancePaid).toFixed(2));

    setDetailSaving(true);
    setDetailError(null);
    try {
      await onUpdateRepair(rep, {
        status: 'ready',
        ...(extraPatch || {}),
      });

      if (
        settings.whatsappAutoSendRepairReady !== false &&
        canRunInvoicesVouchersAutoSendOnThisDevice()
      ) {
        onWhatsAppRepair(
          {
            ...rep,
            status: 'ready',
            technicalDiagnosis: extraPatch?.technicalDiagnosis ?? rep.technicalDiagnosis,
            laborCost: nextLabor,
            totalCost: nextTotal,
            remainingAmount: nextRemaining,
          },
          true
        );
      }
      return true;
    } catch (err) {
      const msg = toFriendlyError(err, 'تعذر تحديث حالة البطاقة إلى جاهز.');
      setDetailError(msg);
      setBixolonNoticeTone('warning');
      setBixolonNotice(msg);
      return false;
    } finally {
      setDetailSaving(false);
    }
  };

  const openUnrepairableModal = (rep: RepairCard, initialReason?: string) => {
    setUnrepairableTarget(rep);
    setUnrepairableError(null);
    setUnrepairableReason((initialReason ?? rep.technicalDiagnosis ?? '').trim());
    setUnrepairableSendWhatsApp(true);
  };

  const handleConfirmUnrepairable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unrepairableTarget) return;
    const cleanReason = unrepairableReason.trim();
    if (!cleanReason) return;
    setSavingUnrepairable(true);
    setUnrepairableError(null);
    try {
      const target = unrepairableTarget;
      await onUpdateRepair(target, {
        status: 'unrepairable',
        technicalDiagnosis: cleanReason,
        notes: target.notes
          ? `${target.notes} | سبب عدم الإصلاح: ${cleanReason}`
          : `سبب عدم الإصلاح: ${cleanReason}`,
      });
      setUnrepairableTarget(null);
      setUnrepairableReason('');
      setBixolonNoticeTone('success');
      setBixolonNotice(
        `تم تحديث البطاقة ${target.ticketNo} إلى «غير جاهز / لا يصلح» — السبب: ${cleanReason}`
      );
      if (unrepairableSendWhatsApp) {
        onWhatsAppRepair(
          {
            ...target,
            status: 'unrepairable',
            technicalDiagnosis: cleanReason,
          },
          false
        );
      }
    } catch (err) {
      setUnrepairableError(toFriendlyError(err, 'تعذر حفظ حالة عدم الإصلاح — يرجى المحاولة مرة أخرى.'));
    } finally {
      setSavingUnrepairable(false);
    }
  };

  const activeLiveRepair = useMemo(
    () => (selectedRepair ? repairs.find((r) => r.id === selectedRepair.id) || selectedRepair : null),
    [selectedRepair, repairs]
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="amh-card border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            ورشة صيانة الهواتف والإلكترونيات
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            بطاقات صيانة الأجهزة والقطع ومرتجعات الضمان · ربط قطع الغيار · مرتبط بحساب الصندوق الافتراضي (الصندوق)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              await downloadTableReportPdf(
                {
                  title: 'تقرير بطاقات الصيانة والأجهزة',
                  subtitle: `عدد البطاقات: ${filtered.length}`,
                  filename: `بطاقات-الصيانة-${todayISO()}.pdf`,
                  orientation: 'landscape',
                  columns: [
                    { label: 'رقم البطاقة', width: 1.1, align: 'center', mono: true },
                    { label: 'التاريخ', width: 1.0, align: 'center', mono: true },
                    { label: 'العميل', width: 1.8, align: 'right', tone: 'bold' },
                    { label: 'الجهاز', width: 1.6, align: 'right' },
                    { label: 'العطل', width: 1.8, align: 'right' },
                    { label: 'الحالة', width: 1.0, align: 'center' },
                    { label: 'الإجمالي', width: 1.1, align: 'left', mono: true, tone: 'bold' },
                  ],
                  rows: filtered.map((r) => [
                    r.ticketNo,
                    r.expectedDeliveryDate ||
                      (typeof r.deliveredAt === 'string' && r.deliveredAt ? r.deliveredAt.slice(0, 10) : '') ||
                      (typeof r.createdAt === 'string' && r.createdAt ? r.createdAt.slice(0, 10) : '—'),
                    r.customerName,
                    r.deviceModel || '—',
                    r.reportedFault || '—',
                    REPAIR_STATUS_LABELS[r.status],
                    formatMoney(r.totalCost || 0, r.currency || settings.baseCurrency),
                  ]),
                },
                settings
              );
            }}
            className="px-3 py-1.5 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileDown className="w-3.5 h-3.5" />
            <span>تحميل PDF</span>
          </button>
          <div
            className={`amh-card-sub inline-flex flex-wrap items-center gap-1.5 px-3 py-1.5 border rounded-xl text-xs ${
              silentBridgeReady
                ? 'border-emerald-500/35 text-emerald-700'
                : 'border-amber-500/35 text-amber-700'
            }`}
          >
            <Scissors
              className={`w-3.5 h-3.5 ${
                silentBridgeReady ? 'text-emerald-500' : 'text-amber-500'
              }`}
            />
            <span className="font-bold">
              {silentBridgeReady
                ? bixolonStatus.deviceName
                : 'BIXOLON SRP-350V (فعّل الطباعة بدون نافذة)'}
            </span>
            {!silentBridgeReady ? (
              <button
                type="button"
                onClick={handleTriggerSilentBridgeDownload}
                className="px-2.5 py-0.5 text-[11px] font-bold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 whitespace-nowrap"
                title="تحميل وتشغيل AMH-Direct-Print.bat مرة واحدة لإلغاء نافذة الطابعة نهائياً"
              >
                تفعيل الطباعة بدون نافذة
              </button>
            ) : (
              <button
                type="button"
                disabled={printingThermal}
                onClick={() => void handleSilentTestPrint()}
                className="px-2.5 py-0.5 text-[11px] font-bold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 whitespace-nowrap disabled:opacity-50"
                title="طباعة ورقة اختبار صامتة مع قص تلقائي للتأكد من عمل BIXOLON بدون نافذة"
              >
                اختبار طباعة صامتة
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                void probeLocalRawBridgeNow(700).then((ok) => {
                  if (ok) {
                    setBixolonNoticeTone('success');
                    setBixolonNotice('تم الاتصال بطابعة BIXOLON الصامتة بنجاح — الطباعة الآن مباشرة بدون نافذة ✓');
                  } else {
                    void handlePairBixolon('webusb');
                  }
                });
              }}
              className="amh-header-btn px-2 py-0.5 text-[11px] font-bold rounded-md whitespace-nowrap"
              title="فحص جسر الطباعة الصامتة أو ربط USB مباشر"
            >
              {silentBridgeReady ? 'فحص / USB' : 'فحص الاتصال'}
            </button>
          </div>

          {onOpenMaintenanceCosts && (
            <button
              type="button"
              onClick={onOpenMaintenanceCosts}
              className="amh-header-btn px-3 py-2 text-xs font-semibold rounded-xl flex items-center gap-1.5 whitespace-nowrap border-rose-500/30"
              title="فتح تكاليف الصيانة والمصروفات اليومية والرواتب التلقائية"
            >
              <CreditCard className="w-4 h-4 text-rose-400" />
              <span>تكاليف الصيانة والمصروفات</span>
            </button>
          )}

          {onCreateParty && (
            <button
              type="button"
              data-amh-write="true"
              onClick={() => openNewPartyModal('')}
              className="amh-header-btn px-3 py-2 text-xs font-semibold rounded-xl flex items-center gap-1.5 whitespace-nowrap"
            >
              <UserPlus className="w-4 h-4 text-emerald-400" />
              <span>إضافة حساب جديد</span>
            </button>
          )}

          <button
            type="button"
            data-amh-write="true"
            onClick={() => {
              setTechnicianName(settings.technicians[0] || '');
              setCustomerPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
              setCreateOpen(true);
            }}
            className="btn-gold px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5 whitespace-nowrap shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>فتح بطاقة صيانة جديدة</span>
          </button>
        </div>
      </div>

      {bixolonNotice && !printRepair && (
        <div
          className={`px-4 py-2.5 border rounded-xl text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
            bixolonNoticeTone === 'warning'
              ? 'bg-amber-50 border-amber-300 text-amber-950'
              : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {bixolonNoticeTone === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            )}
            <span>{bixolonNotice}</span>
          </div>
          <div className="flex items-center gap-2">
            {bixolonNoticeTone === 'warning' && !silentBridgeReady && (
              <button
                type="button"
                onClick={handleTriggerSilentBridgeDownload}
                className="px-2.5 py-1 text-[11px] font-extrabold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 whitespace-nowrap"
              >
                تفعيل الطباعة بدون نافذة (ويندوز)
              </button>
            )}
            <button
              type="button"
              onClick={() => setBixolonNotice(null)}
              className="text-slate-600 hover:text-slate-950"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="amh-seg-track amh-seg-scroll">
          {(
            [
              { id: 'cards', label: 'الكل', count: repairs.length, tone: 'text-slate-600' },
              {
                id: 'in_workshop',
                label: 'في الورشة',
                count: inWorkshopRepairs.length,
                tone: 'text-sky-700',
              },
              { id: 'ready', label: 'الجاهز', count: readyRepairs.length, tone: 'text-emerald-700' },
              {
                id: 'unrepairable',
                label: 'لا يصلح',
                count: unrepairableRepairs.length,
                tone: 'text-rose-700',
              },
              {
                id: 'delivered',
                label: 'تم التسليم',
                count: deliveredRepairs.length,
                tone: 'text-slate-700',
              },
              {
                id: 'delayed',
                label: 'المتأخرة',
                count: delayedRepairs.length,
                tone: 'text-amber-700',
              },
              { id: 'technicians', label: 'إنتاجية الفنيين', count: null, tone: '' },
            ] as const
          ).map((item) => {
            const active = subTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSubTab(item.id)}
                className={`amh-seg-btn-base transition-all ${
                  active ? 'amh-seg-btn-active' : 'amh-seg-btn'
                }`}
              >
                <span>{item.label}</span>
                {item.count !== null && (
                  <span
                    className={`font-mono-num tabular-nums text-[11px] font-bold ${
                      active ? 'opacity-95' : item.tone || 'opacity-75'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {subTab !== 'technicians' && (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={partyTypeFilter}
              onChange={(e) => setPartyTypeFilter(e.target.value as 'all' | 'customer' | 'supplier')}
              className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg font-medium"
            >
              <option value="all">عملاء وموردين</option>
              <option value="customer">العملاء فقط</option>
              <option value="supplier">الموردون فقط</option>
            </select>
            {subTab === 'cards' && (
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | RepairStatus)}
                className="px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg"
              >
                <option value="all">جميع الحالات</option>
                {Object.entries(REPAIR_STATUS_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            )}
            <div className="relative w-64">
              <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="بحث برقم البطاقة، IMEI، العميل أو المورد..."
                className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
              />
            </div>
          </div>
        )}
      </div>

      {/* Technician Productivity Table */}
      {subTab === 'technicians' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200">
            <h2 className="font-display text-sm font-bold text-slate-900">
              تقرير أداء وإنتاجية فنيي الورشة
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 text-right font-medium">الفني المسؤول</th>
                  <th className="py-3 px-3 text-center font-medium">إجمالي البطاقات</th>
                  <th className="py-3 px-3 text-center font-medium">قيد العمل</th>
                  <th className="py-3 px-3 text-center font-medium">تم التسليم</th>
                  <th className="py-3 px-3 text-left font-medium">أجور الصيانة</th>
                  <th className="py-3 px-4 text-left font-medium">إجمالي قيمة البطاقات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {technicianStats.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      لا توجد بيانات صيانة مسجلة للفنيين بعد.
                    </td>
                  </tr>
                ) : (
                  technicianStats.map((t) => (
                    <tr key={t.name} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-semibold text-slate-900">{t.name}</td>
                      <td className="py-3 px-3 text-center font-mono-num">{t.total}</td>
                      <td className="py-3 px-3 text-center font-mono-num text-amber-700">{t.active}</td>
                      <td className="py-3 px-3 text-center font-mono-num text-emerald-700">{t.delivered}</td>
                      <td className="py-3 px-3 text-left font-mono-num" dir="ltr">
                        {formatMoney(t.labor, settings.baseCurrency)}
                      </td>
                      <td className="py-3 px-4 text-left font-mono-num font-semibold text-slate-900" dir="ltr">
                        {formatMoney(t.revenue, settings.baseCurrency)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Repairs Table */
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filtered.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              {subTab === 'delayed'
                ? 'ممتاز! لا توجد أجهزة متأخرة عن موعد التسليم.'
                : 'لا توجد بطاقات صيانة مطابقة للبحث.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-3 px-4 text-right font-medium">البطاقة · النوع</th>
                    <th className="py-3 px-3 text-right font-medium">العميل / المورد والهاتف</th>
                    <th className="py-3 px-3 text-right font-medium">الجهاز والعطل</th>
                    <th className="py-3 px-3 text-right font-medium">الفني · الموعد</th>
                    <th className="py-3 px-3 text-right font-medium">الحالة</th>
                    <th className="py-3 px-3 text-left font-medium">التكلفة / المتبقي</th>
                    <th className="py-3 px-4 text-center font-medium">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filtered.slice(0, visibleRepairsCount).map((rep) => {
                    const isDelayed =
                      rep.status !== 'delivered' &&
                      rep.status !== 'unrepairable' &&
                      rep.expectedDeliveryDate &&
                      rep.expectedDeliveryDate < today;
                    const repParty = getRepairPartyInfo(rep);

                    return (
                      <tr key={rep.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-mono-num font-semibold text-sky-700 flex flex-wrap items-center gap-1.5">
                            <span>{rep.ticketNo}</span>
                            {getPhoneOperationLabel(rep) && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold whitespace-nowrap">
                                {getPhoneOperationLabel(rep)}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {REPAIR_CARD_TYPE_LABELS[rep.cardType]}
                          </div>
                          <div className="text-[10px] font-semibold text-indigo-700 mt-0.5">
                            المسجِّل: {rep.recordedBy || 'المدير'}
                          </div>
                          <OperationTimeBadge
                            createdAt={rep.createdAt}
                            updatedAt={rep.updatedAt}
                            stacked
                            className="mt-1"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-slate-900">{rep.customerName}</span>
                            {repParty.badgeLabel && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                                  repParty.isSupplier
                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                    : 'bg-sky-50 text-sky-800 border-sky-200'
                                }`}
                              >
                                {repParty.badgeLabel}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                            {rep.customerPhone || '—'}
                          </div>
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-medium text-slate-900">
                            {rep.deviceModel}{' '}
                            {rep.imei && (
                              <span className="font-mono-num text-[11px] text-slate-400">
                                ({rep.imei})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {rep.reportedFault}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="text-slate-800">{rep.technicianName || '—'}</div>
                          <div
                            className={`text-[11px] font-mono-num flex items-center gap-1 ${
                              isDelayed ? 'text-red-700 font-semibold' : 'text-slate-500'
                            }`}
                          >
                            {isDelayed && <Clock className="w-3 h-3" />}
                            <span>{rep.expectedDeliveryDate || '—'}</span>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div
                            className={`font-medium ${
                              rep.status === 'delivered' || rep.status === 'ready'
                                ? 'text-emerald-700'
                                : rep.status === 'unrepairable'
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {REPAIR_STATUS_LABELS[rep.status]}
                          </div>
                          {rep.status === 'delivered' && rep.remainingAmount > 0 && (
                            <div className="text-[10px] font-semibold text-amber-700">
                              آجل على حساب {repParty.isSupplier ? 'المورد' : 'العميل'}
                            </div>
                          )}
                          {rep.status === 'unrepairable' && rep.technicalDiagnosis && (
                            <div
                              className="text-[10px] text-red-700 max-w-[160px] truncate"
                              title={rep.technicalDiagnosis}
                            >
                              السبب: {rep.technicalDiagnosis}
                            </div>
                          )}
                          {rep.smsNotified && (
                            <div className="text-[11px] text-emerald-700">تم إشعار الطرف واتساب</div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-left font-mono-num" dir="ltr">
                          {(() => {
                            const repCur = rep.currency || settings.baseCurrency;
                            const isFx = repCur !== settings.baseCurrency;
                            const repFx = isFx
                              ? resolveRepairRate(repCur, rep.exchangeRate)
                              : 1;
                            return (
                              <>
                                <div className="font-semibold text-slate-900 flex items-center justify-end gap-1.5">
                                  {isFx && (
                                    <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                      {repCur}
                                    </span>
                                  )}
                                  <span>{formatMoney(rep.totalCost, repCur)}</span>
                                </div>
                                <div className="text-[11px] text-amber-700">
                                  {rep.status === 'delivered' && rep.remainingAmount > 0
                                    ? `آجل في الحساب: ${formatMoney(rep.remainingAmount, repCur)}`
                                    : `متبقي: ${formatMoney(rep.remainingAmount, repCur)}`}
                                </div>
                                {isFx && rep.totalCost > 0 && (
                                  <div className="text-[10px] text-slate-400">
                                    ≈ {formatMoney(convertToBase(rep.totalCost, repFx), settings.baseCurrency)}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-center gap-1.5">
                            {rep.status !== 'ready' &&
                              rep.status !== 'delivered' &&
                              rep.status !== 'unrepairable' && (
                                <button
                                  type="button"
                                  data-amh-write="true"
                                  disabled={detailSaving}
                                  onClick={() => void handleMarkRepairReady(rep)}
                                  title="تحديد الجهاز كجاهز وإرسال رسالة واتساب"
                                  className="px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-md hover:bg-emerald-100 whitespace-nowrap disabled:opacity-50"
                                >
                                  جاهز + واتساب
                                </button>
                              )}
                            {rep.status !== 'delivered' && rep.status !== 'unrepairable' && (
                              <button
                                type="button"
                                data-amh-write="true"
                                disabled={detailSaving}
                                onClick={async () => {
                                  setDetailSaving(true);
                                  try {
                                    await onUpdateRepair(rep, {
                                      status: 'delivered',
                                      deliveredAt: todayISO(),
                                      deliveryPaymentMode: rep.remainingAmount > 0 ? 'credit' : 'cash',
                                      deliveryPaidAmount: 0,
                                    });
                                    onWhatsAppRepair(
                                      { ...rep, status: 'delivered', deliveredAt: todayISO() },
                                      true
                                    );
                                  } catch (err) {
                                    setBixolonNoticeTone('warning');
                                    setBixolonNotice(
                                      toFriendlyError(err, 'تعذر تحديث حالة التسليم — يرجى المحاولة مرة أخرى.')
                                    );
                                  } finally {
                                    setDetailSaving(false);
                                  }
                                }}
                                title="تحديد أنه تم التسليم وترحيل المتبقي على الحساب (آجل كامل إذا كان هناك متبقي)"
                                className="px-2.5 py-1 text-xs font-bold text-emerald-900 bg-emerald-100 border border-emerald-300 rounded-md hover:bg-emerald-200 inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                              >
                                <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                                <span>
                                  {repParty.isSupplier ? 'تم التسليم للمورد' : 'تم تسليم الجهاز للزبون'}
                                </span>
                              </button>
                            )}
                            {rep.status !== 'delivered' && rep.status !== 'unrepairable' && (
                              <button
                                type="button"
                                data-amh-write="true"
                                onClick={() => openUnrepairableModal(rep)}
                                title="تحديد الجهاز كغير جاهز / لا يصلح مع كتابة السبب وإرسال رسالة للعميل"
                                className="px-2.5 py-1 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 inline-flex items-center gap-1 whitespace-nowrap"
                              >
                                <AlertTriangle className="w-3 h-3 text-red-700" />
                                <span>غير جاهز / لا يصلح</span>
                              </button>
                            )}
                            <button
                              type="button"
                              data-amh-write="true"
                              onClick={() => openFullEditRepairModal(rep)}
                              title="تعديل كافة معلومات بطاقة الصيانة (العميل، الجهاز، العطل، القطع، التكاليف، الحالة)"
                              className="px-2.5 py-1 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-300 rounded-md hover:bg-amber-100 inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <Pencil className="w-3 h-3" />
                              <span>تعديل</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openDetail(rep)}
                              className="px-2.5 py-1 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 whitespace-nowrap"
                            >
                              إدارة البطاقة
                            </button>
                            <button
                              type="button"
                              onClick={() => onWhatsAppRepair(rep, false)}
                              title="إرسال رسالة واتساب للعميل"
                              className="p-1.5 text-emerald-700 border border-emerald-200 rounded-md hover:bg-emerald-50"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDirectBarcodeStickerPrint(rep)}
                              title="طباعة لاصق باركود حراري مباشرة والقص التلقائي بدون نافذة الطابعة"
                              className="px-2 py-1 text-xs font-semibold text-sky-900 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-md inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <Barcode className="w-3.5 h-3.5 text-sky-700" />
                              <span>لاصق باركود</span>
                            </button>
                            <button
                              type="button"
                              disabled={printingThermal}
                              onClick={() => void handleExecuteBixolonPrint(rep)}
                              title="طباعة حرارية مباشرة والقص التلقائي فوراً (اللاصق أولاً ثم الفاتورة)"
                              className="px-2 py-1 text-xs font-semibold text-slate-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-md inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                            >
                              <Printer className="w-3.5 h-3.5 text-amber-800" />
                              <Scissors className="w-3 h-3 text-amber-700" />
                              <span>طباعة مباشرة</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPrintRepair(rep)}
                              title="معاينة بطاقة الصيانة وإعدادات طابعة BIXOLON"
                              className="p-1.5 text-slate-600 hover:text-slate-900 bg-white hover:bg-slate-100 border border-slate-300 rounded-md"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            {onDeleteRepair && (
                              <button
                                type="button"
                                onClick={() => setDeleteConfirmRepair(rep)}
                                title="حذف بطاقة الصيانة (مع تحذير وتأكيد)"
                                className="p-1.5 text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {filtered.length > visibleRepairsCount && (
                <div className="px-4 py-3 border-t border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-600 font-mono-num">
                    معروض {Math.min(visibleRepairsCount, filtered.length)} من أصل {filtered.length} بطاقة صيانة
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setVisibleRepairsCount((prev) => prev + 80)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-[#F4D87B] font-semibold hover:bg-slate-800 transition-colors"
                    >
                      عرض +80 بطاقة إضافية
                    </button>
                    <button
                      type="button"
                      onClick={() => setVisibleRepairsCount(filtered.length)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 transition-colors"
                    >
                      عرض الكل ({filtered.length})
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Create Repair Service Invoice Modal (Refined Precision Tabbed Layout) */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
          onClick={() => setCreateOpen(false)}
        >
          <form
            onSubmit={handleCreateSubmit}
            data-enter-scope="true"
            onClick={(e) => e.stopPropagation()}
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl my-auto"
          >
            {/* Header */}
            <div className="px-5 py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
                  <Wrench className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="font-display text-base font-extrabold text-slate-950 truncate">
                    بطاقة صيانة جديدة
                  </h3>
                  <div className="text-[11px] text-slate-500 flex items-center gap-1.5 truncate">
                    <span>عميل أو مورد</span>
                    <span aria-hidden="true">·</span>
                    <span>الخلل</span>
                    <span aria-hidden="true">·</span>
                    <span>السعر</span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <div className="hidden sm:flex items-center gap-2 text-xs pl-2 border-l border-slate-200">
                  <span className="text-slate-500">الإجمالي</span>
                  <span className="font-mono-num tabular-nums text-sm font-extrabold text-slate-950" dir="ltr">
                    {formatMoney(createGrandTotal, createCurrency)}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  aria-label="إغلاق"
                  className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-800 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Precision 3-Tab Strip */}
            <div className="px-5 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between gap-2 overflow-x-auto">
              <div className="flex items-center gap-1 pt-2">
                {(
                  [
                    {
                      id: 'quick',
                      label: '1. البيانات الأساسية والتسعير',
                      badge: null,
                    },
                    {
                      id: 'device_parts',
                      label: '2. الجهاز وقطع الغيار',
                      badge:
                        selectedParts.length > 0 || deviceModel.trim() || deviceBrand.trim()
                          ? selectedParts.length > 0
                            ? `${selectedParts.length} قطعة`
                            : deviceModel.trim() || deviceBrand.trim()
                          : null,
                    },
                    {
                      id: 'details',
                      label: '3. الضمان والتشخيص الإضافي',
                      badge:
                        cardType !== 'device' || imei.trim() || passcode.trim() || technicalDiagnosis.trim()
                          ? 'معدّل'
                          : null,
                    },
                  ] as const
                ).map((t) => {
                  const active = createModalTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      tabIndex={-1}
                      data-enter-skip="true"
                      onClick={() => setCreateModalTab(t.id)}
                      className={`px-3.5 py-2 text-xs rounded-t-lg border-x border-t transition-colors whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 -mb-px ${
                        active
                          ? 'bg-white text-slate-950 font-bold border-slate-200 border-b-white'
                          : 'bg-transparent text-slate-600 font-medium border-transparent hover:text-slate-900'
                      }`}
                    >
                      <span>{t.label}</span>
                      {t.badge && (
                        <span className="font-mono-num tabular-nums text-[10px] font-bold text-emerald-700">
                          · {t.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <span className="hidden md:inline-block text-[11px] text-slate-400 whitespace-nowrap py-2">
                Ctrl + Enter للحفظ السريع
              </span>
            </div>

            {/* Body */}
            <div className="text-xs max-h-[72dvh] overflow-y-auto bg-white">
              {createError && (
                <div className="mx-4 mt-3 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between gap-2">
                  <span>{createError}</span>
                  <button
                    type="button"
                    onClick={() => setCreateError(null)}
                    className="text-rose-700 hover:text-rose-950 font-bold"
                  >
                    ✕
                  </button>
                </div>
              )}
              {createModalTab === 'quick' && (
                <div className="divide-y divide-slate-200/80">
                  {/* Section A: Service Category Strip */}
                  <div className="p-4 sm:px-5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-500">تصنيف الخدمة</span>
                    </div>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                      {REPAIR_SERVICE_TABS.map((tab) => {
                        const Icon = tab.icon;
                        const isActive = activeServiceTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => handleSelectServiceTab(tab.id)}
                            className={`px-2.5 py-2 rounded-lg border text-xs font-bold flex items-center justify-center gap-1.5 transition-all whitespace-nowrap ${
                              isActive
                                ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-emerald-400' : tab.color}`} />
                            <span className="truncate">{tab.label}</span>
                            {tab.defaultPrice ? (
                              <span
                                className={`font-mono-num tabular-nums text-[10px] ${
                                  isActive ? 'text-emerald-300' : 'text-emerald-700'
                                }`}
                              >
                                {tab.defaultPrice}
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Section B: Customer or Supplier Row (FIRST FOCUS: الاسم -> الحساب المسجل -> الخلل) */}
                  <div className="p-4 sm:px-5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-slate-500">
                          الطرف (عميل أو مورد)
                        </span>
                        {selectedCreateParty && (
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                              selectedCreateParty.partyType === 'supplier'
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : selectedCreateParty.partyType === 'both'
                                ? 'bg-sky-50 text-sky-800 border-sky-200'
                                : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            }`}
                          >
                            {selectedCreateParty.partyType === 'supplier'
                              ? 'مورد'
                              : selectedCreateParty.partyType === 'both'
                              ? 'عميل ومورد'
                              : 'عميل'}
                          </span>
                        )}
                      </div>
                      <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                        {(
                          [
                            { id: 'all', label: 'الكل' },
                            { id: 'customer', label: 'عملاء' },
                            { id: 'supplier', label: 'موردين' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => setCreatePartyFilter(opt.id)}
                            className={`px-2.5 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                              createPartyFilter === opt.id
                                ? 'bg-white text-slate-950 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-5">
                        <div className="flex items-center justify-between mb-1.5">
                          <label className="font-bold text-slate-800">العميل / المورد المباشر</label>
                          {onCreateParty && (
                            <button
                              type="button"
                              tabIndex={-1}
                              data-enter-skip="true"
                              onClick={() => openNewPartyModal('')}
                              className="text-[11px] font-bold text-emerald-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <UserPlus className="w-3 h-3" />
                              <span>
                                {createPartyFilter === 'supplier' ? 'مورد جديد' : 'حساب جديد'}
                              </span>
                            </button>
                          )}
                        </div>
                        <input
                          ref={directCustomerInputRef}
                          type="text"
                          value={customerName}
                          onChange={(e) => {
                            setCustomerName(e.target.value);
                            if (customerId) setCustomerId('');
                          }}
                          onKeyDown={(e) => {
                            if (
                              e.key !== 'Enter' ||
                              e.ctrlKey ||
                              e.metaKey ||
                              e.altKey ||
                              e.shiftKey ||
                              e.nativeEvent.isComposing
                            ) {
                              return;
                            }
                            e.preventDefault();
                            if (!customerName.trim()) {
                              registeredCustomerSelectRef.current?.openAndFocus();
                            } else {
                              focusAndSelectField(faultInputRef.current);
                            }
                          }}
                          placeholder="اكتب الاسم أو Enter لاختيار عميل أو مورد..."
                          className="w-full px-3 py-2.5 text-xs font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block font-bold text-slate-800 mb-1.5">
                          {createPartyFilter === 'supplier'
                            ? 'المورد (مسجل)'
                            : createPartyFilter === 'customer'
                            ? 'العميل (مسجل)'
                            : 'العميل / المورد (مسجل)'}
                        </label>
                        <SearchableSelect
                          ref={registeredCustomerSelectRef}
                          options={createPartyOptions}
                          value={customerId}
                          onChange={(nextId) => {
                            setCustomerId(nextId);
                            const c = parties.find((p) => p.id === nextId);
                            if (c) {
                              setCustomerName(c.name);
                              setCustomerPhone(
                                c.phone || getDefaultPhonePrefix(settings.whatsappCountryCode)
                              );
                            } else if (!nextId && customerId) {
                              setCustomerName('');
                            }
                          }}
                          onSelectAdvance={() => focusAndSelectField(faultInputRef.current)}
                          onCreateNew={
                            onCreateParty
                              ? (typed) =>
                                  openNewPartyModal(
                                    typed,
                                    createPartyFilter === 'supplier' ? 'supplier' : 'customer'
                                  )
                              : undefined
                          }
                          createNewLabel={(q) =>
                            createPartyFilter === 'supplier'
                              ? q
                                ? `إضافة «${q}» كمورد`
                                : 'إضافة مورد جديد'
                              : q
                              ? `إضافة «${q}» كحساب جديد`
                              : 'إضافة حساب جديد'
                          }
                          emptyOptionLabel="عميل / مورد مباشر"
                          searchPlaceholder="ابحث باسم العميل أو المورد أو رقمه..."
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block font-bold text-slate-700 mb-1.5">رقم الهاتف</label>
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            dir="ltr"
                            value={customerPhone}
                            onChange={(e) => setCustomerPhone(e.target.value)}
                            placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77...`}
                            className="flex-1 min-w-0 px-2.5 py-2.5 font-mono-num tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                          <ContactPickerButton
                            compact
                            countryCode={settings.whatsappCountryCode}
                            parties={parties}
                            label="جهات الاتصال"
                            onSelect={(picked) => {
                              const first = picked[0];
                              if (first) {
                                if (first.phone) setCustomerPhone(first.phone);
                                if (first.name && !customerName.trim()) setCustomerName(first.name);
                              }
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Section C: Hospital-Invoice-Style Clickable Service Tiles Grid */}
                  {(() => {
                    const activeTabObj =
                      REPAIR_SERVICE_TABS.find((t) => t.id === activeServiceTab) ||
                      REPAIR_SERVICE_TABS[0];
                    const visibleTiles =
                      tileCategoryFilter === 'all'
                        ? PRESET_REPAIR_SERVICE_TILES
                        : PRESET_REPAIR_SERVICE_TILES.filter((t) => t.category === tileCategoryFilter);
                    const stockQuickItems = spareParts.slice(0, 16);
                    return (
                      <div className="p-4 sm:px-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <label className="font-bold text-slate-800">
                              مربعات الخدمات والقطع (اضغط للإضافة الفورية)
                            </label>
                            {selectedParts.length > 0 && (
                              <span className="px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-mono-num text-[11px] font-extrabold">
                                {selectedParts.reduce((s, p) => s + p.qty, 0)} بند
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() => setTileSourceMode('services')}
                                className={`px-2 py-0.5 rounded font-bold whitespace-nowrap ${
                                  tileSourceMode === 'services'
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600'
                                }`}
                              >
                                خدمات جاهزة
                              </button>
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() => setTileSourceMode('stock')}
                                className={`px-2 py-0.5 rounded font-bold whitespace-nowrap ${
                                  tileSourceMode === 'stock'
                                    ? 'bg-white text-slate-900 shadow-xs'
                                    : 'text-slate-600'
                                }`}
                              >
                                قطع الغيار ({stockQuickItems.length})
                              </button>
                            </div>
                            {selectedParts.length > 0 && (
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() => {
                                  setSelectedParts([]);
                                  if (createPaymentMode === 'cash') setAdvancePaid(laborCost);
                                }}
                                className="text-[11px] font-semibold text-rose-600 hover:underline whitespace-nowrap"
                              >
                                مسح البنود
                              </button>
                            )}
                          </div>
                        </div>

                        {tileSourceMode === 'services' && (
                          <>
                            <div className="flex flex-wrap gap-1">
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() => setTileCategoryFilter('all')}
                                className={`px-2 py-0.5 text-[10.5px] font-bold rounded border whitespace-nowrap ${
                                  tileCategoryFilter === 'all'
                                    ? 'bg-slate-900 text-white border-slate-900'
                                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                الكل ({PRESET_REPAIR_SERVICE_TILES.length})
                              </button>
                              {REPAIR_SERVICE_TABS.map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  tabIndex={-1}
                                  data-enter-skip="true"
                                  onClick={() => setTileCategoryFilter(t.id)}
                                  className={`px-2 py-0.5 text-[10.5px] font-bold rounded border whitespace-nowrap ${
                                    tileCategoryFilter === t.id
                                      ? 'bg-slate-900 text-white border-slate-900'
                                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                                  }`}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>

                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-60 overflow-y-auto pl-0.5">
                              {visibleTiles.map((tile) => {
                                const existing = selectedParts.find(
                                  (p) => !p.productId && p.name === tile.title
                                );
                                const qty = existing?.qty || 0;
                                const displayPrice = getTilePriceInCurrency(
                                  tile.basePrice,
                                  createCurrency,
                                  createExchangeRate
                                );
                                return (
                                  <div
                                    key={tile.id}
                                    role="button"
                                    tabIndex={-1}
                                    data-enter-skip="true"
                                    onClick={() =>
                                      handleAddOrIncrementServiceTile(tile.title, tile.basePrice)
                                    }
                                    className={`relative p-2.5 rounded-xl border text-right transition-all cursor-pointer select-none flex flex-col justify-between gap-1.5 ${
                                      qty > 0
                                        ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-400/50 shadow-xs'
                                        : 'bg-white border-slate-200 hover:border-slate-400 hover:bg-slate-50 active:scale-[0.98]'
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-1.5">
                                      <div className="flex items-center gap-1.5 min-w-0">
                                        <span
                                          className={`w-2 h-2 rounded-full shrink-0 ${SERVICE_CATEGORY_DOT[tile.category]}`}
                                        />
                                        <span className="text-[11.5px] font-bold text-slate-900 leading-snug line-clamp-2">
                                          {tile.title}
                                        </span>
                                      </div>
                                      {qty > 0 && (
                                        <span className="px-1.5 py-px rounded-md bg-emerald-600 text-white font-mono-num text-[10px] font-extrabold shrink-0">
                                          ×{qty}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100">
                                      <span
                                        className={`font-mono-num tabular-nums text-[11px] font-extrabold ${
                                          qty > 0 ? 'text-emerald-800' : 'text-slate-700'
                                        }`}
                                        dir="ltr"
                                      >
                                        {formatMoney(displayPrice, createCurrency)}
                                      </span>
                                      {qty > 0 ? (
                                        <button
                                          type="button"
                                          tabIndex={-1}
                                          data-enter-skip="true"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleDecrementServiceTile(tile.title);
                                          }}
                                          className="w-5 h-5 rounded bg-white border border-emerald-300 text-emerald-800 hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 text-xs font-extrabold flex items-center justify-center leading-none"
                                          title="إنقاص الكمية"
                                        >
                                          −
                                        </button>
                                      ) : (
                                        <span className="text-[10px] font-bold text-slate-400">
                                          + إضافة
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </>
                        )}

                        {tileSourceMode === 'stock' && (
                          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 max-h-60 overflow-y-auto pl-0.5">
                            {stockQuickItems.length === 0 ? (
                              <div className="col-span-full py-4 text-center text-xs text-slate-500 border border-dashed border-slate-300 rounded-xl">
                                لا توجد قطع غيار مسجلة في المخزون حالياً — استخدم تبويب خدمات جاهزة أو الإضافة اليدوية.
                              </div>
                            ) : (
                              stockQuickItems.map((sp) => {
                                const existing = selectedParts.find((p) => p.productId === sp.id);
                                const qty = existing?.qty || 0;
                                const displayPrice = getTilePriceInCurrency(
                                  sp.retailPrice,
                                  createCurrency,
                                  createExchangeRate
                                );
                                return (
                                  <div
                                    key={sp.id}
                                    role="button"
                                    tabIndex={-1}
                                    data-enter-skip="true"
                                    onClick={() =>
                                      handleAddOrIncrementServiceTile(
                                        sp.name,
                                        sp.retailPrice,
                                        sp.id,
                                        sp.costPrice
                                      )
                                    }
                                    className={`relative p-2.5 rounded-xl border text-right transition-all cursor-pointer select-none flex flex-col justify-between gap-1.5 ${
                                      qty > 0
                                        ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-400/50 shadow-xs'
                                        : 'bg-white border-slate-200 hover:border-slate-400 hover:bg-slate-50 active:scale-[0.98]'
                                    }`}
                                  >
                                    <div className="flex items-start justify-between gap-1.5">
                                      <span className="text-[11.5px] font-bold text-slate-900 leading-snug line-clamp-2">
                                        {sp.name}
                                      </span>
                                      {qty > 0 && (
                                        <span className="px-1.5 py-px rounded-md bg-emerald-600 text-white font-mono-num text-[10px] font-extrabold shrink-0">
                                          ×{qty}
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center justify-between gap-1 pt-1 border-t border-slate-100">
                                      <span className="font-mono-num tabular-nums text-[11px] font-extrabold text-slate-800" dir="ltr">
                                        {formatMoney(displayPrice, createCurrency)}
                                      </span>
                                      {qty > 0 ? (
                                        <button
                                          type="button"
                                          tabIndex={-1}
                                          data-enter-skip="true"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleDecrementServiceTile(sp.name, sp.id);
                                          }}
                                          className="w-5 h-5 rounded bg-white border border-emerald-300 text-emerald-800 hover:bg-rose-50 hover:text-rose-700 text-xs font-extrabold flex items-center justify-center leading-none"
                                        >
                                          −
                                        </button>
                                      ) : (
                                        <span className="text-[10px] text-slate-500 font-mono-num">
                                          متوفر {sp.stockQty}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>
                        )}

                        {/* Selected Hospital-Invoice Style Itemized Bill */}
                        {selectedParts.length > 0 && (
                          <div className="border border-emerald-200 rounded-xl overflow-hidden bg-white">
                            <div className="px-3 py-1.5 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between text-[11px] font-bold text-emerald-950">
                              <span>بنود فاتورة الصيانة المحددة ({selectedParts.length})</span>
                              <span className="font-mono-num tabular-nums" dir="ltr">
                                {formatMoney(createPartsTotal, createCurrency)}
                              </span>
                            </div>
                            <div className="divide-y divide-slate-100 max-h-48 overflow-y-auto">
                              {selectedParts.map((sp, i) => (
                                <div
                                  key={`${sp.productId || 'srv'}-${i}`}
                                  className="px-2.5 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs"
                                >
                                  <input
                                    type="text"
                                    value={sp.name}
                                    onChange={(e) => {
                                      const nextName = e.target.value;
                                      setSelectedParts((prev) =>
                                        prev.map((item, idx) =>
                                          idx === i ? { ...item, name: nextName } : item
                                        )
                                      );
                                    }}
                                    className="flex-1 min-w-[140px] px-2 py-1 text-xs font-bold text-slate-900 bg-slate-50 border border-slate-200 rounded"
                                  />
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <div className="inline-flex items-center border border-slate-300 rounded bg-white overflow-hidden">
                                      <button
                                        type="button"
                                        tabIndex={-1}
                                        data-enter-skip="true"
                                        onClick={() =>
                                          setSelectedParts((prev) =>
                                            prev
                                              .map((item, idx) =>
                                                idx === i ? { ...item, qty: item.qty - 1 } : item
                                              )
                                              .filter((it) => it.qty > 0)
                                          )
                                        }
                                        className="px-2 py-1 text-xs font-bold hover:bg-slate-100"
                                      >
                                        −
                                      </button>
                                      <input
                                        type="number"
                                        min={1}
                                        step="1"
                                        value={sp.qty}
                                        onChange={(e) => {
                                          const nextQty = Math.max(1, Number(e.target.value) || 1);
                                          setSelectedParts((prev) =>
                                            prev.map((item, idx) =>
                                              idx === i ? { ...item, qty: nextQty } : item
                                            )
                                          );
                                        }}
                                        className="w-10 py-1 text-center font-mono-num font-bold text-xs border-x border-slate-200 focus:outline-none"
                                      />
                                      <button
                                        type="button"
                                        tabIndex={-1}
                                        data-enter-skip="true"
                                        onClick={() =>
                                          setSelectedParts((prev) =>
                                            prev.map((item, idx) =>
                                              idx === i ? { ...item, qty: item.qty + 1 } : item
                                            )
                                          )
                                        }
                                        className="px-2 py-1 text-xs font-bold hover:bg-slate-100"
                                      >
                                        +
                                      </button>
                                    </div>
                                    <input
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={sp.price}
                                      onChange={(e) => {
                                        const nextPrice = Math.max(0, Number(e.target.value) || 0);
                                        setSelectedParts((prev) =>
                                          prev.map((item, idx) =>
                                            idx === i ? { ...item, price: nextPrice } : item
                                          )
                                        );
                                      }}
                                      title="سعر الوحدة"
                                      className="w-20 px-2 py-1 text-xs font-mono-num font-bold bg-white border border-slate-300 rounded text-center"
                                    />
                                    <span
                                      className="w-18 text-left font-mono-num tabular-nums text-[11px] font-extrabold text-slate-900 hidden sm:inline"
                                      dir="ltr"
                                    >
                                      {formatMoney(sp.qty * sp.price, createCurrency)}
                                    </span>
                                    <button
                                      type="button"
                                      tabIndex={-1}
                                      data-enter-skip="true"
                                      onClick={() =>
                                        setSelectedParts((prev) => prev.filter((_, idx) => idx !== i))
                                      }
                                      className="p-1 text-rose-600 hover:bg-rose-50 rounded"
                                      title="حذف البند"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {/* Manual custom service row */}
                        <div className="grid grid-cols-12 gap-2 items-center">
                          <input
                            type="text"
                            value={customServiceName}
                            onChange={(e) => setCustomServiceName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && customServiceName.trim()) {
                                e.preventDefault();
                                handleAddCustomServiceItem();
                              }
                            }}
                            placeholder="إضافة خدمة أو رسوم مخصصة يدوياً..."
                            className="col-span-6 sm:col-span-7 px-3 py-2 text-xs font-semibold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={customServicePrice}
                            onChange={(e) => setCustomServicePrice(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' && customServiceName.trim()) {
                                e.preventDefault();
                                handleAddCustomServiceItem();
                              }
                            }}
                            placeholder={`السعر (${createCurrency})`}
                            className="col-span-3 sm:col-span-3 px-2.5 py-2 text-xs font-mono-num font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                          />
                          <button
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            disabled={!customServiceName.trim() || selectedParts.length >= 20}
                            onClick={handleAddCustomServiceItem}
                            className="col-span-3 sm:col-span-2 px-2 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold disabled:opacity-40 whitespace-nowrap"
                          >
                            + إضافة
                          </button>
                        </div>

                        {/* Manual fault description / notes input preserved */}
                        <div className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-slate-600">
                              وصف العطل / ملاحظات الورقة (اختياري)
                            </span>
                            {reportedFault.trim() && (
                              <button
                                type="button"
                                tabIndex={-1}
                                data-enter-skip="true"
                                onClick={() => setReportedFault('')}
                                className="text-[10.5px] font-semibold text-rose-600 hover:underline whitespace-nowrap"
                              >
                                مسح الحقل
                              </button>
                            )}
                          </div>
                          <input
                            ref={faultInputRef}
                            type="text"
                            value={reportedFault}
                            onChange={(e) => setReportedFault(e.target.value)}
                            onKeyDown={(e) => {
                              if (
                                e.key !== 'Enter' ||
                                e.ctrlKey ||
                                e.metaKey ||
                                e.altKey ||
                                e.shiftKey ||
                                e.nativeEvent.isComposing
                              ) {
                                return;
                              }
                              e.preventDefault();
                              focusAndSelectField(priceInputRef.current);
                            }}
                            placeholder={`اكتب الخلل أو ملاحظات مخصصة (مثلاً: ${activeTabObj.quickItems[0]}) ثم اضغط Enter للسعر...`}
                            className="w-full px-3 py-2 text-xs font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900 focus:border-slate-900"
                          />
                        </div>
                      </div>
                    );
                  })()}

                  {/* Section D: Pricing, Currency, Payment Mode & Instant Options */}
                  <div className="p-4 sm:px-5 bg-slate-50/60 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-slate-800">التسعير والعملة وطريقة الدفع</span>
                        <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5 text-[11px]">
                          {ALL_CURRENCIES.map((cur) => (
                            <button
                              key={cur}
                              type="button"
                              tabIndex={-1}
                              data-enter-skip="true"
                              onClick={() => handleChangeCreateCurrency(cur)}
                              className={`px-2 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                                createCurrency === cur
                                  ? 'bg-slate-900 text-white shadow-xs'
                                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                              }`}
                            >
                              {CURRENCY_NAMES[cur]} ({cur})
                            </button>
                          ))}
                        </div>
                        {createCurrency !== settings.baseCurrency && (
                          <label className="inline-flex items-center gap-1.5 bg-white border border-amber-300 rounded-lg px-2 py-1 text-[11px]">
                            <span className="font-bold text-amber-900">سعر الصرف:</span>
                            <input
                              type="number"
                              min={0.01}
                              step="0.01"
                              dir="ltr"
                              value={createExchangeRate}
                              onChange={(e) => {
                                const v = Number(e.target.value);
                                if (Number.isFinite(v) && v > 0) setCreateExchangeRate(v);
                              }}
                              className="w-16 font-mono-num font-bold text-center text-slate-900 focus:outline-none"
                            />
                            <span className="text-slate-500">{settings.baseCurrency}</span>
                          </label>
                        )}
                      </div>
                      <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5 text-xs">
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={() => {
                            setCreatePaymentMode('credit');
                            setAdvancePaid(0);
                          }}
                          className={`px-3 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                            createPaymentMode === 'credit'
                              ? 'bg-white text-amber-800 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          آجل كامل
                        </button>
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={() => {
                            setCreatePaymentMode('cash');
                            setAdvancePaid(createGrandTotal);
                          }}
                          className={`px-3 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                            createPaymentMode === 'cash'
                              ? 'bg-emerald-600 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          نقدي / دفع الكل
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <div className="sm:col-span-4">
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-800">
                            السعر / أجور الصيانة ({createCurrency})
                          </label>
                          {activeServiceTab === 'print_pull' && (
                            <button
                              type="button"
                              tabIndex={-1}
                              data-enter-skip="true"
                              onClick={() => {
                                const defAmt =
                                  createCurrency === settings.baseCurrency
                                    ? 500
                                    : convertBaseToForeign(500, createExchangeRate);
                                setLaborCost(defAmt);
                                priceAutoSetByTabRef.current = true;
                                if (createPaymentMode === 'cash') {
                                  setAdvancePaid(Number((createPartsTotal + defAmt).toFixed(2)));
                                }
                              }}
                              className="text-[11px] font-bold text-emerald-700 hover:underline whitespace-nowrap"
                            >
                              السعر: {createCurrency === settings.baseCurrency ? 500 : convertBaseToForeign(500, createExchangeRate)}
                            </button>
                          )}
                        </div>
                        <input
                          ref={priceInputRef}
                          type="number"
                          min={0}
                          step="0.01"
                          value={laborCost || ''}
                          onChange={(e) => {
                            const val = Number(e.target.value) || 0;
                            priceAutoSetByTabRef.current = false;
                            setLaborCost(val);
                            if (createPaymentMode === 'cash') {
                              setAdvancePaid(Number((createPartsTotal + val).toFixed(2)));
                            }
                          }}
                          placeholder={activeServiceTab === 'print_pull' ? '500' : '0'}
                          className="w-full px-3 py-2.5 text-sm font-mono-num tabular-nums font-extrabold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600 focus:border-emerald-600"
                        />
                      </div>

                      <div className="sm:col-span-4">
                        <div className="flex items-center justify-between mb-1">
                          <label className="font-bold text-slate-700">
                            {createPaymentMode === 'credit'
                              ? `المدفوع الآن (${createCurrency})`
                              : `المدفوع الآن (${createCurrency})`}
                          </label>
                          {createGrandTotal > 0 && createPaymentMode === 'credit' && (
                            <button
                              type="button"
                              tabIndex={-1}
                              data-enter-skip="true"
                              onClick={() => {
                                setCreatePaymentMode('cash');
                                setAdvancePaid(createGrandTotal);
                              }}
                              className="text-[11px] font-bold text-emerald-700 hover:underline whitespace-nowrap"
                            >
                              دفع الكل
                            </button>
                          )}
                        </div>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={createPaymentMode === 'cash' ? createGrandTotal || '' : advancePaid || ''}
                          onChange={(e) => {
                            const paidVal = Math.max(0, Number(e.target.value) || 0);
                            setAdvancePaid(paidVal);
                            setCreatePaymentMode(
                              createGrandTotal > 0 && paidVal >= createGrandTotal ? 'cash' : 'credit'
                            );
                          }}
                          placeholder="0"
                          className="w-full px-3 py-2.5 text-sm font-mono-num tabular-nums font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                        />
                      </div>

                      <div className="sm:col-span-4 flex flex-col justify-center px-3 py-2 bg-white border border-slate-200 rounded-lg">
                        <div className="flex items-center justify-between">
                          <div>
                            <div className="text-[10px] text-slate-500">الإجمالي</div>
                            <div className="font-mono-num tabular-nums text-sm font-extrabold text-slate-950" dir="ltr">
                              {formatMoney(createGrandTotal, createCurrency)}
                            </div>
                          </div>
                          <div className="text-left pr-3 border-r border-slate-200">
                            <div className="text-[10px] text-slate-500">
                              {createRemainingPreview > 0 ? 'آجل متبقي' : 'المتبقي'}
                            </div>
                            <div
                              className={`font-mono-num tabular-nums text-sm font-extrabold ${
                                createRemainingPreview > 0 ? 'text-amber-700' : 'text-emerald-700'
                              }`}
                              dir="ltr"
                            >
                              {formatMoney(
                                createPaymentMode === 'cash' ? 0 : createRemainingPreview,
                                createCurrency
                              )}
                            </div>
                          </div>
                        </div>
                        {createCurrency !== settings.baseCurrency && createGrandTotal > 0 && (
                          <div className="text-[10px] text-slate-500 font-mono-num pt-1 mt-1 border-t border-slate-100 text-center" dir="ltr">
                            المعادل ({settings.baseCurrency}): ≈{' '}
                            {formatMoney(
                              convertToBase(createGrandTotal, createExchangeRate),
                              settings.baseCurrency
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/80">
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={deliveredToCustomer}
                            onChange={(e) => setDeliveredToCustomer(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                          />
                          <span className="text-xs font-bold text-slate-800">
                            {selectedCreateParty?.partyType === 'supplier'
                              ? 'تم التسليم للمورد (ترحيل على الحساب)'
                              : 'تم تسليم الجهاز للزبون (ترحيل على الحساب)'}
                          </span>
                        </label>

                        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={autoSendWhatsappOnSave}
                            onChange={(e) => setAutoSendWhatsappOnSave(e.target.checked)}
                            className="w-4 h-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-600"
                          />
                          <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                          <span className="text-xs font-bold text-slate-800">
                            إرسال واتساب عند الحفظ
                          </span>
                        </label>
                      </div>

                      <div className="flex items-center gap-3 text-[11px]">
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={() => setCreateModalTab('device_parts')}
                          className="font-bold text-sky-700 hover:underline whitespace-nowrap"
                        >
                          + الجهاز وقطع الغيار
                        </button>
                        <span className="text-slate-300" aria-hidden="true">|</span>
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={() => setCreateModalTab('details')}
                          className="font-bold text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap"
                        >
                          + الضمان والتشخيص
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {createModalTab === 'device_parts' && (
                <div className="divide-y divide-slate-200/80">
                  {/* Device Brand & Model */}
                  <div className="p-4 sm:px-5 space-y-2.5">
                    <div className="font-bold text-slate-800">نوع وموديل الجهاز (اختياري)</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {QUICK_DEVICE_BRANDS.map((item) => {
                        const active =
                          (item.brand && deviceBrand === item.brand) ||
                          (!item.brand && deviceModel === item.defaultModel);
                        return (
                          <button
                            key={item.label}
                            type="button"
                            tabIndex={-1}
                            data-enter-skip="true"
                            onClick={() => {
                              setDeviceBrand(item.brand);
                              if (
                                !deviceModel.trim() ||
                                QUICK_DEVICE_BRANDS.some((b) => b.defaultModel === deviceModel.trim())
                              ) {
                                setDeviceModel(item.defaultModel);
                              }
                            }}
                            className={`px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                            }`}
                          >
                            {item.label}
                          </button>
                        );
                      })}
                    </div>
                    <input
                      type="text"
                      value={deviceModel}
                      onChange={(e) => setDeviceModel(e.target.value)}
                      placeholder="موديل الجهاز (مثال: سامسونج A12، آيفون 13، ريدمي 12...) — اختياري"
                      className="w-full px-3 py-2.5 text-xs font-bold bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                    />
                  </div>

                  {/* Spare Parts */}
                  <div className="p-4 sm:px-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">إضافة قطعة غيار (اختياري)</span>
                      <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-xs">
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={() => setPartSourceMode('pulled')}
                          className={`px-2.5 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                            partSourceMode === 'pulled'
                              ? 'bg-white text-slate-950 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          سحب قطعة من جهاز
                        </button>
                        <button
                          type="button"
                          tabIndex={-1}
                          data-enter-skip="true"
                          onClick={() => setPartSourceMode('stock')}
                          className={`px-2.5 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                            partSourceMode === 'stock'
                              ? 'bg-white text-slate-950 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          من المخزون (أي مستودع)
                        </button>
                      </div>
                    </div>

                    {partSourceMode === 'pulled' ? (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap gap-1.5">
                          {QUICK_PULLED_PARTS.map((pname) => (
                            <button
                              key={pname}
                              type="button"
                              tabIndex={-1}
                              data-enter-skip="true"
                              onClick={() => setPulledPartName(pname)}
                              className={`px-2.5 py-1 text-xs font-semibold rounded-md border whitespace-nowrap ${
                                pulledPartName === pname
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              }`}
                            >
                              {pname}
                            </button>
                          ))}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <input
                            type="text"
                            value={pulledPartName}
                            onChange={(e) => setPulledPartName(e.target.value)}
                            placeholder="اسم القطعة (شاشة، بيت شاحن، بطارية...)"
                            className="sm:col-span-4 px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                          />
                          <input
                            type="text"
                            value={pulledFromDevice}
                            onChange={(e) => setPulledFromDevice(e.target.value)}
                            placeholder="مسحوبة من جهاز (مثلاً: A12 تشليح)"
                            className="sm:col-span-4 px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                          />
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={pulledPartPrice || ''}
                            onChange={(e) => setPulledPartPrice(Number(e.target.value) || 0)}
                            placeholder="السعر"
                            className="sm:col-span-2 px-3 py-2 bg-white font-mono-num tabular-nums border border-slate-300 rounded-lg text-xs font-bold"
                          />
                          <button
                            type="button"
                            onClick={handleAddPulledPart}
                            disabled={!pulledPartName.trim()}
                            className="sm:col-span-2 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-bold disabled:opacity-40 whitespace-nowrap"
                          >
                            + إضافة
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex gap-2">
                        <SearchableSelect
                          options={sparePartOptions}
                          value={partPickerId}
                          onChange={setPartPickerId}
                          placeholder="ابحث واختر قطعة من أي مستودع (حتى لو الرصيد 0 أو سالب)..."
                          searchPlaceholder="ابحث باسم القطعة، المستودع، أو الباركود..."
                          className="flex-1"
                        />
                        <button
                          type="button"
                          onClick={handleAddCreatePart}
                          disabled={!partPickerId}
                          className="px-4 py-2 bg-slate-900 text-white rounded-lg text-xs font-bold disabled:opacity-40 whitespace-nowrap"
                        >
                          + إضافة
                        </button>
                      </div>
                    )}

                    {selectedParts.length > 0 && (
                      <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg px-3 bg-slate-50/50">
                        {selectedParts.map((sp, i) => (
                          <div
                            key={`${sp.productId || 'pulled'}-${i}`}
                            className="py-2 flex flex-wrap justify-between items-center gap-2"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="text-[11px] font-semibold text-slate-500">
                                {sp.productId ? 'مخزون' : 'من جهاز'} ·
                              </span>
                              <span className="font-bold text-slate-900 truncate">{sp.name}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                min={1}
                                step="1"
                                value={sp.qty}
                                onChange={(e) => {
                                  const nextQty = Math.max(1, Number(e.target.value) || 1);
                                  setSelectedParts((prev) =>
                                    prev.map((item, idx) =>
                                      idx === i ? { ...item, qty: nextQty } : item
                                    )
                                  );
                                }}
                                title="الكمية"
                                className="w-16 px-2 py-1 text-xs font-mono-num tabular-nums font-bold bg-white border border-slate-300 rounded text-center"
                              />
                              <input
                                type="number"
                                min={0}
                                step="0.01"
                                value={sp.price}
                                onChange={(e) => {
                                  const nextPrice = Math.max(0, Number(e.target.value) || 0);
                                  setSelectedParts((prev) =>
                                    prev.map((item, idx) =>
                                      idx === i ? { ...item, price: nextPrice } : item
                                    )
                                  );
                                }}
                                title="السعر"
                                className="w-24 px-2 py-1 text-xs font-mono-num tabular-nums font-bold bg-white border border-slate-300 rounded text-center"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedParts((prev) => prev.filter((_, idx) => idx !== i))
                                }
                                className="text-rose-600 hover:text-rose-800 font-bold text-xs px-1"
                              >
                                حذف
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {createModalTab === 'details' && (
                <div className="p-4 sm:px-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold text-slate-800">نوع بطاقة الصيانة</span>
                    <div className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg">
                      {(Object.entries(REPAIR_CARD_TYPE_LABELS) as [RepairCardType, string][]).map(
                        ([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setCardType(key)}
                            className={`px-3 py-1 text-xs font-bold rounded-md transition-colors whitespace-nowrap ${
                              cardType === key
                                ? 'bg-white text-slate-950 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {label}
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {cardType === 'warranty_return' && (
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">
                        رقم بطاقة الصيانة السابقة (لمتابعة الضمان)
                      </label>
                      <input
                        type="text"
                        dir="ltr"
                        value={parentTicketNo}
                        onChange={(e) => setParentTicketNo(e.target.value)}
                        placeholder="MNT-2026-401"
                        className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">الفني المسؤول</label>
                      <select
                        value={technicianName}
                        onChange={(e) => setTechnicianName(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                      >
                        {settings.technicians.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">رمز قفل الشاشة</label>
                      <input
                        type="text"
                        value={passcode}
                        onChange={(e) => setPasscode(e.target.value)}
                        placeholder="اختياري"
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">الرقم التسلسلي IMEI</label>
                      <input
                        type="text"
                        dir="ltr"
                        value={imei}
                        onChange={(e) => setImei(e.target.value)}
                        className="w-full px-3 py-2 font-mono-num tabular-nums border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">الملحقات المستلمة</label>
                      <input
                        type="text"
                        value={accessoriesReceived}
                        onChange={(e) => setAccessoriesReceived(e.target.value)}
                        placeholder="شريحة / كفر..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">الكفالة (أيام)</label>
                      <input
                        type="number"
                        min={0}
                        value={warrantyDays}
                        onChange={(e) => setWarrantyDays(Number(e.target.value) || 0)}
                        className="w-full px-3 py-2 font-mono-num tabular-nums border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block font-bold text-slate-700 mb-1">موعد التسليم</label>
                      <input
                        type="date"
                        value={expectedDeliveryDate}
                        onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                        className="w-full px-3 py-2 font-mono-num tabular-nums border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block font-bold text-slate-700 mb-1">ملاحظات / تشخيص أولي</label>
                      <input
                        type="text"
                        value={technicalDiagnosis}
                        onChange={(e) => setTechnicalDiagnosis(e.target.value)}
                        placeholder="أي ملاحظات إضافية أو تفاصيل فحص..."
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <Scissors className="w-3.5 h-3.5 text-emerald-700" />
                <span>
                  الطباعة التلقائية:{' '}
                  <strong className={bixolonPrefs.autoPrintOnCreate ? 'text-emerald-700' : 'text-slate-700'}>
                    {bixolonPrefs.autoPrintOnCreate ? 'مفعّلة' : 'متوقفة'}
                  </strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-bold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 whitespace-nowrap"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  onClick={() => {
                    createSubmitModeRef.current = 'save_only';
                  }}
                  className="px-4 py-2 text-xs font-extrabold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {saving ? 'جارٍ الحفظ...' : 'حفظ الفاتورة'}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  onClick={() => {
                    createSubmitModeRef.current = 'print_now';
                  }}
                  className="px-4 py-2 text-xs font-extrabold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{saving ? 'جارٍ الطباعة...' : 'حفظ وطباعة'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Manage Active Repair Card Modal */}
      {activeLiveRepair && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-sky-700" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  إدارة البطاقة <span className="font-mono-num">{activeLiveRepair.ticketNo}</span>
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRepair(null)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              {detailError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center justify-between gap-2">
                  <span>{detailError}</span>
                  <button
                    type="button"
                    onClick={() => setDetailError(null)}
                    className="text-rose-700 hover:text-rose-950 font-bold"
                  >
                    ✕
                  </button>
                </div>
              )}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pb-4 border-b border-slate-200">
                <div>
                  <div className="text-slate-500">العميل / المورد</div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-slate-900">{activeLiveRepair.customerName}</span>
                    {(() => {
                      const info = getRepairPartyInfo(activeLiveRepair);
                      if (!info.badgeLabel) return null;
                      return (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                            info.isSupplier
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-sky-50 text-sky-800 border-sky-200'
                          }`}
                        >
                          {info.badgeLabel}
                        </span>
                      );
                    })()}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">الجهاز</div>
                  <div className="font-semibold text-slate-900">{activeLiveRepair.deviceModel}</div>
                </div>
                <div>
                  <div className="text-slate-500">IMEI</div>
                  <div className="font-mono-num text-slate-900" dir="ltr">
                    {activeLiveRepair.imei || '—'}
                  </div>
                </div>
                <div className="col-span-2 sm:col-span-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-slate-500">العطل المبلغ عنه</div>
                    <div className="text-slate-900 mt-0.5">{activeLiveRepair.reportedFault}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="px-2.5 py-1 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] font-semibold text-indigo-800">
                      سجّلها: {activeLiveRepair.recordedBy || 'المدير'}
                    </div>
                    <OperationTimeBadge
                      createdAt={activeLiveRepair.createdAt}
                      updatedAt={activeLiveRepair.updatedAt}
                    />
                    <button
                      type="button"
                      onClick={() => openFullEditRepairModal(activeLiveRepair)}
                      className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-[11px] font-bold text-amber-900 inline-flex items-center gap-1"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>تعديل كافة البيانات</span>
                    </button>
                    {onDeleteRepair && (
                      <button
                        type="button"
                        onClick={() => setDeleteConfirmRepair(activeLiveRepair)}
                        className="px-2.5 py-1 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-[11px] font-bold text-red-700 inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>حذف الحركة</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {activeLiveRepair.status === 'delivered' ? (
                <div
                  className={`p-4 rounded-xl flex items-center gap-2 border ${
                    activeLiveRepair.remainingAmount > 0
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    تم تسليم الجهاز بتاريخ{' '}
                    <span className="font-mono-num">{activeLiveRepair.deliveredAt}</span>
                    {activeLiveRepair.remainingAmount > 0 ? (
                      <>
                        {' '}
                        مع إبقاء مبلغ{' '}
                        <strong className="font-mono-num" dir="ltr">
                          {formatMoney(
                            activeLiveRepair.remainingAmount,
                            activeLiveRepair.currency || settings.baseCurrency
                          )}
                        </strong>{' '}
                        آجل في حساب{' '}
                        {getRepairPartyInfo(activeLiveRepair).isSupplier ? 'المورد' : 'العميل'} (
                        {activeLiveRepair.customerName}).
                      </>
                    ) : (
                      <> وترحيل المبلغ بالكامل إلى صندوق الصيانة.</>
                    )}{' '}
                    (كفالة {activeLiveRepair.warrantyDays} يوم)
                  </span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">حالة الصيانة</label>
                      <select
                        disabled={detailSaving}
                        value={activeLiveRepair.status}
                        onChange={async (e) => {
                          const nextStatus = e.target.value as RepairStatus;
                          if (nextStatus === 'ready' && activeLiveRepair.status !== 'ready') {
                            const ok = await handleMarkRepairReady(activeLiveRepair, {
                              technicalDiagnosis: detailDiagnosis,
                              laborCost: detailLabor,
                            });
                            if (ok) setSelectedRepair(null);
                          } else {
                            setDetailSaving(true);
                            setDetailError(null);
                            try {
                              await onUpdateRepair(activeLiveRepair, {
                                status: nextStatus,
                                technicalDiagnosis: detailDiagnosis,
                                laborCost: detailLabor,
                              });
                            } catch (err) {
                              setDetailError(toFriendlyError(err, 'تعذر تحديث حالة البطاقة.'));
                            } finally {
                              setDetailSaving(false);
                            }
                          }
                        }}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg disabled:opacity-50"
                      >
                        {(Object.entries(REPAIR_STATUS_LABELS) as [RepairStatus, string][])
                          .filter(([k]) => k !== 'delivered')
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        أجور الصيانة ({activeLiveRepair.currency || settings.baseCurrency})
                      </label>
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={detailLabor}
                        onChange={(e) => setDetailLabor(Number(e.target.value) || 0)}
                        className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      />
                    </div>

                    <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg">
                      <span className="font-bold text-slate-700">عملة البطاقة:</span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {ALL_CURRENCIES.map((cur) => {
                          const activeCur = activeLiveRepair.currency || settings.baseCurrency;
                          const isSelected = activeCur === cur;
                          return (
                            <button
                              key={cur}
                              type="button"
                              onClick={() => {
                                if (isSelected) return;
                                const prevFx = resolveRepairRate(activeCur, activeLiveRepair.exchangeRate);
                                const nextFx = resolveRepairRate(cur);
                                const ratio = nextFx > 0 ? prevFx / nextFx : 1;
                                const convertedParts = (activeLiveRepair.partsUsed || []).map((sp) => ({
                                  ...sp,
                                  price: Number((sp.price * ratio).toFixed(2)),
                                }));
                                const convertedLabor = Number((detailLabor * ratio).toFixed(2));
                                const convertedAdv = Number((activeLiveRepair.advancePaid * ratio).toFixed(2));
                                const convertedEst = Number(
                                  ((activeLiveRepair.estimatedCost ?? 0) * ratio).toFixed(2)
                                );
                                setDetailLabor(convertedLabor);
                                void onUpdateRepair(activeLiveRepair, {
                                  currency: cur,
                                  exchangeRate: cur === settings.baseCurrency ? 1 : nextFx,
                                  partsUsed: convertedParts,
                                  laborCost: convertedLabor,
                                  advancePaid: convertedAdv,
                                  estimatedCost: convertedEst,
                                });
                              }}
                              className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition-colors ${
                                isSelected
                                  ? 'bg-slate-900 text-white'
                                  : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                              }`}
                            >
                              {CURRENCY_NAMES[cur]} ({cur})
                            </button>
                          );
                        })}
                        {(activeLiveRepair.currency || settings.baseCurrency) !== settings.baseCurrency && (
                          <span className="text-[11px] font-mono-num text-slate-500 px-1.5" dir="ltr">
                            @ {resolveRepairRate(activeLiveRepair.currency || settings.baseCurrency, activeLiveRepair.exchangeRate)}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block font-medium text-slate-700 mb-1">التشخيص الفني</label>
                      <textarea
                        rows={2}
                        value={detailDiagnosis}
                        onChange={(e) => setDetailDiagnosis(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>

                  {/* Add Spare Part to Existing Repair (Pulled from Device OR Stock) */}
                  <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-slate-800">
                        القطع المضافة ({activeLiveRepair.partsUsed.length})
                      </div>
                      <div className="inline-flex rounded-lg bg-slate-200/80 p-0.5 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setDetailPartMode('pulled')}
                          className={`px-2.5 py-1 rounded-md font-bold ${
                            detailPartMode === 'pulled'
                              ? 'bg-white text-sky-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          سحب قطعة من جهاز
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetailPartMode('stock')}
                          className={`px-2.5 py-1 rounded-md font-bold ${
                            detailPartMode === 'stock'
                              ? 'bg-white text-sky-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          من المخزون (أي مستودع)
                        </button>
                      </div>
                    </div>

                    {activeLiveRepair.partsUsed.map((sp, i) => (
                      <div key={i} className="flex justify-between text-slate-700 py-1 border-b border-slate-200/70">
                        <span className="font-semibold">
                          {sp.name}
                          {sp.qty > 1 ? ` × ${sp.qty}` : ''}
                        </span>
                        <span className="font-mono-num font-bold" dir="ltr">
                          {formatMoney(sp.qty * sp.price, activeLiveRepair.currency || settings.baseCurrency)}
                        </span>
                      </div>
                    ))}

                    {detailPartMode === 'pulled' ? (
                      <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1">
                        <input
                          type="text"
                          value={detailPulledName}
                          onChange={(e) => setDetailPulledName(e.target.value)}
                          placeholder="اسم القطعة (شاشة، بيت شاحن...)"
                          className="sm:col-span-4 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                        />
                        <input
                          type="text"
                          value={detailPulledSource}
                          onChange={(e) => setDetailPulledSource(e.target.value)}
                          placeholder="مسحوبة من جهاز (اختياري)"
                          className="sm:col-span-4 px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs"
                        />
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={detailPulledPrice || ''}
                          onChange={(e) => setDetailPulledPrice(Number(e.target.value) || 0)}
                          placeholder="السعر"
                          className="sm:col-span-2 px-2.5 py-2 bg-white font-mono-num border border-slate-300 rounded-lg text-xs font-bold"
                        />
                        <button
                          type="button"
                          disabled={!detailPulledName.trim()}
                          onClick={() => {
                            const cleanName = detailPulledName.trim();
                            if (!cleanName) return;
                            const cleanSrc = detailPulledSource.trim();
                            const newPart: RepairPart = {
                              productId: '',
                              name: cleanSrc
                                ? `${cleanName} (سحب من جهاز: ${cleanSrc})`
                                : `${cleanName} (سحب من جهاز)`,
                              qty: 1,
                              cost: 0,
                              price: Math.max(0, Number(detailPulledPrice) || 0),
                            };
                            void onUpdateRepair(
                              activeLiveRepair,
                              {
                                partsUsed: [...activeLiveRepair.partsUsed, newPart],
                                technicalDiagnosis: detailDiagnosis,
                                laborCost: detailLabor,
                              },
                              newPart
                            );
                            setDetailPulledName('');
                            setDetailPulledSource('');
                            setDetailPulledPrice(0);
                          }}
                          className="sm:col-span-2 px-3 py-2 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg text-xs font-bold disabled:opacity-40 whitespace-nowrap"
                        >
                          + إضافة
                        </button>
                      </div>
                    ) : (
                      <div className="flex gap-2 pt-1">
                        <SearchableSelect
                          options={sparePartOptions}
                          value={detailPartId}
                          onChange={setDetailPartId}
                          placeholder="ابحث لإضافة قطعة من أي مستودع (حتى بالسالب)..."
                          searchPlaceholder="ابحث باسم القطعة، المستودع، SKU، أو الباركود..."
                          className="flex-1"
                        />
                        <button
                          type="button"
                          disabled={!detailPartId}
                          onClick={() => {
                            const prod = spareParts.find((p) => p.id === detailPartId);
                            if (!prod) return;
                            const repCur = activeLiveRepair.currency || settings.baseCurrency;
                            const repFx = resolveRepairRate(repCur, activeLiveRepair.exchangeRate);
                            const partPrice =
                              repCur === settings.baseCurrency
                                ? prod.retailPrice
                                : convertBaseToForeign(prod.retailPrice, repFx);
                            const newPart: RepairPart = {
                              productId: prod.id,
                              name: prod.name,
                              qty: 1,
                              cost: prod.costPrice,
                              price: partPrice,
                            };
                            void onUpdateRepair(
                              activeLiveRepair,
                              {
                                partsUsed: [...activeLiveRepair.partsUsed, newPart],
                                technicalDiagnosis: detailDiagnosis,
                                laborCost: detailLabor,
                              },
                              newPart
                            );
                            setDetailPartId('');
                          }}
                          className="px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-bold disabled:opacity-40 whitespace-nowrap"
                        >
                          + صرف قطعة
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* Totals Summary */}
              {(() => {
                const repCur = activeLiveRepair.currency || settings.baseCurrency;
                const repFx = resolveRepairRate(repCur, activeLiveRepair.exchangeRate);
                const livePartsCost = Number(
                  activeLiveRepair.partsUsed.reduce((s, p) => s + p.qty * p.price, 0).toFixed(2)
                );
                const previewTotal =
                  livePartsCost + detailLabor > 0
                    ? Number((livePartsCost + detailLabor).toFixed(2))
                    : activeLiveRepair.totalCost;
                const previewRemaining =
                  activeLiveRepair.status === 'delivered'
                    ? activeLiveRepair.remainingAmount
                    : Number(Math.max(0, previewTotal - activeLiveRepair.advancePaid).toFixed(2));
                const deferredPreview = Number(
                  Math.max(0, previewRemaining - Math.max(0, detailCreditPartialPaid)).toFixed(2)
                );

                return (
                  <div className="space-y-3 pt-2 border-t border-slate-200">
                    <div className="grid grid-cols-3 gap-3">
                      <div>
                        <div className="text-slate-500">الإجمالي ({repCur})</div>
                        <div className="font-mono-num font-bold text-sm text-slate-900" dir="ltr">
                          {formatMoney(previewTotal, repCur)}
                        </div>
                        {repCur !== settings.baseCurrency && (
                          <div className="text-[10px] font-mono-num text-slate-400" dir="ltr">
                            ≈ {formatMoney(convertToBase(previewTotal, repFx), settings.baseCurrency)}
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-slate-500">المدفوع</div>
                        <div className="font-mono-num font-bold text-sm text-emerald-700" dir="ltr">
                          {formatMoney(activeLiveRepair.advancePaid, repCur)}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">
                          {activeLiveRepair.status === 'delivered' && activeLiveRepair.remainingAmount > 0
                            ? 'المتبقي آجل في الحساب'
                            : 'المتبقي عند التسليم'}
                        </div>
                        <div className="font-mono-num font-bold text-sm text-amber-700" dir="ltr">
                          {formatMoney(previewRemaining, repCur)}
                        </div>
                      </div>
                    </div>

                    {activeLiveRepair.status !== 'delivered' && previewRemaining > 0 && (
                      <div className="p-3.5 bg-amber-50/80 border border-amber-200 rounded-xl space-y-2.5">
                        <div className="font-bold text-amber-950">
                          خيار تسليم الجهاز وإبقاء الباقي آجل في حساب{' '}
                          {getRepairPartyInfo(activeLiveRepair).isSupplier ? 'المورد' : 'العميل'} (
                          {activeLiveRepair.customerName})
                        </div>
                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <div className="w-full sm:w-52">
                            <label className="block text-[11px] font-semibold text-amber-900 mb-1">
                              دفعة نقدية الآن عند التسليم ({repCur})
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={previewRemaining}
                              step="0.01"
                              value={detailCreditPartialPaid}
                              onChange={(e) =>
                                setDetailCreditPartialPaid(
                                  Math.min(previewRemaining, Math.max(0, Number(e.target.value) || 0))
                                )
                              }
                              className="w-full px-3 py-1.5 font-mono-num bg-white border border-amber-300 rounded-lg text-xs"
                            />
                          </div>
                          <div className="text-[11px] text-amber-900">
                            سيُرحَّل على حساب{' '}
                            {getRepairPartyInfo(activeLiveRepair).isSupplier ? 'المورد' : 'العميل'} (آجل):{' '}
                            <strong className="font-mono-num text-amber-950" dir="ltr">
                              {formatMoney(deferredPreview, repCur)}
                            </strong>
                          </div>
                          <button
                            type="button"
                            disabled={detailSaving}
                            onClick={async () => {
                              setDetailSaving(true);
                              setDetailError(null);
                              try {
                                await onUpdateRepair(activeLiveRepair, {
                                  status: 'delivered',
                                  technicalDiagnosis: detailDiagnosis,
                                  laborCost: detailLabor,
                                  deliveryPaymentMode: 'credit',
                                  deliveryPaidAmount: detailCreditPartialPaid,
                                });
                                setSelectedRepair(null);
                              } catch (err) {
                                setDetailError(toFriendlyError(err, 'تعذر إتمام تسليم الجهاز.'));
                              } finally {
                                setDetailSaving(false);
                              }
                            }}
                            className="px-4 py-2 text-xs font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-lg whitespace-nowrap disabled:opacity-50"
                          >
                            تسليم الجهاز وإبقاء الباقي آجل ({formatMoney(deferredPreview, repCur)})
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={printingThermal}
                  onClick={() => {
                    const rep = activeLiveRepair;
                    setSelectedRepair(null);
                    void handleExecuteBixolonPrint(rep);
                  }}
                  className="px-3 py-2 text-xs font-bold bg-amber-500 hover:bg-amber-600 text-slate-950 rounded-lg disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة مباشرة (اللاصق ثم الفاتورة)</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPrintRepair(activeLiveRepair);
                    setSelectedRepair(null);
                  }}
                  title="معاينة وإعدادات طابعة BIXOLON"
                  className="px-2.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 flex items-center gap-1 whitespace-nowrap"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>معاينة</span>
                </button>
                <button
                  type="button"
                  disabled={printingThermal}
                  onClick={() => {
                    const rep = activeLiveRepair;
                    setSelectedRepair(null);
                    void handleDirectBarcodeStickerPrint(rep);
                  }}
                  className="px-3 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Barcode className="w-3.5 h-3.5" />
                  <span>طباعة لاصق باركود مباشرة</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const rep = activeLiveRepair;
                    setSelectedRepair(null);
                    onWhatsAppRepair(rep, false);
                  }}
                  className="px-3 py-2 text-xs font-medium bg-white border border-emerald-300 text-emerald-700 rounded-lg hover:bg-emerald-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>واتساب</span>
                </button>
              </div>

              {activeLiveRepair.status !== 'delivered' && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={detailSaving}
                    onClick={async () => {
                      setDetailSaving(true);
                      setDetailError(null);
                      try {
                        await onUpdateRepair(activeLiveRepair, {
                          technicalDiagnosis: detailDiagnosis,
                          laborCost: detailLabor,
                        });
                      } catch (err) {
                        setDetailError(toFriendlyError(err, 'تعذر حفظ التشخيص والأجور.'));
                      } finally {
                        setDetailSaving(false);
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 whitespace-nowrap disabled:opacity-50"
                  >
                    {detailSaving ? 'جارٍ الحفظ...' : 'حفظ التشخيص والأجور'}
                  </button>
                  {activeLiveRepair.status !== 'ready' && (
                    <button
                      type="button"
                      disabled={detailSaving}
                      onClick={async () => {
                        const ok = await handleMarkRepairReady(activeLiveRepair, {
                          technicalDiagnosis: detailDiagnosis,
                          laborCost: detailLabor,
                        });
                        if (ok) setSelectedRepair(null);
                      }}
                      className="px-3.5 py-2 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>الجهاز جاهز + إشعار واتساب</span>
                    </button>
                  )}
                  {activeLiveRepair.status !== 'unrepairable' && (
                    <button
                      type="button"
                      disabled={detailSaving}
                      onClick={() => {
                        const rep = activeLiveRepair;
                        const diag = detailDiagnosis;
                        setSelectedRepair(null);
                        openUnrepairableModal(rep, diag);
                      }}
                      className="px-3.5 py-2 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                    >
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>جهازك غير جاهز (لا يصلح + السبب)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={detailSaving}
                    onClick={async () => {
                      setDetailSaving(true);
                      setDetailError(null);
                      try {
                        await onUpdateRepair(activeLiveRepair, {
                          status: 'delivered',
                          technicalDiagnosis: detailDiagnosis,
                          laborCost: detailLabor,
                          deliveryPaymentMode: 'cash',
                        });
                        setSelectedRepair(null);
                      } catch (err) {
                        setDetailError(toFriendlyError(err, 'تعذر إتمام التسليم والتحصيل النقدي.'));
                      } finally {
                        setDetailSaving(false);
                      }
                    }}
                    className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 whitespace-nowrap disabled:opacity-50"
                  >
                    تسليم وتحصيل نقداً ({formatMoney(activeLiveRepair.remainingAmount, activeLiveRepair.currency || settings.baseCurrency)})
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* BIXOLON Thermal Repair Receipt & Auto-Cut Modal (Calibrated for BIXOLON SRP-350V 80mm roll / 58mm centered safe zone) */}
      {printRepair && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl print-only-container">
            {/* Top Action Bar */}
            <div className="no-print px-5 py-3.5 border-b border-slate-200 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Printer className="w-4 h-4 text-amber-400" />
                <div>
                  <div className="font-display font-bold text-sm">
                    طباعة بطاقة الصيانة الحرارية (BIXOLON SRP-350V) — {printRepair.ticketNo}
                  </div>
                  <div className="text-[11px] text-slate-300">
                    مقاس BIXOLON SRP-350V (80mm بدون فراغ أو قص حواف) · قص 2 لواصق تلقائياً (GS V)
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={printingThermal}
                  onClick={() => {
                    const r = printRepair;
                    void handleDirectBarcodeStickerPrint(r);
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium bg-slate-800 border border-slate-700 text-slate-200 rounded-lg hover:bg-slate-700 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Barcode className="w-3.5 h-3.5" />
                  <span>طباعة لاصق باركود مباشرة</span>
                </button>
                <button
                  type="button"
                  disabled={printingThermal}
                  onClick={() => void handleExecuteBixolonPrint(printRepair)}
                  className="px-3.5 py-1.5 text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap shadow-xs disabled:opacity-60"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <Scissors className="w-3.5 h-3.5" />
                  <span>
                    {printingThermal
                      ? 'جارٍ الطباعة والقص...'
                      : bixolonPrefs.cutMode === 'dual_customer_and_tag'
                      ? 'طباعة (اللاصق أولاً ثم الفاتورة)'
                      : 'طباعة حرارية مباشرة والقص التلقائي'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPrintRepair(null)}
                  aria-label="إغلاق"
                  className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto">
            {/* BIXOLON Settings & Auto-Recognition Bar */}
            <div className="no-print px-5 py-3 border-b border-slate-200 bg-slate-50 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-3 py-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      silentBridgeReady ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                  />
                  <div>
                    <div className="font-bold text-slate-900">
                      حالة الطباعة الصامتة: {bixolonStatus.deviceName}
                    </div>
                    <div className="text-[11px] text-slate-500">{bixolonStatus.message}</div>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleTriggerSilentBridgeDownload}
                    className="px-2.5 py-1 text-[11px] font-bold bg-emerald-600 text-white rounded-md hover:bg-emerald-700"
                  >
                    تفعيل بدون نافذة (AMH-Direct-Print.bat)
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const st = await detectConnectedBixolonPrinter();
                      setBixolonStatus(st);
                      setSilentBridgeReady(st.silentReady);
                      setBixolonNoticeTone(st.silentReady ? 'success' : 'warning');
                      setBixolonNotice(st.message);
                    }}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-sky-50 text-sky-800 border border-sky-200 rounded-md hover:bg-sky-100"
                  >
                    فحص الاتصال
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePairBixolon('webusb')}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100 inline-flex items-center gap-1"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>USB</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePairBixolon('webserial')}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-white text-slate-700 border border-slate-300 rounded-md hover:bg-slate-100"
                  >
                    COM / Serial
                  </button>
                </div>
              </div>

              {bixolonNotice && (
                <div
                  className={`px-3 py-2 rounded-lg font-medium flex flex-wrap items-center justify-between gap-2 border ${
                    bixolonNoticeTone === 'warning'
                      ? 'bg-amber-50 border-amber-300 text-amber-950'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                >
                  <span>{bixolonNotice}</span>
                  <div className="flex items-center gap-1.5">
                    {!silentBridgeReady && (
                      <button
                        type="button"
                        onClick={handleTriggerSilentBridgeDownload}
                        className="px-2 py-0.5 text-[10px] font-bold bg-emerald-600 text-white rounded hover:bg-emerald-700"
                      >
                        تحميل AMH-Direct-Print.bat
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setBixolonNotice(null)}
                      className="text-slate-600 hover:text-slate-950"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    مقاس رول طابعة BIXOLON الحرارية
                  </label>
                  <select
                    value={bixolonPrefs.paperWidth}
                    onChange={(e) =>
                      updateBixolonPref({ paperWidth: e.target.value as ThermalPaperWidth })
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                  >
                    <option value="80mm">80 مم (BIXOLON SRP-350V — مضبوط بالملي بدون قص حواف)</option>
                    <option value="58mm">58 مم (رول حراري صغير — مضبوط بالملي)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    نظام القص التلقائي (Auto-Cutter)
                  </label>
                  <select
                    value={bixolonPrefs.cutMode}
                    onChange={(e) =>
                      updateBixolonPref({
                        cutMode: e.target.value as ThermalCutMode,
                        autoCut: true,
                      })
                    }
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-semibold"
                  >
                    <option value="dual_customer_and_tag">
                      لاصق باركود + قص أولاً ثم فاتورة الصيانة + قص ثانياً (BIXOLON)
                    </option>
                    <option value="partial">قص 1 لاصق فقط (BIXOLON Auto-Cut)</option>
                    <option value="full">قص كامل للورقة (Full Cut)</option>
                  </select>
                </div>

                <div className="flex flex-col justify-end">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-300 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bixolonPrefs.autoCut}
                      onChange={(e) => updateBixolonPref({ autoCut: e.target.checked })}
                      className="accent-emerald-600 w-4 h-4"
                    />
                    <Scissors className="w-3.5 h-3.5 text-emerald-700" />
                    <span className="font-semibold text-slate-800">تفعيل المقص التلقائي</span>
                  </label>
                </div>

                <div className="flex flex-col justify-end">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-300 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={!bixolonPrefs.showPrice}
                      onChange={(e) => updateBixolonPref({ showPrice: !e.target.checked })}
                      className="accent-emerald-600 w-4 h-4"
                    />
                    <span className="font-semibold text-slate-800">عدم طباعة السعر</span>
                  </label>
                </div>

                <div className="flex flex-col justify-end">
                  <label className="inline-flex items-center gap-2 px-3 py-1.5 bg-white border border-emerald-300 rounded-lg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={bixolonPrefs.neverShowBrowserDialog}
                      onChange={(e) =>
                        updateBixolonPref({ neverShowBrowserDialog: e.target.checked })
                      }
                      className="accent-emerald-600 w-4 h-4"
                    />
                    <span className="font-semibold text-emerald-900">منع نافذة المتصفح نهائياً</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Thermal Slip Preview Area: #1 Barcode Sticker (Auto-Cut #1) -> #2 Maintenance Invoice (Auto-Cut #2) */}
            <div className="bixolon-srp350-print-zone p-6 bg-slate-100 flex flex-col items-center gap-4">
              {bixolonPrefs.cutMode === 'dual_customer_and_tag' && (
                <div
                  style={{ width: bixolonPrefs.paperWidth === '58mm' ? '42mm' : '58mm' }}
                  className="bixolon-srp350-slip bg-white border border-dashed border-slate-900 shadow-sm px-2 py-1.5 space-y-1 text-[10px] leading-tight text-slate-950"
                >
                  <div className="text-center font-bold border-b border-slate-900 pb-1">
                    لاصق باركود للجهاز — {settings.companyName}
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">البطاقة:</span>
                    <span className="font-mono-num font-extrabold" dir="ltr">{printRepair.ticketNo}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">العميل:</span>
                    <span className="font-bold text-left break-words">{printRepair.customerName}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">الهاتف:</span>
                    <span className="font-mono-num font-bold" dir="ltr">{printRepair.customerPhone || '—'}</span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">الجهاز:</span>
                    <span className="font-bold text-left break-words">
                      {printRepair.deviceBrand} {printRepair.deviceModel}
                    </span>
                  </div>
                  {printRepair.passcode && (
                    <div className="flex justify-between gap-2">
                      <span className="font-bold shrink-0">رمز القفل:</span>
                      <span className="font-mono-num font-bold" dir="ltr">{printRepair.passcode}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">الدفعة المقدمة:</span>
                    <span className="font-mono-num font-bold" dir="ltr">
                      {formatMoney(printRepair.advancePaid, printRepair.currency || settings.baseCurrency)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 border-t border-slate-300 pt-0.5">
                    <span className="font-bold shrink-0">المتبقي:</span>
                    <span className="font-mono-num font-extrabold" dir="ltr">
                      {formatMoney(
                        printRepair.remainingAmount ??
                          Math.max(0, (printRepair.totalCost || 0) - (printRepair.advancePaid || 0)),
                        printRepair.currency || settings.baseCurrency
                      )}
                    </span>
                  </div>
                  <div className="p-1.5 border border-slate-900 font-bold break-words">
                    العطل: {printRepair.reportedFault}
                  </div>
                  <div className="flex justify-center pt-1">
                    <BarcodeSvg
                      value={printRepair.ticketNo}
                      height={24}
                      showText
                      className="w-40 max-w-full"
                    />
                  </div>
                  <div className="no-print pt-1 border-t border-dashed border-emerald-600 text-center text-[9.5px] font-mono-num font-bold text-emerald-800 flex items-center justify-center gap-1">
                    <Scissors className="w-3 h-3" />
                    <span>القص التلقائي الأول: لاصق الباركود (AUTO-CUT #1)</span>
                  </div>
                </div>
              )}

              <div
                style={{ width: bixolonPrefs.paperWidth === '58mm' ? '42mm' : '58mm' }}
                className="bixolon-srp350-slip bg-white border-2 border-slate-900 shadow-sm p-2.5 space-y-1.5 text-[10.5px] text-slate-950 font-sans"
              >
                <div className="text-center pb-2 border-b-2 border-slate-900 space-y-1">
                  <h2 className="font-display text-sm font-extrabold text-slate-950 leading-tight">
                    {settings.companyName}
                  </h2>
                  <p className="text-[10px] text-slate-700 leading-tight">
                    {settings.companyAddress} · {settings.companyPhone}
                  </p>
                  <div className="inline-block px-2 py-0.5 border border-slate-900 font-bold text-[10px]">
                    بطاقة وإيصال صيانة ({REPAIR_CARD_TYPE_LABELS[printRepair.cardType]})
                  </div>
                  <div className="pt-1 flex justify-center">
                    <BarcodeSvg
                      value={printRepair.ticketNo}
                      height={28}
                      showText
                      className="w-44 max-w-full"
                    />
                  </div>
                </div>

                {/* Prominent Customer Name Banner */}
                <div className="p-2 border-2 border-slate-950 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[10px] font-bold text-slate-700 shrink-0">اسم العميل:</span>
                    <span className="font-display text-xs font-extrabold text-slate-950 text-left break-words">
                      {printRepair.customerName}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[10px] font-bold text-slate-700 shrink-0">رقم الهاتف:</span>
                    <span className="font-mono-num text-[11px] font-extrabold text-slate-950" dir="ltr">
                      {printRepair.customerPhone || '—'}
                    </span>
                  </div>
                </div>

                <div className="space-y-1 pb-2 border-b border-dashed border-slate-900 text-[10.5px]">
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">الجهاز والموديل:</span>
                    <strong className="text-slate-950 text-left break-words">
                      {printRepair.deviceBrand} {printRepair.deviceModel}
                    </strong>
                  </div>
                  {printRepair.imei && (
                    <div className="flex justify-between gap-2">
                      <span className="font-bold shrink-0">IMEI:</span>
                      <span className="font-mono-num break-all text-left" dir="ltr">
                        {printRepair.imei}
                      </span>
                    </div>
                  )}
                  {printRepair.passcode && (
                    <div className="flex justify-between gap-2">
                      <span className="font-bold shrink-0">رمز القفل:</span>
                      <span className="font-mono-num font-bold" dir="ltr">
                        {printRepair.passcode}
                      </span>
                    </div>
                  )}
                  {printRepair.accessoriesReceived && (
                    <div className="flex justify-between gap-2">
                      <span className="font-bold shrink-0">الملحقات:</span>
                      <span className="text-left break-words">{printRepair.accessoriesReceived}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">المهندس المختص:</span>
                    <span className="font-semibold text-left">
                      {printRepair.technicianName || 'المهندس عبدالرحمن ظافر'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">التسليم المتوقع:</span>
                    <span className="font-mono-num" dir="ltr">{printRepair.expectedDeliveryDate || '—'}</span>
                  </div>
                </div>

                <div className="p-1.5 border border-slate-900 bg-slate-50 text-[10.5px] break-words">
                  <span className="font-bold">الخلل / العطل: </span>
                  <strong className="text-slate-950">{printRepair.reportedFault}</strong>
                  {printRepair.technicalDiagnosis && (
                    <div className="mt-1">
                      <span className="font-bold">التشخيص: </span>
                      <span>{printRepair.technicalDiagnosis}</span>
                    </div>
                  )}
                </div>

                {printRepair.partsUsed && printRepair.partsUsed.length > 0 && (
                  <div className="space-y-1 pb-1.5 border-b border-dashed border-slate-900 text-[10.5px]">
                    <div className="font-bold">الخدمات والقطع:</div>
                    {printRepair.partsUsed.map((sp, i) => (
                      <div key={i} className="flex justify-between gap-2">
                        <span>
                          {sp.name} (×{sp.qty})
                        </span>
                        {bixolonPrefs.showPrice && (
                          <span className="font-mono-num" dir="ltr">
                            {formatMoney(sp.price * sp.qty, printRepair.currency || settings.baseCurrency)}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="space-y-1 pb-1.5 border-b-2 border-slate-900 text-[10.5px]">
                  {bixolonPrefs.showPrice && (
                    <div className="flex justify-between gap-2">
                      <span className="font-bold shrink-0">التكلفة الإجمالية:</span>
                      <span className="font-mono-num font-bold" dir="ltr">
                        {formatMoney(printRepair.totalCost, printRepair.currency || settings.baseCurrency)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">الدفعة المقدمة:</span>
                    <span className="font-mono-num font-bold" dir="ltr">
                      {formatMoney(printRepair.advancePaid, printRepair.currency || settings.baseCurrency)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 font-extrabold text-[11px] pt-1 border-t border-slate-400">
                    <span className="shrink-0">المتبقي عند الاستلام:</span>
                    <span className="font-mono-num" dir="ltr">
                      {formatMoney(
                        printRepair.remainingAmount ??
                          Math.max(0, (printRepair.totalCost || 0) - (printRepair.advancePaid || 0)),
                        printRepair.currency || settings.baseCurrency
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="font-bold shrink-0">فترة الضمان:</span>
                    <span className="font-mono-num">{printRepair.warrantyDays} يوم</span>
                  </div>
                </div>

                <div className="text-[9.5px] text-center leading-snug">
                  <strong>شروط الصيانة:</strong> {settings.warrantyTerms}
                </div>

                {bixolonPrefs.autoCut && (
                  <div className="no-print pt-1.5 border-t border-dashed border-emerald-600 text-center text-[9.5px] font-mono-num font-bold text-emerald-800 flex items-center justify-center gap-1">
                    <Scissors className="w-3 h-3" />
                    <span>
                      {bixolonPrefs.cutMode === 'dual_customer_and_tag'
                        ? 'القص التلقائي الثاني: فاتورة الصيانة (AUTO-CUT #2)'
                        : 'القص التلقائي (BIXOLON SRP-350 AUTO-CUT)'}
                    </span>
                  </div>
                )}
              </div>
            </div>
            </div>
          </div>
        </div>
      )}

      {/* Unrepairable / Not-Ready Device + Reason Modal */}
      {unrepairableTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleConfirmUnrepairable}
            className="bg-white border border-red-200 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-xl"
          >
            <div className="px-5 py-3.5 border-b border-red-200 bg-red-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-red-700" />
                <div>
                  <h3 className="font-display text-sm font-bold text-red-950">
                    جهاز غير جاهز / لا يصلح للصيانة
                  </h3>
                  <p className="text-[11px] text-red-800">
                    البطاقة {unrepairableTarget.ticketNo} · {unrepairableTarget.customerName} ·{' '}
                    {unrepairableTarget.deviceModel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setUnrepairableTarget(null)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-red-700 hover:text-red-950 rounded-lg hover:bg-red-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              {unrepairableError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {unrepairableError}
                </div>
              )}
              <div>
                <div className="font-semibold text-slate-700 mb-2">أسباب شائعة (اختيار سريع):</div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'تلف المعالج (CPU) أو اللوحة الأم بشكل كامل',
                    'تلف بسبب السوائل والأكسدة الشديدة في البورد',
                    'عدم توفر قطعة الغيار حالياً',
                    'شورت رئيسي في البورد غير قابل للإصلاح',
                    'تكلفة الإصلاح مرتفعة ولا تجدي مقارنة بقيمة الجهاز',
                    'رفض العميل تكلفة الصيانة',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setUnrepairableReason(preset)}
                      className={`px-2.5 py-1.5 text-[11px] rounded-lg border transition-colors ${
                        unrepairableReason === preset
                          ? 'bg-red-600 text-white border-red-600 font-bold'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-red-50 hover:border-red-200'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  سبب عدم صلاحية الجهاز / عدم الجاهزية *
                </label>
                <textarea
                  required
                  rows={3}
                  value={unrepairableReason}
                  onChange={(e) => setUnrepairableReason(e.target.value)}
                  placeholder="اكتب السبب الفني بالتفصيل ليصل للعميل ويُحفظ في سجل البطاقة..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={unrepairableSendWhatsApp}
                  onChange={(e) => setUnrepairableSendWhatsApp(e.target.checked)}
                  className="accent-emerald-600 w-4 h-4"
                />
                <MessageCircle className="w-4 h-4 text-emerald-700" />
                <span>إرسال رسالة واتساب للعميل فوراً بالسبب لطلب استلام الجهاز</span>
              </label>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setUnrepairableTarget(null)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingUnrepairable || !unrepairableReason.trim()}
                className="px-4 py-2 text-xs font-bold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span>
                  {savingUnrepairable
                    ? 'جارٍ الحفظ...'
                    : unrepairableSendWhatsApp
                    ? 'تأكيد (لا يصلح) + إرسال واتساب بالسبب'
                    : 'تأكيد وحفظ السبب'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable Thermal Barcode Sticker Modal */}
      {barcodeRepair && (
        <RepairBarcodeLabelModal
          repair={barcodeRepair}
          settings={settings}
          onClose={() => setBarcodeRepair(null)}
          onSwitchToReceipt={(rep) => {
            setBarcodeRepair(null);
            setPrintRepair(rep);
          }}
        />
      )}

      {/* Add New Account (Customer / Supplier) Modal from Maintenance Workshop */}
      {newPartyOpen && onCreateParty && (
        <div
          className="fixed inset-0 z-[60] bg-slate-900/65 flex items-center justify-center p-3 sm:p-4"
          dir="rtl"
        >
          <form
            onSubmit={handleSaveNewParty}
            className="bg-white rounded-2xl border border-slate-200 max-w-xl w-full shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-emerald-200 bg-emerald-50/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                  <UserPlus className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-display text-sm sm:text-base font-bold text-slate-900">
                    إضافة حساب جديد (عميل / مورد) من ورشة الصيانة
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    سيُحفظ الحساب في دليل العملاء والموردين ويُختار تلقائياً في بطاقة الصيانة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewPartyOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3.5 text-xs max-h-[75dvh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">اسم العميل / المورد *</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={newPartyName}
                    onChange={(e) => setNewPartyName(e.target.value)}
                    placeholder="مثال: محمد أحمد علي / مؤسسة النخبة..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">نوع الحساب</label>
                  <select
                    value={newPartyType}
                    onChange={(e) => {
                      const nextType = e.target.value as PartyType;
                      setNewPartyType(nextType);
                      if (
                        newPartyCategory === 'عملاء الصيانة' ||
                        newPartyCategory === 'موردو الصيانة'
                      ) {
                        setNewPartyCategory(
                          nextType === 'supplier' ? 'موردو الصيانة' : 'عملاء الصيانة'
                        );
                      }
                    }}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="customer">عميل</option>
                    <option value="supplier">مورد</option>
                    <option value="both">عميل ومورد معاً</option>
                  </select>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">التصنيف / المجموعة</label>
                  <input
                    type="text"
                    value={newPartyCategory}
                    onChange={(e) => setNewPartyCategory(e.target.value)}
                    placeholder="عملاء الصيانة / عام..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    رقم الهاتف / واتساب ({getCountryPrefix(settings.whatsappCountryCode)})
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      dir="ltr"
                      value={newPartyPhone}
                      onChange={(e) => setNewPartyPhone(e.target.value)}
                      placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                      className="flex-1 min-w-0 px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                    <ContactPickerButton
                      compact
                      countryCode={settings.whatsappCountryCode}
                      parties={parties}
                      label="جهات الاتصال"
                      onSelect={(picked) => {
                        const first = picked[0];
                        if (first) {
                          if (first.phone) setNewPartyPhone(first.phone);
                          if (first.name && !newPartyName.trim()) setNewPartyName(first.name);
                        }
                      }}
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1">شريحة التسعير</label>
                  <select
                    value={newPartyPriceTier}
                    onChange={(e) => setNewPartyPriceTier(e.target.value as PriceTier)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="retail">قطاعي</option>
                    <option value="semi_wholesale">نصف جملة</option>
                    <option value="wholesale">جملة</option>
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">العنوان (اختياري)</label>
                  <input
                    type="text"
                    value={newPartyAddress}
                    onChange={(e) => setNewPartyAddress(e.target.value)}
                    placeholder="المدينة / الشارع..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="sm:col-span-2 p-2.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                  <div className="text-[11px] font-bold text-slate-700">
                    سقف الحساب لكل عملة (اختياري — 0 = بدون حد):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {ALL_CURRENCIES.map((cur) => (
                      <div key={cur} className="bg-white border border-slate-200 rounded-lg p-1.5">
                        <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                          سقف {CURRENCY_NAMES[cur]} ({cur})
                        </label>
                        <div className="relative">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            dir="ltr"
                            value={newPartyCreditLimits[cur]}
                            onChange={(e) =>
                              setNewPartyCreditLimits((prev) => ({
                                ...prev,
                                [cur]: e.target.value,
                              }))
                            }
                            placeholder="0"
                            className="w-full px-2 py-1 font-mono-num border border-slate-300 rounded-md text-xs"
                          />
                          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] text-slate-400 pointer-events-none">
                            {CURRENCY_SYMBOLS[cur]}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Isolated 3-Currency Opening Balances */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="font-bold text-slate-800 text-[11px]">
                  الأرصدة الافتتاحية (مفصولة لكل عملة بدون خلط — اختياري):
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ALL_CURRENCIES.map((cur) => (
                    <div key={cur} className="bg-white border border-slate-200 rounded-lg p-2 space-y-1.5">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-[11px] text-slate-700">
                          {CURRENCY_NAMES[cur]} ({cur})
                        </span>
                      </div>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        dir="ltr"
                        value={newPartyOpenBal[cur]}
                        onChange={(e) =>
                          setNewPartyOpenBal((prev) => ({ ...prev, [cur]: e.target.value }))
                        }
                        placeholder="0"
                        className="w-full px-2 py-1.5 text-xs font-mono-num border border-slate-300 rounded-md"
                      />
                      <div className="grid grid-cols-2 gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            setNewPartyOpenDir((prev) => ({ ...prev, [cur]: 'debit' }))
                          }
                          className={`py-1 text-[10px] font-bold rounded ${
                            newPartyOpenDir[cur] === 'debit'
                              ? 'bg-red-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          عليه (مدين)
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setNewPartyOpenDir((prev) => ({ ...prev, [cur]: 'credit' }))
                          }
                          className={`py-1 text-[10px] font-bold rounded ${
                            newPartyOpenDir[cur] === 'credit'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          له (دائن)
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <label className="block font-bold text-slate-700 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={newPartyNotes}
                  onChange={(e) => setNewPartyNotes(e.target.value)}
                  placeholder="أي تفاصيل إضافية..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setNewPartyOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingNewParty || !newPartyName.trim()}
                className="px-5 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{savingNewParty ? 'جارٍ الحفظ...' : 'حفظ الحساب واختياره'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Warning Confirmation Modal Before Deleting a Repair Card */}
      {deleteConfirmRepair && onDeleteRepair && (
        <div className="fixed inset-0 z-[70] bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white border-2 border-red-300 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
            <div className="px-5 py-4 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-full bg-red-100 text-red-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-display text-sm font-bold text-red-900">
                    تحذير قبل حذف حركة الصيانة
                  </h3>
                  <p className="text-[11px] text-red-700">
                    هذا الإجراء نهائي ولا يمكن التراجع عنه بعد التنفيذ
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deletingRepair}
                onClick={() => setDeleteConfirmRepair(null)}
                className="p-1 text-red-700 hover:text-red-950"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              {deleteError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {deleteError}
                </div>
              )}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">رقم البطاقة:</span>
                  <span className="font-mono-num font-bold text-slate-900">
                    {deleteConfirmRepair.ticketNo}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">العميل / المورد:</span>
                  <span className="font-bold text-slate-900">
                    {deleteConfirmRepair.customerName}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">الجهاز:</span>
                  <span className="font-semibold text-slate-800">
                    {deleteConfirmRepair.deviceModel}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">الحالة والتكلفة:</span>
                  <span className="font-mono-num font-bold text-red-700" dir="ltr">
                    {formatMoney(
                      deleteConfirmRepair.totalCost,
                      deleteConfirmRepair.currency || settings.baseCurrency
                    )}{' '}
                    · {REPAIR_STATUS_LABELS[deleteConfirmRepair.status]}
                  </span>
                </div>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-950 leading-relaxed">
                سيقوم النظام عند التأكيد بما يلي:
                <ul className="list-disc pr-4 mt-1 space-y-0.5 text-[11px]">
                  <li>حذف بطاقة الصيانة نهائياً من السجل.</li>
                  <li>إرجاع قطع الغيار المصروفة للبطاقة (إن وُجدت) إلى المخزون تلقائياً.</li>
                  <li>عكس وحذف أي سندات قبض/إيراد مرتبطة بهذه البطاقة وإعادة تسوية الصندوق وحساب العميل.</li>
                </ul>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingRepair}
                onClick={() => setDeleteConfirmRepair(null)}
                className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إلغاء وتراجع
              </button>
              <button
                type="button"
                disabled={deletingRepair}
                onClick={() => void handleConfirmDeleteRepair()}
                className="px-4 py-2 text-xs font-bold bg-red-600 hover:bg-red-700 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{deletingRepair ? 'جارٍ الحذف...' : 'نعم، احذف الحركة نهائياً'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Edit Repair Card Modal (Edit ALL fields of any maintenance ticket) */}
      {editRepairTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSaveFullEditRepair}
            data-enter-scope="true"
            className="bg-white border border-slate-200 rounded-2xl w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-amber-800" />
                <div>
                  <h3 className="font-display text-base font-bold text-slate-900">
                    تعديل كافة معلومات بطاقة الصيانة{' '}
                    <span className="font-mono-num text-sky-700">{editRepairTarget.ticketNo}</span>
                  </h3>
                  <p className="text-[11px] text-amber-900">
                    يمكنك تعديل بيانات العميل، الجهاز، العطل، التشخيص، القطع، الفني، المواعيد، الحالة، والتكاليف
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditRepairTarget(null)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-600 hover:text-slate-900 rounded-lg hover:bg-amber-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs flex-1 overflow-y-auto">
              {editError && (
                <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                  {editError}
                </div>
              )}
              {/* Section 1: Ticket Type, Status & Customer */}
              <div className="space-y-3 pb-4 border-b border-slate-200">
                <div className="font-bold text-slate-900 text-xs">1. بيانات البطاقة والعميل</div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">نوع البطاقة</label>
                    <select
                      value={editCardType}
                      onChange={(e) => setEditCardType(e.target.value as RepairCardType)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-semibold"
                    >
                      {(Object.entries(REPAIR_CARD_TYPE_LABELS) as [RepairCardType, string][]).map(
                        ([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">حالة الصيانة</label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as RepairStatus)}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg font-semibold"
                    >
                      {(Object.entries(REPAIR_STATUS_LABELS) as [RepairStatus, string][]).map(
                        ([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        )
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      رقم البطاقة الأصلية (للضمان)
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={editParentTicketNo}
                      onChange={(e) => setEditParentTicketNo(e.target.value)}
                      placeholder="اختياري — مثل REP-0012"
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="font-medium text-slate-700">
                        ربط بحساب عميل أو مورد مسجل (أو إضافة حساب جديد)
                      </label>
                      <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                        {(
                          [
                            { id: 'all', label: 'الكل' },
                            { id: 'customer', label: 'عملاء' },
                            { id: 'supplier', label: 'موردين' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setEditPartyFilter(opt.id)}
                            className={`px-2 py-0.5 rounded font-bold transition-colors whitespace-nowrap ${
                              editPartyFilter === opt.id
                                ? 'bg-white text-slate-950 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="flex items-start gap-1.5">
                      <div className="flex-1 min-w-0">
                        <SearchableSelect
                          options={editPartyOptions}
                          value={editCustomerId}
                          onChange={(nextId) => {
                            setEditCustomerId(nextId);
                            const p = parties.find((x) => x.id === nextId);
                            if (p) {
                              setEditCustomerName(p.name);
                              if (p.phone) setEditCustomerPhone(p.phone);
                            }
                          }}
                          emptyOptionLabel="عميل / مورد عابر (بدون ربط بحساب)"
                          searchPlaceholder="ابحث باسم العميل أو المورد أو رقم الجوال..."
                        />
                      </div>
                      {onCreateParty && (
                        <button
                          type="button"
                          onClick={() =>
                            openNewPartyModal(
                              editCustomerName,
                              editPartyFilter === 'supplier' ? 'supplier' : 'customer'
                            )
                          }
                          className="px-3 py-2 text-xs font-bold bg-emerald-50 border border-emerald-300 text-emerald-800 rounded-lg hover:bg-emerald-100 inline-flex items-center gap-1 shrink-0"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>{editPartyFilter === 'supplier' ? 'مورد جديد' : 'حساب جديد'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">اسم العميل / المورد *</label>
                    <input
                      type="text"
                      required
                      value={editCustomerName}
                      onChange={(e) => setEditCustomerName(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      رقم جوال العميل / المورد
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="text"
                        dir="ltr"
                        value={editCustomerPhone}
                        onChange={(e) => setEditCustomerPhone(e.target.value)}
                        placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                        className="flex-1 min-w-0 px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      />
                      <ContactPickerButton
                        compact
                        countryCode={settings.whatsappCountryCode}
                        parties={parties}
                        label="جهات الاتصال"
                        onSelect={(picked) => {
                          const first = picked[0];
                          if (first) {
                            if (first.phone) setEditCustomerPhone(first.phone);
                            if (first.name && !editCustomerName.trim()) {
                              setEditCustomerName(first.name);
                            }
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Device & Fault Details */}
              <div className="space-y-3 pb-4 border-b border-slate-200">
                <div className="font-bold text-slate-900 text-xs">2. بيانات الجهاز والعطل والتشخيص</div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_DEVICE_BRANDS.map((qb) => (
                    <button
                      key={qb.label}
                      type="button"
                      onClick={() => {
                        setEditDeviceBrand(qb.brand);
                        if (!editDeviceModel.trim()) setEditDeviceModel(qb.defaultModel);
                      }}
                      className={`px-2 py-1 text-[11px] font-semibold rounded-md border ${
                        editDeviceBrand === qb.brand && qb.brand
                          ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {qb.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">الشركة / الماركة</label>
                    <input
                      type="text"
                      value={editDeviceBrand}
                      onChange={(e) => setEditDeviceBrand(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">موديل الجهاز *</label>
                    <input
                      type="text"
                      required
                      value={editDeviceModel}
                      onChange={(e) => setEditDeviceModel(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">IMEI / الرقم التسلسلي</label>
                    <input
                      type="text"
                      dir="ltr"
                      value={editImei}
                      onChange={(e) => setEditImei(e.target.value)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">رمز القفل / النمط</label>
                    <input
                      type="text"
                      value={editPasscode}
                      onChange={(e) => setEditPasscode(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block font-medium text-slate-700 mb-1">الملحقات المستلمة</label>
                    <input
                      type="text"
                      value={editAccessories}
                      onChange={(e) => setEditAccessories(e.target.value)}
                      placeholder="مثال: شريحة، كفر، بطارية، كرت ذاكرة..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-medium text-slate-700">العطل المبلّغ عنه *</label>
                  <div className="flex flex-wrap gap-1.5">
                    {QUICK_FAULT_TEMPLATES.map((tpl) => {
                      const active = editReportedFault
                        .split(' + ')
                        .map((s) => s.trim())
                        .includes(tpl);
                      return (
                        <button
                          key={tpl}
                          type="button"
                          onClick={() => toggleEditFaultTemplate(tpl)}
                          className={`px-2 py-0.5 text-[11px] rounded border ${
                            active
                              ? 'bg-amber-600 text-white border-amber-600 font-bold'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          {tpl}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    required
                    value={editReportedFault}
                    onChange={(e) => setEditReportedFault(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    التشخيص الفني / سبب عدم الإصلاح
                  </label>
                  <textarea
                    rows={2}
                    value={editTechnicalDiagnosis}
                    onChange={(e) => setEditTechnicalDiagnosis(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {/* Section 3: Technician, Dates & Warranty */}
              <div className="space-y-3 pb-4 border-b border-slate-200">
                <div className="font-bold text-slate-900 text-xs">3. الفني والمواعيد والكفالة</div>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">الفني المسؤول</label>
                    <input
                      type="text"
                      list="edit-repair-technicians-list"
                      value={editTechnicianName}
                      onChange={(e) => setEditTechnicianName(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                    />
                    <datalist id="edit-repair-technicians-list">
                      {(settings.technicians || []).map((t) => (
                        <option key={t} value={t} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">موعد التسليم المتوقع</label>
                    <input
                      type="date"
                      value={editExpectedDeliveryDate}
                      onChange={(e) => setEditExpectedDeliveryDate(e.target.value)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">تاريخ التسليم الفعلي</label>
                    <input
                      type="date"
                      value={editDeliveredAt}
                      onChange={(e) => setEditDeliveredAt(e.target.value)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">مدة الكفالة (أيام)</label>
                    <input
                      type="number"
                      min={0}
                      value={editWarrantyDays}
                      onChange={(e) => setEditWarrantyDays(Number(e.target.value) || 0)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* Section 4: Spare Parts, Costs & Notes */}
              <div className="space-y-3">
                <div className="font-bold text-slate-900 text-xs">
                  4. قطع الغيار والتكاليف والملاحظات
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <div className="font-semibold text-slate-800">
                    قطع الغيار المستبدلة ({editPartsUsed.length}) — يتعدل المخزون تلقائياً عند الإضافة أو الحذف
                  </div>
                  {editPartsUsed.map((sp, idx) => (
                    <div
                      key={`${sp.productId}_${idx}`}
                      className="grid grid-cols-12 gap-2 items-center bg-white border border-slate-200 rounded-lg p-2"
                    >
                      <div className="col-span-5 font-medium text-slate-900 truncate">
                        {sp.name}
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number"
                          min={1}
                          value={sp.qty}
                          onChange={(e) => {
                            const nextQty = Math.max(1, Number(e.target.value) || 1);
                            setEditPartsUsed((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, qty: nextQty } : item))
                            );
                          }}
                          className="w-full px-2 py-1 font-mono-num border border-slate-300 rounded text-center"
                          dir="ltr"
                        />
                      </div>
                      <div className="col-span-4">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={sp.price}
                          onChange={(e) => {
                            const nextPrice = Math.max(0, Number(e.target.value) || 0);
                            setEditPartsUsed((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, price: nextPrice } : item
                              )
                            );
                          }}
                          className="w-full px-2 py-1 font-mono-num border border-slate-300 rounded"
                          dir="ltr"
                        />
                      </div>
                      <div className="col-span-1 text-center">
                        <button
                          type="button"
                          onClick={() =>
                            setEditPartsUsed((prev) => prev.filter((_, i) => i !== idx))
                          }
                          title="إزالة القطعة وإرجاعها للمخزون"
                          className="p-1 text-red-600 hover:bg-red-50 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="flex gap-2 pt-1">
                    <SearchableSelect
                      options={sparePartOptions}
                      value={editPartPickerId}
                      onChange={setEditPartPickerId}
                      placeholder="ابحث لإضافة قطعة من أي مستودع (حتى بالسالب)..."
                      searchPlaceholder="ابحث باسم القطعة، المستودع، أو الباركود..."
                      className="flex-1"
                    />
                    <button
                      type="button"
                      disabled={!editPartPickerId}
                      onClick={handleAddEditPart}
                      className="px-3 py-2 bg-slate-900 text-white rounded-lg text-xs font-semibold disabled:opacity-40 whitespace-nowrap"
                    >
                      + إضافة قطعة
                    </button>
                  </div>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setEditShowServiceTiles((v) => !v)}
                      className="text-[11px] font-bold text-emerald-700 hover:underline"
                    >
                      {editShowServiceTiles
                        ? 'إخفاء مربعات الخدمات الجاهزة ▲'
                        : '+ إضافة من مربعات الخدمات الجاهزة ▼'}
                    </button>
                    {editShowServiceTiles && (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mt-2 max-h-48 overflow-y-auto">
                        {PRESET_REPAIR_SERVICE_TILES.map((tile) => {
                          const existing = editPartsUsed.find(
                            (p) => !p.productId && p.name === tile.title
                          );
                          const qty = existing?.qty || 0;
                          const displayPrice = getTilePriceInCurrency(
                            tile.basePrice,
                            editCurrency,
                            editExchangeRate
                          );
                          return (
                            <button
                              key={tile.id}
                              type="button"
                              onClick={() => {
                                setEditPartsUsed((prev) => {
                                  const idx = prev.findIndex(
                                    (p) => !p.productId && p.name === tile.title
                                  );
                                  if (idx >= 0) {
                                    return prev.map((it, i) =>
                                      i === idx ? { ...it, qty: it.qty + 1 } : it
                                    );
                                  }
                                  if (prev.length >= 20) return prev;
                                  return [
                                    ...prev,
                                    {
                                      productId: '',
                                      name: tile.title,
                                      qty: 1,
                                      cost: 0,
                                      price: displayPrice,
                                    },
                                  ];
                                });
                              }}
                              className={`p-2 rounded-lg border text-right text-[11px] flex items-center justify-between gap-1 transition-colors ${
                                qty > 0
                                  ? 'bg-emerald-50 border-emerald-500 text-emerald-950 font-bold'
                                  : 'bg-white border-slate-200 hover:border-slate-400 text-slate-800'
                              }`}
                            >
                              <span className="truncate">{tile.title}</span>
                              <span className="font-mono-num text-[10px] shrink-0" dir="ltr">
                                {qty > 0 ? `×${qty} ` : ''}
                                {formatMoney(displayPrice, editCurrency)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-slate-800">عملة البطاقة:</span>
                    <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5 text-[11px]">
                      {ALL_CURRENCIES.map((cur) => (
                        <button
                          key={cur}
                          type="button"
                          onClick={() => handleChangeEditCurrency(cur)}
                          className={`px-2.5 py-1 rounded-md font-bold transition-colors whitespace-nowrap ${
                            editCurrency === cur
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                          }`}
                        >
                          {CURRENCY_NAMES[cur]} ({cur})
                        </button>
                      ))}
                    </div>
                  </div>
                  {editCurrency !== settings.baseCurrency && (
                    <label className="inline-flex items-center gap-1.5 bg-white border border-amber-300 rounded-lg px-2.5 py-1 text-[11px]">
                      <span className="font-bold text-amber-900">سعر الصرف:</span>
                      <input
                        type="number"
                        min={0.01}
                        step="0.01"
                        dir="ltr"
                        value={editExchangeRate}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v > 0) setEditExchangeRate(v);
                        }}
                        className="w-16 font-mono-num font-bold text-center text-slate-900 focus:outline-none"
                      />
                      <span className="text-slate-500">{settings.baseCurrency}</span>
                    </label>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      التكلفة التقديرية ({editCurrency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={editEstimatedCost}
                      onChange={(e) => setEditEstimatedCost(Number(e.target.value) || 0)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      أجور الصيانة ({editCurrency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={editLaborCost}
                      onChange={(e) => setEditLaborCost(Number(e.target.value) || 0)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      dir="ltr"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      الدفعة المقدمة / المدفوع ({editCurrency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={editAdvancePaid}
                      onChange={(e) => setEditAdvancePaid(Number(e.target.value) || 0)}
                      className="w-full px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                      dir="ltr"
                    />
                  </div>
                </div>

                {(() => {
                  const pCost = Number(
                    editPartsUsed.reduce((s, p) => s + p.qty * p.price, 0).toFixed(2)
                  );
                  const previewTot =
                    pCost + editLaborCost > 0
                      ? Number((pCost + editLaborCost).toFixed(2))
                      : (Number(editEstimatedCost) || 0) > 0
                      ? Number((Number(editEstimatedCost) || 0).toFixed(2))
                      : Number(editRepairTarget.totalCost) || 0;
                  const previewRem = Number(Math.max(0, previewTot - editAdvancePaid).toFixed(2));
                  return (
                    <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl space-y-2">
                      <div className="grid grid-cols-4 gap-2 text-center">
                        <div>
                          <div className="text-[10px] text-slate-500">قطع الغيار</div>
                          <div className="font-mono-num font-bold text-slate-900" dir="ltr">
                            {formatMoney(pCost, editCurrency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">الإجمالي</div>
                          <div className="font-mono-num font-bold text-sky-900" dir="ltr">
                            {formatMoney(previewTot, editCurrency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">المدفوع</div>
                          <div className="font-mono-num font-bold text-emerald-700" dir="ltr">
                            {formatMoney(editAdvancePaid, editCurrency)}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] text-slate-500">المتبقي</div>
                          <div className="font-mono-num font-bold text-amber-700" dir="ltr">
                            {formatMoney(previewRem, editCurrency)}
                          </div>
                        </div>
                      </div>
                      {editCurrency !== settings.baseCurrency && previewTot > 0 && (
                        <div className="text-[11px] text-sky-900 font-mono-num text-center pt-1.5 border-t border-sky-200/80" dir="ltr">
                          المعادل ({settings.baseCurrency}): ≈{' '}
                          {formatMoney(convertToBase(previewTot, editExchangeRate), settings.baseCurrency)}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div>
                  <label className="block font-medium text-slate-700 mb-1">ملاحظات البطاقة</label>
                  <textarea
                    rows={2}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    placeholder="أي ملاحظات إضافية على بطاقة الصيانة..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={savingEditRepair}
                onClick={() => setEditRepairTarget(null)}
                className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={savingEditRepair || !editCustomerName.trim()}
                className="px-5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg disabled:opacity-50"
              >
                {savingEditRepair ? 'جارٍ الحفظ...' : 'حفظ كافة التعديلات'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
