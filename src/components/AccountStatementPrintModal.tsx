import { Fragment, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Download,
  ExternalLink,
  FileDown,
  FileText,
  Layers,
  ListChecks,
  Loader2,
  MessageCircle,
  Printer,
  TreePine,
  Users,
  X,
} from 'lucide-react';
import { amountToArabicWords } from '../lib/arabicTafqeet';
import {
  buildSubItemsForMovement,
  dispatchStatementPdfToWhatsApp,
  generateAccountStatementPdfFile,
  PdfStatementPayload,
  triggerPdfDownload,
} from '../lib/statementPdf';
import { getPhoneOperationLabel } from '../lib/syncEngine';
import {
  ACCOUNT_TYPE_LABELS,
  Account,
  AccountType,
  CASHBOX_LABELS,
  convertBaseToForeign,
  convertToBase,
  CURRENCY_NAMES,
  CurrencyCode,
  exportToCsv,
  formatMoney,
  getEffectiveRates,
  INVOICE_TYPE_LABELS,
  Invoice,
  Party,
  PAYMENT_METHOD_LABELS,
  todayISO,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';
import {
  computeAllPartiesMultiCurrencyMap,
  computePartyMultiCurrencyStatement,
  CurrencyBalanceSummary,
  formatMultiCurrencyBalancesInline,
  getCurrencyShortSymbol,
  isAnyCashboxAccountCode,
  isCreditReturnInvoice,
  isMainCashboxCode,
  isPureCreditInvoiceZeroPaid,
  SUPPORTED_CURRENCIES,
} from '../lib/multiCurrencyStatement';
import { BrandLogo } from './BrandLogo';
import { SearchableSelect } from './SearchableSelect';

export type StatementScope = 'single_account' | 'single_party' | 'single_tree' | 'all_trees';
export type StatementDetailMode = 'summary' | 'detailed' | 'detailed_full';

export interface StatementLaunchConfig {
  scope: StatementScope;
  detailMode: StatementDetailMode;
  accountCode?: string;
  partyId?: string;
  treeType?: AccountType;
  currencyFilter?: 'ALL' | CurrencyCode;
}

interface Props {
  accounts: Account[];
  vouchers: Voucher[];
  invoices?: Invoice[];
  parties?: Party[];
  settings: WorkspaceSettings;
  initialConfig: StatementLaunchConfig;
  onClose: () => void;
}

interface StatementMovementRow {
  id: string;
  date: string;
  docNo: string;
  docTypeLabel: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  currency: CurrencyCode;
  linkedInvoice?: Invoice;
  linkedVoucher?: Voucher;
}

interface AccountStatementData {
  id: string;
  code: string;
  name: string;
  subtitle?: string;
  phone?: string;
  category?: string;
  accountType: AccountType;
  isDebitNormal: boolean;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  netMovement: number;
  closingBalance: number;
  currency: CurrencyCode;
  currencySummaries: CurrencyBalanceSummary[];
  activeCurrencies: CurrencyCode[];
  movements: StatementMovementRow[];
}

const TREE_ORDER: AccountType[] = ['asset', 'liability', 'equity', 'revenue', 'expense'];

function isDebitNormalType(t: AccountType): boolean {
  return t === 'asset' || t === 'expense';
}

function getBalanceNatureLabel(balance: number, isDebitNormal: boolean): string {
  if (Math.abs(balance) < 0.01) return 'متزن';
  if (isDebitNormal) {
    return balance > 0 ? 'مدين' : 'دائن';
  }
  return balance > 0 ? 'دائن' : 'مدين';
}

export function AccountStatementPrintModal({
  accounts,
  vouchers,
  invoices = [],
  parties = [],
  settings,
  initialConfig,
  onClose,
}: Props) {
  const leafAccounts = useMemo(
    () =>
      accounts
        .filter((a) => !a.isGroup && (a as { isDeleted?: boolean }).isDeleted !== true)
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [accounts]
  );

  const activeParties = useMemo(
    () => parties.filter((p) => (p as { isDeleted?: boolean }).isDeleted !== true),
    [parties]
  );

  const [scope, setScope] = useState<StatementScope>(initialConfig.scope);
  const [detailMode, setDetailMode] = useState<StatementDetailMode>(initialConfig.detailMode);
  const [selectedAccountCode, setSelectedAccountCode] = useState<string>(
    initialConfig.accountCode || leafAccounts[0]?.code || ''
  );
  const [selectedPartyId, setSelectedPartyId] = useState<string>(
    initialConfig.partyId || activeParties[0]?.id || ''
  );
  const [selectedTree, setSelectedTree] = useState<AccountType>(
    initialConfig.treeType || 'asset'
  );
  const [currencyFilter, setCurrencyFilter] = useState<'ALL' | CurrencyCode>(
    initialConfig.currencyFilter || 'ALL'
  );
  const latestActivityDate = useMemo(() => {
    let maxD = todayISO();
    for (const v of vouchers) {
      if (v.status === 'reversed' || (v as { isDeleted?: boolean }).isDeleted === true) continue;
      const d = (v.date || '').slice(0, 10);
      if (d && d > maxD) maxD = d;
    }
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) continue;
      const d = (inv.date || '').slice(0, 10);
      if (d && d > maxD) maxD = d;
    }
    return maxD;
  }, [vouchers, invoices]);
  const [fromDate, setFromDate] = useState<string>(`${new Date().getFullYear()}-01-01`);
  const [toDate, setToDate] = useState<string>(() => latestActivityDate);
  const [hideZeroAccounts, setHideZeroAccounts] = useState<boolean>(false);
  const [includeInvoiceDetails, setIncludeInvoiceDetails] = useState<boolean>(
    initialConfig.detailMode === 'detailed_full'
  );
  const [includeVoucherDetails, setIncludeVoucherDetails] = useState<boolean>(
    initialConfig.detailMode === 'detailed_full'
  );
  const [pdfBusy, setPdfBusy] = useState<'download' | 'whatsapp' | null>(null);
  const [pdfNotice, setPdfNotice] = useState<{
    text: string;
    whatsappUrl?: string;
  } | null>(null);

  useEffect(() => {
    document.body.classList.add('amh-modal-print');
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      if (document.querySelectorAll('.amh-print-portal').length <= 1) {
        document.body.classList.remove('amh-modal-print');
      }
    };
  }, [onClose]);

  const handleSelectDetailMode = (next: StatementDetailMode) => {
    setDetailMode(next);
    if (next === 'detailed_full') {
      setIncludeInvoiceDetails(true);
      setIncludeVoucherDetails(true);
    }
  };

  // Map invoices by invoiceNo/id/originalNo for fast voucher -> invoice lookup
  const invoiceByNo = useMemo(() => {
    const m = new Map<string, Invoice>();
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || (inv as { isDeleted?: boolean }).isDeleted === true) continue;
      if (inv.invoiceNo) m.set(String(inv.invoiceNo).trim(), inv);
      if (inv.id) m.set(String(inv.id).trim(), inv);
      if (inv.originalNo) m.set(String(inv.originalNo).trim(), inv);
    }
    return m;
  }, [invoices]);

  const activeVouchers = useMemo(
    () =>
      vouchers
        .filter((v) => v.status !== 'reversed' && (v as { isDeleted?: boolean }).isDeleted !== true)
        .sort((a, b) => {
          const cmp = (a.date || '').localeCompare(b.date || '');
          if (cmp !== 0) return cmp;
          return (a.voucherNo || '').localeCompare(b.voucherNo || '');
        }),
    [vouchers]
  );

  const accountOptions = useMemo(
    () =>
      leafAccounts.map((a) => ({
        value: a.code,
        label: `${a.code} — ${a.name}`,
        subLabel: ACCOUNT_TYPE_LABELS[a.type],
        keywords: `${a.code} ${a.name} ${ACCOUNT_TYPE_LABELS[a.type]}`,
      })),
    [leafAccounts]
  );

  const partyBalancesMap = useMemo(
    () =>
      computeAllPartiesMultiCurrencyMap(activeParties, invoices, activeVouchers, settings, {
        includeDetails: false,
      }),
    [activeParties, invoices, activeVouchers, settings]
  );

  const partyOptions = useMemo(
    () =>
      activeParties.map((p) => {
        const summaries = partyBalancesMap.get(p.id)?.currencySummaries || [];
        const activeNonZero = summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
        const metaText =
          activeNonZero.length > 0
            ? formatMultiCurrencyBalancesInline(activeNonZero)
            : formatMoney(0, settings.baseCurrency);
        return {
          value: p.id,
          label: p.name,
          subLabel: [
            p.partyType === 'supplier'
              ? 'مورد'
              : p.partyType === 'both'
              ? 'عميل ومورد'
              : 'عميل',
            p.category || 'عام',
            p.phone || '',
          ]
            .filter(Boolean)
            .join(' · '),
          meta: metaText,
          keywords: `${p.name} ${p.phone || ''} ${p.category || ''} ${p.accountCode || ''}`,
        };
      }),
    [activeParties, partyBalancesMap, settings.baseCurrency]
  );

  // Build Ledger Statement per Chart Account (Unmixed Multi-Currency per movement!)
  const statementMap = useMemo(() => {
    const map = new Map<string, AccountStatementData>();
    const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
    const ratesMap = getEffectiveRates(settings);

    for (const acc of leafAccounts) {
      const debitNormal = isDebitNormalType(acc.type);
      const forceYerOnly = isMainCashboxCode(acc.code);
      const accCur: CurrencyCode = forceYerOnly ? 'YER' : acc.currency || baseCur;
      const deltaOf = (d: number, c: number) => (debitNormal ? d - c : c - d);
      const toYerFromBase = (val: number) => {
        const clean = Number(val) || 0;
        if (clean === 0) return 0;
        return baseCur === 'YER'
          ? Number(clean.toFixed(2))
          : convertBaseToForeign(clean, Number(ratesMap.YER) || 1);
      };

      let totalPostedBaseDelta = 0;
      const beforeDeltaByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
      const periodDebitByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
      const periodCreditByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
      const countByCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

      const rawMovements: {
        id: string;
        date: string;
        docNo: string;
        docTypeLabel: string;
        description: string;
        debit: number;
        credit: number;
        currency: CurrencyCode;
        linkedInvoice?: Invoice;
        linkedVoucher?: Voucher;
      }[] = [];

      for (const v of activeVouchers) {
        const vDate = (v.date || '').slice(0, 10);
        const linkedInv =
          v.sourceModule === 'invoice' && v.sourceRef
            ? invoiceByNo.get(String(v.sourceRef).trim())
            : undefined;
        const baseMoveCur: CurrencyCode = linkedInv?.currency || v.currency || accCur;

        const isCreditReturnVoucher = Boolean(
          linkedInv && (isCreditReturnInvoice(linkedInv) || isPureCreditInvoiceZeroPaid(linkedInv))
        );

        for (let lIdx = 0; lIdx < (v.lines || []).length; lIdx++) {
          const line = v.lines[lIdx];
          const effectiveLineCode = line.accountCode === '1102' ? '1101' : line.accountCode;
          if (effectiveLineCode !== acc.code) continue;
          if (isCreditReturnVoucher && isAnyCashboxAccountCode(effectiveLineCode)) continue;
          const dBase = Number(line.debit) || 0;
          const cBase = Number(line.credit) || 0;
          totalPostedBaseDelta += deltaOf(dBase, cBase);

          let moveCur: CurrencyCode;
          let dNative = 0;
          let cNative = 0;

          if (forceYerOnly) {
            moveCur = 'YER';
            dNative = toYerFromBase(dBase);
            cNative = toYerFromBase(cBase);
          } else {
            const rawMoveCur = line.currency || baseMoveCur;
            moveCur = SUPPORTED_CURRENCIES.includes(rawMoveCur as CurrencyCode)
              ? (rawMoveCur as CurrencyCode)
              : accCur;
            const fx =
              !line.currency && linkedInv?.exchangeRate
                ? linkedInv.exchangeRate
                : Number(v.exchangeRateAtTime) > 0 && moveCur === (v.currency || baseMoveCur)
                ? Number(v.exchangeRateAtTime)
                : Number((v as { exchangeRate?: number }).exchangeRate) > 0 &&
                  moveCur === (v.currency || baseMoveCur)
                ? Number((v as { exchangeRate?: number }).exchangeRate)
                : moveCur === baseCur
                ? 1
                : Number(ratesMap[moveCur]) || 1;

            if (typeof line.nativeAmount === 'number' && Number.isFinite(line.nativeAmount) && line.nativeAmount > 0) {
              if (dBase > 0 && cBase === 0) dNative = line.nativeAmount;
              else if (cBase > 0 && dBase === 0) cNative = line.nativeAmount;
              else {
                dNative = moveCur === baseCur || fx <= 0 ? dBase : convertBaseToForeign(dBase, fx);
                cNative = moveCur === baseCur || fx <= 0 ? cBase : convertBaseToForeign(cBase, fx);
              }
            } else {
              dNative = moveCur === baseCur || fx <= 0 ? dBase : convertBaseToForeign(dBase, fx);
              cNative = moveCur === baseCur || fx <= 0 ? cBase : convertBaseToForeign(cBase, fx);
            }
          }

          const safeD = Number.isFinite(dNative) ? dNative : 0;
          const safeC = Number.isFinite(cNative) ? cNative : 0;
          if (fromDate && vDate < fromDate) {
            beforeDeltaByCur[moveCur] = (beforeDeltaByCur[moveCur] || 0) + deltaOf(safeD, safeC);
          } else if (toDate && vDate > toDate) {
            // after period
          } else {
            periodDebitByCur[moveCur] = (periodDebitByCur[moveCur] || 0) + safeD;
            periodCreditByCur[moveCur] = (periodCreditByCur[moveCur] || 0) + safeC;
            countByCur[moveCur] = (countByCur[moveCur] || 0) + 1;
            rawMovements.push({
              id: `${v.id}-${lIdx}`,
              date: v.date,
              docNo: linkedInv ? linkedInv.invoiceNo : v.voucherNo,
              docTypeLabel: linkedInv
                ? INVOICE_TYPE_LABELS[linkedInv.invoiceType]
                : VOUCHER_TYPE_LABELS[v.voucherType] || v.voucherType,
              description: line.memo || v.description,
              debit: dNative,
              credit: cNative,
              currency: moveCur,
              linkedInvoice: linkedInv,
              linkedVoucher: v,
            });
          }
        }
      }

      const hasExplicitAccOpening =
        acc.openingBalances && typeof acc.openingBalances === 'object';
      const baseOpeningOutsideVouchers = hasExplicitAccOpening
        ? 0
        : Number(((Number(acc.balance) || 0) - totalPostedBaseDelta).toFixed(2));
      let openingByCur: Record<CurrencyCode, number>;
      if (forceYerOnly) {
        let baseOpenYer = 0;
        if (hasExplicitAccOpening) {
          const oYer = Number(acc.openingBalances?.YER) || 0;
          const oSar = Number(acc.openingBalances?.SAR) || 0;
          const oUsd = Number(acc.openingBalances?.USD) || 0;
          const sarBase = oSar !== 0 ? (baseCur === 'SAR' ? oSar : convertToBase(oSar, Number(ratesMap.SAR) || 1)) : 0;
          const usdBase = oUsd !== 0 ? (baseCur === 'USD' ? oUsd : convertToBase(oUsd, Number(ratesMap.USD) || 1)) : 0;
          baseOpenYer = oYer + toYerFromBase(sarBase) + toYerFromBase(usdBase);
        } else {
          baseOpenYer = toYerFromBase(baseOpeningOutsideVouchers);
        }
        openingByCur = {
          YER: Number((baseOpenYer + beforeDeltaByCur.YER).toFixed(2)),
          SAR: 0,
          USD: 0,
        };
      } else {
        openingByCur = {
          YER: Number(
            (
              (hasExplicitAccOpening
                ? Number(acc.openingBalances?.YER) || 0
                : accCur === 'YER'
                ? baseOpeningOutsideVouchers
                : 0) + beforeDeltaByCur.YER
            ).toFixed(2)
          ),
          SAR: Number(
            (
              (hasExplicitAccOpening
                ? Number(acc.openingBalances?.SAR) || 0
                : accCur === 'SAR'
                ? baseOpeningOutsideVouchers
                : 0) + beforeDeltaByCur.SAR
            ).toFixed(2)
          ),
          USD: Number(
            (
              (hasExplicitAccOpening
                ? Number(acc.openingBalances?.USD) || 0
                : accCur === 'USD'
                ? baseOpeningOutsideVouchers
                : 0) + beforeDeltaByCur.USD
            ).toFixed(2)
          ),
        };
      }

      const runningByCur: Record<CurrencyCode, number> = {
        YER: openingByCur.YER,
        SAR: openingByCur.SAR,
        USD: openingByCur.USD,
      };

      const allMovements: StatementMovementRow[] = rawMovements.map((m) => {
        const cur: CurrencyCode = SUPPORTED_CURRENCIES.includes(m.currency) ? m.currency : accCur;
        runningByCur[cur] = Number(
          ((runningByCur[cur] || 0) + deltaOf(Number(m.debit) || 0, Number(m.credit) || 0)).toFixed(2)
        );
        return {
          ...m,
          currency: cur,
          runningBalance: runningByCur[cur],
        };
      });

      const currencySummaries: CurrencyBalanceSummary[] = SUPPORTED_CURRENCIES.map((cur) => ({
        currency: cur,
        openingBalance: Number((Number(openingByCur[cur]) || 0).toFixed(2)),
        totalDebit: Number((Number(periodDebitByCur[cur]) || 0).toFixed(2)),
        totalCredit: Number((Number(periodCreditByCur[cur]) || 0).toFixed(2)),
        closingBalance: Number((Number(runningByCur[cur]) || 0).toFixed(2)),
        movementsCount: countByCur[cur] || 0,
      }));

      const activeCurrencies = currencySummaries
        .filter(
          (s) =>
            Math.abs(s.openingBalance) >= 0.01 ||
            s.totalDebit > 0 ||
            s.totalCredit > 0 ||
            Math.abs(s.closingBalance) >= 0.01 ||
            s.movementsCount > 0
        )
        .map((s) => s.currency);
      if (activeCurrencies.length === 0) activeCurrencies.push(accCur);

      const filteredMovements =
        currencyFilter === 'ALL'
          ? allMovements
          : allMovements.filter((m) => m.currency === currencyFilter);

      const activeSummary =
        currencyFilter !== 'ALL'
          ? currencySummaries.find((s) => s.currency === currencyFilter)!
          : currencySummaries.find((s) => s.currency === accCur) || currencySummaries[0];

      map.set(acc.code, {
        id: acc.id,
        code: acc.code,
        name: acc.name,
        subtitle: ACCOUNT_TYPE_LABELS[acc.type],
        accountType: acc.type,
        isDebitNormal: debitNormal,
        openingBalance: activeSummary.openingBalance,
        totalDebit: activeSummary.totalDebit,
        totalCredit: activeSummary.totalCredit,
        netMovement: Number(
          deltaOf(activeSummary.totalDebit, activeSummary.totalCredit).toFixed(2)
        ),
        closingBalance: activeSummary.closingBalance,
        currency: activeSummary.currency,
        currencySummaries,
        activeCurrencies,
        movements: filteredMovements,
      });
    }

    return map;
  }, [
    leafAccounts,
    activeVouchers,
    invoiceByNo,
    fromDate,
    toDate,
    currencyFilter,
    settings.baseCurrency,
    settings.exchangeRates,
  ]);

  // Build Detailed Statement for a Specific Customer / Supplier (Party) — Unmixed per Currency!
  // Delegates directly to computePartyMultiCurrencyStatement so totals match Debt Collections 1:1.
  const partyStatement = useMemo((): AccountStatementData | null => {
    if (scope !== 'single_party') return null;
    const party =
      activeParties.find((p) => p.id === selectedPartyId) || activeParties[0];
    if (!party) return null;

    const isSupplier = party.partyType === 'supplier';
    const debitNormal = !isSupplier;

    const mc = computePartyMultiCurrencyStatement(party, invoices, activeVouchers, settings, {
      fromDate,
      toDate,
      currencyFilter: 'ALL',
      includeInvoiceDetails: false,
      includeVoucherDetails: false,
      allParties: activeParties,
    });

    const allMovements: StatementMovementRow[] = mc.rows.map((r) => ({
      id: r.id,
      date: r.date,
      docNo: r.docNo,
      docTypeLabel: r.docTypeLabel,
      description: r.description,
      debit: r.debit,
      credit: r.credit,
      runningBalance: r.runningBalance,
      currency: r.currency,
      linkedInvoice: r.linkedInvoice,
      linkedVoucher: r.linkedVoucher,
    }));

    const filteredMovements =
      currencyFilter === 'ALL'
        ? allMovements
        : allMovements.filter((m) => m.currency === currencyFilter);

    const activeSummary =
      currencyFilter !== 'ALL'
        ? mc.currencySummaries.find((s) => s.currency === currencyFilter) || mc.primarySummary
        : mc.primarySummary;

    return {
      id: party.id,
      code: party.accountCode || (isSupplier ? '2101' : '1201'),
      name: party.name,
      subtitle:
        party.partyType === 'supplier'
          ? 'حساب مورد / تاجر'
          : party.partyType === 'both'
          ? 'حساب عميل ومورد'
          : 'حساب عميل',
      phone: party.phone,
      category: party.category || 'عام',
      accountType: isSupplier ? 'liability' : 'asset',
      isDebitNormal: debitNormal,
      openingBalance: activeSummary.openingBalance,
      totalDebit: activeSummary.totalDebit,
      totalCredit: activeSummary.totalCredit,
      netMovement: Number((activeSummary.totalDebit - activeSummary.totalCredit).toFixed(2)),
      closingBalance: activeSummary.closingBalance,
      currency: activeSummary.currency,
      currencySummaries: mc.currencySummaries,
      activeCurrencies: mc.activeCurrencies,
      movements: filteredMovements,
    };
  }, [
    scope,
    parties,
    selectedPartyId,
    invoices,
    vouchers,
    settings,
    fromDate,
    toDate,
    currencyFilter,
  ]);

  const targetTrees: AccountType[] = useMemo(() => {
    if (scope === 'single_party') return [partyStatement?.accountType || 'asset'];
    if (scope === 'all_trees') return TREE_ORDER;
    if (scope === 'single_tree') return [selectedTree];
    const acc = leafAccounts.find((a) => a.code === selectedAccountCode);
    return acc ? [acc.type] : [selectedTree];
  }, [scope, partyStatement, selectedTree, selectedAccountCode, leafAccounts]);

  const sections = useMemo(() => {
    if (scope === 'single_party') {
      const items = partyStatement ? [partyStatement] : [];
      const totals = items.reduce(
        (acc, row) => ({
          opening: Number((acc.opening + row.openingBalance).toFixed(2)),
          debit: Number((acc.debit + row.totalDebit).toFixed(2)),
          credit: Number((acc.credit + row.totalCredit).toFixed(2)),
          closing: Number((acc.closing + row.closingBalance).toFixed(2)),
          movementsCount: acc.movementsCount + row.movements.length,
        }),
        { opening: 0, debit: 0, credit: 0, closing: 0, movementsCount: 0 }
      );
      return [
        {
          treeKey: partyStatement?.accountType || ('asset' as AccountType),
          sectionLabel: partyStatement
            ? `${partyStatement.subtitle} — ${partyStatement.name}`
            : 'كشف حساب عميل / مورد',
          items,
          totals,
        },
      ];
    }

    return targetTrees.map((treeKey) => {
      let items: AccountStatementData[] = [];
      if (scope === 'single_account') {
        const one = statementMap.get(selectedAccountCode);
        if (one) items = [one];
      } else {
        items = leafAccounts
          .filter((a) => a.type === treeKey)
          .map((a) => statementMap.get(a.code)!)
          .filter(Boolean);
        if (hideZeroAccounts) {
          items = items.filter((s) =>
            s.currencySummaries.some(
              (cs) =>
                Math.abs(cs.openingBalance) >= 0.01 ||
                cs.totalDebit > 0 ||
                cs.totalCredit > 0 ||
                Math.abs(cs.closingBalance) >= 0.01
            )
          );
        }
      }

      const totals = items.reduce(
        (acc, row) => ({
          opening: Number((acc.opening + row.openingBalance).toFixed(2)),
          debit: Number((acc.debit + row.totalDebit).toFixed(2)),
          credit: Number((acc.credit + row.totalCredit).toFixed(2)),
          closing: Number((acc.closing + row.closingBalance).toFixed(2)),
          movementsCount: acc.movementsCount + row.movements.length,
        }),
        { opening: 0, debit: 0, credit: 0, closing: 0, movementsCount: 0 }
      );

      return {
        treeKey,
        sectionLabel: `شجرة ${ACCOUNT_TYPE_LABELS[treeKey]} (${items.length} حساب)`,
        items,
        totals,
      };
    });
  }, [
    scope,
    partyStatement,
    targetTrees,
    selectedAccountCode,
    statementMap,
    leafAccounts,
    hideZeroAccounts,
  ]);

  const grandTotals = useMemo(() => {
    return sections.reduce(
      (acc, sec) => ({
        accountsCount: acc.accountsCount + sec.items.length,
        opening: Number((acc.opening + sec.totals.opening).toFixed(2)),
        debit: Number((acc.debit + sec.totals.debit).toFixed(2)),
        credit: Number((acc.credit + sec.totals.credit).toFixed(2)),
        closing: Number((acc.closing + sec.totals.closing).toFixed(2)),
        movementsCount: acc.movementsCount + sec.totals.movementsCount,
      }),
      { accountsCount: 0, opening: 0, debit: 0, credit: 0, closing: 0, movementsCount: 0 }
    );
  }, [sections]);

  // Aggregate unmixed currency summaries across all currently visible items
  const grandCurrencySummaries = useMemo((): CurrencyBalanceSummary[] => {
    const map: Record<CurrencyCode, CurrencyBalanceSummary> = {
      YER: {
        currency: 'YER',
        openingBalance: 0,
        totalDebit: 0,
        totalCredit: 0,
        closingBalance: 0,
        movementsCount: 0,
      },
      SAR: {
        currency: 'SAR',
        openingBalance: 0,
        totalDebit: 0,
        totalCredit: 0,
        closingBalance: 0,
        movementsCount: 0,
      },
      USD: {
        currency: 'USD',
        openingBalance: 0,
        totalDebit: 0,
        totalCredit: 0,
        closingBalance: 0,
        movementsCount: 0,
      },
    };

    for (const sec of sections) {
      for (const item of sec.items) {
        for (const cs of item.currencySummaries) {
          if (currencyFilter !== 'ALL' && cs.currency !== currencyFilter) continue;
          const target = map[cs.currency];
          target.openingBalance = Number((target.openingBalance + cs.openingBalance).toFixed(2));
          target.totalDebit = Number((target.totalDebit + cs.totalDebit).toFixed(2));
          target.totalCredit = Number((target.totalCredit + cs.totalCredit).toFixed(2));
          target.closingBalance = Number((target.closingBalance + cs.closingBalance).toFixed(2));
          target.movementsCount += cs.movementsCount;
        }
      }
    }

    const list = SUPPORTED_CURRENCIES.map((c) => map[c]);
    if (currencyFilter !== 'ALL') {
      return list.filter((s) => s.currency === currencyFilter);
    }
    const active = list.filter(
      (s) =>
        Math.abs(s.openingBalance) >= 0.01 ||
        s.totalDebit > 0 ||
        s.totalCredit > 0 ||
        Math.abs(s.closingBalance) >= 0.01 ||
        s.movementsCount > 0
    );
    return active.length > 0
      ? active
      : [map[settings.baseCurrency || 'YER']];
  }, [sections, currencyFilter, settings.baseCurrency]);

  const reportTitle = useMemo(() => {
    const modeLabel =
      detailMode === 'summary'
        ? 'إجمالي'
        : detailMode === 'detailed_full'
        ? 'تفصيلي مع تفاصيل الفواتير والأسناد'
        : 'تفصيلي';
    if (scope === 'single_party') {
      return `كشف حساب ${modeLabel} — ${partyStatement?.name || 'عميل / مورد'}`;
    }
    if (scope === 'single_account') {
      const acc = leafAccounts.find((a) => a.code === selectedAccountCode);
      return `كشف حساب ${modeLabel} — ${acc ? `${acc.code} ${acc.name}` : 'حساب فردي'}`;
    }
    if (scope === 'single_tree') {
      return `كشف حساب ${modeLabel} لشجرة ${ACCOUNT_TYPE_LABELS[selectedTree]}`;
    }
    return `كشف حساب جماعي ${modeLabel} لجميع الحسابات`;
  }, [scope, detailMode, partyStatement, leafAccounts, selectedAccountCode, selectedTree]);

  const isSingleEntityStatement =
    (scope === 'single_account' || scope === 'single_party') &&
    sections[0]?.items.length === 1;
  const singleEntity = isSingleEntityStatement ? sections[0].items[0] : null;

  const handleExportCsv = () => {
    if (detailMode === 'summary') {
      const headers = [
        'الشجرة / التصنيف',
        'رقم الحساب',
        'اسم الحساب',
        'العملة (بدون خلط)',
        'الرصيد الافتتاحي',
        'إجمالي المدين',
        'إجمالي الدائن',
        'الرصيد الختامي',
        'عدد الحركات',
      ];
      const rows: (string | number)[][] = sections.flatMap((sec) =>
        sec.items.flatMap((item) => {
          const activeCs = item.currencySummaries.filter(
            (cs) =>
              (currencyFilter === 'ALL' || cs.currency === currencyFilter) &&
              (Math.abs(cs.openingBalance) >= 0.01 ||
                cs.totalDebit > 0 ||
                cs.totalCredit > 0 ||
                Math.abs(cs.closingBalance) >= 0.01)
          );
          const list = activeCs.length > 0 ? activeCs : [item.currencySummaries[0]];
          return list.map((cs) => [
            ACCOUNT_TYPE_LABELS[item.accountType],
            item.code,
            item.name,
            cs.currency,
            cs.openingBalance,
            cs.totalDebit,
            cs.totalCredit,
            cs.closingBalance,
            cs.movementsCount,
          ]);
        })
      );
      exportToCsv(`AMH-Statement-Summary-${todayISO()}.csv`, headers, rows);
      return;
    }

    const headers = [
      'رقم الحساب',
      'اسم الحساب',
      'العملة',
      'التاريخ',
      'رقم المستند',
      'النوع',
      'البيان',
      'مدين',
      'دائن',
      'الرصيد التراكمي بالعملة',
    ];
    const rows: (string | number)[][] = sections.flatMap((sec) =>
      sec.items.flatMap((item) => {
        const out: (string | number)[][] = [];
        for (const cs of item.currencySummaries) {
          if (currencyFilter !== 'ALL' && cs.currency !== currencyFilter) continue;
          if (Math.abs(cs.openingBalance) >= 0.01 || cs.movementsCount > 0) {
            out.push([
              item.code,
              item.name,
              cs.currency,
              fromDate || '—',
              '—',
              `رصيد منقول (${cs.currency})`,
              `رصيد أول المدة (${CURRENCY_NAMES[cs.currency]})`,
              0,
              0,
              cs.openingBalance,
            ]);
          }
        }
        for (const m of item.movements) {
          out.push([
            item.code,
            item.name,
            m.currency,
            m.date,
            m.docNo,
            m.docTypeLabel,
            m.description,
            m.debit,
            m.credit,
            m.runningBalance,
          ]);
          if (includeInvoiceDetails && m.linkedInvoice) {
            for (const it of m.linkedInvoice.items) {
              out.push([
                item.code,
                item.name,
                m.linkedInvoice.currency,
                m.date,
                m.linkedInvoice.invoiceNo,
                'تفصيل صنف فاتورة',
                `${it.name}${it.imei ? ` [IMEI: ${it.imei}]` : ''} × ${it.qty} @ ${it.unitPrice}`,
                it.total,
                0,
                m.runningBalance,
              ]);
            }
          }
          if (includeVoucherDetails && m.linkedVoucher && !m.linkedInvoice) {
            for (const vl of m.linkedVoucher.lines) {
              const vlCur = vl.currency || m.linkedVoucher.currency || settings.baseCurrency;
              const vlNative = typeof vl.nativeAmount === 'number' && vl.nativeAmount > 0 ? vl.nativeAmount : null;
              const vlDebit = vl.debit > 0 ? (vlNative ?? vl.debit) : 0;
              const vlCredit = vl.credit > 0 ? (vlNative ?? vl.credit) : 0;
              out.push([
                vl.accountCode,
                vl.accountName,
                vlCur,
                m.date,
                m.linkedVoucher.voucherNo,
                'تفصيل قيد سند',
                vl.memo || m.linkedVoucher.description,
                vlDebit,
                vlCredit,
                m.runningBalance,
              ]);
            }
          }
        }
        return out;
      })
    );
    exportToCsv(`AMH-Statement-Detailed-${todayISO()}.csv`, headers, rows);
  };

  const accent = settings.invoiceAccentColor || '#0369A1';
  const showInvoiceSubTable = detailMode !== 'summary' && includeInvoiceDetails;
  const showVoucherSubTable = detailMode !== 'summary' && includeVoucherDetails;

  const buildActivePdfPayload = (): PdfStatementPayload => {
    if (singleEntity) {
      const visibleCurrencySummaries = singleEntity.currencySummaries.filter((cs) =>
        currencyFilter === 'ALL' ? true : cs.currency === currencyFilter
      );
      return {
        title: reportTitle,
        accountCode: singleEntity.code,
        accountName: singleEntity.name,
        subtitle: singleEntity.subtitle,
        phone: singleEntity.phone,
        category: singleEntity.category,
        fromDate,
        toDate,
        openingBalance: singleEntity.openingBalance,
        totalDebit: singleEntity.totalDebit,
        totalCredit: singleEntity.totalCredit,
        closingBalance: singleEntity.closingBalance,
        isDebitNormal: singleEntity.isDebitNormal,
        currency: singleEntity.currency,
        currencySummaries: visibleCurrencySummaries,
        rows:
          detailMode === 'summary'
            ? visibleCurrencySummaries
                .filter(
                  (cs) =>
                    Math.abs(cs.openingBalance) >= 0.01 ||
                    cs.totalDebit > 0 ||
                    cs.totalCredit > 0 ||
                    Math.abs(cs.closingBalance) >= 0.01
                )
                .map((cs) => ({
                  date: toDate || todayISO(),
                  docNo: cs.currency,
                  docTypeLabel: `ملخص (${CURRENCY_NAMES[cs.currency]})`,
                  description: `إجمالي حركات الحساب بعملة ${CURRENCY_NAMES[cs.currency]} (${cs.movementsCount} حركة)`,
                  debit: cs.totalDebit,
                  credit: cs.totalCredit,
                  runningBalance: cs.closingBalance,
                  currency: cs.currency,
                }))
            : singleEntity.movements.map((m) => ({
                date: m.date,
                docNo: m.docNo,
                docTypeLabel: m.docTypeLabel,
                description: m.description,
                debit: m.debit,
                credit: m.credit,
                runningBalance: m.runningBalance,
                currency: m.currency,
                subItems: buildSubItemsForMovement(
                  m.linkedInvoice,
                  m.linkedVoucher,
                  showInvoiceSubTable,
                  showVoucherSubTable,
                  m.currency
                ),
              })),
      };
    }

    // Multi-account tree/all summary payload
    const allItems = sections.flatMap((s) => s.items);
    return {
      title: reportTitle,
      accountCode: scope === 'single_tree' ? ACCOUNT_TYPE_LABELS[selectedTree] : 'ALL',
      accountName: reportTitle,
      subtitle: `${allItems.length} حساب`,
      fromDate,
      toDate,
      openingBalance: grandTotals.opening,
      totalDebit: grandTotals.debit,
      totalCredit: grandTotals.credit,
      closingBalance: grandTotals.closing,
      isDebitNormal: true,
      currency: currencyFilter !== 'ALL' ? currencyFilter : settings.baseCurrency,
      currencySummaries: grandCurrencySummaries,
      rows: allItems.map((it) => ({
        date: toDate || todayISO(),
        docNo: it.code,
        docTypeLabel: ACCOUNT_TYPE_LABELS[it.accountType],
        description: `${it.name} (${formatMultiCurrencyBalancesInline(it.currencySummaries)})`,
        debit: it.totalDebit,
        credit: it.totalCredit,
        runningBalance: it.closingBalance,
        currency: it.currency,
      })),
    };
  };

  const handleDownloadStatementPdf = async () => {
    setPdfBusy('download');
    setPdfNotice(null);
    try {
      const payload = buildActivePdfPayload();
      const { blobUrl, filename, pageCount } = await generateAccountStatementPdfFile(
        payload,
        settings
      );
      triggerPdfDownload(blobUrl, filename);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
      setPdfNotice({
        text: `تم إنشاء وتحميل ملف كشف الحساب PDF (${pageCount} صفحة): ${filename}`,
      });
    } finally {
      setPdfBusy(null);
    }
  };

  const handleSendStatementPdfWhatsApp = async () => {
    setPdfBusy('whatsapp');
    setPdfNotice(null);
    try {
      const payload = buildActivePdfPayload();
      const res = await dispatchStatementPdfToWhatsApp(payload, settings, payload.phone);
      if (res.method === 'background_pdf') {
        setPdfNotice({
          text: `تم إرسال ملف كشف الحساب PDF (${res.filename}) تلقائياً إلى واتساب ${res.phone || ''} بنجاح ✓`,
        });
      } else if (res.method === 'background_failed') {
        setPdfNotice({
          text: `تعذر إرسال ملف PDF تلقائياً: ${res.error || 'تأكد من ربط واتساب بالخلفية.'}`,
        });
      } else if (res.method === 'native_share') {
        setPdfNotice({
          text: `تم فتح مشاركة ملف كشف الحساب PDF (${res.filename}) مباشرة عبر واتساب.`,
        });
      } else if (res.method === 'cancelled') {
        setPdfNotice({
          text: 'تم إلغاء مشاركة ملف PDF.',
        });
      } else {
        setPdfNotice({
          text: `تم حفظ ملف كشف الحساب (${res.filename}) ونسخ ملخص الكشف — اضغط الزر المجاور لفتح محادثة العميل في واتساب وإرفاق الملف.`,
          whatsappUrl: res.whatsappUrl,
        });
      }
    } finally {
      setPdfBusy(null);
    }
  };

  const modalContent = (
    <div
      className="amh-print-portal fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-6xl max-h-[95dvh] flex flex-col overflow-hidden print-only-container">
        {/* Top Action & Crystal Filter Toolbar (Hidden in Print) */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 bg-slate-50 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-sky-700" />
              <h2 className="font-display text-sm font-bold text-slate-900">
                طباعة كشف الحساب بدقة كريستال (PDF + واتساب + A4)
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleExportCsv}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
              <button
                type="button"
                disabled={pdfBusy !== null}
                onClick={() => void handleDownloadStatementPdf()}
                className="px-3 py-1.5 text-xs font-semibold bg-rose-700 text-white rounded-lg hover:bg-rose-800 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {pdfBusy === 'download' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FileDown className="w-3.5 h-3.5" />
                )}
                <span>حفظ / طباعة PDF</span>
              </button>
              <button
                type="button"
                disabled={pdfBusy !== null}
                onClick={() => void handleSendStatementPdfWhatsApp()}
                className="px-3 py-1.5 text-xs font-semibold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {pdfBusy === 'whatsapp' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <MessageCircle className="w-3.5 h-3.5" />
                )}
                <span>إرسال PDF واتساب للعميل</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="px-3.5 py-1.5 text-xs font-semibold bg-sky-700 text-white rounded-lg hover:bg-sky-800 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>طباعة A4</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="إغلاق"
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {pdfNotice && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
              <div className="flex items-center gap-2 min-w-0">
                <Check className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{pdfNotice.text}</span>
              </div>
              {pdfNotice.whatsappUrl && (
                <a
                  href={pdfNotice.whatsappUrl}
                  className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>فتح تطبيق واتساب الآن</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}

          {/* Row 1: Scope & Detail Mode Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 text-xs">
            {/* Scope */}
            <div className="lg:col-span-5 flex flex-wrap items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => setScope('single_party')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  scope === 'single_party'
                    ? 'bg-sky-700 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Users className="w-3 h-3" />
                <span>عميل / مورد</span>
              </button>
              <button
                type="button"
                onClick={() => setScope('single_account')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                  scope === 'single_account'
                    ? 'bg-sky-700 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                حساب فردي
              </button>
              <button
                type="button"
                onClick={() => setScope('single_tree')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  scope === 'single_tree'
                    ? 'bg-sky-700 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <TreePine className="w-3 h-3" />
                <span>شجرة فردية</span>
              </button>
              <button
                type="button"
                onClick={() => setScope('all_trees')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  scope === 'all_trees'
                    ? 'bg-sky-700 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Layers className="w-3 h-3" />
                <span>الكل</span>
              </button>
            </div>

            {/* Detail Mode */}
            <div className="lg:col-span-4 flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
              <button
                type="button"
                onClick={() => handleSelectDetailMode('summary')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  detailMode === 'summary'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                إجمالي
              </button>
              <button
                type="button"
                onClick={() => handleSelectDetailMode('detailed')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  detailMode === 'detailed'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                تفصيلي
              </button>
              <button
                type="button"
                onClick={() => handleSelectDetailMode('detailed_full')}
                className={`flex-1 py-1.5 px-2 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap inline-flex items-center justify-center gap-1 ${
                  detailMode === 'detailed_full'
                    ? 'bg-emerald-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <ListChecks className="w-3 h-3" />
                <span>تفصيلي + فواتير وأسناد</span>
              </button>
            </div>

            {/* Date Range */}
            <div className="lg:col-span-3 grid grid-cols-2 gap-1.5">
              <input
                type="date"
                aria-label="من تاريخ"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full px-2 py-1.5 text-[11px] font-mono-num bg-white border border-slate-300 rounded-lg"
              />
              <input
                type="date"
                aria-label="إلى تاريخ"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full px-2 py-1.5 text-[11px] font-mono-num bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {/* Row 2: Entity Picker, Currency Filter & Print Details Checkboxes */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="w-full sm:w-72">
              {scope === 'single_party' ? (
                <SearchableSelect
                  options={partyOptions}
                  value={selectedPartyId}
                  onChange={setSelectedPartyId}
                  placeholder="ابحث واختر العميل أو المورد..."
                  searchPlaceholder="ابحث بالاسم أو الهاتف أو التصنيف..."
                />
              ) : scope === 'single_account' ? (
                <SearchableSelect
                  options={accountOptions}
                  value={selectedAccountCode}
                  onChange={setSelectedAccountCode}
                  placeholder="ابحث واختر الحساب..."
                  searchPlaceholder="ابحث برقم الحساب أو اسمه..."
                />
              ) : scope === 'single_tree' ? (
                <select
                  value={selectedTree}
                  onChange={(e) => setSelectedTree(e.target.value as AccountType)}
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg"
                >
                  {TREE_ORDER.map((t) => (
                    <option key={t} value={t}>
                      شجرة {ACCOUNT_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              ) : (
                <label className="px-3 py-2 bg-white border border-slate-200 rounded-lg inline-flex items-center gap-2 cursor-pointer text-[11px] text-slate-700">
                  <input
                    type="checkbox"
                    checked={hideZeroAccounts}
                    onChange={(e) => setHideZeroAccounts(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-700"
                  />
                  <span>إخفاء الحسابات الصفرية بدون حركات</span>
                </label>
              )}
            </div>

            {/* Currency Filter (No Mixing!) */}
            <div className="flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg">
              <span className="px-2 text-[11px] font-bold text-slate-600 whitespace-nowrap">
                العملة:
              </span>
              <button
                type="button"
                onClick={() => setCurrencyFilter('ALL')}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                  currencyFilter === 'ALL'
                    ? 'bg-sky-700 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                كل العملات (بدون خلط)
              </button>
              {SUPPORTED_CURRENCIES.map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setCurrencyFilter(cur)}
                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap ${
                    currencyFilter === cur
                      ? 'bg-sky-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  {CURRENCY_NAMES[cur]} ({getCurrencyShortSymbol(cur)})
                </button>
              ))}
            </div>

            {detailMode !== 'summary' && (
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-sky-200 rounded-lg cursor-pointer text-[11px] font-medium text-sky-900">
                  <input
                    type="checkbox"
                    checked={includeInvoiceDetails}
                    onChange={(e) => setIncludeInvoiceDetails(e.target.checked)}
                    className="w-3.5 h-3.5 accent-sky-700"
                  />
                  <span>طباعة تفاصيل أصناف الفواتير</span>
                </label>
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-emerald-200 rounded-lg cursor-pointer text-[11px] font-medium text-emerald-900">
                  <input
                    type="checkbox"
                    checked={includeVoucherDetails}
                    onChange={(e) => setIncludeVoucherDetails(e.target.checked)}
                    className="w-3.5 h-3.5 accent-emerald-700"
                  />
                  <span>طباعة تفاصيل قيود الأسناد</span>
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Printable Crystal A4 Statement Canvas */}
        <div className="print-scroll-body amh-statement-print-sheet flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100/70 print:p-0 print:bg-white">
          <div className="mx-auto bg-white max-w-4xl print:max-w-full p-4 sm:p-5 print:p-0 text-slate-900">
            {/* Outer Crystal Double Frame */}
            <div className="border-2 border-slate-900 p-1.5 shadow-sm print:shadow-none">
              <div className="border border-slate-400 p-5 sm:p-6 space-y-5">
                {/* Top Accent Strip */}
                <div className="h-2 w-full -mt-1 rounded-sm" style={{ backgroundColor: accent }} />

                {/* 3-Column Crystal Header */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center pb-4 border-b-2 border-slate-800">
                  {/* Right: Logo + Company Details */}
                  <div className="sm:col-span-5 flex items-start gap-3">
                    <BrandLogo
                      logoUrl={settings.companyLogo}
                      companyName={settings.companyName}
                      accentColor={accent}
                      size="md"
                    />
                    <div className="space-y-1 min-w-0">
                      <h1
                        className="font-display text-xl font-extrabold leading-tight"
                        style={{ color: accent }}
                      >
                        {settings.companyName}
                      </h1>
                      {settings.companyAddress && (
                        <p className="text-xs font-medium text-slate-600 leading-snug">
                          {settings.companyAddress}
                        </p>
                      )}
                      <div className="text-xs font-semibold text-slate-700 flex flex-wrap gap-x-2.5">
                        {settings.companyPhone && (
                          <span className="font-mono-num" dir="ltr">
                            {settings.companyPhone}
                          </span>
                        )}
                        {settings.taxNumber && (
                          <span>
                            ضريبي: <span className="font-mono-num">{settings.taxNumber}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Center: Framed Crystal Statement Title */}
                  <div className="sm:col-span-3 flex flex-col items-center justify-center">
                    <div
                      className="w-full text-center border-2 rounded px-3 py-2.5 bg-slate-50 shadow-xs print:shadow-none"
                      style={{ borderColor: accent }}
                    >
                      <div
                        className="font-display text-lg font-extrabold"
                        style={{ color: accent }}
                      >
                        {detailMode === 'summary' ? 'كشف حساب إجمالي' : 'كشف حساب تفصيلي'}
                      </div>
                      <div className="text-xs font-bold text-slate-700 mt-1">
                        {currencyFilter === 'ALL'
                          ? 'بجميع العملات (مفصولة بدون خلط)'
                          : `بعملة ${CURRENCY_NAMES[currencyFilter]}`}
                      </div>
                    </div>
                  </div>

                  {/* Left: Statement Meta Table */}
                  <div className="sm:col-span-4">
                    <table className="w-full text-xs border-collapse border border-slate-500">
                      <tbody>
                        <tr className="border-b border-slate-300">
                          <td className="bg-slate-100 font-bold text-slate-800 px-2.5 py-1.5 border-l border-slate-300 w-28">
                            من تاريخ
                          </td>
                          <td className="px-2.5 py-1.5 font-mono-num font-semibold text-left" dir="ltr">
                            {fromDate || 'البداية'}
                          </td>
                        </tr>
                        <tr className="border-b border-slate-300">
                          <td className="bg-slate-100 font-bold text-slate-800 px-2.5 py-1.5 border-l border-slate-300">
                            إلى تاريخ
                          </td>
                          <td className="px-2.5 py-1.5 font-mono-num font-semibold text-left" dir="ltr">
                            {toDate || todayISO()}
                          </td>
                        </tr>
                        <tr className="border-b border-slate-300">
                          <td className="bg-slate-100 font-bold text-slate-800 px-2.5 py-1.5 border-l border-slate-300">
                            العملات
                          </td>
                          <td className="px-2.5 py-1.5 font-bold text-sky-800 text-left">
                            {currencyFilter === 'ALL'
                              ? 'كل العملات (بدون خلط)'
                              : CURRENCY_NAMES[currencyFilter]}
                          </td>
                        </tr>
                        <tr>
                          <td className="bg-slate-100 font-bold text-slate-800 px-2.5 py-1.5 border-l border-slate-300">
                            تاريخ الطباعة
                          </td>
                          <td className="px-2.5 py-1.5 font-mono-num font-semibold text-left" dir="ltr">
                            {todayISO()}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Single Account / Single Party Crystal Identity Bar */}
                {singleEntity ? (
                  <div className="grid grid-cols-1 sm:grid-cols-12 border border-slate-600 text-sm bg-slate-50/60">
                    <div className="sm:col-span-5 flex items-center border-b sm:border-b-0 sm:border-l border-slate-300">
                      <span className="bg-slate-200/80 font-bold text-slate-800 px-3 py-2.5 border-l border-slate-300 whitespace-nowrap">
                        اسم الحساب
                      </span>
                      <span className="px-3 py-2.5 font-extrabold text-slate-950 truncate">
                        {singleEntity.name}
                      </span>
                    </div>
                    <div className="sm:col-span-2 flex items-center border-b sm:border-b-0 sm:border-l border-slate-300">
                      <span className="bg-slate-200/80 font-bold text-slate-800 px-2.5 py-2.5 border-l border-slate-300 whitespace-nowrap">
                        الرقم
                      </span>
                      <span className="px-2.5 py-2.5 font-mono-num font-bold text-sky-800">
                        {singleEntity.code}
                      </span>
                    </div>
                    <div className="sm:col-span-2 flex items-center border-b sm:border-b-0 sm:border-l border-slate-300">
                      <span className="bg-slate-200/80 font-bold text-slate-800 px-2.5 py-2.5 border-l border-slate-300 whitespace-nowrap">
                        التصنيف
                      </span>
                      <span className="px-2.5 py-2.5 font-semibold text-slate-800 truncate">
                        {singleEntity.category || singleEntity.subtitle || 'عام'}
                      </span>
                    </div>
                    <div className="sm:col-span-3 flex items-center">
                      <span className="bg-slate-200/80 font-bold text-slate-800 px-2.5 py-2.5 border-l border-slate-300 whitespace-nowrap">
                        الهاتف
                      </span>
                      <span className="px-2.5 py-2.5 font-mono-num font-semibold text-slate-800 truncate" dir="ltr">
                        {singleEntity.phone || '—'}
                      </span>
                    </div>
                  </div>
                ) : (
                  <div className="px-3.5 py-2.5 bg-slate-100 border border-slate-500 text-sm font-bold text-slate-900 flex flex-wrap items-center justify-between gap-2">
                    <span>{reportTitle}</span>
                    <span className="font-mono-num text-xs text-slate-700">
                      إجمالي الحسابات: {grandTotals.accountsCount} · الحركات:{' '}
                      {grandTotals.movementsCount}
                    </span>
                  </div>
                )}

                {/* Crystal Multi-Currency Summary Totals Table (بدون خلط العملات) */}
                <div className="border-2 border-slate-700">
                  <div className="bg-slate-900 text-white px-3.5 py-2 text-xs font-bold flex items-center justify-between">
                    <span>ملخص أرصدة الحساب حسب كل عملة (بدون خلط العملات)</span>
                    <span className="text-slate-300">
                      {grandCurrencySummaries.map((s) => s.currency).join(' / ')}
                    </span>
                  </div>
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="bg-slate-100 text-slate-800 border-b border-slate-400">
                        <th className="py-2 px-3 text-right border-l border-slate-300 font-bold">
                          العملة
                        </th>
                        <th className="py-2 px-3 text-center border-l border-slate-300 font-bold">
                          رصيد أول المدة
                        </th>
                        <th className="py-2 px-3 text-center border-l border-slate-300 font-bold">
                          إجمالي المدين (عليه)
                        </th>
                        <th className="py-2 px-3 text-center border-l border-slate-300 font-bold">
                          إجمالي الدائن (له / سداد)
                        </th>
                        <th className="py-2 px-3 text-center border-l border-slate-300 font-bold">
                          الرصيد الختامي بالعملة
                        </th>
                        <th className="py-2 px-2.5 text-center font-bold w-28">
                          الحالة
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {grandCurrencySummaries.map((cs, cIdx) => {
                        const isDebitNorm = singleEntity ? singleEntity.isDebitNormal : true;
                        const nature = getBalanceNatureLabel(cs.closingBalance, isDebitNorm);
                        return (
                          <tr
                            key={cs.currency}
                            className={`font-mono-num text-sm font-bold text-center border-t border-slate-300 ${
                              cIdx % 2 === 1 ? 'bg-slate-50' : 'bg-white'
                            }`}
                          >
                            <td className="py-2.5 px-3 text-right font-sans font-bold text-slate-900 border-l border-slate-300">
                              {CURRENCY_NAMES[cs.currency]} ({getCurrencyShortSymbol(cs.currency)})
                            </td>
                            <td
                              className="py-2.5 px-3 border-l border-slate-300 text-slate-800"
                              dir="ltr"
                            >
                              {formatMoney(cs.openingBalance, cs.currency)}
                            </td>
                            <td
                              className="py-2.5 px-3 border-l border-slate-300 text-emerald-700"
                              dir="ltr"
                            >
                              {formatMoney(cs.totalDebit, cs.currency)}
                            </td>
                            <td
                              className="py-2.5 px-3 border-l border-slate-300 text-sky-800"
                              dir="ltr"
                            >
                              {formatMoney(cs.totalCredit, cs.currency)}
                            </td>
                            <td
                              className="py-2.5 px-3 border-l border-slate-300 text-white"
                              style={{ backgroundColor: accent }}
                              dir="ltr"
                            >
                              {formatMoney(Math.abs(cs.closingBalance), cs.currency)}
                            </td>
                            <td className="py-2.5 px-2.5 font-sans text-xs font-bold text-slate-900">
                              {nature}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Statement Sections */}
                <div className="space-y-5">
                  {sections.map((sec) => (
                    <div key={sec.treeKey} className="space-y-3">
                      {!singleEntity && (
                        <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-900 text-white text-sm font-bold">
                          <span>{sec.sectionLabel}</span>
                          <div className="flex items-center gap-4 font-mono-num text-xs">
                            <span>عدد الحسابات: {sec.items.length}</span>
                            <span>عدد الحركات: {sec.totals.movementsCount}</span>
                          </div>
                        </div>
                      )}

                      {sec.items.length === 0 ? (
                        <div className="p-5 text-center text-sm text-slate-500 border border-dashed border-slate-300">
                          لا توجد حسابات أو حركات للعرض ضمن النطاق المحدد.
                        </div>
                      ) : detailMode === 'summary' ? (
                        /* SUMMARY CRYSTAL BORDERED TABLE (UNMIXED MULTI-CURRENCY ROWS) */
                        <table className="w-full text-sm border-collapse border border-slate-600">
                          <thead>
                            <tr className="bg-slate-900 text-white">
                              <th className="py-2.5 px-2 text-center border border-slate-600 w-10">م</th>
                              <th className="py-2.5 px-2.5 text-right border border-slate-600 w-24">
                                رقم الحساب
                              </th>
                              <th className="py-2.5 px-3 text-right border border-slate-600">
                                اسم الحساب
                              </th>
                              <th className="py-2.5 px-2 text-center border border-slate-600 w-20">
                                العملة
                              </th>
                              <th className="py-2.5 px-2.5 text-left border border-slate-600">
                                رصيد أول المدة
                              </th>
                              <th className="py-2.5 px-2.5 text-left border border-slate-600">
                                مدين الفترة
                              </th>
                              <th className="py-2.5 px-2.5 text-left border border-slate-600">
                                دائن الفترة
                              </th>
                              <th className="py-2.5 px-2.5 text-left border border-slate-600">
                                الرصيد الختامي
                              </th>
                              <th className="py-2.5 px-2 text-center border border-slate-600 w-20">
                                الحالة
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {sec.items.flatMap((item, idx) => {
                              const activeCs = item.currencySummaries.filter(
                                (cs) =>
                                  (currencyFilter === 'ALL' || cs.currency === currencyFilter) &&
                                  (Math.abs(cs.openingBalance) >= 0.01 ||
                                    cs.totalDebit > 0 ||
                                    cs.totalCredit > 0 ||
                                    Math.abs(cs.closingBalance) >= 0.01)
                              );
                              const list =
                                activeCs.length > 0
                                  ? activeCs
                                  : [
                                      item.currencySummaries.find(
                                        (cs) => cs.currency === item.currency
                                      ) || item.currencySummaries[0],
                                    ];
                              return list.map((cs, csIdx) => (
                                <tr
                                  key={`${item.id}-${cs.currency}`}
                                  className={(idx + csIdx) % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                                >
                                  <td className="py-1.5 px-2 text-center font-mono-num text-slate-600 border border-slate-300">
                                    {idx + 1}
                                  </td>
                                  <td className="py-1.5 px-2.5 font-mono-num font-semibold text-slate-700 border border-slate-300">
                                    {item.code}
                                  </td>
                                  <td className="py-1.5 px-3 font-semibold text-slate-900 border border-slate-300">
                                    {item.name}
                                  </td>
                                  <td className="py-1.5 px-2 text-center font-bold text-sky-900 border border-slate-300">
                                    {cs.currency}
                                  </td>
                                  <td
                                    className="py-1.5 px-2.5 text-left font-mono-num text-slate-700 border border-slate-300"
                                    dir="ltr"
                                  >
                                    {formatMoney(cs.openingBalance, cs.currency)}
                                  </td>
                                  <td
                                    className="py-1.5 px-2.5 text-left font-mono-num text-emerald-700 border border-slate-300"
                                    dir="ltr"
                                  >
                                    {cs.totalDebit > 0
                                      ? formatMoney(cs.totalDebit, cs.currency)
                                      : '0'}
                                  </td>
                                  <td
                                    className="py-1.5 px-2.5 text-left font-mono-num text-sky-800 border border-slate-300"
                                    dir="ltr"
                                  >
                                    {cs.totalCredit > 0
                                      ? formatMoney(cs.totalCredit, cs.currency)
                                      : '0'}
                                  </td>
                                  <td
                                    className="py-1.5 px-2.5 text-left font-mono-num font-bold text-slate-900 border border-slate-300"
                                    dir="ltr"
                                  >
                                    {formatMoney(Math.abs(cs.closingBalance), cs.currency)}
                                  </td>
                                  <td className="py-1.5 px-2 text-center font-semibold text-[11px] border border-slate-300">
                                    {getBalanceNatureLabel(cs.closingBalance, item.isDebitNormal)}
                                  </td>
                                </tr>
                              ));
                            })}
                          </tbody>
                        </table>
                      ) : (
                        /* DETAILED CRYSTAL LEDGER WITH NATIVE CURRENCY PER MOVEMENT */
                        <div className="space-y-4">
                          {sec.items.map((item) => {
                            const itemVisibleCurrencies = item.currencySummaries.filter(
                              (cs) =>
                                (currencyFilter === 'ALL' || cs.currency === currencyFilter) &&
                                (Math.abs(cs.openingBalance) >= 0.01 ||
                                  cs.totalDebit > 0 ||
                                  cs.totalCredit > 0 ||
                                  Math.abs(cs.closingBalance) >= 0.01 ||
                                  cs.movementsCount > 0)
                            );
                            const summariesToRender =
                              itemVisibleCurrencies.length > 0
                                ? itemVisibleCurrencies
                                : [
                                    item.currencySummaries.find(
                                      (cs) =>
                                        cs.currency ===
                                        (currencyFilter !== 'ALL' ? currencyFilter : item.currency)
                                    ) || item.currencySummaries[0],
                                  ];

                            return (
                              <div key={item.id} className="space-y-1.5">
                                {!singleEntity && (
                                  <div className="px-3.5 py-2 bg-slate-100 border border-slate-500 flex flex-wrap items-center justify-between gap-2 text-sm font-bold text-slate-900">
                                    <div>
                                      <span className="font-mono-num text-sky-800 ml-1.5">
                                        {item.code}
                                      </span>
                                      {item.name}
                                    </div>
                                    <div
                                      className="flex flex-wrap items-center gap-3 font-mono-num text-xs"
                                      dir="ltr"
                                    >
                                      {summariesToRender.map((cs) => (
                                        <span key={cs.currency} className="text-slate-900">
                                          {cs.currency}:{' '}
                                          {formatMoney(Math.abs(cs.closingBalance), cs.currency)} (
                                          {getBalanceNatureLabel(
                                            cs.closingBalance,
                                            item.isDebitNormal
                                          )}
                                          )
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                <table className="w-full text-xs border-collapse border border-slate-600">
                                  <thead>
                                    <tr className="bg-slate-900 text-white">
                                      <th className="py-2.5 px-2 text-center border border-slate-600 w-9">
                                        م
                                      </th>
                                      <th className="py-2.5 px-2 text-center border border-slate-600 w-24">
                                        التاريخ
                                      </th>
                                      <th className="py-2.5 px-2 text-center border border-slate-600 w-24">
                                        رقم المستند
                                      </th>
                                      <th className="py-2.5 px-2 text-right border border-slate-600 w-24">
                                        النوع
                                      </th>
                                      <th className="py-2.5 px-2.5 text-right border border-slate-600">
                                        البيان والتفاصيل
                                      </th>
                                      <th className="py-2.5 px-2 text-center border border-slate-600 w-16">
                                        العملة
                                      </th>
                                      <th className="py-2.5 px-2 text-left border border-slate-600 w-24">
                                        مدين
                                      </th>
                                      <th className="py-2.5 px-2 text-left border border-slate-600 w-24">
                                        دائن
                                      </th>
                                      <th className="py-2.5 px-2 text-left border border-slate-600 w-24">
                                        الرصيد بالعملة
                                      </th>
                                      <th className="py-2.5 px-2 text-center border border-slate-600 w-14">
                                        الحالة
                                      </th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {/* Opening Balance Rows per active currency */}
                                    {summariesToRender.map((cs) => (
                                      <tr
                                        key={`open-${cs.currency}`}
                                        className="bg-amber-50/70 font-semibold text-slate-800"
                                      >
                                        <td className="py-1.5 px-1.5 text-center border border-slate-300">
                                          —
                                        </td>
                                        <td className="py-1.5 px-2 text-center font-mono-num border border-slate-300">
                                          {fromDate || '—'}
                                        </td>
                                        <td className="py-1.5 px-2 text-center border border-slate-300">
                                          افتتاحي ({cs.currency})
                                        </td>
                                        <td className="py-1.5 px-2 border border-slate-300">
                                          رصيد منقول
                                        </td>
                                        <td className="py-1.5 px-2.5 border border-slate-300">
                                          رصيد أول المدة قبل تاريخ {fromDate || 'الفترة'} —{' '}
                                          {CURRENCY_NAMES[cs.currency]}
                                        </td>
                                        <td className="py-1.5 px-1.5 text-center font-bold text-sky-900 border border-slate-300">
                                          {cs.currency}
                                        </td>
                                        <td className="py-1.5 px-2 text-left font-mono-num border border-slate-300">
                                          —
                                        </td>
                                        <td className="py-1.5 px-2 text-left font-mono-num border border-slate-300">
                                          —
                                        </td>
                                        <td
                                          className="py-1.5 px-2 text-left font-mono-num font-bold border border-slate-300"
                                          dir="ltr"
                                        >
                                          {formatMoney(Math.abs(cs.openingBalance), cs.currency)}
                                        </td>
                                        <td className="py-1.5 px-1.5 text-center border border-slate-300">
                                          {getBalanceNatureLabel(
                                            cs.openingBalance,
                                            item.isDebitNormal
                                          )}
                                        </td>
                                      </tr>
                                    ))}

                                    {item.movements.length === 0 ? (
                                      <tr>
                                        <td
                                          colSpan={10}
                                          className="py-4 px-3 text-center text-slate-500 border border-slate-300"
                                        >
                                          لا توجد حركات مرحلة على هذا الحساب خلال الفترة المحددة
                                        </td>
                                      </tr>
                                    ) : (
                                      item.movements.map((m, mIdx) => {
                                        const hasInvDetail =
                                          showInvoiceSubTable &&
                                          Boolean(
                                            m.linkedInvoice && m.linkedInvoice.items.length > 0
                                          );
                                        const hasVchDetail =
                                          showVoucherSubTable &&
                                          Boolean(
                                            m.linkedVoucher &&
                                              !m.linkedInvoice &&
                                              m.linkedVoucher.lines.length > 0
                                          );

                                        return (
                                          <Fragment key={m.id}>
                                            <tr
                                              className={
                                                mIdx % 2 === 1 ? 'bg-slate-50/70' : 'bg-white'
                                              }
                                            >
                                              <td className="py-1.5 px-1.5 text-center font-mono-num text-slate-500 border border-slate-300">
                                                {mIdx + 1}
                                              </td>
                                              <td className="py-1.5 px-2 text-center font-mono-num text-slate-700 border border-slate-300">
                                                {m.date}
                                              </td>
                                              <td className="py-1.5 px-2 text-center font-mono-num font-bold text-sky-800 border border-slate-300">
                                                {m.docNo}
                                              </td>
                                              <td className="py-1.5 px-2 text-slate-700 font-medium border border-slate-300">
                                                {m.docTypeLabel}
                                              </td>
                                              <td className="py-1.5 px-2.5 text-slate-900 border border-slate-300">
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                  <span>{m.description}</span>
                                                  {getPhoneOperationLabel(m.linkedVoucher || m.linkedInvoice) && (
                                                    <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold whitespace-nowrap">
                                                      {getPhoneOperationLabel(m.linkedVoucher || m.linkedInvoice)}
                                                    </span>
                                                  )}
                                                </div>
                                              </td>
                                              <td className="py-1.5 px-1.5 text-center font-bold text-sky-900 border border-slate-300">
                                                {m.currency}
                                              </td>
                                              <td
                                                className="py-1.5 px-2 text-left font-mono-num font-semibold text-emerald-700 border border-slate-300"
                                                dir="ltr"
                                              >
                                                {m.debit > 0
                                                  ? formatMoney(m.debit, m.currency)
                                                  : '—'}
                                              </td>
                                              <td
                                                className="py-1.5 px-2 text-left font-mono-num font-semibold text-sky-800 border border-slate-300"
                                                dir="ltr"
                                              >
                                                {m.credit > 0
                                                  ? formatMoney(m.credit, m.currency)
                                                  : '—'}
                                              </td>
                                              <td
                                                className="py-1.5 px-2 text-left font-mono-num font-bold text-slate-900 border border-slate-300"
                                                dir="ltr"
                                              >
                                                {formatMoney(Math.abs(m.runningBalance), m.currency)}
                                              </td>
                                              <td className="py-1.5 px-1.5 text-center font-semibold text-[10px] border border-slate-300">
                                                {getBalanceNatureLabel(
                                                  m.runningBalance,
                                                  item.isDebitNormal
                                                )}
                                              </td>
                                            </tr>

                                            {/* Embedded Crystal Invoice Items Detail Sub-Table */}
                                            {hasInvDetail && m.linkedInvoice && (
                                              <tr className="bg-sky-50/40">
                                                <td
                                                  colSpan={10}
                                                  className="p-2.5 border border-slate-300"
                                                >
                                                  <div className="border border-sky-300 bg-white">
                                                    <div className="px-3 py-1.5 bg-sky-100/80 border-b border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-sky-950">
                                                      <span>
                                                        تفاصيل أصناف الفاتورة رقم{' '}
                                                        <span className="font-mono-num">
                                                          {m.linkedInvoice.invoiceNo}
                                                        </span>{' '}
                                                        — {m.linkedInvoice.partyName} (
                                                        {
                                                          PAYMENT_METHOD_LABELS[
                                                            m.linkedInvoice.paymentMethod
                                                          ]
                                                        }{' '}
                                                        · {WAREHOUSE_LABELS[m.linkedInvoice.warehouse]})
                                                      </span>
                                                      <span className="font-mono-num" dir="ltr">
                                                        الإجمالي:{' '}
                                                        {formatMoney(
                                                          m.linkedInvoice.total,
                                                          m.linkedInvoice.currency
                                                        )}
                                                        {m.linkedInvoice.discount &&
                                                        m.linkedInvoice.discount > 0
                                                          ? ` · خصم: ${formatMoney(m.linkedInvoice.discount, m.linkedInvoice.currency)}`
                                                          : ''}
                                                        {' · '}المدفوع:{' '}
                                                        {formatMoney(
                                                          m.linkedInvoice.paidAmount,
                                                          m.linkedInvoice.currency
                                                        )}
                                                        {' · '}المتبقي:{' '}
                                                        {formatMoney(
                                                          m.linkedInvoice.remainingAmount,
                                                          m.linkedInvoice.currency
                                                        )}
                                                      </span>
                                                    </div>
                                                    <table className="w-full text-xs border-collapse">
                                                      <thead>
                                                        <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                                                          <th className="py-1.5 px-2 text-center border-l border-slate-200 w-8">
                                                            #
                                                          </th>
                                                          <th className="py-1.5 px-2 text-center border-l border-slate-200 w-24">
                                                            الرمز
                                                          </th>
                                                          <th className="py-1.5 px-2 text-right border-l border-slate-200">
                                                            الصنف / IMEI
                                                          </th>
                                                          <th className="py-1.5 px-2 text-center border-l border-slate-200 w-16">
                                                            الكمية
                                                          </th>
                                                          <th className="py-1.5 px-2 text-left border-l border-slate-200 w-24">
                                                            السعر
                                                          </th>
                                                          <th className="py-1.5 px-2 text-left w-24">
                                                            الإجمالي
                                                          </th>
                                                        </tr>
                                                      </thead>
                                                      <tbody className="divide-y divide-slate-100">
                                                        {m.linkedInvoice.items.map((it, iIdx) => (
                                                          <tr key={`${m.linkedInvoice!.id}-it-${iIdx}`}>
                                                            <td className="py-1.5 px-2 text-center font-mono-num text-slate-500 border-l border-slate-200">
                                                              {iIdx + 1}
                                                            </td>
                                                            <td
                                                              className="py-1.5 px-2 text-center font-mono-num text-slate-600 border-l border-slate-200"
                                                              dir="ltr"
                                                            >
                                                              {it.sku || '—'}
                                                            </td>
                                                            <td className="py-1.5 px-2 text-right text-slate-900 border-l border-slate-200">
                                                              <span className="font-medium">
                                                                {it.name}
                                                              </span>
                                                              {it.imei && (
                                                                <span
                                                                  className="font-mono-num text-slate-500 mr-1.5"
                                                                  dir="ltr"
                                                                >
                                                                  [IMEI: {it.imei}]
                                                                </span>
                                                              )}
                                                            </td>
                                                            <td className="py-1.5 px-2 text-center font-mono-num font-semibold border-l border-slate-200">
                                                              {it.qty}
                                                            </td>
                                                            <td
                                                              className="py-1.5 px-2 text-left font-mono-num border-l border-slate-200"
                                                              dir="ltr"
                                                            >
                                                              {formatMoney(
                                                                it.unitPrice,
                                                                m.linkedInvoice!.currency
                                                              )}
                                                            </td>
                                                            <td
                                                              className="py-1.5 px-2 text-left font-mono-num font-bold text-slate-900"
                                                              dir="ltr"
                                                            >
                                                              {formatMoney(
                                                                it.total,
                                                                m.linkedInvoice!.currency
                                                              )}
                                                            </td>
                                                          </tr>
                                                        ))}
                                                      </tbody>
                                                    </table>
                                                  </div>
                                                </td>
                                              </tr>
                                            )}

                                            {/* Embedded Crystal Voucher Accounting Lines Sub-Table */}
                                            {hasVchDetail && m.linkedVoucher && (
                                              <tr className="bg-emerald-50/40">
                                                <td
                                                  colSpan={10}
                                                  className="p-2.5 border border-slate-300"
                                                >
                                                  <div className="border border-emerald-300 bg-white">
                                                    <div className="px-3 py-1.5 bg-emerald-100/80 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-emerald-950">
                                                      <span>
                                                        تفاصيل{' '}
                                                        {
                                                          VOUCHER_TYPE_LABELS[
                                                            m.linkedVoucher.voucherType
                                                          ]
                                                        }{' '}
                                                        رقم{' '}
                                                        <span className="font-mono-num">
                                                          {m.linkedVoucher.voucherNo}
                                                        </span>
                                                        {m.linkedVoucher.partyName
                                                          ? ` — ${m.linkedVoucher.partyName}`
                                                          : ''}
                                                      </span>
                                                      <span>
                                                        الصندوق:{' '}
                                                        {CASHBOX_LABELS[m.linkedVoucher.cashbox]} ·
                                                        القيمة:{' '}
                                                        <span className="font-mono-num" dir="ltr">
                                                          {formatMoney(
                                                            m.debit > 0
                                                              ? m.debit
                                                              : m.credit > 0
                                                                ? m.credit
                                                                : typeof m.linkedVoucher
                                                                      .nativeAmount === 'number' &&
                                                                    m.linkedVoucher.nativeAmount > 0
                                                                  ? m.linkedVoucher.nativeAmount
                                                                  : m.linkedVoucher.totalAmount,
                                                            m.currency || m.linkedVoucher.currency
                                                          )}
                                                        </span>
                                                      </span>
                                                    </div>
                                                    <table className="w-full text-xs border-collapse">
                                                      <thead>
                                                        <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                                                          <th className="py-1 px-2 text-center border-l border-slate-200 w-20">
                                                            رقم الحساب
                                                          </th>
                                                          <th className="py-1 px-2 text-right border-l border-slate-200">
                                                            اسم الحساب
                                                          </th>
                                                          <th className="py-1 px-2 text-right border-l border-slate-200">
                                                            البيان
                                                          </th>
                                                          <th className="py-1 px-2 text-left border-l border-slate-200 w-24">
                                                            مدين
                                                          </th>
                                                          <th className="py-1 px-2 text-left w-24">
                                                            دائن
                                                          </th>
                                                        </tr>
                                                      </thead>
                                                      <tbody className="divide-y divide-slate-100">
                                                        {m.linkedVoucher.lines
                                                          .filter((vl, vIdx, allLines) => {
                                                            const isPartyEntity = parties.some(
                                                              (p) => p.id === item.id
                                                            );
                                                            if (!isPartyEntity) {
                                                              return true;
                                                            }
                                                            const matchesCurrent =
                                                              (vl.partyId &&
                                                                vl.partyId === item.id) ||
                                                              (vl.partyName &&
                                                                vl.partyName
                                                                  .trim()
                                                                  .toLowerCase() ===
                                                                  item.name
                                                                    .trim()
                                                                    .toLowerCase());
                                                            if (vl.partyId || vl.partyName) {
                                                              return Boolean(matchesCurrent);
                                                            }
                                                            const prev =
                                                              vIdx > 0 ? allLines[vIdx - 1] : null;
                                                            const next =
                                                              vIdx + 1 < allLines.length
                                                                ? allLines[vIdx + 1]
                                                                : null;
                                                            const neighborParty =
                                                              next &&
                                                              (next.partyId || next.partyName)
                                                                ? next
                                                                : prev &&
                                                                    (prev.partyId || prev.partyName)
                                                                  ? prev
                                                                  : null;
                                                            if (neighborParty) {
                                                              return Boolean(
                                                                (neighborParty.partyId &&
                                                                  neighborParty.partyId ===
                                                                    item.id) ||
                                                                  (neighborParty.partyName &&
                                                                    neighborParty.partyName
                                                                      .trim()
                                                                      .toLowerCase() ===
                                                                      item.name
                                                                        .trim()
                                                                        .toLowerCase())
                                                              );
                                                            }
                                                            return true;
                                                          })
                                                          .map((vl, vIdx) => {
                                                            const lineCur =
                                                              vl.currency ||
                                                              m.linkedVoucher!.currency ||
                                                              m.currency;
                                                            const lineNative =
                                                              typeof vl.nativeAmount === 'number' &&
                                                              vl.nativeAmount > 0
                                                                ? vl.nativeAmount
                                                                : null;
                                                            const displayDebit =
                                                              vl.debit > 0
                                                                ? (lineNative ?? vl.debit)
                                                                : 0;
                                                            const displayCredit =
                                                              vl.credit > 0
                                                                ? (lineNative ?? vl.credit)
                                                                : 0;
                                                            return (
                                                              <tr
                                                                key={`${m.linkedVoucher!.id}-vl-${vIdx}`}
                                                              >
                                                                <td className="py-1 px-2 text-center font-mono-num text-slate-600 border-l border-slate-200">
                                                                  {vl.accountCode}
                                                                </td>
                                                                <td className="py-1 px-2 text-right font-medium text-slate-900 border-l border-slate-200">
                                                                  {vl.accountName}
                                                                  {vl.partyName
                                                                    ? ` (${vl.partyName})`
                                                                    : ''}
                                                                </td>
                                                                <td className="py-1 px-2 text-right text-slate-600 border-l border-slate-200">
                                                                  {vl.memo ||
                                                                    m.linkedVoucher!.description}
                                                                </td>
                                                                <td
                                                                  className="py-1 px-2 text-left font-mono-num text-emerald-700 border-l border-slate-200"
                                                                  dir="ltr"
                                                                >
                                                                  {displayDebit > 0
                                                                    ? formatMoney(
                                                                        displayDebit,
                                                                        lineCur
                                                                      )
                                                                    : '—'}
                                                                </td>
                                                                <td
                                                                  className="py-1 px-2 text-left font-mono-num text-sky-800"
                                                                  dir="ltr"
                                                                >
                                                                  {displayCredit > 0
                                                                    ? formatMoney(
                                                                        displayCredit,
                                                                        lineCur
                                                                      )
                                                                    : '—'}
                                                                </td>
                                                              </tr>
                                                            );
                                                          })}
                                                      </tbody>
                                                    </table>
                                                  </div>
                                                </td>
                                              </tr>
                                            )}
                                          </Fragment>
                                        );
                                      })
                                    )}
                                  </tbody>
                                  <tfoot>
                                    {summariesToRender.map((cs) => (
                                      <tr
                                        key={`foot-${cs.currency}`}
                                        className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-600"
                                      >
                                        <td
                                          colSpan={5}
                                          className="py-2 px-3 text-right border border-slate-400"
                                        >
                                          إجمالي حركات عملة {CURRENCY_NAMES[cs.currency]} ({cs.movementsCount} حركة)
                                        </td>
                                        <td className="py-2 px-1.5 text-center font-bold text-sky-900 border border-slate-400">
                                          {cs.currency}
                                        </td>
                                        <td
                                          className="py-2 px-2 text-left font-mono-num text-emerald-800 border border-slate-400"
                                          dir="ltr"
                                        >
                                          {formatMoney(cs.totalDebit, cs.currency)}
                                        </td>
                                        <td
                                          className="py-2 px-2 text-left font-mono-num text-sky-900 border border-slate-400"
                                          dir="ltr"
                                        >
                                          {formatMoney(cs.totalCredit, cs.currency)}
                                        </td>
                                        <td
                                          className="py-2 px-2 text-left font-mono-num border border-slate-400"
                                          dir="ltr"
                                        >
                                          {formatMoney(Math.abs(cs.closingBalance), cs.currency)}
                                        </td>
                                        <td className="py-2 px-1.5 text-center border border-slate-400">
                                          {getBalanceNatureLabel(
                                            cs.closingBalance,
                                            item.isDebitNormal
                                          )}
                                        </td>
                                      </tr>
                                    ))}
                                  </tfoot>
                                </table>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Arabic Tafqeet for Single Entity Closing Balance (Per Active Currency without mixing!) */}
                {singleEntity && (
                  <div className="print-avoid-break border border-slate-500 text-sm">
                    <div className="bg-slate-100 px-3.5 py-2 font-bold text-slate-800 border-b border-slate-300 flex items-center justify-between">
                      <span>الرصيد الختامي كتابةً لكل عملة (التفقيط بدون خلط العملات)</span>
                    </div>
                    <div className="divide-y divide-slate-200">
                      {grandCurrencySummaries.map((cs) => (
                        <div
                          key={cs.currency}
                          className="px-3.5 py-2.5 font-bold text-slate-950 flex flex-wrap items-center justify-between gap-2"
                        >
                          <span>
                            • ({CURRENCY_NAMES[cs.currency]}):{' '}
                            {amountToArabicWords(Math.abs(cs.closingBalance), cs.currency)} — (
                            {getBalanceNatureLabel(cs.closingBalance, singleEntity.isDebitNormal)})
                          </span>
                          <span className="font-mono-num text-sky-900" dir="ltr">
                            {formatMoney(Math.abs(cs.closingBalance), cs.currency)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Print Signature Footer */}
                <div className="print-avoid-break pt-6 mt-2 border-t border-slate-300 grid grid-cols-3 gap-4 text-center text-sm text-slate-800">
                  <div>
                    <div className="font-bold">إعداد المحاسب</div>
                    <div className="mt-9 border-b border-dashed border-slate-500 mx-4" />
                  </div>
                  <div>
                    <div className="font-bold">المراجعة والتدقيق</div>
                    <div className="mt-9 border-b border-dashed border-slate-500 mx-4" />
                  </div>
                  <div>
                    <div className="font-bold">اعتماد الإدارة / الختم</div>
                    <div className="mt-9 border-b border-dashed border-slate-500 mx-4" />
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
