import { useEffect, useMemo, useRef, useState } from 'react';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useVirtualWindow, VirtualTableSpacerRow } from '../ui/VirtualRows';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  FolderCog,
  Loader2,
  Lock,
  MessageCircle,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  computeAllPartiesMultiCurrencyMap,
  computePartyMultiCurrencyStatement,
  computePartySortMetrics,
  CurrencyBalanceSummary,
  MultiCurrencyStatementResult,
  PartySortMetrics,
} from '../../lib/multiCurrencyStatement';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';
import {
  dispatchStatementPdfToWhatsApp,
  generateAccountStatementPdfFile,
  PdfStatementPayload,
  savePdfDocumentToDevice,
} from '../../lib/statementPdf';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import { cleanPhoneForSave, getCountryPrefix, getDefaultPhonePrefix } from '../../lib/whatsapp';
import { ContactPickerButton } from '../ContactPickerButton';
import { SmartPdfAccountsImportModal } from '../SmartPdfAccountsImportModal';
import { OperationTimeBadge } from '../OperationTimeBadge';
import {
  ALL_CURRENCIES,
  convertToBase,
  CURRENCY_NAMES,
  CURRENCY_SYMBOLS,
  CurrencyCode,
  DEBT_CHANNEL_LABELS,
  DEBT_FREQUENCY_LABELS,
  DebtReminderChannel,
  DebtReminderFrequency,
  DEFAULT_CUSTOMER_CATEGORIES,
  DEFAULT_SUPPLIER_CATEGORIES,
  formatMoney,
  getEffectiveRates,
  InstallmentContract,
  Invoice,
  Party,
  PartyType,
  PRICE_TIER_LABELS,
  PriceTier,
  Quotation,
  RepairCard,
  resolveCurrencyCreditLimit,
  sanitizeCreditLimits,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../../types/amh';
import {
  isInvoiceActive,
  isRecordActive,
  isVoucherActive,
} from '../../utils/balanceEngine';

interface Props {
  parties: Party[];
  invoices: Invoice[];
  repairs: RepairCard[];
  vouchers: Voucher[];
  installments?: InstallmentContract[];
  quotations?: Quotation[];
  settings: WorkspaceSettings;
  quickOpenNewPartyNonce?: number;
  onCreateParty: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null | void>;
  onUpdateParty: (
    id: string,
    patch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>
  ) => Promise<void>;
  onDeleteParty: (id: string) => Promise<{ ok: boolean; error?: string } | void>;
  onSaveSettings: (patch: Partial<WorkspaceSettings>) => Promise<void>;
  onTransferInvoicesToParty?: (params: {
    sourcePartyId?: string;
    sourcePartyName?: string;
    targetPartyId: string;
    deleteSourceAfter?: boolean;
  }) => Promise<{ ok: boolean; movedCount: number; sourceDeleted?: boolean; message: string }>;
  canDelete?: boolean;
  isManager?: boolean;
}

export function PartiesView({
  parties,
  invoices,
  repairs,
  vouchers,
  installments = [],
  quotations = [],
  settings,
  quickOpenNewPartyNonce = 0,
  onCreateParty,
  onUpdateParty,
  onDeleteParty,
  onSaveSettings,
  onTransferInvoicesToParty,
  canDelete = true,
  isManager = true,
}: Props) {
  const [filter, setFilter] = useState<'all' | 'customer' | 'supplier'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');
  const [sortBy, setSortBy] = useState<'default' | 'largest' | 'oldest' | 'last_payment' | 'name_asc'>('default');
  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [smartPdfOpen, setSmartPdfOpen] = useState(false);
  const [smartPdfNotice, setSmartPdfNotice] = useState<string | null>(null);
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [catManagerTab, setCatManagerTab] = useState<'customer' | 'supplier'>('customer');
  const [newCategoryName, setNewCategoryName] = useState('');
  const [editingCatIndex, setEditingCatIndex] = useState<number | null>(null);
  const [editingCatValue, setEditingCatValue] = useState('');
  const [catSaving, setCatSaving] = useState(false);

  const [editingParty, setEditingParty] = useState<Party | null>(null);
  const [statementParty, setStatementParty] = useState<Party | null>(null);
  const [stmtPdfBusy, setStmtPdfBusy] = useState<'download' | 'whatsapp' | null>(null);
  const [stmtPdfNotice, setStmtPdfNotice] = useState<{ text: string; whatsappUrl?: string } | null>(
    null
  );
  const [deleteBlockedNotice, setDeleteBlockedNotice] = useState<{
    party: Party;
    message: string;
  } | null>(null);
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferSourceId, setTransferSourceId] = useState('');
  const [transferSourceNameText, setTransferSourceNameText] = useState('');
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferDeleteSource, setTransferDeleteSource] = useState(false);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferResult, setTransferResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useMobileBackHandler(catManagerOpen, () => setCatManagerOpen(false), 28);
  useMobileBackHandler(transferModalOpen, () => setTransferModalOpen(false), 27);
  useMobileBackHandler(smartPdfOpen, () => setSmartPdfOpen(false), 26);
  useMobileBackHandler(
    modalOpen,
    () => {
      setModalOpen(false);
      setEditingParty(null);
    },
    25
  );
  useMobileBackHandler(Boolean(statementParty), () => setStatementParty(null), 20);
  useMobileBackHandler(Boolean(deleteBlockedNotice), () => setDeleteBlockedNotice(null), 20);

  const [name, setName] = useState('');
  const [partyType, setPartyType] = useState<PartyType>('customer');
  const [category, setCategory] = useState('عام');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [priceTier, setPriceTier] = useState<PriceTier>('retail');
  const [creditLimits, setCreditLimits] = useState<Record<CurrencyCode, string>>({
    YER: '0',
    SAR: '0',
    USD: '0',
  });
  const [openingAmounts, setOpeningAmounts] = useState<Record<CurrencyCode, string>>({
    YER: '0',
    SAR: '0',
    USD: '0',
  });
  const [openingDirections, setOpeningDirections] = useState<
    Record<CurrencyCode, 'debit' | 'credit'>
  >({
    YER: 'debit',
    SAR: 'debit',
    USD: 'debit',
  });
  const [quickStatementText, setQuickStatementText] = useState('');
  const [notes, setNotes] = useState('');
  const [debtReminderEnabled, setDebtReminderEnabled] = useState(false);
  const [debtReminderFrequency, setDebtReminderFrequency] =
    useState<DebtReminderFrequency>('weekly');
  const [debtReminderChannel, setDebtReminderChannel] =
    useState<DebtReminderChannel>('whatsapp');
  const [debtReminderNote, setDebtReminderNote] = useState('');

  const customerCategories = useMemo(() => {
    const raw =
      settings.customerCategories && settings.customerCategories.length > 0
        ? settings.customerCategories
        : DEFAULT_CUSTOMER_CATEGORIES;
    return raw.includes('عام') ? raw : ['عام', ...raw];
  }, [settings.customerCategories]);

  const supplierCategories = useMemo(() => {
    const raw =
      settings.supplierCategories && settings.supplierCategories.length > 0
        ? settings.supplierCategories
        : DEFAULT_SUPPLIER_CATEGORIES;
    return raw.includes('عام') ? raw : ['عام', ...raw];
  }, [settings.supplierCategories]);

  const activeFormCategories = useMemo(
    () => (partyType === 'supplier' ? supplierCategories : customerCategories),
    [partyType, supplierCategories, customerCategories]
  );

  const visibleFilterCategories = useMemo(() => {
    if (filter === 'customer') return customerCategories;
    if (filter === 'supplier') return supplierCategories;
    return Array.from(new Set([...customerCategories, ...supplierCategories]));
  }, [filter, customerCategories, supplierCategories]);

  const openCreateModal = (defaultType: PartyType = 'customer') => {
    const defaultDir: 'debit' | 'credit' = defaultType === 'supplier' ? 'credit' : 'debit';
    setEditingParty(null);
    setName('');
    setPartyType(defaultType);
    setCategory('عام');
    setPhone(getDefaultPhonePrefix(settings.whatsappCountryCode));
    setEmail('');
    setAddress('');
    setPriceTier('retail');
    setCreditLimits({ YER: '0', SAR: '0', USD: '0' });
    setOpeningAmounts({ YER: '0', SAR: '0', USD: '0' });
    setOpeningDirections({ YER: defaultDir, SAR: defaultDir, USD: defaultDir });
    setQuickStatementText('');
    setNotes('');
    setDebtReminderEnabled(false);
    setDebtReminderFrequency('weekly');
    setDebtReminderChannel('whatsapp');
    setDebtReminderNote('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (quickOpenNewPartyNonce > 0) {
      openCreateModal('customer');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quickOpenNewPartyNonce]);

  const openEditModal = (party: Party) => {
    const defaultDir: 'debit' | 'credit' = party.partyType === 'supplier' ? 'credit' : 'debit';
    const baseCur = settings.baseCurrency || 'YER';
    setEditingParty(party);
    setName(party.name);
    setPartyType(party.partyType);
    setCategory(party.category || 'عام');
    setPhone(party.phone || getDefaultPhonePrefix(settings.whatsappCountryCode));
    setEmail(party.email || '');
    setAddress(party.address || '');
    setPriceTier(party.priceTier);
    setCreditLimits({
      YER: String(resolveCurrencyCreditLimit(party, 'YER', baseCur)),
      SAR: String(resolveCurrencyCreditLimit(party, 'SAR', baseCur)),
      USD: String(resolveCurrencyCreditLimit(party, 'USD', baseCur)),
    });

    // Load exact isolated opening balance per currency (never overwriting posted movements!)
    const stmt = computePartyMultiCurrencyStatement(party, invoices, vouchers, settings, {
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties: parties,
    });
    const nextAmts: Record<CurrencyCode, string> = { YER: '0', SAR: '0', USD: '0' };
    const nextDirs: Record<CurrencyCode, 'debit' | 'credit'> = {
      YER: defaultDir,
      SAR: defaultDir,
      USD: defaultDir,
    };
    for (const c of ALL_CURRENCIES) {
      const signedVal =
        party.openingBalances && typeof party.openingBalances === 'object'
          ? Number(party.openingBalances[c]) || 0
          : stmt.currencySummaries.find((s) => s.currency === c)?.openingBalance || 0;
      nextAmts[c] = String(Number(Math.abs(signedVal).toFixed(4)));
      nextDirs[c] = signedVal < 0 ? 'credit' : signedVal > 0 ? 'debit' : defaultDir;
    }
    setOpeningAmounts(nextAmts);
    setOpeningDirections(nextDirs);
    setQuickStatementText('');
    setNotes(party.notes || '');
    setDebtReminderEnabled(Boolean(party.debtReminderEnabled));
    setDebtReminderFrequency(party.debtReminderFrequency || 'weekly');
    setDebtReminderChannel(party.debtReminderChannel || 'whatsapp');
    setDebtReminderNote(party.debtReminderNote || '');
    setModalOpen(true);
  };

  const activeParties = useMemo(() => parties.filter(isRecordActive), [parties]);
  const activeInvoices = useMemo(() => invoices.filter(isInvoiceActive), [invoices]);
  const activeVouchers = useMemo(() => vouchers.filter(isVoucherActive), [vouchers]);

  const partyMultiCurrencyMap = useMemo<Map<string, MultiCurrencyStatementResult>>(() => {
    return computeAllPartiesMultiCurrencyMap(
      activeParties,
      activeInvoices,
      activeVouchers,
      settings,
      {
        includeDetails: false,
      }
    );
  }, [activeParties, activeInvoices, activeVouchers, settings]);

  const partyMetricsMap = useMemo(() => {
    const map = new Map<string, PartySortMetrics>();
    for (const p of activeParties) {
      map.set(
        p.id,
        computePartySortMetrics(p, partyMultiCurrencyMap.get(p.id), currencyFilter, settings)
      );
    }
    return map;
  }, [activeParties, partyMultiCurrencyMap, currencyFilter, settings]);

  const debouncedSearch = useDebouncedValue(search, 180);
  const initialPartyPageSize =
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 40 : 100;
  const [visiblePartiesCount, setVisiblePartiesCount] = useState<number>(initialPartyPageSize);

  useEffect(() => {
    setVisiblePartiesCount(initialPartyPageSize);
  }, [debouncedSearch, filter, categoryFilter, currencyFilter, sortBy, initialPartyPageSize]);

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    const list = activeParties.filter((p) => {
      if (filter === 'customer' && p.partyType === 'supplier') return false;
      if (filter === 'supplier' && p.partyType === 'customer') return false;
      const partyCat = p.category || 'عام';
      if (categoryFilter !== 'all' && partyCat !== categoryFilter) return false;
      if (currencyFilter !== 'ALL') {
        const summaries = partyMultiCurrencyMap.get(p.id)?.currencySummaries || [];
        const matchCur = summaries.find((s) => s.currency === currencyFilter);
        if (!matchCur || (Math.abs(matchCur.closingBalance) < 0.01 && matchCur.movementsCount === 0)) {
          return false;
        }
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        partyCat.toLowerCase().includes(q) ||
        (p.phone || '').toLowerCase().includes(q) ||
        (p.email || '').toLowerCase().includes(q) ||
        (p.address || '').toLowerCase().includes(q) ||
        (p.notes || '').toLowerCase().includes(q)
      );
    });
    if (sortBy === 'default') return list;
    return [...list].sort((a, b) => {
      const aM = partyMetricsMap.get(a.id);
      const bM = partyMetricsMap.get(b.id);
      if (sortBy === 'name_asc') {
        return (a.name || '').localeCompare(b.name || '', 'ar');
      }
      if (sortBy === 'largest') {
        const diff = (bM?.absBalanceScore || 0) - (aM?.absBalanceScore || 0);
        if (Math.abs(diff) > 0.01) return diff;
        return (a.name || '').localeCompare(b.name || '', 'ar');
      }
      if (sortBy === 'oldest') {
        const aD = aM?.oldestDate || '9999-12-31';
        const bD = bM?.oldestDate || '9999-12-31';
        const dDiff = aD.localeCompare(bD);
        if (dDiff !== 0) return dDiff;
        return (bM?.absBalanceScore || 0) - (aM?.absBalanceScore || 0);
      }
      if (sortBy === 'last_payment') {
        const aP = aM?.lastPaymentDate || '';
        const bP = bM?.lastPaymentDate || '';
        if (aP && !bP) return -1;
        if (!aP && bP) return 1;
        if (aP && bP) {
          const pDiff = bP.localeCompare(aP);
          if (pDiff !== 0) return pDiff;
        }
        return (bM?.absBalanceScore || 0) - (aM?.absBalanceScore || 0);
      }
      return 0;
    });
  }, [parties, filter, categoryFilter, currencyFilter, sortBy, debouncedSearch, partyMultiCurrencyMap, partyMetricsMap]);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const virtualParties = useVirtualWindow({
    itemCount: filtered.length,
    estimatedRowHeight: 72,
    overscan: 12,
    scrollContainerRef: tableScrollRef,
  });

  const parseNumberInput = (val: string | number): number => {
    const cleaned = String(val ?? '')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/[,،\s]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? Number(n.toFixed(4)) : 0;
  };

  const applyQuickStatementPaste = (rawText: string) => {
    const lines = rawText
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .split(/\r?\n/);
    const nextAmts = { ...openingAmounts };
    const nextDirs = { ...openingDirections };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const clientMatch = line.match(/(?:عميلنا|العميل|المورد|الحساب)\s*[:：]\s*(.+)/);
      if (clientMatch && !editingParty && !name.trim()) {
        setName(clientMatch[1].trim());
        continue;
      }
      const isCredit = /(?:لكم|له|دائن)/i.test(line);
      const isDebit = /(?:عليكم|عليه|مدين)/i.test(line);
      const numMatch = line.match(/-?[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?|-?[0-9]+(?:\.[0-9]+)?/);
      if (!numMatch) continue;
      const numVal = Math.abs(Number(numMatch[0].replace(/,/g, '')));
      if (!Number.isFinite(numVal) || numVal === 0) continue;

      let detectedCur: CurrencyCode | null = null;
      if (/سعودي|ر\.?\s*س|sar/i.test(line)) detectedCur = 'SAR';
      else if (/دولار|\$|usd/i.test(line)) detectedCur = 'USD';
      else if (/يمني|ريال\s*يمني|ر\.?\s*ي|yer/i.test(line)) detectedCur = 'YER';

      if (detectedCur) {
        nextAmts[detectedCur] = String(Number(numVal.toFixed(4)));
        if (isCredit) nextDirs[detectedCur] = 'credit';
        else if (isDebit) nextDirs[detectedCur] = 'debit';
      }
    }
    setOpeningAmounts(nextAmts);
    setOpeningDirections(nextDirs);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('يرجى إدخال اسم العميل أو المورد أولاً.');
      return;
    }
    for (const c of ALL_CURRENCIES) {
      const rawLim = (creditLimits[c] || '').trim();
      if (rawLim && parseNumberInput(rawLim) < 0) {
        setFormError(`السقف الائتماني لعملة ${CURRENCY_NAMES[c]} لا يمكن أن يكون قيمة سالبة.`);
        return;
      }
    }
    setSaving(true);
    setFormError(null);
    const cleanedPhone = cleanPhoneForSave(phone, settings.whatsappCountryCode);
    const signedOpeningBalances: Record<CurrencyCode, number> = {
      YER: 0,
      SAR: 0,
      USD: 0,
    };
    for (const c of ALL_CURRENCIES) {
      const rawParsed = parseNumberInput(openingAmounts[c]);
      const absVal = Math.abs(rawParsed);
      const effectiveDir = rawParsed < 0 ? 'credit' : openingDirections[c];
      signedOpeningBalances[c] =
        absVal === 0 ? 0 : effectiveDir === 'credit' ? -absVal : absVal;
    }
    const baseCur = settings.baseCurrency || 'YER';
    const rates = getEffectiveRates(settings);
    const openingBaseEquivalent = Number(
      ALL_CURRENCIES.reduce((sum, c) => {
        const val = signedOpeningBalances[c];
        if (!val) return sum;
        return sum + (c === baseCur ? val : convertToBase(val, rates[c]));
      }, 0).toFixed(2)
    );
    const chosenCategory = category.trim() || 'عام';
    const sanitizedLimits = sanitizeCreditLimits(
      {
        YER: Math.max(0, parseNumberInput(creditLimits.YER)),
        SAR: Math.max(0, parseNumberInput(creditLimits.SAR)),
        USD: Math.max(0, parseNumberInput(creditLimits.USD)),
      },
      undefined,
      baseCur
    );
    const baseCreditLimit = sanitizedLimits[baseCur] || 0;
    try {
      if (editingParty) {
        const basePatch: Partial<Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>> = {
          name: name.trim(),
          partyType,
          category: chosenCategory,
          phone: cleanedPhone,
          email: email.trim(),
          address: address.trim(),
          accountCode: partyType === 'supplier' ? '2101' : '1201',
          priceTier,
          creditLimit: baseCreditLimit,
          creditLimits: sanitizedLimits,
          notes: notes.trim(),
          debtReminderEnabled,
          debtReminderFrequency: debtReminderEnabled ? debtReminderFrequency : 'none',
          debtReminderChannel,
          debtReminderNote: debtReminderNote.trim(),
        };
        if (isManager) {
          // Recompute base balance = new openingBalances + net posted movements across currencies
          const updatedPreviewParty: Party = {
            ...editingParty,
            openingBalances: signedOpeningBalances,
          };
          const updatedStmt = computePartyMultiCurrencyStatement(
            updatedPreviewParty,
            invoices,
            vouchers,
            settings,
            { includeInvoiceDetails: false, includeVoucherDetails: false, allParties: parties }
          );
          const recomputedBaseBalance = Number(
            updatedStmt.currencySummaries
              .reduce((sum, s) => {
                if (!s.closingBalance) return sum;
                return (
                  sum +
                  (s.currency === baseCur
                    ? s.closingBalance
                    : convertToBase(s.closingBalance, rates[s.currency]))
                );
              }, 0)
              .toFixed(2)
          );
          basePatch.openingBalances = signedOpeningBalances;
          basePatch.balance = recomputedBaseBalance;
        }
        await onUpdateParty(editingParty.id, basePatch);
      } else {
        await onCreateParty({
          name: name.trim(),
          partyType,
          category: chosenCategory,
          phone: cleanedPhone,
          email: email.trim(),
          address: address.trim(),
          accountCode: partyType === 'supplier' ? '2101' : '1201',
          priceTier,
          creditLimit: baseCreditLimit,
          creditLimits: sanitizedLimits,
          loyaltyPoints: 0,
          openingBalances: isManager ? signedOpeningBalances : { YER: 0, SAR: 0, USD: 0 },
          balance: isManager ? openingBaseEquivalent : 0,
          notes: notes.trim(),
          debtReminderEnabled,
          debtReminderFrequency: debtReminderEnabled ? debtReminderFrequency : 'none',
          debtReminderChannel,
          debtReminderNote: debtReminderNote.trim(),
        });
      }
      setModalOpen(false);
      setEditingParty(null);
      setName('');
      setCategory('عام');
      setPhone('');
      setEmail('');
      setAddress('');
      setOpeningAmounts({ YER: '0', SAR: '0', USD: '0' });
      setQuickStatementText('');
      setNotes('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'تعذر حفظ بطاقة العميل/المورد — يرجى المحاولة مرة أخرى.');
    } finally {
      setSaving(false);
    }
  };

  // Category Manager Handlers
  const managedCategories = catManagerTab === 'customer' ? customerCategories : supplierCategories;

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCategoryName.trim();
    if (!trimmed || managedCategories.includes(trimmed)) return;
    setCatSaving(true);
    try {
      const updated = [...managedCategories, trimmed];
      await onSaveSettings(
        catManagerTab === 'customer'
          ? { customerCategories: updated }
          : { supplierCategories: updated }
      );
      setNewCategoryName('');
    } finally {
      setCatSaving(false);
    }
  };

  const handleRenameCategory = async (idx: number) => {
    const oldName = managedCategories[idx];
    const nextName = editingCatValue.trim();
    if (!oldName || !nextName || oldName === nextName) {
      setEditingCatIndex(null);
      return;
    }
    if (managedCategories.some((c, i) => i !== idx && c === nextName)) {
      setEditingCatIndex(null);
      return;
    }
    setCatSaving(true);
    try {
      const updated = managedCategories.map((c, i) => (i === idx ? nextName : c));
      await onSaveSettings(
        catManagerTab === 'customer'
          ? { customerCategories: updated }
          : { supplierCategories: updated }
      );
      // Sync parties currently assigned to the renamed category
      const matchingParties = parties.filter((p) => {
        const isMatchingKind =
          catManagerTab === 'supplier' ? p.partyType === 'supplier' : p.partyType !== 'supplier';
        return isMatchingKind && (p.category || 'عام') === oldName;
      });
      await Promise.all(matchingParties.map((p) => onUpdateParty(p.id, { category: nextName })));
      if (categoryFilter === oldName) setCategoryFilter(nextName);
      if (category === oldName) setCategory(nextName);
      setEditingCatIndex(null);
    } finally {
      setCatSaving(false);
    }
  };

  const handleDeleteCategory = async (catName: string) => {
    if (catName === 'عام') return;
    setCatSaving(true);
    try {
      const updated = managedCategories.filter((c) => c !== catName);
      await onSaveSettings(
        catManagerTab === 'customer'
          ? { customerCategories: updated.length > 0 ? updated : ['عام'] }
          : { supplierCategories: updated.length > 0 ? updated : ['عام'] }
      );
      // Reassign any parties in the deleted category back to 'عام'
      const matchingParties = parties.filter((p) => {
        const isMatchingKind =
          catManagerTab === 'supplier' ? p.partyType === 'supplier' : p.partyType !== 'supplier';
        return isMatchingKind && (p.category || 'عام') === catName;
      });
      await Promise.all(matchingParties.map((p) => onUpdateParty(p.id, { category: 'عام' })));
      if (categoryFilter === catName) setCategoryFilter('all');
      if (category === catName) setCategory('عام');
    } finally {
      setCatSaving(false);
    }
  };

  const [stmtCurrencyFilter, setStmtCurrencyFilter] = useState<'ALL' | CurrencyCode>('ALL');

  const getPartyCurrencySummaries = (p: Party): CurrencyBalanceSummary[] => {
    const res = partyMultiCurrencyMap.get(p.id);
    if (!res) {
      return [
        {
          currency: settings.baseCurrency,
          openingBalance: 0,
          totalDebit: 0,
          totalCredit: 0,
          closingBalance: 0,
          movementsCount: 0,
        },
      ];
    }
    const active = res.currencySummaries.filter(
      (s) => Math.abs(s.closingBalance) > 0.009 || s.movementsCount > 0
    );
    return active.length > 0 ? active : [res.primarySummary];
  };

  const statementPartyResult = useMemo(() => {
    if (!statementParty) return null;
    return computePartyMultiCurrencyStatement(
      statementParty,
      invoices,
      vouchers,
      settings,
      {
        includeInvoiceDetails: true,
        includeVoucherDetails: true,
        currencyFilter: stmtCurrencyFilter,
        allParties: parties,
      }
    );
  }, [statementParty, parties, invoices, vouchers, settings, stmtCurrencyFilter]);

  const activeStatementPayload = useMemo<PdfStatementPayload | null>(() => {
    if (!statementParty || !statementPartyResult) return null;
    const visibleSummaries =
      stmtCurrencyFilter === 'ALL'
        ? statementPartyResult.currencySummaries
        : statementPartyResult.currencySummaries.filter(
            (s) => s.currency === stmtCurrencyFilter
          );
    const primary = visibleSummaries[0] || {
      currency: settings.baseCurrency,
      openingBalance: 0,
      totalDebit: 0,
      totalCredit: 0,
      closingBalance: 0,
    };
    const todayStr = new Date().toISOString().slice(0, 10);
    return {
      title: `كشف حساب تفصيلي — ${statementParty.name}`,
      accountCode:
        statementParty.accountCode ||
        (statementParty.partyType === 'supplier' ? '2101' : '1201'),
      accountName: statementParty.name,
      subtitle:
        stmtCurrencyFilter === 'ALL'
          ? `${statementParty.partyType === 'supplier' ? 'حساب مورد' : 'حساب عميل'} بجميع العملات (بدون خلط)`
          : `${statementParty.partyType === 'supplier' ? 'حساب مورد' : 'حساب عميل'} بعملة ${CURRENCY_NAMES[stmtCurrencyFilter]}`,
      phone: statementParty.phone,
      category: statementParty.category || 'عام',
      fromDate: statementPartyResult.rows[0]?.date || todayStr,
      toDate: todayStr,
      openingBalance: primary.openingBalance,
      totalDebit: primary.totalDebit,
      totalCredit: primary.totalCredit,
      closingBalance: primary.closingBalance,
      isDebitNormal: statementParty.partyType !== 'supplier',
      currency: primary.currency,
      currencySummaries: visibleSummaries,
      rows: statementPartyResult.rows.map((r) => ({
        date: r.date,
        docNo: r.docNo,
        docTypeLabel: r.docTypeLabel,
        description: r.description,
        debit: r.debit,
        credit: r.credit,
        runningBalance: r.runningBalance,
        currency: r.currency,
        subItems: r.subItems,
      })),
    };
  }, [statementParty, statementPartyResult, stmtCurrencyFilter, settings.baseCurrency]);

  return (
    <div className="space-y-5">
      <div className="amh-card border rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-bold text-slate-900">
            بطاقات العملاء والتجار والموردين
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            العملاء يُدرجون تلقائياً في شجرة الأصول (1201) · التجار والموردون في شجرة الخصوم (2101) مع تصنيفات قابلة للتخصيص
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isManager && onTransferInvoicesToParty && (
            <button
              type="button"
              data-amh-write="true"
              onClick={() => {
                setTransferResult(null);
                const oldParty = parties.find((p) => p.name.trim() === 'عبدالقادر الاقرعي');
                const newParty = parties.find((p) => p.name.trim() === 'عبدالقادر الاقرعي جديد 2026');
                setTransferSourceId(oldParty?.id || '');
                setTransferSourceNameText(oldParty ? '' : '');
                setTransferTargetId(newParty?.id || '');
                setTransferDeleteSource(false);
                setTransferModalOpen(true);
              }}
              className="amh-header-btn px-3 py-2 text-xs font-semibold rounded-xl flex items-center gap-1.5 whitespace-nowrap border-sky-500/35"
            >
              <ArrowLeftRight className="w-4 h-4 text-sky-400" />
              <span>نقل حساب كامل</span>
            </button>
          )}
          {isManager && (
            <button
              type="button"
              data-amh-write="true"
              onClick={() => setSmartPdfOpen(true)}
              className="amh-header-btn px-3 py-2 text-xs font-semibold rounded-xl flex items-center gap-1.5 whitespace-nowrap border-amber-500/35"
            >
              <Sparkles className="w-4 h-4 text-[#D9B23B]" />
              <span>تحديث الرصيد من PDF</span>
            </button>
          )}
          <button
            type="button"
            data-amh-write="true"
            onClick={() => {
              setCatManagerTab(filter === 'supplier' ? 'supplier' : 'customer');
              setEditingCatIndex(null);
              setCatManagerOpen(true);
            }}
            className="amh-header-btn px-3 py-2 text-xs font-medium rounded-xl flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderCog className="w-4 h-4 text-sky-400" />
            <span>إدارة التصنيفات</span>
          </button>
          <button
            type="button"
            data-amh-write="true"
            onClick={() => openCreateModal('supplier')}
            className="amh-header-btn px-3 py-2 text-xs font-semibold rounded-xl flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-amber-400" />
            <span>إضافة تاجر / مورد</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              await downloadTableReportPdf(
                {
                  title: 'تقرير أرصدة العملاء والموردين',
                  subtitle: `عدد السجلات: ${filtered.length}`,
                  filename: `أرصدة-العملاء-والموردين-${todayISO()}.pdf`,
                  meta: [
                    { label: 'تاريخ الطباعة', value: todayISO() },
                    { label: 'عدد الأطراف', value: String(filtered.length) },
                  ],
                  columns: [
                    { label: 'الاسم', width: 2.2, align: 'right', tone: 'bold' },
                    { label: 'النوع', width: 0.9, align: 'center' },
                    { label: 'الهاتف', width: 1.3, align: 'center', mono: true },
                    { label: 'التصنيف', width: 1.1, align: 'center' },
                    { label: 'دولار (USD)', width: 1.1, align: 'left', mono: true },
                    { label: 'سعودي (SAR)', width: 1.1, align: 'left', mono: true },
                    { label: 'يمني (YER)', width: 1.2, align: 'left', mono: true },
                  ],
                  rows: filtered.map((p) => {
                    const bm = partyMultiCurrencyMap.get(p.id);
                    const balOf = (cur: CurrencyCode) =>
                      bm?.currencySummaries.find((s) => s.currency === cur)?.closingBalance || 0;
                    const usd = balOf('USD');
                    const sar = balOf('SAR');
                    const yer = balOf('YER');
                    return [
                      p.name,
                      p.partyType === 'supplier' ? 'مورد' : p.partyType === 'both' ? 'عميل/مورد' : 'عميل',
                      p.phone || '—',
                      p.category || 'عام',
                      usd ? formatMoney(usd, 'USD') : '0',
                      sar ? formatMoney(sar, 'SAR') : '0',
                      yer ? formatMoney(yer, 'YER') : '0',
                    ];
                  }),
                },
                settings
              );
            }}
            className="amh-header-btn px-3 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5 whitespace-nowrap"
            title="تحميل قائمة العملاء والموردين والأرصدة PDF"
          >
            <FileDown className="w-4 h-4 text-rose-500" />
            <span>تحميل PDF</span>
          </button>
          <button
            type="button"
            data-amh-write="true"
            onClick={() => openCreateModal('customer')}
            className="btn-gold px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5 whitespace-nowrap shadow-sm"
          >
            <Plus className="w-4 h-4" />
            <span>إضافة عميل جديد</span>
          </button>
        </div>
      </div>

      {/* Crystal-style Accounting Placement Guide Strip */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
        <div className="amh-card-sub border border-sky-500/25 rounded-xl p-3.5 flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-bold text-sky-900">العملاء (الأصول ← 1201 العملاء والذمم المدينة)</div>
            <div className="text-[11px] text-slate-600">
              يُحفظ كل عميل تحت حساب الأصول المتداولة 1201، والرصيد الافتتاحي المدين يُسجّل كمبلغ مستحق لنا عليه.
            </div>
          </div>
          <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 bg-sky-500/15 border border-sky-500/30 text-sky-700 rounded-md shrink-0">
            1201
          </span>
        </div>
        <div className="amh-card-sub border border-amber-500/25 rounded-xl p-3.5 flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <div className="font-bold text-amber-900">التجار والموردون (الخصوم ← 2101 الموردون والذمم الدائنة)</div>
            <div className="text-[11px] text-slate-600">
              يُحفظ كل تاجر أو مورد تحت حساب الالتزامات 2101، والرصيد الافتتاحي الدائن يُسجّل كمبلغ مستحق له علينا.
            </div>
          </div>
          <span className="font-mono-num text-[11px] font-bold px-2 py-0.5 bg-amber-500/15 border border-amber-500/30 text-amber-700 rounded-md shrink-0">
            2101
          </span>
        </div>
      </div>

      <div className="amh-card border rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="amh-seg-track amh-seg-scroll">
              {(
                [
                  ['all', `الكل (${parties.length})`],
                  ['customer', `العملاء (${parties.filter((p) => p.partyType !== 'supplier').length})`],
                  ['supplier', `التجار والموردون (${parties.filter((p) => p.partyType !== 'customer').length})`],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setFilter(k);
                    setCategoryFilter('all');
                  }}
                  className={`amh-seg-btn-base transition-all ${
                    filter === k ? 'amh-seg-btn-active' : 'amh-seg-btn'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <select
                aria-label="فلترة حسب العملة"
                value={currencyFilter}
                onChange={(e) => setCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)}
                className="px-2.5 py-2 text-xs font-semibold bg-sky-50 border border-sky-200 text-sky-900 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
              >
                <option value="ALL">كل العملات</option>
                <option value="YER">ريال يمني (YER)</option>
                <option value="SAR">ريال سعودي (SAR)</option>
                <option value="USD">دولار ($ USD)</option>
              </select>

              <select
                aria-label="ترتيب الحسابات"
                value={sortBy}
                onChange={(e) =>
                  setSortBy(
                    e.target.value as 'default' | 'largest' | 'oldest' | 'last_payment' | 'name_asc'
                  )
                }
                className="px-2.5 py-2 text-xs font-semibold bg-slate-50 border border-slate-200 text-slate-800 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
              >
                <option value="default">الترتيب الافتراضي</option>
                <option value="largest">حسب الأكبر رصيداً</option>
                <option value="oldest">حسب الأقدم</option>
                <option value="last_payment">حسب آخر تسديد</option>
                <option value="name_asc">الاسم (أ - ي)</option>
              </select>

              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="بحث بالاسم، التصنيف، الهاتف..."
                  className="w-full pr-9 pl-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#D9B23B]/60"
                />
              </div>
            </div>
          </div>

          {/* Category Filter Bar */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="text-[11px] font-medium text-slate-500 flex items-center gap-1 ml-1">
              <Tag className="w-3.5 h-3.5" />
              <span>التصنيف:</span>
            </span>
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                categoryFilter === 'all'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              كل التصنيفات
            </button>
            {visibleFilterCategories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategoryFilter(cat)}
                className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                  categoryFilter === cat
                    ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {deleteBlockedNotice && (
          <div className="fixed inset-0 z-[80] bg-slate-900/60 backdrop-blur-[1px] flex items-center justify-center p-4">
            <div className="bg-white border-2 border-red-300 rounded-2xl w-full max-w-md overflow-hidden shadow-2xl">
              <div className="px-4 py-3.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2">
                <div className="text-xs sm:text-sm font-extrabold text-red-900">
                  حماية الدفاتر المحاسبية — لا يمكن حذف الحساب
                </div>
                <button
                  type="button"
                  onClick={() => setDeleteBlockedNotice(null)}
                  className="p-1 text-red-700 hover:bg-red-100 rounded-lg"
                  title="إغلاق"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-red-900 font-semibold leading-relaxed">
                  {deleteBlockedNotice.message}
                </p>
              </div>
              <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeleteBlockedNotice(null)}
                  className="px-3.5 py-1.5 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100"
                >
                  إغلاق
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatementParty(deleteBlockedNotice.party);
                    setDeleteBlockedNotice(null);
                  }}
                  className="px-3.5 py-1.5 text-xs font-bold bg-red-600 text-white rounded-lg hover:bg-red-700 flex items-center gap-1.5"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>عرض الفواتير والسندات المرتبطة</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            لا يوجد عملاء أو موردون مطابقون للتصفية الحالية.
          </div>
        ) : (
          <div
            ref={tableScrollRef}
            className="overflow-x-auto overflow-y-auto max-h-[72dvh]"
          >
            <table className="w-full text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 text-right font-medium">الاسم · النوع · الشجرة</th>
                  <th className="py-3 px-3 text-right font-medium">التصنيف</th>
                  <th className="py-3 px-3 text-right font-medium">التواصل</th>
                  <th className="py-3 px-3 text-right font-medium">فئة السعر</th>
                  <th className="py-3 px-3 text-left font-medium">
                    الرصيد الحالي (بكل العملات بدون خلط)
                  </th>
                  <th className="py-3 px-4 text-center font-medium">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <VirtualTableSpacerRow heightPx={virtualParties.topSpacerPx} colSpan={6} />
                {filtered.slice(virtualParties.startIndex, virtualParties.endIndex).map((p) => {
                  const treeCode = p.accountCode || (p.partyType === 'supplier' ? '2101' : '1201');
                  const summaries = getPartyCurrencySummaries(p);
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{p.name}</div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                          <span
                            className={`font-medium ${
                              p.partyType === 'supplier' ? 'text-amber-700' : 'text-sky-700'
                            }`}
                          >
                            {p.partyType === 'supplier'
                              ? 'تاجر / مورد'
                              : p.partyType === 'both'
                              ? 'عميل ومورد'
                              : 'عميل'}
                          </span>
                          <span>·</span>
                          <span className="font-mono-num text-slate-500">
                            {treeCode} ({p.partyType === 'supplier' ? 'خصوم' : 'أصول'})
                          </span>
                          {p.address ? <span>· {p.address}</span> : null}
                        </div>
                        <OperationTimeBadge
                          createdAt={p.createdAt}
                          updatedAt={p.updatedAt}
                          className="mt-1"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-slate-100 text-slate-800 border border-slate-200 rounded-md">
                          {p.category || 'عام'}
                        </span>
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono-num text-slate-800" dir="ltr">
                            {p.phone || '—'}
                          </span>
                          {(!p.phone || p.phone.replace(/\D/g, '').length < 7) && (
                            <ContactPickerButton
                              tinyPlus
                              label="إضافة رقم من جهات الاتصال"
                              countryCode={settings.whatsappCountryCode || '967'}
                              parties={parties}
                              onSelect={(picked) => {
                                const first = picked[0];
                                if (!first?.phone) return;
                                const cleaned =
                                  cleanPhoneForSave(first.phone, settings.whatsappCountryCode) ||
                                  first.phone.trim();
                                if (cleaned) {
                                  void onUpdateParty(p.id, { phone: cleaned });
                                }
                              }}
                            />
                          )}
                        </div>
                        {p.email && (
                          <div className="text-[11px] text-slate-500 font-mono-num" dir="ltr">
                            {p.email}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-slate-700">{PRICE_TIER_LABELS[p.priceTier]}</td>
                      <td className="py-3 px-3 text-left font-mono-num" dir="ltr">
                        <div className="flex flex-col items-start gap-1">
                          {summaries.map((s) => {
                            const curLimit = resolveCurrencyCreditLimit(
                              p,
                              s.currency,
                              settings.baseCurrency || 'YER'
                            );
                            const isOverLimit = curLimit > 0 && s.closingBalance > curLimit + 0.0001;
                            return (
                              <div key={s.currency} className="flex flex-wrap items-center gap-1.5">
                                <div
                                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-xs font-mono-num font-bold ${
                                    isOverLimit
                                      ? 'bg-rose-50 border-rose-300 text-rose-800'
                                      : s.closingBalance > 0.0001
                                      ? 'bg-amber-50 border-amber-200 text-amber-800'
                                      : s.closingBalance < -0.0001
                                      ? 'bg-red-50 border-red-200 text-red-700'
                                      : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                  }`}
                                >
                                  <span>{formatMoney(Math.abs(s.closingBalance), s.currency)}</span>
                                  <span className="text-[10px] font-sans font-semibold opacity-85">
                                    {s.closingBalance > 0.0001
                                      ? '(مدين / عليه)'
                                      : s.closingBalance < -0.0001
                                      ? '(دائن / له)'
                                      : '(متوازن)'}
                                  </span>
                                </div>
                                {curLimit > 0 && (
                                  <span
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-sans font-bold ${
                                      isOverLimit
                                        ? 'bg-rose-600 text-white'
                                        : 'bg-slate-100 text-slate-600 border border-slate-200'
                                    }`}
                                    dir="rtl"
                                  >
                                    {isOverLimit && <AlertTriangle className="w-3 h-3" />}
                                    <span>
                                      {isOverLimit
                                        ? `تجاوز السقف (${formatMoney(curLimit, s.currency)})`
                                        : `السقف: ${formatMoney(curLimit, s.currency)}`}
                                    </span>
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setStatementParty(p)}
                            className="px-2.5 py-1 text-xs font-medium text-sky-700 bg-sky-50 border border-sky-200 rounded-md hover:bg-sky-100 flex items-center gap-1 whitespace-nowrap"
                          >
                            <FileSpreadsheet className="w-3.5 h-3.5" />
                            <span>كشف حساب</span>
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await onDeleteParty(p.id);
                                if (res && !res.ok && res.error) {
                                  setDeleteBlockedNotice({
                                    party: p,
                                    message: res.error,
                                  });
                                } else {
                                  setDeleteBlockedNotice(null);
                                }
                              }}
                              className="p-1.5 text-slate-400 hover:text-red-600 border border-slate-200 rounded-md"
                              title="حذف الحساب (يُمنع الحذف إذا كان مرتبطاً بأسناد أو فواتير)"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                <VirtualTableSpacerRow heightPx={virtualParties.bottomSpacerPx} colSpan={6} />
              </tbody>
            </table>
            {filtered.length > 80 && (
              <div className="px-3.5 py-2 flex items-center justify-between border-t border-slate-200 bg-slate-50/70 text-[11px] text-slate-600">
                <span>إجمالي الحسابات المطابقة: <strong className="tabular-nums text-slate-900">{filtered.length}</strong></span>
                <span className="text-slate-500">تمرير افتراضي فوري نشط</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add / Edit Party Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="font-display text-base font-bold text-slate-900">
                {editingParty ? `تعديل بطاقة: ${editingParty.name}` : 'بطاقة عميل أو تاجر / مورد جديد'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setFormError(null);
                  setModalOpen(false);
                  setEditingParty(null);
                }}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {formError && (
              <div className="mx-5 mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 text-xs font-bold shrink-0">
                {formError}
              </div>
            )}
            <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs flex-1 overflow-y-auto">
              {/* Accounting Tree Info Banner */}
              <div
                className={`sm:col-span-2 p-2.5 rounded-lg border text-[11px] leading-relaxed ${
                  partyType === 'supplier'
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-sky-50 border-sky-200 text-sky-900'
                }`}
              >
                {partyType === 'supplier' ? (
                  <span>
                    <strong>الموقع في دليل الحسابات:</strong> شجرة <strong>الخصوم والالتزامات (2)</strong> ←{' '}
                    <strong>الموردون والذمم الدائنة (2101)</strong>
                  </span>
                ) : (
                  <span>
                    <strong>الموقع في دليل الحسابات:</strong> شجرة <strong>الأصول (1)</strong> ←{' '}
                    <strong>العملاء والذمم المدينة (1201)</strong>
                  </span>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">
                  الاسم الكامل / اسم التاجر أو الشركة *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">نوع الحساب</label>
                <select
                  value={partyType}
                  onChange={(e) => {
                    const nextType = e.target.value as PartyType;
                    setPartyType(nextType);
                    const nextList =
                      nextType === 'supplier' ? supplierCategories : customerCategories;
                    if (!nextList.includes(category)) {
                      setCategory('عام');
                    }
                    if (!editingParty) {
                      const nextDir: 'debit' | 'credit' =
                        nextType === 'supplier' ? 'credit' : 'debit';
                      setOpeningDirections({ YER: nextDir, SAR: nextDir, USD: nextDir });
                    }
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  <option value="customer">عميل (الأصول 1201)</option>
                  <option value="supplier">تاجر / مورد (الخصوم 2101)</option>
                  <option value="both">عميل ومورد معاً</option>
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block font-medium text-slate-700">
                    {partyType === 'supplier' ? 'تصنيف المورد' : 'تصنيف العميل'}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setCatManagerTab(partyType === 'supplier' ? 'supplier' : 'customer');
                      setCatManagerOpen(true);
                    }}
                    className="text-[11px] font-semibold text-sky-700 hover:underline"
                  >
                    + تعديل التصنيفات
                  </button>
                </div>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  {!activeFormCategories.includes(category) && category && (
                    <option value={category}>{category}</option>
                  )}
                  {activeFormCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">فئة التسعير</label>
                <select
                  value={priceTier}
                  onChange={(e) => setPriceTier(e.target.value as PriceTier)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                >
                  {Object.entries(PRICE_TIER_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  رقم الهاتف / واتساب ({getCountryPrefix(settings.whatsappCountryCode)})
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder={`${getCountryPrefix(settings.whatsappCountryCode)} 77 XXX XXXX`}
                    className="flex-1 min-w-0 px-3 py-2 font-mono-num border border-slate-300 rounded-lg"
                  />
                  <ContactPickerButton
                    compact
                    countryCode={settings.whatsappCountryCode || '967'}
                    parties={parties}
                    onSelect={(picked) => {
                      const first = picked[0];
                      if (first) {
                        if (first.phone) setPhone(first.phone);
                        if (first.name && !name.trim()) setName(first.name);
                      }
                    }}
                  />
                </div>
              </div>

              {/* Isolated Opening Balances per Currency (YER / SAR / USD) — Manager Only */}
              <div
                className={`sm:col-span-2 p-3 border rounded-lg space-y-2.5 ${
                  isManager ? 'bg-slate-50 border-slate-200' : 'bg-amber-50/50 border-amber-200'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                    {!isManager && <Lock className="w-3.5 h-3.5 text-amber-700" />}
                    <span>الرصيد الافتتاحي (أول المدة) — منفصل لكل عملة بدون خلط</span>
                  </div>
                  <span className="text-[10px] text-slate-500">
                    {isManager
                      ? 'أدخل المبلغ في خانته فقط واترك باقي العملات صفراً'
                      : 'تعديل الأرصدة الافتتاحية مقتصر على المدير فقط'}
                  </span>
                </div>
                <div className="space-y-2">
                  {ALL_CURRENCIES.map((cur) => (
                    <div
                      key={cur}
                      className={`grid grid-cols-1 sm:grid-cols-12 gap-2 items-center border rounded-lg p-2 ${
                        isManager
                          ? 'bg-white border-slate-200'
                          : 'bg-slate-100/70 border-slate-200 opacity-75'
                      }`}
                    >
                      <div className="sm:col-span-4 text-[11px] font-bold text-slate-800">
                        {CURRENCY_NAMES[cur]}
                      </div>
                      <div className="sm:col-span-4 relative">
                        <input
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          disabled={!isManager}
                          value={openingAmounts[cur]}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.trim().startsWith('-')) {
                              setOpeningDirections((prev) => ({ ...prev, [cur]: 'credit' }));
                              setOpeningAmounts((prev) => ({
                                ...prev,
                                [cur]: val.replace(/^-+/, ''),
                              }));
                            } else {
                              setOpeningAmounts((prev) => ({
                                ...prev,
                                [cur]: val,
                              }));
                            }
                          }}
                          placeholder="0"
                          className="w-full px-2.5 py-1.5 font-mono-num bg-white border border-slate-300 rounded-md text-xs disabled:bg-slate-100 disabled:cursor-not-allowed"
                        />
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-400 pointer-events-none">
                          {CURRENCY_SYMBOLS[cur]}
                        </span>
                      </div>
                      <div className="sm:col-span-4">
                        <select
                          disabled={!isManager}
                          value={openingDirections[cur]}
                          onChange={(e) =>
                            setOpeningDirections((prev) => ({
                              ...prev,
                              [cur]: e.target.value as 'debit' | 'credit',
                            }))
                          }
                          className="w-full px-2 py-1.5 bg-white border border-slate-300 rounded-md text-[11px] disabled:bg-slate-100 disabled:cursor-not-allowed"
                        >
                          <option value="debit">عليكم / عليه لنا (مدين +)</option>
                          <option value="credit">لكم / له علينا (دائن -)</option>
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
                {isManager && (
                  <div className="pt-1 border-t border-slate-200/80 space-y-1.5">
                    <div className="text-[10px] font-semibold text-slate-600">
                      تعبئة تلقائية سريعة من رسالة كشف حساب (الصق نص «لكم: ... سعودي / عليكم: ... ريال يمني / عليكم: ... دولار»):
                    </div>
                    <div className="flex gap-1.5">
                      <textarea
                        rows={2}
                        value={quickStatementText}
                        onChange={(e) => {
                          setQuickStatementText(e.target.value);
                          applyQuickStatementPaste(e.target.value);
                        }}
                        placeholder="الصق هنا رسالة طلب السداد أو الأرصدة بالعملات الثلاث ليتم فرزها تلقائياً (يمني / سعودي / دولار)..."
                        className="flex-1 px-2.5 py-1.5 text-[11px] bg-white border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <label className="font-semibold text-slate-800">
                    سقف الحساب / الائتمان لكل عملة (بدون حد = 0)
                  </label>
                  <span className="text-[10px] text-slate-500">
                    كل عملة مستقلة بسقفها دون تحويل أو خلط
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ALL_CURRENCIES.map((cur) => (
                    <div key={cur} className="bg-white border border-slate-200 rounded-lg p-2">
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">
                        سقف {CURRENCY_NAMES[cur]} ({cur})
                      </label>
                      <div className="relative">
                        <input
                          type="text"
                          inputMode="decimal"
                          dir="ltr"
                          value={creditLimits[cur]}
                          onChange={(e) =>
                            setCreditLimits((prev) => ({ ...prev, [cur]: e.target.value }))
                          }
                          placeholder="0"
                          className="w-full px-2.5 py-1.5 font-mono-num border border-slate-300 rounded-md text-xs"
                        />
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-semibold text-slate-400 pointer-events-none">
                          {CURRENCY_SYMBOLS[cur]}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">البريد الإلكتروني</label>
                <input
                  type="email"
                  dir="ltr"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">العنوان</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              {/* Debt Reminder Settings */}
              <div className="sm:col-span-2 p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <label className="flex items-center gap-2 font-semibold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={debtReminderEnabled}
                    onChange={(e) => setDebtReminderEnabled(e.target.checked)}
                    className="w-3.5 h-3.5 accent-[#D4AF37]"
                  />
                  <span>تفعيل تذكيرات الديون التلقائية لهذا العميل</span>
                </label>
                {debtReminderEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        تكرار التذكير
                      </label>
                      <select
                        value={debtReminderFrequency}
                        onChange={(e) =>
                          setDebtReminderFrequency(e.target.value as DebtReminderFrequency)
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      >
                        {Object.entries(DEBT_FREQUENCY_LABELS)
                          .filter(([k]) => k !== 'none')
                          .map(([k, v]) => (
                            <option key={k} value={k}>
                              {v}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        قناة الإرسال
                      </label>
                      <select
                        value={debtReminderChannel}
                        onChange={(e) =>
                          setDebtReminderChannel(e.target.value as DebtReminderChannel)
                        }
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      >
                        {Object.entries(DEBT_CHANNEL_LABELS).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">
                        ملاحظة مخصصة في رسالة التذكير (اختياري)
                      </label>
                      <input
                        type="text"
                        value={debtReminderNote}
                        onChange={(e) => setDebtReminderNote(e.target.value)}
                        placeholder="مثال: نرجو السداد قبل نهاية الأسبوع..."
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded-md"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-700 mb-1">ملاحظات (اختياري)</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="مثال: عميل جملة، مواعيد السداد..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  setEditingParty(null);
                }}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-xs font-semibold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg hover:bg-sky-800 disabled:opacity-50"
              >
                {saving ? 'جارٍ الحفظ...' : editingParty ? 'حفظ التعديلات' : 'حفظ البطاقة'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Manage Customer & Supplier Categories Modal */}
      {catManagerOpen && (
        <div className="fixed inset-0 z-[60] bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-md max-h-[90dvh] flex flex-col overflow-hidden my-auto shadow-xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between shrink-0">
              <h3 className="font-display text-base font-bold text-slate-900">
                إدارة تصنيفات العملاء والموردين
              </h3>
              <button
                type="button"
                onClick={() => {
                  setCatManagerOpen(false);
                  setEditingCatIndex(null);
                }}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setCatManagerTab('customer');
                    setEditingCatIndex(null);
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    catManagerTab === 'customer'
                      ? 'bg-white text-sky-800 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  تصنيفات العملاء ({customerCategories.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCatManagerTab('supplier');
                    setEditingCatIndex(null);
                  }}
                  className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
                    catManagerTab === 'supplier'
                      ? 'bg-white text-amber-800 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  تصنيفات الموردين ({supplierCategories.length})
                </button>
              </div>

              <form onSubmit={handleAddCategory} className="flex gap-2">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder={
                    catManagerTab === 'customer'
                      ? 'أضف تصنيف عملاء جديد (مثال: شركات، محلات جوالات...)'
                      : 'أضف تصنيف موردين جديد (مثال: مستوردون، وكلاء سامسونج...)'
                  }
                  className="flex-1 px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#D9B23B]/60"
                />
                <button
                  type="submit"
                  disabled={catSaving || !newCategoryName.trim()}
                  className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] font-semibold rounded-lg hover:bg-sky-800 disabled:opacity-40 whitespace-nowrap"
                >
                  + إضافة
                </button>
              </form>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg max-h-64 overflow-y-auto">
                {managedCategories.map((cat, idx) => (
                  <div
                    key={`${catManagerTab}-${cat}-${idx}`}
                    className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50"
                  >
                    {editingCatIndex === idx ? (
                      <div className="flex-1 flex items-center gap-1.5">
                        <input
                          type="text"
                          value={editingCatValue}
                          onChange={(e) => setEditingCatValue(e.target.value)}
                          autoFocus
                          className="flex-1 px-2.5 py-1 border border-sky-400 rounded-md focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={catSaving}
                          onClick={() => handleRenameCategory(idx)}
                          className="p-1.5 bg-emerald-600 text-white rounded-md hover:bg-emerald-700"
                          title="حفظ التعديل"
                        >
                          <Check className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingCatIndex(null)}
                          className="p-1.5 bg-slate-200 text-slate-700 rounded-md hover:bg-slate-300"
                          title="إلغاء"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 min-w-0">
                          <Tag className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span className="font-medium text-slate-900 truncate">{cat}</span>
                          {cat === 'عام' && (
                            <span className="text-[10px] px-1.5 py-0.5 bg-slate-100 text-slate-500 rounded">
                              افتراضي
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={catSaving}
                            onClick={() => {
                              setEditingCatIndex(idx);
                              setEditingCatValue(cat);
                            }}
                            className="p-1.5 text-slate-500 hover:text-sky-700 rounded-md hover:bg-sky-50"
                            title="تعديل الاسم"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {cat !== 'عام' && (
                            <button
                              type="button"
                              disabled={catSaving}
                              onClick={() => handleDeleteCategory(cat)}
                              className="p-1.5 text-slate-400 hover:text-red-600 rounded-md hover:bg-red-50"
                              title="حذف التصنيف"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-500">
                عند تعديل اسم أي تصنيف يتم تحديث جميع الحسابات المرتبطة به تلقائياً.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Statement Modal (Multi-Currency Unmixed) */}
      {statementParty && activeStatementPayload && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[92dvh] flex flex-col overflow-hidden my-auto shadow-2xl">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50 shrink-0">
              <div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  كشف حساب تفصيلي بكل العملات (بدون خلط) — {statementParty.name}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  التصنيف: <strong>{statementParty.category || 'عام'}</strong> · يعرض ويطبع كل عملة (ريال يمني / ريال سعودي / دولار) مستقلة بدون خلط
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={stmtCurrencyFilter}
                  onChange={(e) =>
                    setStmtCurrencyFilter(e.target.value as 'ALL' | CurrencyCode)
                  }
                  className="px-2.5 py-1.5 text-xs font-semibold bg-sky-50 border border-sky-300 text-sky-950 rounded-lg"
                >
                  <option value="ALL">كل العملات (بدون خلط)</option>
                  <option value="YER">ريال يمني (ر.ي - YER)</option>
                  <option value="SAR">ريال سعودي (ر.س - SAR)</option>
                  <option value="USD">دولار أمريكي ($ - USD)</option>
                </select>
                <button
                  type="button"
                  disabled={stmtPdfBusy !== null}
                  onClick={async () => {
                    setStmtPdfBusy('download');
                    setStmtPdfNotice(null);
                    try {
                      const { file, blobUrl, filename, pageCount } =
                        await generateAccountStatementPdfFile(activeStatementPayload, settings);
                      const channel = await savePdfDocumentToDevice(file, blobUrl, filename);
                      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
                      setStmtPdfNotice({
                        text:
                          channel === 'native'
                            ? `تم حفظ ملف كشف الحساب PDF في التنزيلات (${pageCount} صفحة): ${filename}`
                            : channel === 'share'
                            ? `تم تجهيز كشف الحساب PDF للمشاركة/الحفظ (${pageCount} صفحة): ${filename}`
                            : `تم تحميل ملف كشف الحساب PDF بكل العملات (${pageCount} صفحة): ${filename}`,
                      });
                    } finally {
                      setStmtPdfBusy(null);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-rose-700 text-white rounded-lg hover:bg-rose-800 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  {stmtPdfBusy === 'download' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileDown className="w-3.5 h-3.5" />
                  )}
                  <span>طباعة / حفظ PDF بكل العملات</span>
                </button>
                <button
                  type="button"
                  disabled={stmtPdfBusy !== null}
                  onClick={async () => {
                    setStmtPdfBusy('whatsapp');
                    setStmtPdfNotice(null);
                    try {
                      const res = await dispatchStatementPdfToWhatsApp(
                        activeStatementPayload,
                        settings,
                        statementParty.phone
                      );
                      setStmtPdfNotice({
                        text:
                          res.method === 'background_pdf'
                            ? `تم إرسال ملف كشف الحساب PDF (${res.filename}) تلقائياً إلى ${statementParty.name} (${res.phone || ''}) عبر واتساب ✓`
                            : res.method === 'background_failed'
                            ? `تعذر إرسال ملف PDF تلقائياً: ${res.error || 'تأكد من ربط واتساب بالخلفية.'}`
                            : res.method === 'native_share'
                            ? `تم فتح مشاركة كشف الحساب PDF (${res.filename}) مباشرة عبر واتساب.`
                            : res.method === 'cancelled'
                            ? 'تم إلغاء مشاركة ملف PDF.'
                            : `تم حفظ ملف PDF (${res.filename}) — اضغط لفتح محادثة ${statementParty.name} في واتساب وإرساله.`,
                        whatsappUrl:
                          res.method === 'download_and_whatsapp' ? res.whatsappUrl : undefined,
                      });
                    } finally {
                      setStmtPdfBusy(null);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1 whitespace-nowrap"
                >
                  {stmtPdfBusy === 'whatsapp' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <MessageCircle className="w-3.5 h-3.5" />
                  )}
                  <span>إرسال PDF واتساب</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStatementParty(null);
                    setStmtPdfNotice(null);
                  }}
                  className="p-1 text-slate-500 hover:text-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Unmixed Multi-Currency Balances Summary Table */}
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200">
              <div className="text-[11px] font-bold text-slate-800 mb-2">
                ملخص أرصدة الحساب حسب كل عملة (بدون خلط العملات):
              </div>
              <div className="overflow-x-auto border border-slate-300 rounded-lg bg-white">
                <table className="w-full text-xs">
                  <thead className="bg-slate-800 text-white">
                    <tr>
                      <th className="py-2 px-3 text-right font-semibold">العملة</th>
                      <th className="py-2 px-3 text-left font-semibold">رصيد أول المدة</th>
                      <th className="py-2 px-3 text-left font-semibold">إجمالي المدين (عليه)</th>
                      <th className="py-2 px-3 text-left font-semibold">إجمالي الدائن (له / سداد)</th>
                      <th className="py-2 px-3 text-left font-semibold">الرصيد الختامي والسقف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(activeStatementPayload.currencySummaries || []).map((s) => {
                      const curLimit = statementParty
                        ? resolveCurrencyCreditLimit(
                            statementParty,
                            s.currency,
                            settings.baseCurrency || 'YER'
                          )
                        : 0;
                      const isOverLimit = curLimit > 0 && s.closingBalance > curLimit + 0.0001;
                      return (
                        <tr key={s.currency} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-bold text-slate-900">
                            {CURRENCY_NAMES[s.currency]} ({s.currency})
                          </td>
                          <td className="py-2 px-3 text-left font-mono-num text-slate-700" dir="ltr">
                            {formatMoney(s.openingBalance, s.currency)}
                          </td>
                          <td className="py-2 px-3 text-left font-mono-num font-semibold text-sky-700" dir="ltr">
                            {formatMoney(s.totalDebit, s.currency)}
                          </td>
                          <td className="py-2 px-3 text-left font-mono-num font-semibold text-emerald-700" dir="ltr">
                            {formatMoney(s.totalCredit, s.currency)}
                          </td>
                          <td
                            className={`py-2 px-3 text-left font-mono-num font-bold ${
                              isOverLimit
                                ? 'text-rose-700'
                                : s.closingBalance > 0.0001
                                ? 'text-amber-700'
                                : s.closingBalance < -0.0001
                                ? 'text-red-700'
                                : 'text-emerald-700'
                            }`}
                            dir="ltr"
                          >
                            <div>
                              {formatMoney(s.closingBalance, s.currency)}{' '}
                              <span className="text-[10px] font-sans">
                                {s.closingBalance > 0.0001
                                  ? '(مدين / عليه)'
                                  : s.closingBalance < -0.0001
                                  ? '(دائن / له)'
                                  : '(متوازن)'}
                              </span>
                            </div>
                            {curLimit > 0 && (
                              <div className="text-[10px] font-sans mt-0.5" dir="rtl">
                                {isOverLimit ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold">
                                    <AlertTriangle className="w-3 h-3" />
                                    تجاوز السقف ({formatMoney(curLimit, s.currency)})
                                  </span>
                                ) : (
                                  <span className="text-slate-500 font-normal">
                                    السقف: {formatMoney(curLimit, s.currency)}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {stmtPdfNotice && (
              <div className="mx-5 mt-3 p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                <div className="flex items-center gap-1.5">
                  <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>{stmtPdfNotice.text}</span>
                </div>
                {stmtPdfNotice.whatsappUrl && (
                  <a
                    href={stmtPdfNotice.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1 text-xs font-bold bg-emerald-600 text-white rounded-md hover:bg-emerald-700 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>فتح واتساب العميل</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            )}

            <div className="p-5 flex-1 overflow-y-auto">
              {activeStatementPayload.rows.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">
                  لا توجد حركات مسجلة لهذا الحساب بهذه العملة بعد.
                </p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th className="py-2.5 px-3 text-right font-medium">التاريخ</th>
                      <th className="py-2.5 px-3 text-right font-medium">المرجع</th>
                      <th className="py-2.5 px-3 text-center font-medium">العملة</th>
                      <th className="py-2.5 px-3 text-right font-medium">البيان</th>
                      <th className="py-2.5 px-3 text-left font-medium">مدين</th>
                      <th className="py-2.5 px-3 text-left font-medium">دائن</th>
                      <th className="py-2.5 px-3 text-left font-medium">الرصيد (بنفس العملة)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {activeStatementPayload.rows.map((row, idx) => {
                      const rowCur = row.currency || settings.baseCurrency;
                      return (
                        <tr key={idx} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono-num text-slate-600" dir="ltr">
                            {row.date}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-sky-700" dir="ltr">
                            {row.docNo}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono-num font-bold text-[11px] text-slate-800">
                              {rowCur}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-900">
                            <div>
                              {row.docTypeLabel} · {row.description}
                            </div>
                            {row.subItems && row.subItems.length > 0 && (
                              <div className="mt-1 space-y-0.5 text-[10px] text-slate-500">
                                {row.subItems.map((si, sIdx) => (
                                  <div key={sIdx}>• {si.detail}</div>
                                ))}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-sky-700" dir="ltr">
                            {row.debit > 0 ? formatMoney(row.debit, rowCur) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-semibold text-emerald-700" dir="ltr">
                            {row.credit > 0 ? formatMoney(row.credit, rowCur) : '—'}
                          </td>
                          <td className="py-2.5 px-3 text-left font-mono-num font-bold text-slate-900" dir="ltr">
                            {formatMoney(row.runningBalance, rowCur)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {smartPdfNotice && (
        <div className="fixed bottom-4 left-4 right-4 sm:right-auto sm:max-w-md z-40 px-4 py-3 bg-emerald-700 text-white rounded-xl shadow-lg text-xs font-bold flex items-center justify-between gap-2">
          <span>{smartPdfNotice}</span>
          <button
            type="button"
            onClick={() => setSmartPdfNotice(null)}
            className="p-1 text-emerald-100 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <SmartPdfAccountsImportModal
        open={smartPdfOpen}
        parties={parties}
        settings={settings}
        onClose={() => setSmartPdfOpen(false)}
        onCreateParty={async (input) => (await onCreateParty(input)) || null}
        onUpdateParty={onUpdateParty}
        onImportDone={({ created, updated }) => {
          setSmartPdfNotice(
            `تم استيراد ${created} حساب جديد وتحديث الرصيد الافتتاحي لـ ${updated} حساب من ملف PDF بنجاح ✓`
          );
        }}
      />

      {/* Transfer Complete Account (Manager Only) Modal */}
      {isManager && transferModalOpen && onTransferInvoicesToParty && (() => {
        const normAr = (raw?: string) =>
          String(raw || '')
            .trim()
            .toLowerCase()
            .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
            .replace(/[أإآٱ]/g, 'ا')
            .replace(/ة/g, 'ه')
            .replace(/ى/g, 'ي')
            .replace(/\s+/g, ' ');
        const srcPartyObj = transferSourceId ? parties.find((p) => p.id === transferSourceId) : undefined;
        const srcNorm = normAr(srcPartyObj?.name || transferSourceNameText);
        const srcPhone = (srcPartyObj?.phone || '').replace(/\D/g, '');
        const matchSrc = (pid?: string, nm?: string, ph?: string) => {
          if (pid && pid === transferTargetId) return false;
          if (transferSourceId && pid === transferSourceId) return true;
          if (srcNorm && normAr(nm) === srcNorm) return true;
          if (srcPhone.length >= 6 && String(ph || '').replace(/\D/g, '') === srcPhone) return true;
          return false;
        };
        const previewInvoices = srcPartyObj || srcNorm
          ? invoices.filter((inv) => inv && (inv as { isDeleted?: boolean }).isDeleted !== true && matchSrc(inv.partyId, inv.partyName, inv.partyPhone))
          : [];
        const previewVouchers = srcPartyObj || srcNorm
          ? vouchers.filter((v) => {
              if (!v || (v as { isDeleted?: boolean }).isDeleted === true) return false;
              const vPid = (v as unknown as { partyId?: string }).partyId;
              if (matchSrc(vPid, v.partyName, v.partyPhone)) return true;
              return Array.isArray(v.lines) && v.lines.some((l) => l && matchSrc(l.partyId, l.partyName));
            })
          : [];
        const previewRepairs = srcPartyObj || srcNorm
          ? repairs.filter((r) => r && matchSrc(r.customerId, r.customerName, r.customerPhone))
          : [];
        const previewInstallments = srcPartyObj || srcNorm
          ? installments.filter((c) => c && matchSrc(c.customerId, c.customerName, c.customerPhone))
          : [];
        const previewQuotations = srcPartyObj || srcNorm
          ? quotations.filter((q) => q && matchSrc(q.partyId, q.partyName, q.partyPhone))
          : [];
        return (
        <div className="fixed inset-0 z-[70] bg-slate-900/55 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl my-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between bg-slate-50 shrink-0">
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-sky-700" />
                <h3 className="font-display text-base font-bold text-slate-900">
                  نقل حساب كامل (للمدير فقط)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                aria-label="إغلاق"
                className="p-2 min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs flex-1 overflow-y-auto">
              <p className="text-slate-600 leading-relaxed">
                انقل <span className="font-bold text-slate-900">كامل الحساب</span> (جميع الفواتير، الأسناد اليدوية والآلية، الصيانة، التقسيط، عروض الأسعار، والأرصدة الافتتاحية بجميع العملات) إلى الحساب الهدف مع تصفير الحساب القديم.
              </p>

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  1. اختر الحساب المنقول منه (المصدر)
                </label>
                <select
                  value={transferSourceId}
                  onChange={(e) => {
                    setTransferSourceId(e.target.value);
                    setTransferResult(null);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- اختر حساباً أو اكتب الاسم يدوياً بالأسفل --</option>
                  {parties
                    .filter(
                      (p) =>
                        p &&
                        (p as { isDeleted?: boolean }).isDeleted !== true &&
                        p.id !== transferTargetId
                    )
                    .map((p) => {
                      const invCount = invoices.filter(
                        (inv) =>
                          inv &&
                          (inv as { isDeleted?: boolean }).isDeleted !== true &&
                          inv.status !== 'cancelled' &&
                          (inv.partyId === p.id || inv.partyName?.trim() === p.name.trim())
                      ).length;
                      const vchCount = vouchers.filter(
                        (v) =>
                          v &&
                          (v as { isDeleted?: boolean }).isDeleted !== true &&
                          (v.partyName?.trim() === p.name.trim() ||
                            (Array.isArray(v.lines) && v.lines.some((l) => l.partyId === p.id || l.partyName?.trim() === p.name.trim())))
                      ).length;
                      return (
                        <option key={p.id} value={p.id}>
                          {p.name} ({invCount} فاتورة · {vchCount} سند)
                        </option>
                      );
                    })}
                </select>
              </div>

              {!transferSourceId && (
                <div>
                  <label className="block font-bold text-slate-800 mb-1">
                    أو اكتب اسم الطرف في الفواتير والأسناد القديمة
                  </label>
                  <input
                    type="text"
                    value={transferSourceNameText}
                    onChange={(e) => {
                      setTransferSourceNameText(e.target.value);
                      setTransferResult(null);
                    }}
                    placeholder="مثال: عبدالقادر الاقرعي"
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-800 mb-1">
                  2. اختر الحساب المنقول إليه (الهدف) *
                </label>
                <select
                  value={transferTargetId}
                  onChange={(e) => {
                    setTransferTargetId(e.target.value);
                    setTransferResult(null);
                  }}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- اختر الحساب الهدف --</option>
                  {parties
                    .filter((p) => p.id !== transferSourceId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </div>

              {(srcPartyObj || srcNorm) && (
                <div className="p-3 rounded-lg border border-sky-200 bg-sky-50/70 space-y-1.5">
                  <div className="font-bold text-sky-900">معاينة السجلات التي ستُنقل:</div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px] font-semibold text-slate-700">
                    <span className="px-2 py-1 rounded bg-white border border-sky-100">الفواتير: {previewInvoices.length}</span>
                    <span className="px-2 py-1 rounded bg-white border border-sky-100">الأسناد: {previewVouchers.length}</span>
                    <span className="px-2 py-1 rounded bg-white border border-sky-100">الصيانة: {previewRepairs.length}</span>
                    <span className="px-2 py-1 rounded bg-white border border-sky-100">التقسيط: {previewInstallments.length}</span>
                    <span className="px-2 py-1 rounded bg-white border border-sky-100">عروض الأسعار: {previewQuotations.length}</span>
                    {srcPartyObj && (
                      <span className="px-2 py-1 rounded bg-white border border-sky-100">
                        الرصيد: {formatMoney(srcPartyObj.balance, settings.baseCurrency)}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {transferSourceId && (
                <label className="flex items-start gap-2 p-3 rounded-lg border border-rose-200 bg-rose-50/70 cursor-pointer text-rose-900">
                  <input
                    type="checkbox"
                    checked={transferDeleteSource}
                    onChange={(e) => setTransferDeleteSource(e.target.checked)}
                    className="w-4 h-4 mt-0.5 accent-rose-600 shrink-0"
                  />
                  <span>
                    <span className="font-bold block">حذف الحساب القديم بعد اكتمال النقل</span>
                    <span className="text-[11px] text-rose-700">
                      سيُصفَّر الحساب القديم ثم يُنقل بأمان إلى سلة المحذوفات بعد التأكد من نقل جميع الفواتير والأسناد.
                    </span>
                  </span>
                </label>
              )}

              {transferResult && (
                <div
                  className={`p-3 rounded-lg border font-bold ${
                    transferResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-900'
                  }`}
                >
                  {transferResult.message}
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg"
              >
                إغلاق
              </button>
              <button
                type="button"
                disabled={
                  transferBusy ||
                  !transferTargetId ||
                  (!transferSourceId && !transferSourceNameText.trim())
                }
                onClick={async () => {
                  setTransferBusy(true);
                  setTransferResult(null);
                  try {
                    const sourceParty = parties.find((p) => p.id === transferSourceId);
                    const res = await onTransferInvoicesToParty({
                      sourcePartyId: transferSourceId || undefined,
                      sourcePartyName: sourceParty?.name || transferSourceNameText.trim() || undefined,
                      targetPartyId: transferTargetId,
                      deleteSourceAfter: Boolean(transferSourceId && transferDeleteSource),
                    });
                    setTransferResult({ ok: res.ok, message: res.message });
                    if (res.ok && res.sourceDeleted) {
                      setTransferSourceId('');
                      setTransferDeleteSource(false);
                    }
                  } finally {
                    setTransferBusy(false);
                  }
                }}
                className="px-4 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {transferBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                )}
                <span>{transferBusy ? 'جارٍ النقل...' : 'تنفيذ النقل الكامل'}</span>
              </button>
            </div>
          </div>
        </div>
        );
      })()}
    </div>
  );
}
