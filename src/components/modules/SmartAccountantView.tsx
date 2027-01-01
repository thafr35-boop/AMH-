import {
  ChangeEvent,
  ClipboardEvent,
  FormEvent,
  KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ImeSafeTextarea, isImeComposingKeyEvent } from '../ImeSafeControls';
import {
  AlertCircle,
  ArrowUp,
  ArrowUpLeft,
  Brain,
  Check,
  CheckCheck,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  FileUp,
  ImagePlus,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Pencil,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import {
  Account,
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  computeNextReminderDate,
  convertToBase,
  CurrencyCode,
  DebtReminderChannel,
  DebtReminderFrequency,
  formatMoney,
  getCashboxAccountCode,
  getEffectiveRates,
  ImeiRecord,
  InstallmentContract,
  Invoice,
  InvoiceItem,
  InvoiceType,
  isCashboxType,
  NavSection,
  Party,
  PaymentMethod,
  Product,
  ProductCategory,
  RepairCard,
  RepairPart,
  RepairStatus,
  StaffActionPermissions,
  todayISO,
  Voucher,
  VoucherLine,
  WarehouseCode,
  WhatsAppGroupBotSettings,
  WorkspaceSettings,
} from '../../types/amh';
import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from '../../lib/appPackager';
import { auth } from '../../lib/firebase';
import { toUpperEnglishProductName } from '../../lib/productSearch';
import {
  computeAccountMultiCurrencyBalances,
  computeAllPartiesMultiCurrencyMap,
  SUPPORTED_CURRENCIES,
} from '../../lib/multiCurrencyStatement';
import {
  formatProposedActionMeta,
  ProposedErpAction,
  SmartAnalysisMode,
  SmartChatMessage,
} from '../../lib/smartAccountantTypes';
import { normalizeIsoDate } from '../../lib/docSorting';
import { resolveLatestSellingPriceInCurrency } from '../../lib/pricing';
import { PdfVoucherImportModal } from '../PdfVoucherImportModal';
import { SmartMarkdown } from '../SmartMarkdown';
import { WhatsAppGroupBotModal } from '../WhatsAppGroupBotModal';

function GeminiSparkleMark({ className = 'w-6 h-6', spin = false }: { className?: string; spin?: boolean }) {
  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={`${className} ${spin ? 'animate-spin' : ''}`}
    >
      <defs>
        <linearGradient id="gemini-sparkle-grad" x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1A73E8" />
          <stop offset="55%" stopColor="#4F46E5" />
          <stop offset="100%" stopColor="#7C3AED" />
        </linearGradient>
      </defs>
      <path
        d="M14 2C14.7 9.1 18.9 13.3 26 14C18.9 14.7 14.7 18.9 14 26C13.3 18.9 9.1 14.7 2 14C9.1 13.3 13.3 9.1 14 2Z"
        fill="url(#gemini-sparkle-grad)"
      />
    </svg>
  );
}

interface Props {
  accounts: Account[];
  parties: Party[];
  products: Product[];
  imeis: ImeiRecord[];
  invoices: Invoice[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  vouchers: Voucher[];
  settings: WorkspaceSettings;
  operatorName: string;
  isManager?: boolean;
  staffPermissions?: StaffActionPermissions;
  isOnline: boolean;
  onNavigate: (nav: NavSection) => void;
  onCreateRepair: (input: {
    cardType: 'device' | 'part' | 'warranty_return';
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
    notes?: string;
  }) => Promise<RepairCard | undefined>;
  onUpdateRepair: (
    repair: RepairCard,
    patch: {
      status?: RepairStatus;
      technicalDiagnosis?: string;
      technicianName?: string;
      laborCost?: number;
      partsUsed?: RepairPart[];
      warrantyDays?: number;
      expectedDeliveryDate?: string;
      notes?: string;
      deliveryPaymentMode?: 'cash' | 'credit';
      deliveryPaidAmount?: number;
    }
  ) => Promise<void>;
  onCreateInvoice: (input: {
    invoiceType: InvoiceType;
    paymentMethod: PaymentMethod;
    partyId?: string;
    partyName: string;
    partyPhone?: string;
    warehouse: WarehouseCode;
    cashbox?: CashboxType;
    currency?: CurrencyCode;
    exchangeRate?: number;
    items: InvoiceItem[];
    discount: number;
    taxRate: number;
    paidAmount: number;
    notes?: string;
    date?: string;
  }) => Promise<Invoice | null>;
  onCreateVoucher: (input: {
    voucherType: 'receipt' | 'payment' | 'journal' | 'opening';
    date: string;
    description: string;
    cashbox: CashboxType;
    currency?: CurrencyCode;
    nativeAmount?: number;
    partyId?: string;
    partyName?: string;
    partyPhone?: string;
    sourceRef?: string;
    lines: VoucherLine[];
  }) => Promise<Voucher | null>;
  onCreateParty: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onCreateProduct: (
    input: Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Product | null>;
  onUpdateProduct: (
    id: string,
    patch: Partial<Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onCreateInstallment: (input: {
    customerId?: string;
    customerName: string;
    customerPhone?: string;
    guarantorName?: string;
    guarantorPhone?: string;
    deviceName: string;
    imei?: string;
    totalPrice: number;
    downPayment: number;
    monthsCount: number;
    startDate?: string;
  }) => Promise<unknown>;
  onPayInstallment: (contract: InstallmentContract, installmentIndex: number) => Promise<void>;
  onAddImei: (input: {
    imei: string;
    productId: string;
    productName: string;
    purchasePrice: number;
    notes?: string;
  }) => Promise<unknown>;
  onPreviewInvoice?: (invoice: Invoice) => void;
  onWhatsAppInvoice?: (invoice: Invoice, autoTriggered?: boolean) => Promise<void> | void;
  onWhatsAppVoucher?: (voucher: Voucher, autoTriggered?: boolean) => Promise<void> | void;
  onSaveWhatsappGroupBot?: (next: WhatsAppGroupBotSettings) => Promise<void>;
  onOpenVouchersList?: () => void;
}

interface PendingAttachment {
  name: string;
  mimeType: string;
  base64: string;
  previewUrl?: string;
}

const AUDIT_PROMPTS: { label: string; prompt: string; requiresProfit?: boolean }[] = [
  {
    label: 'إغلاق اليوم المالي',
    prompt:
      'أعطني تقرير إغلاق اليوم المالي الشامل: مبيعات اليوم، التحصيلات والمصروفات، حركة الصناديق والمحافظ معزولة لكل عملة (يمني، سعودي، دولار)، وأهم التنبيهات العملية.',
  },
  {
    label: 'تدقيق الديون بكل عملة',
    prompt:
      'اعمل لي جدول تدقيق بأكبر العملاء المدينين مرتبين حسب الأولوية مع عرض رصيد كل عملة منفصلة (يمني / سعودي / دولار) دون خلط، وتوصية بخطة التحصيل.',
  },
  {
    label: 'الأرباح والأكثر مبيعاً',
    prompt:
      'حلّل أداء المبيعات والأرباح التقديرية خلال آخر 30 يوماً مع جدول بأكثر الأصناف مبيعاً وتوصيات لزيادة الربحية.',
    requiresProfit: true,
  },
  {
    label: 'نواقص المخزون والطلب',
    prompt:
      'اعرض لي جدولاً بالأصناف الناقصة أو التي وصلت للحد الأدنى في المخزون مع توصية بأولويات الشراء وإعادة التوريد.',
  },
  {
    label: 'حالة ورشة الصيانة',
    prompt:
      'أعطني تقريراً فورياً بحالة ورشة الصيانة: الأجهزة الجاهزة للتسليم والمبالغ المتبقية عليها، والأجهزة التي لا تزال قيد العمل.',
  },
];

const ACTION_PROMPTS: { label: string; prompt: string }[] = [
  {
    label: 'فاتورة صيانة جديدة',
    prompt:
      'أضف فاتورة صيانة للعميل أحمد علي رقم 771234567 جهاز ايفون 14 برو العطل تغيير شاشة التكلفة 35000 ريال ودفع مقدم 15000 ريال',
  },
  {
    label: 'سند قبض سريع',
    prompt: 'سجّل سند قبض من العميل محمد بمبلغ 50000 ريال يمني في الصندوق الرئيسي',
  },
  {
    label: 'تحويل بين الصناديق',
    prompt: 'حوّل مبلغ 100000 ريال يمني من الصندوق الرئيسي إلى حساب الكريمي',
  },
  {
    label: 'فاتورة مبيعات نقدية',
    prompt: 'أضف فاتورة مبيعات نقدية لعميل نقدي: شاحن أصلي العدد 2 السعر 6500 ريال',
  },
];

function normText(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function asNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function daysAgoISO(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().slice(0, 10);
}

function formatCompactMulti(map: Record<CurrencyCode, number>): string {
  const parts: string[] = [];
  for (const c of SUPPORTED_CURRENCIES) {
    const val = Number((map[c] || 0).toFixed(2));
    if (Math.abs(val) > 0.009) {
      parts.push(formatMoney(val, c));
    }
  }
  return parts.length > 0 ? parts.join(' | ') : formatMoney(0, 'YER');
}

async function prepareAttachmentFile(file: File): Promise<PendingAttachment> {
  const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
  if (mime === 'application/pdf') {
    if (file.size > 9 * 1024 * 1024) {
      throw new Error('حجم ملف PDF كبير جداً (الحد الأقصى 9 ميجابايت).');
    }
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const str = typeof reader.result === 'string' ? reader.result : '';
        const idx = str.indexOf(',');
        resolve(idx >= 0 ? str.slice(idx + 1) : str);
      };
      reader.onerror = () => reject(new Error('تعذر قراءة ملف PDF.'));
      reader.readAsDataURL(file);
    });
    return {
      name: file.name || 'document.pdf',
      mimeType: 'application/pdf',
      base64,
    };
  }

  // Compress images via offscreen canvas so camera/WhatsApp photos upload fast & stay sharp
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('تعذر قراءة الصورة المختارة.'));
    reader.readAsDataURL(file);
  });

  const compressedDataUrl = await new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const scale = maxDim / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });

  const commaIdx = compressedDataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? compressedDataUrl.slice(commaIdx + 1) : compressedDataUrl;
  return {
    name: file.name || 'receipt-image.jpg',
    mimeType: 'image/jpeg',
    base64,
    previewUrl: compressedDataUrl,
  };
}

export function SmartAccountantView({
  accounts,
  parties,
  products,
  imeis,
  invoices,
  repairs,
  installments,
  vouchers,
  settings,
  operatorName,
  isManager = true,
  staffPermissions,
  isOnline,
  onNavigate,
  onCreateRepair,
  onUpdateRepair,
  onCreateInvoice,
  onCreateVoucher,
  onCreateParty,
  onUpdateParty,
  onCreateProduct,
  onUpdateProduct,
  onCreateInstallment,
  onPayInstallment,
  onAddImei,
  onPreviewInvoice,
  onWhatsAppInvoice,
  onWhatsAppVoucher,
  onSaveWhatsappGroupBot,
  onOpenVouchersList,
}: Props) {
  const canViewCostAndProfit = staffPermissions?.canViewCostAndProfit ?? true;

  const historyStorageKey = useMemo(() => {
    const safeComp = normText(settings.companyName || 'amh').replace(/[^a-z0-9\u0600-\u06ff]+/g, '_');
    const safeOp = normText(operatorName || 'admin').replace(/[^a-z0-9\u0600-\u06ff]+/g, '_');
    return `amh_smart_chat_v2_${safeComp}_${safeOp}`;
  }, [settings.companyName, operatorName]);

  const buildWelcomeMessage = (): SmartChatMessage => ({
    id: 'welcome',
    role: 'model',
    timestamp: new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }),
    text: `مرحباً **${operatorName || 'بك'}**! أنا **المحاسب الذكي** في نظام **${settings.companyName}** — مطّلع لحظياً على جميع أرصدة الصناديق والعملاء بكل عملة (يمني / سعودي / دولار) والمخزون وورشة الصيانة.\n\n### ماذا يمكنني أن أنجز لك الآن؟\n- **تنفيذ العمليات مباشرة**: فواتير مبيعات ومشتريات، سندات قبض وصرف، تحويل بين الصناديق والمحافظ، قيود يومية، كروت صيانة وتسليم، عقود تقسيط، وأصناف المخزون — مع إشعار تأكيد الحفظ **(نعم / لا)**.\n- **قراءة صور الفواتير والحوالات**: أرفق أو الصق (\`Ctrl+V\`) صورة فاتورة مورد أو إشعار حوالة (الكريمي، جوالي، جيب، فلوسك، ون كاش) وسأقرؤها وأجهّز قيدها تلقائياً.\n- **التدقيق والتحليل المالي**: استخدم أزرار التدقيق السريع أعلاه أو فعّل وضع **التدقيق المعمّق** لتقارير الأرباح والديون والسيولة.`,
  });

  const [messages, setMessages] = useState<SmartChatMessage[]>(() => {
    if (typeof window === 'undefined') return [buildWelcomeMessage()];
    try {
      const raw = window.localStorage.getItem(historyStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as SmartChatMessage[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore storage parse error
    }
    return [buildWelcomeMessage()];
  });

  const [analysisMode, setAnalysisMode] = useState<SmartAnalysisMode>(() => {
    if (typeof window === 'undefined') return 'fast';
    try {
      return window.localStorage.getItem('amh_smart_analysis_mode_v1') === 'deep' ? 'deep' : 'fast';
    } catch {
      return 'fast';
    }
  });

  const [promptTab, setPromptTab] = useState<'audit' | 'actions'>('audit');
  const [input, setInput] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [attachmentError, setAttachmentError] = useState('');
  const [sending, setSending] = useState(false);
  const [batchExecuting, setBatchExecuting] = useState(false);
  const [listening, setListening] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [voiceInterimText, setVoiceInterimText] = useState('');
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [autoExecuteVoice, setAutoExecuteVoice] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = window.localStorage.getItem('amh_smart_voice_auto_exec_v1');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [lastCreatedInvoice, setLastCreatedInvoice] = useState<Invoice | null>(null);
  const [pdfVoucherModalOpen, setPdfVoucherModalOpen] = useState(false);
  const [groupBotModalOpen, setGroupBotModalOpen] = useState(false);
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [showQuickPromptsDrawer, setShowQuickPromptsDrawer] = useState(false);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const speechRecRef = useRef<{ stop: () => void } | null>(null);
  const voiceInterimRef = useRef<string>('');
  const cancelRecordingRef = useRef<boolean>(false);
  const executingActionIdsRef = useRef<Set<string>>(new Set());

  // Persist chat history cleanly (excluding heavy base64 previewUrl strings)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const compact = messages.slice(-35).map((m) => ({
        ...m,
        attachment: m.attachment
          ? { name: m.attachment.name, mimeType: m.attachment.mimeType }
          : undefined,
      }));
      window.localStorage.setItem(historyStorageKey, JSON.stringify(compact));
    } catch {
      // ignore storage quota errors
    }
  }, [messages, historyStorageKey]);

  const handleToggleAnalysisMode = (mode: SmartAnalysisMode) => {
    setAnalysisMode(mode);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('amh_smart_analysis_mode_v1', mode);
      } catch {
        // ignore
      }
    }
  };

  const handleToggleAutoExecuteVoice = (enabled: boolean) => {
    setAutoExecuteVoice(enabled);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem('amh_smart_voice_auto_exec_v1', enabled ? '1' : '0');
      } catch {
        // ignore
      }
    }
  };

  useEffect(() => {
    if (!listening) {
      setRecordingSec(0);
      return;
    }
    const timer = window.setInterval(() => {
      setRecordingSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [listening]);

  useEffect(() => {
    return () => {
      try {
        speechRecRef.current?.stop();
      } catch {
        // ignore
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  // All currently pending actions waiting for user confirmation
  const pendingActionEntries = useMemo(() => {
    const list: { messageId: string; action: ProposedErpAction }[] = [];
    for (const msg of messages) {
      if (!msg.actions) continue;
      for (const act of msg.actions) {
        if (act.status === 'pending' || act.status === 'saving') {
          list.push({ messageId: msg.id, action: act });
        }
      }
    }
    return list;
  }, [messages]);

  // Comprehensive Multi-Currency Financial Intelligence computed live from ERP data
  const financialIntel = useMemo(() => {
    const today = todayISO();
    const d7 = daysAgoISO(7);
    const d30 = daysAgoISO(30);
    const rates = getEffectiveRates(settings);

    // 1. Exact unmixed multi-currency balances for every cashbox
    const cashboxDetails = ALL_CASHBOXES.map((cb) => {
      const code = CASHBOX_ACCOUNT_CODES[cb];
      const acc = accounts.find((a) => a.code === code);
      const multi = computeAccountMultiCurrencyBalances(acc, vouchers, invoices, settings, code);
      return {
        key: cb,
        code,
        name: acc?.name || CASHBOX_LABELS[cb],
        YER: multi.YER.closingBalance,
        SAR: multi.SAR.closingBalance,
        USD: multi.USD.closingBalance,
      };
    });

    const totalCashByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    for (const cb of cashboxDetails) {
      totalCashByCur.YER += cb.YER;
      totalCashByCur.SAR += cb.SAR;
      totalCashByCur.USD += cb.USD;
    }

    // 2. Exact unmixed multi-currency balances for every party
    const partyStmtMap = computeAllPartiesMultiCurrencyMap(parties, invoices, vouchers, settings, {
      includeDetails: false,
    });
    const partyBalances = parties.map((p) => {
      const stmt = partyStmtMap.get(p.id);
      const byCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
      if (stmt) {
        for (const s of stmt.currencySummaries) {
          byCur[s.currency] = s.closingBalance;
        }
      }
      const approxBase =
        byCur.YER + byCur.SAR * (rates.SAR || 140) + byCur.USD * (rates.USD || 533);
      return {
        party: p,
        balances: byCur,
        approxBase: Number(approxBase.toFixed(2)),
      };
    });

    const customerDebtByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    const supplierPayableByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    let debtorsCount = 0;
    let creditorsCount = 0;

    for (const pb of partyBalances) {
      const isCust = pb.party.partyType === 'customer' || pb.party.partyType === 'both';
      const isSup = pb.party.partyType === 'supplier' || pb.party.partyType === 'both';
      if (isCust) {
        let hasDebt = false;
        for (const c of SUPPORTED_CURRENCIES) {
          if (pb.balances[c] > 0.01) {
            customerDebtByCur[c] += pb.balances[c];
            hasDebt = true;
          }
        }
        if (hasDebt) debtorsCount += 1;
      }
      if (isSup) {
        let hasCredit = false;
        for (const c of SUPPORTED_CURRENCIES) {
          if (pb.balances[c] < -0.01) {
            supplierPayableByCur[c] += Math.abs(pb.balances[c]);
            hasCredit = true;
          }
        }
        if (hasCredit) creditorsCount += 1;
      }
    }

    // 3. Sales, purchases, profit, & top sellers across Today / 7d / 30d
    let todaySalesBase = 0;
    let todaySalesCount = 0;
    let weekSalesBase = 0;
    let monthSalesBase = 0;
    let monthPurchasesBase = 0;
    let monthGrossProfitBase = 0;
    const productSalesAgg = new Map<string, { name: string; qty: number; revenueBase: number; profitBase: number }>();

    for (const inv of invoices) {
      if (!inv || (inv as { isDeleted?: boolean }).isDeleted === true || inv.status === 'cancelled') {
        continue;
      }
      const totalBase = convertToBase(inv.total, inv.exchangeRate);
      if (inv.invoiceType === 'sale') {
        if (inv.date === today) {
          todaySalesBase += totalBase;
          todaySalesCount += 1;
        }
        if (inv.date >= d7) weekSalesBase += totalBase;
        if (inv.date >= d30) {
          monthSalesBase += totalBase;
          const invCostBase = (inv.items || []).reduce(
            (s, it) => s + convertToBase((it.costPrice || 0) * it.qty, inv.exchangeRate),
            0
          );
          monthGrossProfitBase += Math.max(0, totalBase - invCostBase);
          for (const it of inv.items || []) {
            const key = it.productId || it.name;
            const prev = productSalesAgg.get(key) || {
              name: it.name,
              qty: 0,
              revenueBase: 0,
              profitBase: 0,
            };
            const rev = convertToBase(it.total, inv.exchangeRate);
            const cost = convertToBase((it.costPrice || 0) * it.qty, inv.exchangeRate);
            prev.qty += it.qty;
            prev.revenueBase += rev;
            prev.profitBase += Math.max(0, rev - cost);
            productSalesAgg.set(key, prev);
          }
        }
      } else if (inv.invoiceType === 'purchase' && inv.date >= d30) {
        monthPurchasesBase += totalBase;
      }
    }

    let todayReceiptsBase = 0;
    let todayPaymentsBase = 0;
    let monthExpensesBase = 0;
    for (const v of vouchers) {
      if (!v || (v as { isDeleted?: boolean }).isDeleted === true || v.status === 'reversed') {
        continue;
      }
      if (v.date === today) {
        if (v.voucherType === 'receipt') todayReceiptsBase += v.totalAmount;
        if (v.voucherType === 'payment') todayPaymentsBase += v.totalAmount;
      }
      if (v.date >= d30 && v.voucherType === 'payment') {
        const isExpense = (v.lines || []).some((l) => l.accountCode.startsWith('5'));
        if (isExpense) monthExpensesBase += v.totalAmount;
      }
    }

    const topSellers30d = Array.from(productSalesAgg.values())
      .sort((a, b) => b.revenueBase - a.revenueBase)
      .slice(0, 10)
      .map((x) => ({
        name: x.name,
        qty: x.qty,
        revenueBase: Number((Number(x.revenueBase) || 0).toFixed(2)),
        ...(canViewCostAndProfit ? { profitBase: Number((Number(x.profitBase) || 0).toFixed(2)) } : {}),
      }));

    const lowStockItems = products
      .filter((p) => p.stockQty <= p.minStock)
      .sort((a, b) => a.stockQty - b.stockQty);

    const openRepairs = repairs.filter((r) => r.status !== 'delivered' && r.status !== 'unrepairable');
    const readyRepairs = repairs.filter((r) => r.status === 'ready');
    const overdueInstallments = installments.filter(
      (c) => c.status !== 'completed' && c.nextDueDate && c.nextDueDate <= today
    );

    return {
      today,
      rates,
      cashboxDetails,
      totalCashByCur,
      partyBalances,
      customerDebtByCur,
      supplierPayableByCur,
      debtorsCount,
      creditorsCount,
      todaySalesBase: Number(todaySalesBase.toFixed(2)),
      todaySalesCount,
      weekSalesBase: Number(weekSalesBase.toFixed(2)),
      monthSalesBase: Number(monthSalesBase.toFixed(2)),
      monthPurchasesBase: Number(monthPurchasesBase.toFixed(2)),
      monthGrossProfitBase: Number(monthGrossProfitBase.toFixed(2)),
      todayReceiptsBase: Number(todayReceiptsBase.toFixed(2)),
      todayPaymentsBase: Number(todayPaymentsBase.toFixed(2)),
      monthExpensesBase: Number(monthExpensesBase.toFixed(2)),
      topSellers30d,
      lowStockItems,
      openRepairs,
      readyRepairs,
      overdueInstallments,
    };
  }, [accounts, parties, products, invoices, repairs, installments, vouchers, settings, canViewCostAndProfit]);

  // Prompt-aware dynamic snapshot builder so entities mentioned by user are ALWAYS included
  const buildDynamicSnapshot = (userPrompt: string) => {
    const tokens = normText(userPrompt)
      .split(/[\s,،.:;!?()[\]{}"']+/)
      .filter((t) => t.length >= 2);

    const scoreMatch = (text: string) => {
      if (tokens.length === 0) return 0;
      const n = normText(text);
      let s = 0;
      for (const tok of tokens) {
        if (n.includes(tok)) s += tok.length >= 4 ? 3 : 1;
      }
      return s;
    };

    const sortedParties = [...financialIntel.partyBalances]
      .sort((a, b) => {
        const sa = scoreMatch(`${a.party.name} ${a.party.phone || ''}`);
        const sb = scoreMatch(`${b.party.name} ${b.party.phone || ''}`);
        if (sb !== sa) return sb - sa;
        return Math.abs(b.approxBase) - Math.abs(a.approxBase);
      })
      .slice(0, 75)
      .map((pb) => ({
        name: pb.party.name,
        type: pb.party.partyType,
        phone: pb.party.phone || '',
        balancesByCurrency: pb.balances,
      }));

    const sortedProducts = [...products]
      .sort((a, b) => {
        const sa = scoreMatch(`${a.name} ${a.sku || ''} ${a.brand || ''}`);
        const sb = scoreMatch(`${b.name} ${b.sku || ''} ${b.brand || ''}`);
        if (sb !== sa) return sb - sa;
        return b.stockQty - a.stockQty;
      })
      .slice(0, 85)
      .map((p) => ({
        name: p.name,
        sku: p.sku,
        ...(canViewCostAndProfit ? { cost: p.costPrice } : {}),
        retail: p.retailPrice,
        stock: p.stockQty,
        minStock: p.minStock,
        warehouse: p.warehouse,
      }));

    const topDebtors = [...financialIntel.partyBalances]
      .filter(
        (pb) =>
          (pb.party.partyType === 'customer' || pb.party.partyType === 'both') &&
          (pb.balances.YER > 0.01 || pb.balances.SAR > 0.01 || pb.balances.USD > 0.01)
      )
      .sort((a, b) => b.approxBase - a.approxBase)
      .slice(0, 18)
      .map((pb) => ({
        name: pb.party.name,
        phone: pb.party.phone || '',
        balances: pb.balances,
        reminder: pb.party.debtReminderFrequency || 'none',
      }));

    const topCreditors = [...financialIntel.partyBalances]
      .filter(
        (pb) =>
          (pb.party.partyType === 'supplier' || pb.party.partyType === 'both') &&
          (pb.balances.YER < -0.01 || pb.balances.SAR < -0.01 || pb.balances.USD < -0.01)
      )
      .sort((a, b) => a.approxBase - b.approxBase)
      .slice(0, 10)
      .map((pb) => ({
        name: pb.party.name,
        phone: pb.party.phone || '',
        owedByUs: {
          YER: pb.balances.YER < 0 ? Number(Math.abs(pb.balances.YER).toFixed(2)) : 0,
          SAR: pb.balances.SAR < 0 ? Number(Math.abs(pb.balances.SAR).toFixed(2)) : 0,
          USD: pb.balances.USD < 0 ? Number(Math.abs(pb.balances.USD).toFixed(2)) : 0,
        },
      }));

    return {
      companyName: settings.companyName,
      baseCurrency: settings.baseCurrency,
      approvedExchangeRates: financialIntel.rates,
      taxRate: settings.taxRate,
      technicians: settings.technicians || [],
      kpis: {
        todayDate: financialIntel.today,
        todaySalesBase: financialIntel.todaySalesBase,
        todaySalesCount: financialIntel.todaySalesCount,
        todayReceiptsBase: financialIntel.todayReceiptsBase,
        todayPaymentsBase: financialIntel.todayPaymentsBase,
        last7DaysSalesBase: financialIntel.weekSalesBase,
        last30DaysSalesBase: financialIntel.monthSalesBase,
        ...(canViewCostAndProfit
          ? {
              last30DaysPurchasesBase: financialIntel.monthPurchasesBase,
              last30DaysEstimatedGrossProfitBase: financialIntel.monthGrossProfitBase,
              last30DaysExpensesBase: financialIntel.monthExpensesBase,
            }
          : {}),
        totalCashboxesByCurrency: financialIntel.totalCashByCur,
        totalCustomerDebtsByCurrency: financialIntel.customerDebtByCur,
        debtorsCount: financialIntel.debtorsCount,
        totalSupplierPayablesByCurrency: financialIntel.supplierPayableByCur,
        creditorsCount: financialIntel.creditorsCount,
        productsCount: products.length,
        lowStockCount: financialIntel.lowStockItems.length,
        openRepairsCount: financialIntel.openRepairs.length,
        readyRepairsCount: financialIntel.readyRepairs.length,
        activeInstallmentsCount: installments.filter((c) => c.status !== 'completed').length,
        overdueInstallmentsCount: financialIntel.overdueInstallments.length,
        imeisInStock: imeis.filter((i) => i.status === 'in_stock').length,
      },
      cashboxesByCurrency: financialIntel.cashboxDetails,
      topDebtors,
      topCreditors,
      topSellers30d: financialIntel.topSellers30d,
      lowStockItems: financialIntel.lowStockItems.slice(0, 25).map((p) => ({
        name: p.name,
        sku: p.sku,
        stock: p.stockQty,
        minStock: p.minStock,
        ...(canViewCostAndProfit ? { cost: p.costPrice } : {}),
        retail: p.retailPrice,
      })),
      parties: sortedParties,
      products: sortedProducts,
      chartOfAccounts: accounts.slice(0, 45).map((a) => ({
        code: a.code,
        name: a.name,
        type: a.type,
      })),
      activeRepairs: financialIntel.openRepairs.slice(0, 30).map((r) => ({
        ticketNo: r.ticketNo,
        customer: r.customerName,
        phone: r.customerPhone || '',
        device: `${r.deviceBrand || ''} ${r.deviceModel}`.trim(),
        fault: r.reportedFault,
        status: r.status,
        technician: r.technicianName || '',
        total: r.totalCost,
        paid: r.advancePaid,
        remaining: Math.max(0, r.totalCost - r.advancePaid),
      })),
      activeInstallments: installments
        .filter((c) => c.status !== 'completed')
        .slice(0, 20)
        .map((c) => ({
          contractNo: c.contractNo,
          customer: c.customerName,
          device: c.deviceName,
          remaining: c.remainingTotal,
          nextDueDate: c.nextDueDate || '',
          monthly: c.monthlyAmount,
        })),
      recentInvoices: invoices
        .filter(
          (i) => i && (i as { isDeleted?: boolean }).isDeleted !== true && i.status !== 'cancelled'
        )
        .slice(0, 15)
        .map((i) => ({
          no: i.invoiceNo,
          type: i.invoiceType,
          party: i.partyName,
          total: i.total,
          paid: i.paidAmount,
          currency: i.currency,
          date: i.date,
        })),
      recentVouchers: vouchers
        .filter(
          (v) => v && (v as { isDeleted?: boolean }).isDeleted !== true && v.status !== 'reversed'
        )
        .slice(0, 15)
        .map((v) => {
          const lineNative = (v.lines || []).find(
            (l) => typeof l.nativeAmount === 'number' && l.nativeAmount > 0
          )?.nativeAmount;
          return {
            no: v.voucherNo,
            type: v.voucherType,
            party: v.partyName || '',
            amount: lineNative ?? v.totalAmount,
            currency: v.currency || settings.baseCurrency,
            desc: v.description,
            date: v.date,
          };
        }),
    };
  };

  const updateActionStatus = (
    messageId: string,
    actionId: string,
    patch: Partial<ProposedErpAction>
  ) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== messageId || !m.actions) return m;
        return {
          ...m,
          actions: m.actions.map((a) => (a.id === actionId ? { ...a, ...patch } : a)),
        };
      })
    );
  };

  const resolveAccountRef = (rawRef: string, fallbackCode: string, fallbackName: string) => {
    const clean = asStr(rawRef);
    if (!clean) return { code: fallbackCode, name: fallbackName };
    const codeMatch = clean.match(/\b(\d{4})\b/);
    if (codeMatch) {
      const byCode = accounts.find((a) => a.code === codeMatch[1]);
      if (byCode) return { code: byCode.code, name: byCode.name };
    }
    const q = normText(clean);
    const byName = accounts.find(
      (a) => normText(a.name) === q || normText(a.name).includes(q) || q.includes(normText(a.name))
    );
    if (byName) return { code: byName.code, name: byName.name };
    // Match cashbox keywords
    for (const cb of ALL_CASHBOXES) {
      if (q.includes(normText(CASHBOX_LABELS[cb])) || q === cb) {
        const cbCode = getCashboxAccountCode(cb);
        const acc = accounts.find((a) => a.code === cbCode);
        return { code: cbCode, name: acc?.name || CASHBOX_LABELS[cb] };
      }
    }
    return { code: fallbackCode, name: clean };
  };

  const findMatchingParty = (rawName: string): Party | undefined => {
    const q = normText(rawName);
    if (!q) return undefined;
    return (
      parties.find((p) => normText(p.name) === q) ||
      parties.find((p) => {
        const pn = normText(p.name);
        return Boolean(pn) && (pn.includes(q) || (q.length >= 3 && pn.length >= 3 && q.includes(pn)));
      })
    );
  };

  const executeProposedAction = async (messageId: string, action: ProposedErpAction) => {
    if (
      action.status === 'saving' ||
      action.status === 'saved' ||
      executingActionIdsRef.current.has(action.id)
    ) {
      return;
    }
    executingActionIdsRef.current.add(action.id);
    updateActionStatus(messageId, action.id, { status: 'saving' });
    const args = action.args;

    try {
      switch (action.toolName) {
        case 'create_repair_card': {
          const customerName = asStr(args.customerName, 'عميل ورشة');
          const matchedParty = parties.find(
            (p) =>
              normText(p.name) === normText(customerName) ||
              normText(p.name).includes(normText(customerName))
          );
          const partsRaw = Array.isArray(args.partsUsed)
            ? (args.partsUsed as { name?: string; qty?: number; price?: number }[])
            : [];
          const partsUsed: RepairPart[] = partsRaw
            .filter((p) => asStr(p.name))
            .map((p) => {
              const pName = asStr(p.name);
              const matchedProd = products.find((pr) =>
                normText(pr.name).includes(normText(pName))
              );
              return {
                productId: matchedProd?.id || '',
                name: pName,
                qty: Math.max(1, asNum(p.qty, 1)),
                price: Math.max(0, asNum(p.price, matchedProd?.retailPrice ?? 0)),
                cost: matchedProd?.costPrice ?? 0,
              };
            });
          const partsSum = partsUsed.reduce((s, p) => s + p.qty * p.price, 0);
          const est = Math.max(0, asNum(args.estimatedCost, 0));
          const labor =
            args.laborCost !== undefined
              ? Math.max(0, asNum(args.laborCost, 0))
              : Math.max(0, est - partsSum);
          const effectiveEstimated = est > 0 ? est : labor + partsSum;
          const cardTypeRaw = asStr(args.cardType, 'device');
          const cardType: 'device' | 'part' | 'warranty_return' =
            cardTypeRaw === 'part' || cardTypeRaw === 'warranty_return' ? cardTypeRaw : 'device';

          const created = await onCreateRepair({
            cardType,
            customerId: matchedParty?.id,
            customerName: matchedParty?.name || customerName,
            customerPhone: asStr(args.customerPhone, matchedParty?.phone || ''),
            deviceBrand: asStr(args.deviceBrand),
            deviceModel: asStr(args.deviceModel, 'جهاز'),
            imei: asStr(args.imei),
            passcode: asStr(args.passcode),
            accessoriesReceived: asStr(args.accessoriesReceived),
            reportedFault: asStr(args.reportedFault, 'صيانة عامة'),
            technicalDiagnosis: asStr(args.technicalDiagnosis),
            technicianName: asStr(args.technicianName, settings.technicians?.[0] || ''),
            estimatedCost: effectiveEstimated,
            laborCost: labor,
            advancePaid: Math.max(0, asNum(args.advancePaid, 0)),
            warrantyDays: Math.max(0, Math.round(asNum(args.warrantyDays, 7))),
            partsUsed,
            expectedDeliveryDate: asStr(args.expectedDeliveryDate),
            notes: asStr(args.notes),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'maintenance',
            resultMessage: `تم حفظ فاتورة الصيانة بنجاح${
              created?.ticketNo ? ` برقم (${created.ticketNo})` : ''
            } للعميل ${matchedParty?.name || customerName}.`,
          });
          return;
        }

        case 'deliver_or_update_repair': {
          const query = normText(asStr(args.ticketNoOrCustomer));
          const target = repairs.find(
            (r) =>
              normText(r.ticketNo) === query ||
              normText(r.customerName).includes(query) ||
              normText(r.deviceModel).includes(query)
          );
          if (!target) {
            throw new Error(
              `لم يتم العثور على كرت صيانة مطابق لـ "${asStr(args.ticketNoOrCustomer)}".`
            );
          }
          const validStatuses: RepairStatus[] = [
            'received',
            'diagnosing',
            'waiting_parts',
            'in_progress',
            'ready',
            'delivered',
            'unrepairable',
          ];
          const rawStatus = asStr(args.status, 'delivered') as RepairStatus;
          const nextStatus: RepairStatus = validStatuses.includes(rawStatus)
            ? rawStatus
            : 'delivered';
          const modeRaw = asStr(args.deliveryPaymentMode);
          const deliveryPaymentMode =
            nextStatus === 'delivered'
              ? modeRaw === 'credit'
                ? 'credit'
                : 'cash'
              : undefined;

          await onUpdateRepair(target, {
            status: nextStatus,
            ...(args.laborCost !== undefined
              ? { laborCost: Math.max(0, asNum(args.laborCost, target.laborCost)) }
              : {}),
            ...(asStr(args.technicalDiagnosis)
              ? { technicalDiagnosis: asStr(args.technicalDiagnosis) }
              : {}),
            ...(asStr(args.notes) ? { notes: asStr(args.notes) } : {}),
            ...(deliveryPaymentMode ? { deliveryPaymentMode } : {}),
            ...(deliveryPaymentMode === 'credit'
              ? { deliveryPaidAmount: Math.max(0, asNum(args.deliveryPaidAmount, 0)) }
              : {}),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'maintenance',
            resultMessage: `تم تحديث كرت الصيانة (${target.ticketNo}) للعميل ${target.customerName} بنجاح.`,
          });
          return;
        }

        case 'create_invoice': {
          const rawType = asStr(args.invoiceType, 'sale') as InvoiceType;
          const invoiceType: InvoiceType = [
            'sale',
            'purchase',
            'sale_return',
            'purchase_return',
          ].includes(rawType)
            ? rawType
            : 'sale';
          const partyName = asStr(args.partyName, 'عميل نقدي').trim() || 'عميل نقدي';
          const matchedParty = parties.find(
            (p) =>
              normText(p.name) === normText(partyName) ||
              normText(p.name).includes(normText(partyName))
          );
          const isCashWalkIn =
            !matchedParty &&
            (partyName.replace(/\s+/g, ' ') === 'عميل نقدي' ||
              partyName.replace(/\s+/g, ' ') === 'مورد نقدي');
          const rawPay = asStr(args.paymentMethod, isCashWalkIn ? 'cash' : 'credit') as PaymentMethod;
          const parsedPay: PaymentMethod = ['cash', 'card', 'credit', 'installment'].includes(
            rawPay
          )
            ? rawPay
            : isCashWalkIn
            ? 'cash'
            : 'credit';
          const paymentMethod: PaymentMethod =
            isCashWalkIn && parsedPay !== 'card' ? 'cash' : parsedPay;

          const rawItems = Array.isArray(args.items)
            ? (args.items as { name?: string; qty?: number; unitPrice?: number; imei?: string }[])
            : [];
          if (rawItems.length === 0) {
            throw new Error('لا توجد أصناف محددة داخل الفاتورة.');
          }

          const curRaw = asStr(args.currency, settings.baseCurrency).toUpperCase() as CurrencyCode;
          const currency: CurrencyCode = ['YER', 'SAR', 'USD'].includes(curRaw)
            ? curRaw
            : settings.baseCurrency;
          const rates = getEffectiveRates(settings);
          const invRate = currency === settings.baseCurrency ? 1 : rates[currency] || 1;

          const resolvedItems: InvoiceItem[] = [];
          for (const rawIt of rawItems) {
            const itemName = asStr(rawIt.name, 'صنف');
            const qty = Math.max(1, asNum(rawIt.qty, 1));
            const existing = products.find(
              (p) =>
                p.warehouse !== 'mohsen' &&
                (normText(p.name) === normText(itemName) ||
                  normText(p.name).includes(normText(itemName)))
            );
            let productId = existing?.id || '';
            let sku = existing?.sku || '';
            const fallbackSalePrice = existing
              ? resolveLatestSellingPriceInCurrency(
                  existing,
                  invoices,
                  settings,
                  currency,
                  invRate,
                  matchedParty?.priceTier || 'retail'
                )
              : 0;
            const unitPrice = Math.max(
              0,
              asNum(
                rawIt.unitPrice,
                invoiceType === 'purchase'
                  ? currency === settings.baseCurrency
                    ? existing?.costPrice ?? 0
                    : Number(((existing?.costPrice ?? 0) / invRate).toFixed(2))
                  : fallbackSalePrice
              )
            );
            const unitPriceBase = convertToBase(unitPrice, invRate);
            const costPriceBase =
              invoiceType === 'purchase'
                ? existing?.costPrice ?? 0
                : existing?.costPrice ?? unitPriceBase;

            if (!productId) {
              const createdProd = await onCreateProduct({
                name: toUpperEnglishProductName(itemName),
                sku: `AI-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
                barcode: '',
                category: 'electronics',
                brand: '',
                warehouse: 'main',
                unit: 'قطعة',
                requiresImei: Boolean(asStr(rawIt.imei)),
                costPrice: unitPriceBase,
                retailPrice: unitPriceBase,
                semiWholesalePrice: unitPriceBase,
                wholesalePrice: unitPriceBase,
                stockQty: 0,
                minStock: 2,
                warrantyMonths: 0,
              });
              if (createdProd) {
                productId = createdProd.id;
                sku = createdProd.sku;
              }
            }

            resolvedItems.push({
              productId: productId || `ai_${Date.now()}`,
              name: existing?.name || itemName,
              sku,
              qty,
              unitPrice,
              costPrice: costPriceBase,
              ...(asStr(rawIt.imei) ? { imei: asStr(rawIt.imei) } : {}),
              total: Number((qty * unitPrice).toFixed(2)),
            });
          }

          const subtotal = resolvedItems.reduce((s, i) => s + i.total, 0);
          const discount = Math.max(0, asNum(args.discount, 0));
          const net = Math.max(0, subtotal - discount);
          const isCreditReturnAi =
            !isCashWalkIn &&
            (invoiceType === 'sale_return' || invoiceType === 'purchase_return') &&
            (paymentMethod === 'credit' || paymentMethod === 'installment');
          const paidAmount = isCreditReturnAi
            ? 0
            : isCashWalkIn && paymentMethod === 'cash'
            ? net
            : args.paidAmount !== undefined
            ? Math.max(0, asNum(args.paidAmount, 0))
            : paymentMethod === 'credit'
            ? 0
            : net;

          const warehouse: WarehouseCode = 'main';
          const cbRaw = asStr(args.cashbox, paymentMethod === 'card' ? 'bank' : 'main');
          const cashbox: CashboxType = isCashboxType(cbRaw) ? cbRaw : 'main';

          const createdInv = await onCreateInvoice({
            invoiceType,
            paymentMethod,
            partyId: matchedParty?.id,
            partyName: matchedParty?.name || partyName,
            partyPhone: asStr(args.partyPhone, matchedParty?.phone || ''),
            warehouse,
            cashbox,
            currency,
            exchangeRate: rates[currency] || 1,
            items: resolvedItems,
            discount,
            taxRate: settings.taxRate || 0,
            paidAmount,
            notes: asStr(args.notes),
            date: normalizeIsoDate(args.date, todayISO()),
          });

          if (!createdInv) {
            throw new Error('تعذر حفظ الفاتورة في النظام — يرجى المحاولة مرة أخرى.');
          }
          setLastCreatedInvoice(createdInv);
          if (settings.whatsappAutoSendInvoices !== false && onWhatsAppInvoice) {
            void onWhatsAppInvoice(createdInv, true);
          }
          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'invoices',
            resultMessage: `تم حفظ وترحيل الفاتورة بنجاح${
              createdInv.invoiceNo ? ` برقم (${createdInv.invoiceNo})` : ''
            } بمبلغ ${formatMoney(net, currency)}.`,
          });
          return;
        }

        case 'create_receipt_voucher': {
          const partyName = asStr(args.partyName, 'عميل');
          const amount = Math.max(0, asNum(args.amount, 0));
          if (amount <= 0) throw new Error('المبلغ المقبوض يجب أن يكون أكبر من صفر.');
          const baseCur = settings.baseCurrency || 'YER';
          const curRaw = asStr(args.currency, baseCur).toUpperCase() as CurrencyCode;
          const vCurrency: CurrencyCode = ['YER', 'SAR', 'USD'].includes(curRaw)
            ? curRaw
            : baseCur;
          const rates = getEffectiveRates(settings);
          const baseVal =
            vCurrency === baseCur ? amount : convertToBase(amount, Number(rates[vCurrency]) || 1);

          const matchedParty = findMatchingParty(partyName);
          const cbRaw = asStr(args.cashbox, 'main');
          const cashbox: CashboxType = isCashboxType(cbRaw) ? cbRaw : 'main';
          const cashCode = getCashboxAccountCode(cashbox);
          const cashName =
            accounts.find((a) => a.code === cashCode)?.name || CASHBOX_LABELS[cashbox];
          const isMainCash = cashbox === 'main';
          const partyAccCode =
            matchedParty?.accountCode || (matchedParty?.partyType === 'supplier' ? '2101' : '1201');
          const safeDate = normalizeIsoDate(args.date, todayISO());

          const created = await onCreateVoucher({
            voucherType: 'receipt',
            date: safeDate,
            description: asStr(args.description, `سند قبض من ${matchedParty?.name || partyName}`),
            cashbox,
            currency: vCurrency,
            nativeAmount: amount,
            partyId: matchedParty?.id,
            partyName: matchedParty?.name || partyName,
            partyPhone: matchedParty?.phone,
            lines: [
              {
                accountCode: cashCode,
                accountName: cashName,
                debit: baseVal,
                credit: 0,
                currency: isMainCash ? 'YER' : vCurrency,
                nativeAmount: isMainCash ? baseVal : amount,
              },
              {
                accountCode: partyAccCode,
                accountName:
                  partyAccCode === '2101'
                    ? `ذمم الموردين — ${matchedParty?.name || partyName}`
                    : `ذمم العملاء — ${matchedParty?.name || partyName}`,
                debit: 0,
                credit: baseVal,
                currency: vCurrency,
                nativeAmount: amount,
                ...(matchedParty ? { partyId: matchedParty.id, partyName: matchedParty.name } : {}),
              },
            ],
          });

          if (!created) {
            throw new Error('تعذر حفظ سند القبض في دفتر السندات — يرجى التأكد من الجلسة والمحاولة مجدداً.');
          }

          if (settings.whatsappAutoSendVouchers !== false && onWhatsAppVoucher) {
            void onWhatsAppVoucher(created, true);
          }

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'accounting',
            resultMessage: `تم حفظ وترحيل سند القبض${
              created.voucherNo ? ` (${created.voucherNo})` : ''
            } بمبلغ ${formatMoney(amount, vCurrency)} من ${matchedParty?.name || partyName} في دفتر السندات.`,
          });
          return;
        }

        case 'create_payment_voucher': {
          const payeeName = asStr(args.payeeName, 'مصروف عام');
          const amount = Math.max(0, asNum(args.amount, 0));
          if (amount <= 0) throw new Error('المبلغ المصروف يجب أن يكون أكبر من صفر.');
          const baseCur = settings.baseCurrency || 'YER';
          const curRaw = asStr(args.currency, baseCur).toUpperCase() as CurrencyCode;
          const vCurrency: CurrencyCode = ['YER', 'SAR', 'USD'].includes(curRaw)
            ? curRaw
            : baseCur;
          const rates = getEffectiveRates(settings);
          const baseVal =
            vCurrency === baseCur ? amount : convertToBase(amount, Number(rates[vCurrency]) || 1);

          const matchedParty = findMatchingParty(payeeName);
          const isPartySettlement = Boolean(args.isSupplierPayment) || Boolean(matchedParty);
          const partyAccCode = matchedParty
            ? matchedParty.accountCode || (matchedParty.partyType === 'supplier' ? '2101' : '1201')
            : isPartySettlement
            ? '2101'
            : '5201';
          const cbRaw = asStr(args.cashbox, 'main');
          const cashbox: CashboxType = isCashboxType(cbRaw) ? cbRaw : 'main';
          const cashCode = getCashboxAccountCode(cashbox);
          const cashName =
            accounts.find((a) => a.code === cashCode)?.name || CASHBOX_LABELS[cashbox];
          const isMainCash = cashbox === 'main';
          const safeDate = normalizeIsoDate(args.date, todayISO());

          const created = await onCreateVoucher({
            voucherType: 'payment',
            date: safeDate,
            description: asStr(args.description, `سند صرف — ${matchedParty?.name || payeeName}`),
            cashbox,
            currency: vCurrency,
            nativeAmount: amount,
            partyId: matchedParty?.id,
            partyName: matchedParty?.name || payeeName,
            partyPhone: matchedParty?.phone,
            lines: [
              {
                accountCode: partyAccCode,
                accountName: matchedParty
                  ? `${matchedParty.partyType === 'supplier' ? 'ذمم الموردين' : 'ذمم العملاء'} — ${matchedParty.name}`
                  : isPartySettlement
                  ? `ذمم الموردين — ${payeeName}`
                  : `مصروفات تشغيلية — ${payeeName}`,
                debit: baseVal,
                credit: 0,
                currency: vCurrency,
                nativeAmount: amount,
                ...(matchedParty ? { partyId: matchedParty.id, partyName: matchedParty.name } : {}),
              },
              {
                accountCode: cashCode,
                accountName: cashName,
                debit: 0,
                credit: baseVal,
                currency: isMainCash ? 'YER' : vCurrency,
                nativeAmount: isMainCash ? baseVal : amount,
              },
            ],
          });

          if (!created) {
            throw new Error('تعذر حفظ سند الصرف في دفتر السندات — يرجى التأكد من الجلسة والمحاولة مجدداً.');
          }

          if (matchedParty && settings.whatsappAutoSendVouchers !== false && onWhatsAppVoucher) {
            void onWhatsAppVoucher(created, true);
          }

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'accounting',
            resultMessage: `تم حفظ وترحيل سند الصرف${
              created.voucherNo ? ` (${created.voucherNo})` : ''
            } بمبلغ ${formatMoney(amount, vCurrency)} في دفتر السندات.`,
          });
          return;
        }

        case 'transfer_between_cashboxes': {
          const fromRaw = asStr(args.fromCashbox, 'main');
          const toRaw = asStr(args.toCashbox, 'bank');
          const fromCb: CashboxType = isCashboxType(fromRaw) ? fromRaw : 'main';
          const toCb: CashboxType = isCashboxType(toRaw) ? toRaw : 'bank';
          if (fromCb === toCb) {
            throw new Error('لا يمكن التحويل من وإلى نفس الصندوق.');
          }
          const amount = Math.max(0, asNum(args.amount, 0));
          if (amount <= 0) throw new Error('المبلغ المحوّل يجب أن يكون أكبر من صفر.');
          const baseCur = settings.baseCurrency || 'YER';
          const curRaw = asStr(args.currency, baseCur).toUpperCase() as CurrencyCode;
          const vCurrency: CurrencyCode = ['YER', 'SAR', 'USD'].includes(curRaw)
            ? curRaw
            : baseCur;
          const rates = getEffectiveRates(settings);
          const baseVal =
            vCurrency === baseCur ? amount : convertToBase(amount, Number(rates[vCurrency]) || 1);

          const fromCode = getCashboxAccountCode(fromCb);
          const toCode = getCashboxAccountCode(toCb);
          const fromName = accounts.find((a) => a.code === fromCode)?.name || CASHBOX_LABELS[fromCb];
          const toName = accounts.find((a) => a.code === toCode)?.name || CASHBOX_LABELS[toCb];
          const safeDate = normalizeIsoDate(args.date, todayISO());

          const created = await onCreateVoucher({
            voucherType: 'journal',
            sourceRef: 'TRANSFER',
            date: safeDate,
            description: asStr(args.description, `تحويل نقدي من ${fromName} إلى ${toName}`),
            cashbox: toCb,
            currency: vCurrency,
            nativeAmount: amount,
            lines: [
              {
                accountCode: toCode,
                accountName: toName,
                debit: baseVal,
                credit: 0,
                currency: vCurrency,
                nativeAmount: amount,
              },
              {
                accountCode: fromCode,
                accountName: fromName,
                debit: 0,
                credit: baseVal,
                currency: vCurrency,
                nativeAmount: amount,
              },
            ],
          });

          if (!created) {
            throw new Error('تعذر حفظ سند التحويل النقدي — يرجى المحاولة مجدداً.');
          }

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'accounting',
            resultMessage: `تم تنفيذ التحويل النقدي${
              created.voucherNo ? ` (${created.voucherNo})` : ''
            } بمبلغ ${formatMoney(amount, vCurrency)} من ${fromName} إلى ${toName} في دفتر السندات.`,
          });
          return;
        }

        case 'create_journal_entry': {
          const amount = Math.max(0, asNum(args.amount, 0));
          if (amount <= 0) throw new Error('مبلغ القيد يجب أن يكون أكبر من صفر.');
          const baseCur = settings.baseCurrency || 'YER';
          const curRaw = asStr(args.currency, baseCur).toUpperCase() as CurrencyCode;
          const vCurrency: CurrencyCode = ['YER', 'SAR', 'USD'].includes(curRaw)
            ? curRaw
            : baseCur;
          const rates = getEffectiveRates(settings);
          const baseVal =
            vCurrency === baseCur ? amount : convertToBase(amount, Number(rates[vCurrency]) || 1);

          const debitAcc = resolveAccountRef(asStr(args.debitAccount), '5201', 'مصروفات تشغيلية');
          const creditAcc = resolveAccountRef(asStr(args.creditAccount), '1101', 'الصندوق الرئيسي');
          const partyName = asStr(args.partyName);
          const matchedParty = partyName ? findMatchingParty(partyName) : undefined;
          const partyLineMatch = (code: string) =>
            Boolean(matchedParty) &&
            (code === '1201' || code === '2101' || (matchedParty?.accountCode && code === matchedParty.accountCode));
          const safeDate = normalizeIsoDate(args.date, todayISO());

          const created = await onCreateVoucher({
            voucherType: 'journal',
            date: safeDate,
            description: asStr(args.description, 'قيد يومي محاسبي'),
            cashbox: 'main',
            currency: vCurrency,
            nativeAmount: amount,
            partyId: matchedParty?.id,
            partyName: matchedParty?.name || (partyName || undefined),
            partyPhone: matchedParty?.phone,
            lines: [
              {
                accountCode: debitAcc.code,
                accountName: debitAcc.name,
                debit: baseVal,
                credit: 0,
                currency: vCurrency,
                nativeAmount: amount,
                ...(matchedParty && partyLineMatch(debitAcc.code)
                  ? { partyId: matchedParty.id, partyName: matchedParty.name }
                  : {}),
              },
              {
                accountCode: creditAcc.code,
                accountName: creditAcc.name,
                debit: 0,
                credit: baseVal,
                currency: vCurrency,
                nativeAmount: amount,
                ...(matchedParty && partyLineMatch(creditAcc.code) && !partyLineMatch(debitAcc.code)
                  ? { partyId: matchedParty.id, partyName: matchedParty.name }
                  : {}),
              },
            ],
          });

          if (!created) {
            throw new Error('تعذر حفظ القيد اليومي في دفتر السندات — يرجى المحاولة مجدداً.');
          }

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'accounting',
            resultMessage: `تم حفظ وترحيل القيد اليومي${
              created.voucherNo ? ` (${created.voucherNo})` : ''
            } بمبلغ ${formatMoney(amount, vCurrency)} في دفتر السندات.`,
          });
          return;
        }

        case 'create_party': {
          const rawType = asStr(args.partyType, 'customer');
          const partyType =
            rawType === 'supplier' || rawType === 'both' ? rawType : 'customer';
          const rawTier = asStr(args.priceTier, 'retail');
          const priceTier =
            rawTier === 'wholesale' || rawTier === 'semi_wholesale' ? rawTier : 'retail';

          const created = await onCreateParty({
            name: asStr(args.name, 'طرف جديد'),
            partyType,
            category: asStr(args.category, 'عام'),
            phone: asStr(args.phone),
            email: '',
            address: asStr(args.address),
            accountCode: partyType === 'supplier' ? '2101' : '1201',
            priceTier,
            creditLimit: Math.max(0, asNum(args.creditLimit, 0)),
            loyaltyPoints: 0,
            balance: isManager ? asNum(args.balance, 0) : 0,
            notes: asStr(args.notes),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'parties',
            resultMessage: `تمت إضافة "${created?.name || asStr(args.name)}" بنجاح إلى دليل العملاء والموردين.`,
          });
          return;
        }

        case 'create_product': {
          const catRaw = asStr(args.category, 'electronics') as ProductCategory;
          const category: ProductCategory = [
            'smartphone',
            'electronics',
            'spare_part',
            'accessory',
          ].includes(catRaw)
            ? catRaw
            : 'electronics';
          const whRaw = asStr(args.warehouse, 'main') as WarehouseCode;
          const warehouse: WarehouseCode = whRaw === 'mohsen' ? 'mohsen' : 'main';
          const costPrice = Math.max(0, asNum(args.costPrice, 0));
          const retailPrice = Math.max(0, asNum(args.retailPrice, costPrice));
          const wholesalePrice = Math.max(0, asNum(args.wholesalePrice, retailPrice));

          const created = await onCreateProduct({
            name: toUpperEnglishProductName(asStr(args.name, 'صنف جديد')),
            sku:
              asStr(args.sku) ||
              `PRD-${Date.now().toString().slice(-5)}-${Math.floor(Math.random() * 90 + 10)}`,
            barcode: asStr(args.barcode),
            category,
            brand: asStr(args.brand),
            warehouse,
            unit: 'قطعة',
            requiresImei: Boolean(args.requiresImei ?? category === 'smartphone'),
            costPrice,
            retailPrice,
            semiWholesalePrice: Number(((retailPrice + wholesalePrice) / 2).toFixed(2)),
            wholesalePrice,
            stockQty: Math.max(0, asNum(args.stockQty, 0)),
            minStock: 2,
            warrantyMonths: Math.max(0, Math.round(asNum(args.warrantyMonths, 0))),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'inventory',
            resultMessage: `تم حفظ الصنف "${created?.name || asStr(args.name)}" في المخزون بنجاح.`,
          });
          return;
        }

        case 'update_product': {
          const query = normText(asStr(args.productNameOrSku));
          const target = products.find(
            (p) =>
              normText(p.sku) === query ||
              normText(p.name) === query ||
              normText(p.name).includes(query)
          );
          if (!target) {
            throw new Error(`لم يتم العثور على صنف مطابق لـ "${asStr(args.productNameOrSku)}".`);
          }
          await onUpdateProduct(target.id, {
            ...(args.costPrice !== undefined
              ? { costPrice: Math.max(0, asNum(args.costPrice, target.costPrice)) }
              : {}),
            ...(args.retailPrice !== undefined
              ? { retailPrice: Math.max(0, asNum(args.retailPrice, target.retailPrice)) }
              : {}),
            ...(args.wholesalePrice !== undefined
              ? { wholesalePrice: Math.max(0, asNum(args.wholesalePrice, target.wholesalePrice ?? 0)) }
              : {}),
            ...(args.stockQty !== undefined
              ? { stockQty: Math.max(0, asNum(args.stockQty, target.stockQty)) }
              : {}),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'inventory',
            resultMessage: `تم تحديث بيانات الصنف "${target.name}" بنجاح.`,
          });
          return;
        }

        case 'create_installment_contract': {
          const customerName = asStr(args.customerName, 'عميل تقسيط');
          const matchedParty = parties.find(
            (p) =>
              normText(p.name) === normText(customerName) ||
              normText(p.name).includes(normText(customerName))
          );
          await onCreateInstallment({
            customerId: matchedParty?.id,
            customerName: matchedParty?.name || customerName,
            customerPhone: asStr(args.customerPhone, matchedParty?.phone || ''),
            guarantorName: asStr(args.guarantorName),
            guarantorPhone: asStr(args.guarantorPhone),
            deviceName: asStr(args.deviceName, 'جهاز'),
            imei: asStr(args.imei),
            totalPrice: Math.max(0, asNum(args.totalPrice, 0)),
            downPayment: Math.max(0, asNum(args.downPayment, 0)),
            monthsCount: Math.max(1, Math.round(asNum(args.monthsCount, 6))),
            startDate: asStr(args.startDate, todayISO()),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'installments',
            resultMessage: `تم إنشاء عقد التقسيط للعميل ${matchedParty?.name || customerName} بنجاح.`,
          });
          return;
        }

        case 'pay_installment': {
          const query = normText(asStr(args.contractNoOrCustomer));
          const target = installments.find(
            (c) =>
              c.status !== 'completed' &&
              (normText(c.contractNo) === query || normText(c.customerName).includes(query))
          );
          if (!target) {
            throw new Error(
              `لم يتم العثور على عقد تقسيط نشط مطابق لـ "${asStr(args.contractNoOrCustomer)}".`
            );
          }
          const reqIdx = args.installmentIndex ? Math.round(asNum(args.installmentIndex)) : 0;
          const nextItem =
            (reqIdx > 0
              ? target.schedule.find((s) => s.index === reqIdx && s.status !== 'paid')
              : null) || target.schedule.find((s) => s.status !== 'paid');
          if (!nextItem) {
            throw new Error('جميع أقساط هذا العقد مسددة بالفعل.');
          }
          await onPayInstallment(target, nextItem.index);

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'installments',
            resultMessage: `تم تسديد القسط رقم (${nextItem.index}) للعقد (${target.contractNo}) بنجاح.`,
          });
          return;
        }

        case 'add_imei_record': {
          const pName = asStr(args.productName, 'جهاز');
          const matchedProd = products.find((p) => normText(p.name).includes(normText(pName)));
          await onAddImei({
            imei: asStr(args.imei),
            productId: matchedProd?.id || '',
            productName: matchedProd?.name || pName,
            purchasePrice: Math.max(0, asNum(args.costPrice, matchedProd?.costPrice ?? 0)),
            notes: `تمت الإضافة عبر المحاسب الذكي`,
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'imeis',
            resultMessage: `تم تسجيل رقم IMEI (${asStr(args.imei)}) بنجاح.`,
          });
          return;
        }

        case 'update_debt_reminder': {
          const q = normText(asStr(args.customerName));
          const target = parties.find(
            (p) => normText(p.name) === q || normText(p.name).includes(q)
          );
          if (!target) {
            throw new Error(`لم يتم العثور على عميل باسم "${asStr(args.customerName)}".`);
          }
          const freqRaw = asStr(args.frequency, 'weekly') as DebtReminderFrequency;
          const freq: DebtReminderFrequency = [
            'none',
            'daily',
            'every_2_days',
            'weekly',
            'monthly',
          ].includes(freqRaw)
            ? freqRaw
            : 'weekly';
          const chRaw = asStr(args.channel, 'whatsapp') as DebtReminderChannel;
          const channel: DebtReminderChannel = ['whatsapp', 'sms', 'both'].includes(chRaw)
            ? chRaw
            : 'whatsapp';

          await onUpdateParty(target.id, {
            debtReminderFrequency: freq,
            debtReminderChannel: channel,
            nextReminderDate: freq === 'none' ? '' : computeNextReminderDate(todayISO(), freq),
          });

          updateActionStatus(messageId, action.id, {
            status: 'saved',
            targetNav: 'collections',
            resultMessage: `تم تحديث جدول تذكير الديون للعميل "${target.name}" بنجاح.`,
          });
          return;
        }

        default:
          throw new Error(`أداة غير معروفة: ${action.toolName}`);
      }
    } catch (err) {
      updateActionStatus(messageId, action.id, {
        status: 'error',
        resultMessage: err instanceof Error ? err.message : 'تعذر تنفيذ العملية.',
      });
    } finally {
      executingActionIdsRef.current.delete(action.id);
    }
  };

  const cancelProposedAction = (messageId: string, actionId: string) => {
    updateActionStatus(messageId, actionId, {
      status: 'cancelled',
      resultMessage: 'تم إلغاء العملية ولم يتم الحفظ بناءً على اختيارك.',
    });
  };

  const executeAllPendingActions = async () => {
    if (batchExecuting || pendingActionEntries.length === 0) return;
    setBatchExecuting(true);
    try {
      const snapshot = [...pendingActionEntries];
      for (const entry of snapshot) {
        if (entry.action.status === 'pending') {
          await executeProposedAction(entry.messageId, entry.action);
        }
      }
    } finally {
      setBatchExecuting(false);
    }
  };

  const cancelAllPendingActions = () => {
    for (const entry of pendingActionEntries) {
      if (entry.action.status === 'pending') {
        cancelProposedAction(entry.messageId, entry.action.id);
      }
    }
  };

  const handleSelectAttachment = async (file: File | null | undefined) => {
    if (!file) return;
    setAttachmentError('');
    try {
      const prepared = await prepareAttachmentFile(file);
      setPendingAttachment(prepared);
      textareaRef.current?.focus();
    } catch (err) {
      setAttachmentError(err instanceof Error ? err.message : 'تعذر تجهيز الملف المرفق.');
    }
  };

  const handleFileInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    void handleSelectAttachment(file);
  };

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void handleSelectAttachment(file);
          return;
        }
      }
    }
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(msgId);
      window.setTimeout(() => {
        setCopiedMsgId((curr) => (curr === msgId ? null : curr));
      }, 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const sendPrompt = async (
    promptText: string,
    options?: {
      audioBase64?: string;
      audioMimeType?: string;
      voiceHintText?: string;
      isVoiceCommand?: boolean;
      modeOverride?: SmartAnalysisMode;
    }
  ) => {
    const clean = promptText.trim();
    const hasAudio = Boolean(options?.audioBase64);
    const activeAttachment = !hasAudio ? pendingAttachment : null;
    if ((!clean && !hasAudio && !activeAttachment) || sending) return;

    const effectiveMode: SmartAnalysisMode = options?.modeOverride || analysisMode;
    const nowLabel = new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' });
    const userMsgId = `usr_${Date.now()}`;
    const displayText = hasAudio
      ? `🎤 أمر صوتي قيد الترجمة والفهم...${
          options?.voiceHintText ? `\n(${options.voiceHintText})` : ''
        }`
      : clean ||
        `📎 تحليل المستند المرفق (${activeAttachment?.name || 'صورة'}) وتجهيز العملية المحاسبية المناسبة.`;

    const userMsg: SmartChatMessage = {
      id: userMsgId,
      role: 'user',
      text: displayText,
      timestamp: nowLabel,
      analysisMode: effectiveMode,
      ...(activeAttachment
        ? {
            attachment: {
              name: activeAttachment.name,
              mimeType: activeAttachment.mimeType,
              previewUrl: activeAttachment.previewUrl,
            },
          }
        : {}),
    };

    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!hasAudio) {
      setInput('');
      setPendingAttachment(null);
      setAttachmentError('');
    }

    if (!isOnline) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'model',
          timestamp: nowLabel,
          isError: true,
          text: 'المحاسب الذكي يحتاج اتصالاً بالإنترنت لتنفيذ التحليل وقراءة الأوامر. يمكنك متابعة العمل في باقي أقسام النظام أوفلاين وسيعود المحاسب الذكي فوراً عند عودة الاتصال.',
        },
      ]);
      return;
    }

    setSending(true);
    try {
      const apiHistory = nextHistory
        .filter((m) => m.id !== 'welcome' && !m.isError)
        .map((m) => ({
          role: m.role,
          text: m.id === userMsgId && hasAudio ? options?.voiceHintText || 'أمر صوتي' : m.text,
        }));

      const dynamicSnapshot = buildDynamicSnapshot(
        clean || options?.voiceHintText || activeAttachment?.name || ''
      );

      const requestBody = JSON.stringify({
        messages: apiHistory,
        systemSnapshot: dynamicSnapshot,
        operatorName,
        isManager,
        canViewCostAndProfit,
        todayDate: todayISO(),
        analysisMode: effectiveMode,
        ...(hasAudio
          ? {
              audioBase64: options?.audioBase64,
              audioMimeType: options?.audioMimeType || 'audio/webm',
              voiceHintText: options?.voiceHintText || '',
            }
          : {}),
        ...(activeAttachment
          ? {
              attachmentBase64: activeAttachment.base64,
              attachmentMimeType: activeAttachment.mimeType,
              attachmentName: activeAttachment.name,
            }
          : {}),
      });

      const isLocalDesktop =
        typeof window !== 'undefined' &&
        (window.location.protocol === 'file:' ||
          window.location.hostname === 'localhost' ||
          window.location.hostname === '127.0.0.1');

      let idToken = '';
      try {
        idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      } catch {
        idToken = '';
      }
      const reqHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
      };

      let res: Response;
      try {
        res = await fetch('/api/smart-accountant', {
          method: 'POST',
          credentials: 'same-origin',
          headers: reqHeaders,
          body: requestBody,
        });
      } catch (localFetchErr) {
        if (!isLocalDesktop) throw localFetchErr;
        res = await fetch(`${AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN}/api/smart-accountant`, {
          method: 'POST',
          headers: reqHeaders,
          body: requestBody,
        });
      }

      if (
        !res.ok &&
        isLocalDesktop &&
        (res.status === 404 || res.status === 502 || res.status === 503)
      ) {
        try {
          res = await fetch(`${AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN}/api/smart-accountant`, {
            method: 'POST',
            headers: reqHeaders,
            body: requestBody,
          });
        } catch {
          // Keep original response if fallback fails
        }
      }

      const rawBody = await res.text();
      let payload: {
        reply?: string;
        transcribedText?: string;
        proposedActions?: { id: string; toolName: string; args: Record<string, unknown> }[];
        error?: string;
      } = {};

      try {
        payload = rawBody ? (JSON.parse(rawBody) as typeof payload) : {};
      } catch {
        const looksHtml = /^\s*<!doctype|^\s*<html/i.test(rawBody);
        throw new Error(
          looksHtml
            ? 'تعذر الوصول إلى خادم المحاسب الذكي. يرجى تحديث الصفحة وإعادة المحاولة.'
            : `استجابة غير متوقعة من الخادم (HTTP ${res.status}). يرجى المحاولة مرة أخرى.`
        );
      }

      if (!res.ok || payload.error) {
        throw new Error(payload.error || `خطأ خادم (${res.status})`);
      }

      if (payload.transcribedText) {
        const translatedText = payload.transcribedText;
        setMessages((prev) =>
          prev.map((m) =>
            m.id === userMsgId
              ? {
                  ...m,
                  text: `🎤 أمر صوتي مُفرَّغ:\n«${translatedText}»`,
                }
              : m
          )
        );
      }

      const actions: ProposedErpAction[] = (payload.proposedActions || []).map((a) => ({
        id: a.id,
        toolName: a.toolName,
        args: a.args || {},
        status: 'pending',
      }));

      const aiMsgId = `ai_${Date.now()}`;
      const shouldAutoExecuteNow =
        Boolean(options?.isVoiceCommand || hasAudio) && autoExecuteVoice && actions.length > 0;

      setMessages((prev) => [
        ...prev,
        {
          id: aiMsgId,
          role: 'model',
          analysisMode: effectiveMode,
          text: shouldAutoExecuteNow
            ? `${payload.reply || 'تم فهم الأمر الصوتي بنجاح.'}\n\n⚡ جارٍ التنفيذ والحفظ التلقائي للأمر الصوتي...`
            : payload.reply || 'تم تجهيز ردك.',
          timestamp: new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }),
          actions: actions.length > 0 ? actions : undefined,
        },
      ]);

      if (shouldAutoExecuteNow) {
        for (const act of actions) {
          await executeProposedAction(aiMsgId, act);
        }
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err_${Date.now()}`,
          role: 'model',
          isError: true,
          timestamp: new Date().toLocaleTimeString('ar-SA', { hour: '2-digit', minute: '2-digit' }),
          text: err instanceof Error ? err.message : 'تعذر التواصل مع المحاسب الذكي حالياً.',
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  const handleComposerKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeComposingKeyEvent(e)) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && (input.trim() || pendingAttachment)) {
        void sendPrompt(input);
      }
    }
  };

  const blobToBase64 = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = res.indexOf(',');
        resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
      };
      reader.onerror = () => reject(new Error('تعذر قراءة التسجيل الصوتي.'));
      reader.readAsDataURL(blob);
    });

  const startBrowserSpeechPreview = () => {
    if (typeof window === 'undefined') return;
    const win = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
        onerror: (() => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
      };
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) return;
    try {
      const rec = new SpeechRec();
      rec.lang = 'ar-SA';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < (event.results?.length || 0); i++) {
          const t = event.results[i]?.[0]?.transcript || '';
          if (t) parts.push(t);
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          voiceInterimRef.current = combined;
          setVoiceInterimText(combined);
        }
      };
      rec.onerror = () => {};
      rec.onend = () => {};
      rec.start();
      speechRecRef.current = rec;
    } catch {
      // Ignore if SpeechRecognition is unavailable
    }
  };

  const stopVoiceRecordingAndExecute = () => {
    cancelRecordingRef.current = false;
    try {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
    } catch {
      // ignore
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    } else {
      setListening(false);
      const fallbackText = voiceInterimRef.current.trim();
      if (fallbackText) {
        void sendPrompt(fallbackText, { isVoiceCommand: true });
      }
    }
  };

  const cancelVoiceRecording = () => {
    cancelRecordingRef.current = true;
    try {
      speechRecRef.current?.stop();
      speechRecRef.current = null;
    } catch {
      // ignore
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    audioChunksRef.current = [];
    voiceInterimRef.current = '';
    setVoiceInterimText('');
    setListening(false);
  };

  const toggleVoiceInput = async () => {
    if (typeof window === 'undefined' || sending) return;
    if (listening) {
      stopVoiceRecordingAndExecute();
      return;
    }

    cancelRecordingRef.current = false;
    voiceInterimRef.current = '';
    setVoiceInterimText('');
    audioChunksRef.current = [];

    if (navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        const preferredMime =
          typeof MediaRecorder !== 'undefined' &&
          typeof MediaRecorder.isTypeSupported === 'function'
            ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) =>
                MediaRecorder.isTypeSupported(m)
              ) || ''
            : '';

        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) {
            audioChunksRef.current.push(ev.data);
          }
        };

        recorder.onstop = async () => {
          const activeMime = recorder.mimeType || preferredMime || 'audio/webm';
          if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => t.stop());
            mediaStreamRef.current = null;
          }
          setListening(false);
          if (cancelRecordingRef.current) {
            audioChunksRef.current = [];
            return;
          }
          const blob = new Blob(audioChunksRef.current, { type: activeMime });
          audioChunksRef.current = [];
          const hint = voiceInterimRef.current.trim();
          voiceInterimRef.current = '';
          setVoiceInterimText('');

          if (blob.size < 200) {
            if (hint) {
              await sendPrompt(hint, { isVoiceCommand: true });
            }
            return;
          }
          try {
            const base64Audio = await blobToBase64(blob);
            await sendPrompt(hint || 'أمر صوتي', {
              audioBase64: base64Audio,
              audioMimeType: activeMime.split(';')[0] || 'audio/webm',
              voiceHintText: hint,
              isVoiceCommand: true,
            });
          } catch {
            if (hint) {
              await sendPrompt(hint, { isVoiceCommand: true });
            }
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setListening(true);
        startBrowserSpeechPreview();
        return;
      } catch {
        // Fallback to Web Speech API
      }
    }

    startBrowserSpeechPreview();
    if (speechRecRef.current) {
      setListening(true);
    }
  };

  const firstPending = pendingActionEntries[0] || null;
  const firstPendingMeta = firstPending
    ? formatProposedActionMeta(
        firstPending.action.toolName,
        firstPending.action.args,
        settings.baseCurrency
      )
    : null;

  const visibleAuditPrompts = AUDIT_PROMPTS.filter(
    (p) => !p.requiresProfit || canViewCostAndProfit
  );

  const hasUserMessages = useMemo(
    () => messages.some((m) => m.role === 'user') || messages.length > 1,
    [messages]
  );

  const updateActionArgs = (
    messageId: string,
    actionId: string,
    patch: Record<string, unknown>
  ) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id !== messageId || !m.actions
          ? m
          : {
              ...m,
              actions: m.actions.map((a) =>
                a.id !== actionId
                  ? a
                  : {
                      ...a,
                      args: {
                        ...a.args,
                        ...patch,
                      },
                    }
              ),
            }
      )
    );
  };

  const renderInlineActionEditor = (messageId: string, act: ProposedErpAction) => {
    const args = act.args || {};
    const curVal = ((args.currency as CurrencyCode) || settings.baseCurrency || 'YER') as CurrencyCode;
    const cbVal = (isCashboxType(args.cashbox) ? args.cashbox : 'main') as CashboxType;

    const handleCurrencyAndCashbox = (nextCur: CurrencyCode, nextCb: CashboxType) => {
      const safeCb: CashboxType = nextCb === 'main' && nextCur !== 'YER' ? 'kuraimi' : nextCb;
      updateActionArgs(messageId, act.id, { currency: nextCur, cashbox: safeCb });
    };

    if (act.toolName === 'create_receipt_voucher' || act.toolName === 'create_payment_voucher') {
      const isReceipt = act.toolName === 'create_receipt_voucher';
      const nameKey = isReceipt ? 'partyName' : 'payeeName';
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white rounded-xl p-3 border border-blue-200/80 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">
              {isReceipt ? 'العميل / الدافع' : 'المستفيد / بند المصروف'}
            </span>
            <input
              type="text"
              value={String(args[nameKey] ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { [nameKey]: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">المبلغ</span>
            <input
              type="number"
              min={0}
              step="any"
              dir="ltr"
              value={Number(args.amount ?? 0)}
              onChange={(e) =>
                updateActionArgs(messageId, act.id, { amount: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs font-bold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">العملة</span>
            <select
              value={curVal}
              onChange={(e) => handleCurrencyAndCashbox(e.target.value as CurrencyCode, cbVal)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">الصندوق / المحفظة</span>
            <select
              value={cbVal}
              onChange={(e) => handleCurrencyAndCashbox(curVal, e.target.value as CashboxType)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-medium bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              {ALL_CASHBOXES.filter((cb) => !(cb === 'main' && curVal !== 'YER')).map((cb) => (
                <option key={cb} value={cb}>
                  {CASHBOX_LABELS[cb]}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">التاريخ</span>
            <input
              type="date"
              dir="ltr"
              value={String(args.date || todayISO())}
              onChange={(e) => updateActionArgs(messageId, act.id, { date: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </label>
          <label className="space-y-1 sm:col-span-2 lg:col-span-1">
            <span className="text-[11px] font-semibold text-slate-500">البيان</span>
            <input
              type="text"
              value={String(args.description ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { description: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            />
          </label>
          {!isReceipt && (
            <label className="inline-flex items-center gap-2 sm:col-span-2 lg:col-span-3 pt-1 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(args.isSupplierPayment)}
                onChange={(e) =>
                  updateActionArgs(messageId, act.id, { isSupplierPayment: e.target.checked })
                }
                className="w-3.5 h-3.5 accent-blue-600"
              />
              <span className="text-xs font-semibold text-slate-700">
                سداد دفعة لمورد (وليس مصروفاً تشغيلياً)
              </span>
            </label>
          )}
        </div>
      );
    }

    if (act.toolName === 'transfer_between_cashboxes') {
      const fromCb = (isCashboxType(args.fromCashbox) ? args.fromCashbox : 'main') as CashboxType;
      const toCb = (isCashboxType(args.toCashbox) ? args.toCashbox : 'kuraimi') as CashboxType;
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white rounded-xl p-3 border border-blue-200/80 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">من صندوق</span>
            <select
              value={fromCb}
              onChange={(e) => updateActionArgs(messageId, act.id, { fromCashbox: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
            >
              {ALL_CASHBOXES.map((cb) => (
                <option key={cb} value={cb}>
                  {CASHBOX_LABELS[cb]}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">إلى صندوق</span>
            <select
              value={toCb}
              onChange={(e) => updateActionArgs(messageId, act.id, { toCashbox: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
            >
              {ALL_CASHBOXES.map((cb) => (
                <option key={cb} value={cb}>
                  {CASHBOX_LABELS[cb]}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">المبلغ</span>
            <input
              type="number"
              min={0}
              step="any"
              dir="ltr"
              value={Number(args.amount ?? 0)}
              onChange={(e) =>
                updateActionArgs(messageId, act.id, { amount: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs font-bold"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">العملة</span>
            <select
              value={curVal}
              onChange={(e) => updateActionArgs(messageId, act.id, { currency: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
            >
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">التاريخ</span>
            <input
              type="date"
              dir="ltr"
              value={String(args.date || todayISO())}
              onChange={(e) => updateActionArgs(messageId, act.id, { date: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">البيان</span>
            <input
              type="text"
              value={String(args.description ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { description: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
          </label>
        </div>
      );
    }

    if (act.toolName === 'create_journal_entry') {
      return (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white rounded-xl p-3 border border-blue-200/80 text-xs">
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">الحساب المدين (منه)</span>
            <input
              type="text"
              value={String(args.debitAccount ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { debitAccount: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">الحساب الدائن (له)</span>
            <input
              type="text"
              value={String(args.creditAccount ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { creditAccount: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">المبلغ</span>
            <input
              type="number"
              min={0}
              step="any"
              dir="ltr"
              value={Number(args.amount ?? 0)}
              onChange={(e) =>
                updateActionArgs(messageId, act.id, { amount: Math.max(0, Number(e.target.value) || 0) })
              }
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs font-bold"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">العملة</span>
            <select
              value={curVal}
              onChange={(e) => updateActionArgs(messageId, act.id, { currency: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
            >
              {ALL_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">الطرف المرتبط</span>
            <input
              type="text"
              value={String(args.partyName ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { partyName: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">البيان</span>
            <input
              type="text"
              value={String(args.description ?? '')}
              onChange={(e) => updateActionArgs(messageId, act.id, { description: e.target.value })}
              className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
            />
          </label>
        </div>
      );
    }

    if (act.toolName === 'create_invoice') {
      const items = Array.isArray(args.items)
        ? (args.items as { name?: string; qty?: number; unitPrice?: number }[])
        : [];
      const updateItem = (idx: number, patch: { name?: string; qty?: number; unitPrice?: number }) => {
        const next = items.map((it, i) => (i === idx ? { ...it, ...patch } : it));
        updateActionArgs(messageId, act.id, { items: next });
      };
      return (
        <div className="space-y-3 bg-white rounded-xl p-3 border border-blue-200/80 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">نوع الفاتورة</span>
              <select
                value={String(args.invoiceType || 'sale')}
                onChange={(e) => updateActionArgs(messageId, act.id, { invoiceType: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="sale">فاتورة مبيعات</option>
                <option value="purchase">فاتورة مشتريات</option>
                <option value="sale_return">مرتجع مبيعات</option>
                <option value="purchase_return">مرتجع مشتريات</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">العميل / المورد</span>
              <input
                type="text"
                value={String(args.partyName ?? '')}
                onChange={(e) => updateActionArgs(messageId, act.id, { partyName: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">طريقة الدفع</span>
              <select
                value={String(args.paymentMethod || 'credit')}
                onChange={(e) => updateActionArgs(messageId, act.id, { paymentMethod: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
              >
                <option value="cash">نقدي</option>
                <option value="credit">آجل (على الحساب)</option>
                <option value="card">بطاقة / بنك</option>
                <option value="installment">تقسيط</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">العملة</span>
              <select
                value={curVal}
                onChange={(e) => handleCurrencyAndCashbox(e.target.value as CurrencyCode, cbVal)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-bold bg-white"
              >
                {ALL_CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">المدفوع</span>
              <input
                type="number"
                min={0}
                step="any"
                dir="ltr"
                value={Number(args.paidAmount ?? 0)}
                onChange={(e) =>
                  updateActionArgs(messageId, act.id, { paidAmount: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs font-bold"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[11px] font-semibold text-slate-500">الخصم</span>
              <input
                type="number"
                min={0}
                step="any"
                dir="ltr"
                value={Number(args.discount ?? 0)}
                onChange={(e) =>
                  updateActionArgs(messageId, act.id, { discount: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs"
              />
            </label>
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-slate-600">الأصناف ({items.length})</span>
              <button
                type="button"
                onClick={() =>
                  updateActionArgs(messageId, act.id, {
                    items: [...items, { name: '', qty: 1, unitPrice: 0 }],
                  })
                }
                className="text-[11px] font-bold text-blue-700 hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" />
                إضافة صنف
              </button>
            </div>
            {items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                <input
                  type="text"
                  value={String(it.name ?? '')}
                  onChange={(e) =>
                    updateItem(idx, { name: toUpperEnglishProductName(e.target.value) })
                  }
                  placeholder="اسم الصنف"
                  className="col-span-6 px-2 py-1 rounded-md border border-slate-300 text-xs"
                />
                <input
                  type="number"
                  min={1}
                  dir="ltr"
                  value={Number(it.qty ?? 1)}
                  onChange={(e) => updateItem(idx, { qty: Math.max(1, Number(e.target.value) || 1) })}
                  className="col-span-2 px-2 py-1 rounded-md border border-slate-300 font-mono-num text-xs"
                />
                <input
                  type="number"
                  min={0}
                  step="any"
                  dir="ltr"
                  value={Number(it.unitPrice ?? 0)}
                  onChange={(e) =>
                    updateItem(idx, { unitPrice: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="col-span-3 px-2 py-1 rounded-md border border-slate-300 font-mono-num text-xs"
                />
                <button
                  type="button"
                  onClick={() =>
                    updateActionArgs(messageId, act.id, {
                      items: items.filter((_, i) => i !== idx),
                    })
                  }
                  className="col-span-1 p-1 text-slate-400 hover:text-rose-600 flex justify-center"
                  title="حذف السطر"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      );
    }

    // Generic primitive-field editor for parties, products, repairs, installments, IMEI, etc.
    const editableKeys = Object.entries(args).filter(
      ([, v]) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
    );
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 bg-white rounded-xl p-3 border border-blue-200/80 text-xs">
        {editableKeys.map(([key, val]) => (
          <label key={key} className="space-y-1">
            <span className="text-[11px] font-semibold text-slate-500">{key}</span>
            {typeof val === 'boolean' ? (
              <div className="pt-1">
                <input
                  type="checkbox"
                  checked={val}
                  onChange={(e) => updateActionArgs(messageId, act.id, { [key]: e.target.checked })}
                  className="w-4 h-4 accent-blue-600"
                />
              </div>
            ) : typeof val === 'number' ? (
              <input
                type="number"
                step="any"
                dir="ltr"
                value={val}
                onChange={(e) =>
                  updateActionArgs(messageId, act.id, { [key]: Number(e.target.value) || 0 })
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 font-mono-num text-xs font-bold"
              />
            ) : (
              <input
                type="text"
                value={String(val ?? '')}
                onChange={(e) => updateActionArgs(messageId, act.id, { [key]: e.target.value })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs"
              />
            )}
          </label>
        ))}
      </div>
    );
  };

  const resetChatSession = () => {
    setMessages([buildWelcomeMessage()]);
    setEditingActionId(null);
    setShowQuickPromptsDrawer(false);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(historyStorageKey);
      } catch {
        // ignore
      }
    }
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col h-[calc(100vh-116px)] min-h-[560px]">
      {/* Minimal Gemini-Style Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/80 shrink-0">
        <div className="flex items-center gap-2.5">
          <GeminiSparkleMark className="w-6 h-6 shrink-0" />
          <div className="flex items-baseline gap-2.5">
            <h1 className="font-display text-lg font-bold tracking-tight text-slate-900">
              المحاسب الذكي
            </h1>
            <span className="text-xs text-slate-500">
              {isOnline ? 'متصل بالبيانات الحية' : 'وضع غير متصل'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Fast vs Deep Segmented Control */}
          <div className="inline-flex rounded-lg bg-[#F0F4F9] p-0.5 border border-slate-200/80">
            <button
              type="button"
              onClick={() => handleToggleAnalysisMode('fast')}
              className={`px-3 py-1 rounded-md font-semibold inline-flex items-center gap-1 transition-colors ${
                analysisMode === 'fast'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="استجابة سريعة لتسجيل السندات والفواتير والأوامر اليومية"
            >
              <Zap className="w-3.5 h-3.5 text-amber-600" />
              <span>سريع</span>
            </button>
            <button
              type="button"
              onClick={() => handleToggleAnalysisMode('deep')}
              className={`px-3 py-1 rounded-md font-semibold inline-flex items-center gap-1 transition-colors ${
                analysisMode === 'deep'
                  ? 'bg-slate-900 text-[#F4D87B] shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
              title="تحليل مالي معمّق للتقارير والتدقيق ومراجعة المستندات"
            >
              <Brain className="w-3.5 h-3.5" />
              <span>تدقيق معمّق</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPdfVoucherModalOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-white border border-slate-200 text-slate-800 hover:bg-slate-50 hover:border-blue-300 inline-flex items-center gap-1.5 transition-colors"
            title="تحليل ملف PDF أو إكسل أو صورة لاستخراج السندات وتعديلها وإضافتها للنظام"
          >
            <FileUp className="w-3.5 h-3.5 text-blue-600" />
            <span>تحليل PDF للسندات</span>
          </button>

          <button
            type="button"
            onClick={() => setGroupBotModalOpen(true)}
            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 border border-emerald-200 text-emerald-900 hover:bg-emerald-100 hover:border-emerald-300 inline-flex items-center gap-1.5 transition-colors"
            title="ربط المحاسب الذكي بمجموعة واتساب للرد التلقائي على الأوامر والاستفسارات وإرسال التوصيات اليومية"
          >
            <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
            <span>مجموعة واتساب الذكية</span>
            {settings.whatsappGroupBot?.enabled !== false && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            )}
          </button>

          {hasUserMessages && (
            <button
              type="button"
              onClick={resetChatSession}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1 transition-colors"
              title="بدء محادثة جديدة"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>محادثة جديدة</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Scrollable Gemini Canvas */}
      <div className="flex-1 overflow-y-auto px-1 sm:px-3 py-5">
        {!hasUserMessages ? (
          /* Gemini Welcome Screen */
          <div className="max-w-3xl mx-auto pt-4 sm:pt-10 pb-6 space-y-7">
            <div className="space-y-2">
              <h2 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight smart-ai-heading">
                أهلاً بك، {operatorName || 'المدير'}
              </h2>
              <p className="font-display text-xl sm:text-2xl font-semibold text-slate-500">
                كيف أساعدك في حسابات {settings.companyName} اليوم؟
              </p>
            </div>

            {/* Quiet Unboxed Live Financial Summary Line */}
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3 border-y border-slate-200/80 text-xs text-slate-600">
              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt(
                    'أعطني تفصيل مبيعات وتحصيلات ومصروفات اليوم مع جدول بأهم الفواتير والسندات.',
                    { modeOverride: 'deep' }
                  )
                }
                className="hover:text-blue-700 transition-colors inline-flex items-center gap-1.5"
              >
                <span className="text-slate-400">مبيعات اليوم:</span>
                <span className="font-mono-num font-bold text-slate-900">
                  {formatMoney(financialIntel.todaySalesBase, settings.baseCurrency)}
                </span>
                <span className="text-slate-400">({financialIntel.todaySalesCount})</span>
              </button>
              <span className="text-slate-300 hidden sm:inline">·</span>
              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt(
                    'اعمل لي كشفاً مفصلاً بأرصدة جميع الصناديق والمحافظ الإلكترونية بكل عملة (يمني / سعودي / دولار) دون خلط.',
                    { modeOverride: 'deep' }
                  )
                }
                className="hover:text-blue-700 transition-colors inline-flex items-center gap-1.5"
              >
                <span className="text-slate-400">السيولة:</span>
                <span className="font-mono-num font-bold text-emerald-700">
                  {formatCompactMulti(financialIntel.totalCashByCur)}
                </span>
              </button>
              <span className="text-slate-300 hidden sm:inline">·</span>
              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt(
                    'اعرض لي جدولاً بأكبر الديون المستحقة على العملاء بكل عملة منفصلة (يمني / سعودي / دولار) مع خطة أولويات للتحصيل.',
                    { modeOverride: 'deep' }
                  )
                }
                className="hover:text-blue-700 transition-colors inline-flex items-center gap-1.5"
              >
                <span className="text-slate-400">الذمم ({financialIntel.debtorsCount}):</span>
                <span className="font-mono-num font-bold text-amber-800">
                  {formatCompactMulti(financialIntel.customerDebtByCur)}
                </span>
              </button>
              <span className="text-slate-300 hidden sm:inline">·</span>
              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt(
                    'أعطني ملخصاً فورياً للأجهزة الجاهزة في ورشة الصيانة والأصناف الناقصة التي تحتاج إعادة شراء.',
                    { modeOverride: 'deep' }
                  )
                }
                className="hover:text-blue-700 transition-colors inline-flex items-center gap-1.5"
              >
                <span className="text-slate-400">الورشة:</span>
                <span className="font-bold text-slate-800">
                  {financialIntel.readyRepairs.length} جاهز
                </span>
                <span className="text-rose-600 font-semibold">
                  / {financialIntel.lowStockItems.length} ناقص
                </span>
              </button>
            </div>

            {/* 4 Theme-Aware Prompt & Tool Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setPdfVoucherModalOpen(true)}
                className="group text-right p-4 rounded-2xl bg-[#F0F4F9] hover:bg-[#E7EEF8] border border-slate-200 transition-colors flex flex-col justify-between min-h-[108px]"
              >
                <div className="text-sm font-bold text-slate-900">
                  تحليل ملف PDF واستخراج السندات
                </div>
                <div className="flex items-end justify-between gap-2 mt-2">
                  <span className="text-xs text-slate-600 leading-relaxed">
                    قراءة كشوفات PDF أو صور أو إكسل وتعديل كل سند في جدول ثم حفظه مباشرة
                  </span>
                  <span className="w-8 h-8 rounded-full bg-white border border-slate-200 text-blue-600 flex items-center justify-center shrink-0 shadow-xs">
                    <FileUp className="w-4 h-4" />
                  </span>
                </div>
              </button>

              <button
                type="button"
                disabled={sending}
                onClick={() => fileInputRef.current?.click()}
                className="group text-right p-4 rounded-2xl bg-[#F0F4F9] hover:bg-[#E7EEF8] border border-slate-200 transition-colors flex flex-col justify-between min-h-[108px]"
              >
                <div className="text-sm font-bold text-slate-900">
                  قراءة فاتورة أو إشعار حوالة
                </div>
                <div className="flex items-end justify-between gap-2 mt-2">
                  <span className="text-xs text-slate-600 leading-relaxed">
                    ارفع صورة أو ملف PDF (الكريمي، جوالي، فاتورة مورد) وسأجهّز بياناتها للتعديل والاعتماد
                  </span>
                  <span className="w-8 h-8 rounded-full bg-white border border-slate-200 text-indigo-600 flex items-center justify-center shrink-0 shadow-xs">
                    <ImagePlus className="w-4 h-4" />
                  </span>
                </div>
              </button>

              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt(
                    'أعطني تقرير إغلاق اليوم المالي: المبيعات، التحصيلات، المصروفات، وأرصدة الصناديق بكل عملة منفصلة.',
                    { modeOverride: 'deep' }
                  )
                }
                className="group text-right p-4 rounded-2xl bg-[#F0F4F9] hover:bg-[#E7EEF8] border border-slate-200 transition-colors flex flex-col justify-between min-h-[108px]"
              >
                <div className="text-sm font-bold text-slate-900">
                  تقرير إغلاق اليوم والسيولة
                </div>
                <div className="flex items-end justify-between gap-2 mt-2">
                  <span className="text-xs text-slate-600 leading-relaxed">
                    ملخص شامل لمبيعات اليوم وأرصدة الصناديق والمحافظ بكل عملة بدون خلط
                  </span>
                  <span className="w-8 h-8 rounded-full bg-white border border-slate-200 text-emerald-600 flex items-center justify-center shrink-0 shadow-xs">
                    <Sparkles className="w-4 h-4" />
                  </span>
                </div>
              </button>

              <button
                type="button"
                disabled={sending}
                onClick={() =>
                  void sendPrompt(
                    'اعرض لي جدولاً بأكبر الديون المستحقة على العملاء بكل عملة منفصلة (يمني / سعودي / دولار) مع توصيات أولوية التحصيل.',
                    { modeOverride: 'deep' }
                  )
                }
                className="group text-right p-4 rounded-2xl bg-[#F0F4F9] hover:bg-[#E7EEF8] border border-slate-200 transition-colors flex flex-col justify-between min-h-[108px]"
              >
                <div className="text-sm font-bold text-slate-900">
                  تدقيق ديون العملاء بالعملات
                </div>
                <div className="flex items-end justify-between gap-2 mt-2">
                  <span className="text-xs text-slate-600 leading-relaxed">
                    كشف بأكبر الذمم المدينة وأقساط العملاء المستحقة وخطة المتابعة
                  </span>
                  <span className="w-8 h-8 rounded-full bg-white border border-slate-200 text-amber-600 flex items-center justify-center shrink-0 shadow-xs">
                    <ArrowUpLeft className="w-4 h-4" />
                  </span>
                </div>
              </button>
            </div>
          </div>
        ) : (
          /* Gemini Conversation Thread */
          <div className="max-w-3xl mx-auto space-y-7 pb-4">
            {messages
              .filter((m) => m.id !== 'welcome')
              .map((msg) => {
                const isUser = msg.role === 'user';

                if (isUser) {
                  return (
                    <div key={msg.id} className="flex justify-start">
                      <div className="max-w-[88%] sm:max-w-[78%] rounded-[24px] rounded-tr-md bg-[#EEF3FA] border border-slate-200 text-slate-900 px-4 py-3 text-sm leading-relaxed">
                        {msg.attachment && (
                          <div className="mb-2.5">
                            {msg.attachment.previewUrl ? (
                              <img
                                src={msg.attachment.previewUrl}
                                alt={msg.attachment.name}
                                className="max-h-48 rounded-xl border border-slate-200 object-contain bg-white"
                              />
                            ) : (
                              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-800">
                                <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                                <span className="truncate max-w-[240px]">{msg.attachment.name}</span>
                              </div>
                            )}
                          </div>
                        )}
                        <div className="whitespace-pre-wrap text-[14px] text-slate-900">
                          {msg.text}
                        </div>
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="flex items-start gap-3.5">
                    <div className="w-7 h-7 mt-0.5 flex items-center justify-center shrink-0">
                      <GeminiSparkleMark className="w-6 h-6" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-3">
                      <div
                        className={`text-[14.5px] leading-relaxed ${
                          msg.isError
                            ? 'bg-rose-50 border border-rose-200 text-rose-900 rounded-2xl p-4 space-y-2.5'
                            : 'text-slate-900'
                        }`}
                      >
                        <SmartMarkdown text={msg.text} />
                        {msg.isError && !sending && (
                          <div className="pt-1 flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                const msgIdx = messages.findIndex((m) => m.id === msg.id);
                                const prevUser = [...messages.slice(0, msgIdx)]
                                  .reverse()
                                  .find((m) => m.role === 'user' && m.text.trim());
                                if (prevUser) {
                                  void sendPrompt(prevUser.text);
                                }
                              }}
                              className="px-3.5 py-1.5 text-xs font-bold rounded-lg bg-rose-600 text-white hover:bg-rose-700 inline-flex items-center gap-1.5 transition-colors"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              <span>إعادة المحاولة الآن</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Proposed Action Cards with Inline Data Editor */}
                      {msg.actions && msg.actions.length > 0 && (
                        <div className="space-y-3 pt-1">
                          {msg.actions.map((act) => {
                            const meta = formatProposedActionMeta(
                              act.toolName,
                              act.args,
                              settings.baseCurrency
                            );
                            const isEditing = editingActionId === act.id && act.status === 'pending';

                            return (
                              <div
                                key={act.id}
                                className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                                  act.status === 'saved'
                                    ? 'bg-emerald-50/60 border-emerald-200'
                                    : act.status === 'cancelled'
                                    ? 'bg-slate-50 border-slate-200 opacity-75'
                                    : act.status === 'error'
                                    ? 'bg-rose-50/70 border-rose-200'
                                    : 'bg-[#F8FAFD] border-slate-200/90'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="font-bold text-sm text-slate-950 flex items-center gap-2">
                                    {act.status === 'saved' && (
                                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                    )}
                                    {act.status === 'cancelled' && (
                                      <XCircle className="w-4 h-4 text-slate-400 shrink-0" />
                                    )}
                                    {act.status === 'error' && (
                                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                                    )}
                                    <span>{meta.title}</span>
                                  </div>
                                  <span className="text-[11px] font-semibold text-slate-500">
                                    {meta.badge}
                                  </span>
                                </div>

                                {isEditing ? (
                                  renderInlineActionEditor(msg.id, act)
                                ) : (
                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                                    {meta.rows.map((r, rIdx) => (
                                      <div
                                        key={rIdx}
                                        className="bg-white rounded-xl px-3 py-2 border border-slate-200/70 flex items-center justify-between gap-2"
                                      >
                                        <span className="text-slate-500">{r.label}</span>
                                        <span
                                          className={`font-bold text-left ${
                                            r.highlight ? 'text-blue-700' : 'text-slate-900'
                                          }`}
                                        >
                                          {r.value}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                )}

                                {act.resultMessage && (
                                  <div
                                    className={`text-xs font-semibold ${
                                      act.status === 'saved'
                                        ? 'text-emerald-800'
                                        : act.status === 'error'
                                        ? 'text-rose-700'
                                        : 'text-slate-600'
                                    }`}
                                  >
                                    {act.resultMessage}
                                  </div>
                                )}

                                {(act.status === 'pending' || act.status === 'saving') && (
                                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                    <button
                                      type="button"
                                      disabled={act.status === 'saving' || batchExecuting}
                                      onClick={() =>
                                        setEditingActionId(isEditing ? null : act.id)
                                      }
                                      className={`px-3 py-1.5 text-xs font-semibold rounded-lg border inline-flex items-center gap-1.5 transition-colors ${
                                        isEditing
                                          ? 'bg-blue-50 border-blue-300 text-blue-800'
                                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                                      }`}
                                    >
                                      <Pencil className="w-3.5 h-3.5" />
                                      <span>{isEditing ? 'إغلاق التعديل' : 'تعديل البيانات'}</span>
                                    </button>

                                    <div className="flex items-center gap-2">
                                      <button
                                        type="button"
                                        disabled={act.status === 'saving' || batchExecuting}
                                        onClick={() => {
                                          if (editingActionId === act.id) setEditingActionId(null);
                                          cancelProposedAction(msg.id, act.id);
                                        }}
                                        className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-rose-50 hover:text-rose-700 hover:border-rose-300 transition-colors"
                                      >
                                        إلغاء
                                      </button>
                                      <button
                                        type="button"
                                        disabled={act.status === 'saving' || batchExecuting}
                                        onClick={() => {
                                          if (editingActionId === act.id) setEditingActionId(null);
                                          void executeProposedAction(msg.id, act);
                                        }}
                                        className="px-4 py-1.5 text-xs font-bold btn-gold rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
                                      >
                                        {act.status === 'saving' ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Check className="w-3.5 h-3.5" />
                                        )}
                                        <span>
                                          {act.status === 'saving' ? 'جارٍ الحفظ...' : 'نعم — اعتماد وحفظ'}
                                        </span>
                                      </button>
                                    </div>
                                  </div>
                                )}

                                {act.status === 'saved' && (
                                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                                    {act.toolName === 'create_invoice' &&
                                      lastCreatedInvoice &&
                                      onPreviewInvoice && (
                                        <button
                                          type="button"
                                          onClick={() => onPreviewInvoice(lastCreatedInvoice)}
                                          className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50"
                                        >
                                          معاينة / طباعة الفاتورة
                                        </button>
                                      )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const dest = act.targetNav || meta.targetNav;
                                        if (dest === 'accounting' && onOpenVouchersList) {
                                          onOpenVouchersList();
                                        } else {
                                          onNavigate(dest);
                                        }
                                      }}
                                      className="px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 inline-flex items-center gap-1"
                                    >
                                      <span>فتح {meta.badge}</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </button>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Quiet Assistant Meta Footer */}
                      {!msg.isError && (
                        <div className="flex items-center gap-3 text-[11px] text-slate-400 pt-0.5">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg.id, msg.text)}
                            className="inline-flex items-center gap-1 hover:text-slate-700 transition-colors"
                            title="نسخ الرد"
                          >
                            {copiedMsgId === msg.id ? (
                              <>
                                <Check className="w-3.5 h-3.5 text-emerald-600" />
                                <span className="text-emerald-700 font-semibold">تم النسخ</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3.5 h-3.5" />
                                <span>نسخ</span>
                              </>
                            )}
                          </button>
                          {msg.analysisMode === 'deep' && <span>· تدقيق معمّق</span>}
                          <span className="font-mono-num">· {msg.timestamp}</span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}

            {sending && (
              <div className="flex items-center gap-3.5 py-2">
                <GeminiSparkleMark className="w-6 h-6 shrink-0" spin />
                <span className="text-sm text-slate-500">
                  {analysisMode === 'deep'
                    ? 'جارٍ إجراء تحليل مالي معمّق لبياناتك...'
                    : 'جارٍ التفكير وقراءة البيانات...'}
                </span>
              </div>
            )}
            <div ref={chatEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Pinned Gemini Composer Area */}
      <div className="shrink-0 pt-2 pb-1 space-y-2 relative">
        {/* Compact Pending Batch Approval Strip */}
        {pendingActionEntries.length > 0 && (
          <div className="max-w-3xl mx-auto px-4 py-2.5 rounded-2xl bg-blue-50/90 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-blue-950">
              {pendingActionEntries.length === 1
                ? 'لديك عملية واحدة جاهزة للاعتماد — يمكنك تعديل بياناتها أو حفظها مباشرة.'
                : `لديك ${pendingActionEntries.length} عمليات جاهزة للاعتماد في المحادثة.`}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={batchExecuting}
                onClick={cancelAllPendingActions}
                className="px-3 py-1 rounded-lg bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 font-semibold disabled:opacity-50"
              >
                إلغاء الكل
              </button>
              <button
                type="button"
                disabled={batchExecuting}
                onClick={() => void executeAllPendingActions()}
                className="px-3.5 py-1 rounded-lg btn-gold font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {batchExecuting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCheck className="w-3.5 h-3.5" />
                )}
                <span>اعتماد وحفظ الكل ({pendingActionEntries.length})</span>
              </button>
            </div>
          </div>
        )}

        {/* Quick Prompts Popover Drawer */}
        {showQuickPromptsDrawer && (
          <div className="max-w-3xl mx-auto bg-white border border-slate-200 rounded-2xl p-3.5 shadow-lg space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-[#F0F4F9] p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setPromptTab('audit')}
                  className={`px-3 py-1 rounded-md font-semibold ${
                    promptTab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  تحليل وتدقيق مالي
                </button>
                <button
                  type="button"
                  onClick={() => setPromptTab('actions')}
                  className={`px-3 py-1 rounded-md font-semibold ${
                    promptTab === 'actions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  أوامر سريعة
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowQuickPromptsDrawer(false)}
                className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {promptTab === 'audit'
                ? visibleAuditPrompts.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={sending}
                      onClick={() => {
                        setShowQuickPromptsDrawer(false);
                        void sendPrompt(item.prompt, { modeOverride: 'deep' });
                      }}
                      className="px-3 py-1.5 text-xs font-semibold bg-[#F0F4F9] hover:bg-[#E3EBF6] text-slate-800 rounded-full transition-colors"
                    >
                      {item.label}
                    </button>
                  ))
                : ACTION_PROMPTS.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={sending}
                      onClick={() => {
                        setShowQuickPromptsDrawer(false);
                        setInput(item.prompt);
                        textareaRef.current?.focus();
                      }}
                      className="px-3 py-1.5 text-xs font-semibold bg-[#F0F4F9] hover:bg-[#E3EBF6] text-slate-800 rounded-full transition-colors"
                    >
                      {item.label}
                    </button>
                  ))}
            </div>
          </div>
        )}

        {/* Live Voice Recording Strip */}
        {listening && (
          <div className="max-w-3xl mx-auto px-4 py-2.5 rounded-2xl bg-rose-50 border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="min-w-0 flex items-center gap-2.5">
              <Mic className="w-4 h-4 text-rose-600 shrink-0" />
              <div className="min-w-0">
                <div className="font-bold text-rose-950 flex items-center gap-2">
                  <span>جارٍ تسجيل الأمر الصوتي</span>
                  <span className="font-mono-num text-rose-700">
                    00:{String(recordingSec).padStart(2, '0')}
                  </span>
                </div>
                <div className="text-[11px] text-rose-800 truncate">
                  {voiceInterimText || 'تحدث الآن بوضوح لتفريغ الأمر وتنفيذه...'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={cancelVoiceRecording}
                className="px-3 py-1 rounded-lg bg-white border border-rose-300 text-rose-700 font-semibold"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={stopVoiceRecordingAndExecute}
                className="px-3.5 py-1 rounded-lg bg-emerald-600 text-white font-bold inline-flex items-center gap-1"
              >
                <Check className="w-3.5 h-3.5" />
                <span>إرسال الأمر</span>
              </button>
            </div>
          </div>
        )}

        {/* Hidden File Input for Image / PDF */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,application/pdf"
          className="hidden"
          onChange={handleFileInputChange}
        />

        {/* Theme-Aware Floating Pill-Rounded Composer */}
        <form
          onSubmit={handleSubmit}
          className="smart-ai-composer max-w-3xl mx-auto rounded-[28px] bg-[#F0F4F9] focus-within:bg-white border border-slate-200/90 focus-within:border-blue-400/70 transition-all shadow-xs px-3.5 pt-3 pb-2.5"
        >
          {/* Attachment Preview inside Composer */}
          {(pendingAttachment || attachmentError) && (
            <div className="mb-2.5 flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl px-3 py-2">
              {pendingAttachment ? (
                <div className="flex items-center gap-2.5 min-w-0">
                  {pendingAttachment.previewUrl ? (
                    <img
                      src={pendingAttachment.previewUrl}
                      alt={pendingAttachment.name}
                      className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">
                      {pendingAttachment.name}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      جاهز للتحليل المحاسبي — أرسل مباشرة أو أضف تعليماتك
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs font-semibold text-rose-700">{attachmentError}</div>
              )}
              <button
                type="button"
                onClick={() => {
                  setPendingAttachment(null);
                  setAttachmentError('');
                }}
                className="p-1.5 rounded-full text-slate-400 hover:bg-slate-100 hover:text-rose-600"
                title="إزالة المرفق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <ImeSafeTextarea
            ref={textareaRef}
            data-enter-ignore="true"
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleComposerKeyDown}
            onPaste={handlePaste}
            disabled={sending}
            placeholder={
              pendingAttachment
                ? 'اكتب ملاحظتك حول المرفق أو اضغط إرسال...'
                : 'اسأل المحاسب الذكي أو أرفق فاتورة / PDF...'
            }
            className="w-full px-2 py-1.5 min-h-[46px] text-[14px] bg-transparent text-slate-900 placeholder:text-slate-500 focus:outline-none resize-none max-h-36 overflow-y-auto leading-relaxed"
          />

          <div className="mt-2 flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={sending}
                className="p-2 rounded-full text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-50 transition-colors"
                title="إرفاق صورة فاتورة أو حوالة أو ملف PDF"
              >
                <Plus className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setPdfVoucherModalOpen(true)}
                disabled={sending}
                className="px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-200/70 inline-flex items-center gap-1.5 transition-colors"
                title="فتح محلل ملفات PDF لاستخراج وتعديل السندات في جدول"
              >
                <FileUp className="w-3.5 h-3.5 text-blue-600" />
                <span className="hidden sm:inline">جدول PDF</span>
              </button>

              <button
                type="button"
                onClick={() => setShowQuickPromptsDrawer((v) => !v)}
                disabled={sending}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  showQuickPromptsDrawer
                    ? 'bg-blue-100 text-blue-800'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
                title="أوامر وتدقيقات جاهزة"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">أوامر سريعة</span>
              </button>

              <label
                className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] text-slate-500 cursor-pointer select-none"
                title="تنفيذ الأوامر الصوتية تلقائياً فور التوقف عن التسجيل"
              >
                <input
                  type="checkbox"
                  checked={autoExecuteVoice}
                  onChange={(e) => handleToggleAutoExecuteVoice(e.target.checked)}
                  className="w-3.5 h-3.5 accent-blue-600"
                />
                <span>تنفيذ صوتي تلقائي</span>
              </label>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void toggleVoiceInput()}
                disabled={sending}
                className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                  listening
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-700 hover:bg-slate-200/70'
                }`}
                title={listening ? 'إيقاف التسجيل وإرسال الأمر' : 'تحدث بأمر صوتي'}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="submit"
                disabled={sending || (!input.trim() && !pendingAttachment)}
                className="w-9 h-9 rounded-full btn-gold disabled:opacity-45 flex items-center justify-center transition-colors"
                title="إرسال"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUp className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Integrated Editable PDF / Image / Excel Voucher Table Analyzer */}
      {pdfVoucherModalOpen && (
        <PdfVoucherImportModal
          accounts={accounts}
          parties={parties}
          vouchers={vouchers}
          settings={settings}
          defaultCashbox="main"
          defaultCurrency={settings.baseCurrency || 'YER'}
          onCreateVoucher={onCreateVoucher}
          onQuickCreateParty={onCreateParty}
          onWhatsAppVoucher={onWhatsAppVoucher}
          onClose={() => setPdfVoucherModalOpen(false)}
        />
      )}

      {/* WhatsApp Group Smart Accountant Bot Modal */}
      {groupBotModalOpen && (
        <WhatsAppGroupBotModal
          accounts={accounts}
          parties={parties}
          products={products}
          invoices={invoices}
          vouchers={vouchers}
          repairs={repairs}
          installments={installments}
          settings={settings}
          onSaveSettings={onSaveWhatsappGroupBot}
          onClose={() => setGroupBotModalOpen(false)}
        />
      )}
    </div>
  );
}
