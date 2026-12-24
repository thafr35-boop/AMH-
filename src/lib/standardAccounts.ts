import {
  Account,
  AccountType,
  ALL_CASHBOXES,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CurrencyCode,
  EXPENSE_CATEGORIES,
  Party,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

export interface StandardAccountDef {
  code: string;
  name: string;
  parentCode: string;
  type: AccountType;
  isGroup: boolean;
  demoBalance?: number;
}

export const STANDARD_CHART_ACCOUNTS: StandardAccountDef[] = [
  // 1. Assets (الأصول)
  { code: '1', name: 'الأصول', parentCode: '', type: 'asset', isGroup: true },
  { code: '11', name: 'الأصول المتداولة والنقدية والصناديق', parentCode: '1', type: 'asset', isGroup: true },
  { code: '1101', name: 'الصندوق', parentCode: '11', type: 'asset', isGroup: false, demoBalance: 17350 },
  { code: '1103', name: 'الذيب للصرافة', parentCode: '11', type: 'asset', isGroup: false, demoBalance: 18200 },
  { code: '1104', name: 'جيب', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1105', name: 'تاجر جوالي', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1106', name: 'ون كاش', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1107', name: 'فلوسك', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1108', name: 'أبو عمر للصرافة', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1109', name: 'الكريمي', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1110', name: 'عميل جوالي', parentCode: '11', type: 'asset', isGroup: false },
  { code: '1201', name: 'ذمم العملاء (المدينون)', parentCode: '11', type: 'asset', isGroup: false, demoBalance: 3420 },
  { code: '1202', name: 'ذمم عقود التقسيط', parentCode: '11', type: 'asset', isGroup: false, demoBalance: 2100 },
  { code: '1301', name: 'مخزون الهواتف والإلكترونيات', parentCode: '11', type: 'asset', isGroup: false, demoBalance: 28600 },
  { code: '1302', name: 'مخزون قطع غيار الصيانة', parentCode: '11', type: 'asset', isGroup: false, demoBalance: 4350 },

  // 2. Liabilities (الخصوم والالتزامات)
  { code: '2', name: 'الخصوم والالتزامات', parentCode: '', type: 'liability', isGroup: true },
  { code: '2101', name: 'ذمم الموردين (الدائنون)', parentCode: '2', type: 'liability', isGroup: false, demoBalance: 9800 },
  { code: '2102', name: 'ضريبة القيمة المضافة المستحقة', parentCode: '2', type: 'liability', isGroup: false, demoBalance: 1120 },

  // 3. Equity (حقوق الملكية)
  { code: '3', name: 'حقوق الملكية', parentCode: '', type: 'equity', isGroup: true },
  { code: '3101', name: 'رأس المال', parentCode: '3', type: 'equity', isGroup: false, demoBalance: 55000 },

  // 4. Revenue (الإيرادات)
  { code: '4', name: 'الإيرادات', parentCode: '', type: 'revenue', isGroup: true },
  { code: '41', name: 'إيرادات النشاط والمبيعات', parentCode: '4', type: 'revenue', isGroup: true },
  { code: '4101', name: 'مبيعات الهواتف والإلكترونيات', parentCode: '41', type: 'revenue', isGroup: false, demoBalance: 18450 },
  { code: '4102', name: 'إيرادات ورشة الصيانة', parentCode: '41', type: 'revenue', isGroup: false, demoBalance: 3180 },
  { code: '4103', name: 'إيرادات الإكسسوارات والخدمات', parentCode: '41', type: 'revenue', isGroup: false, demoBalance: 1640 },
  { code: '4109', name: 'إيرادات زيادة جرد الصندوق', parentCode: '41', type: 'revenue', isGroup: false },

  // 5. Expenses & COGS (المصروفات والتكاليف)
  { code: '5', name: 'المصروفات والتكاليف', parentCode: '', type: 'expense', isGroup: true },
  { code: '51', name: 'تكلفة المبيعات والقطع', parentCode: '5', type: 'expense', isGroup: true },
  { code: '5101', name: 'تكلفة البضاعة المباعة', parentCode: '51', type: 'expense', isGroup: false, demoBalance: 12900 },
  { code: '5102', name: 'تكلفة قطع غيار الصيانة', parentCode: '51', type: 'expense', isGroup: false, demoBalance: 980 },
  { code: '52', name: 'المصروفات الإدارية والتشغيلية', parentCode: '5', type: 'expense', isGroup: true },
  { code: '5201', name: 'مصاريف رواتب وفنيين', parentCode: '52', type: 'expense', isGroup: false, demoBalance: 1850 },
  { code: '5202', name: 'إيجار ومرافق المحل', parentCode: '52', type: 'expense', isGroup: false, demoBalance: 920 },
  { code: '5203', name: 'مصاريف الكهرباء والمياه', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5204', name: 'مصاريف الإنترنت والاتصالات', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5205', name: 'سلف وعهد الموظفين', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5206', name: 'صيانة وتشغيل المحل', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5207', name: 'مصاريف النقل والمواصلات', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5208', name: 'مصاريف الدعاية والتسويق', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5209', name: 'مصروفات عمومية ونثرية', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5210', name: 'تكاليف الصيانة', parentCode: '52', type: 'expense', isGroup: false },
  { code: '5211', name: 'مصروف البيت', parentCode: '52', type: 'expense', isGroup: false },
];

export const PROTECTED_SYSTEM_ACCOUNT_CODES = new Set<string>([
  '1', '11', '1000', '1100',
  ...ALL_CASHBOXES.map((cb) => CASHBOX_ACCOUNT_CODES[cb]),
  '1200', '1201', '1202', '1300', '1301', '1302',
  '2', '2000', '2100', '2101', '2102',
  '3', '3000', '3101',
  '4', '4000', '41', '4101', '4102', '4103', '4109',
  '5', '5000', '51', '5101', '5102', '52',
  '5201', '5202', '5203', '5204', '5205', '5206', '5207', '5208', '5209', '5210', '5211',
]);

export function inferAccountClassificationFromCode(code: string): {
  type: AccountType;
  parentCode: string;
} {
  const clean = String(code || '').trim();
  if (clean.startsWith('11')) return { type: 'asset', parentCode: '11' };
  if (clean.startsWith('1201') && clean.length > 4) return { type: 'asset', parentCode: '1201' };
  if (clean.startsWith('12')) return { type: 'asset', parentCode: '11' };
  if (clean.startsWith('13')) return { type: 'asset', parentCode: '11' };
  if (clean.startsWith('1')) return { type: 'asset', parentCode: '1' };
  if (clean.startsWith('2101') && clean.length > 4) return { type: 'liability', parentCode: '2101' };
  if (clean.startsWith('2')) return { type: 'liability', parentCode: '2' };
  if (clean.startsWith('3')) return { type: 'equity', parentCode: '3' };
  if (clean.startsWith('41')) return { type: 'revenue', parentCode: '41' };
  if (clean.startsWith('4')) return { type: 'revenue', parentCode: '4' };
  if (clean.startsWith('51')) return { type: 'expense', parentCode: '51' };
  if (clean.startsWith('52')) return { type: 'expense', parentCode: '52' };
  if (clean.startsWith('5')) return { type: 'expense', parentCode: '5' };
  return { type: 'expense', parentCode: '52' };
}

export function compareAccountCodesNatural(a: string, b: string): number {
  const ca = String(a || '').trim();
  const cb = String(b || '').trim();
  const maxLen = Math.max(ca.length, cb.length);
  const pa = ca.padEnd(maxLen, ' ');
  const pb = cb.padEnd(maxLen, ' ');
  return pa.localeCompare(pb, 'en', { numeric: true });
}

export interface MissingAccountProvisionSpec {
  code: string;
  name: string;
  parentCode: string;
  type: AccountType;
  isGroup: boolean;
  currency: CurrencyCode;
  initialBalance: number;
  reason: 'standard' | 'voucher_ref' | 'party_ref' | 'auto_expense_ref' | 'shareholder_ref';
}

export function computeMissingChartAccounts(input: {
  existingAccounts: Account[];
  vouchers: Voucher[];
  parties: Party[];
  settings: WorkspaceSettings;
}): {
  missing: MissingAccountProvisionSpec[];
  orphanParentCount: number;
  circularParentCount: number;
  duplicateCodes: string[];
} {
  const baseCur: CurrencyCode = input.settings.baseCurrency || 'YER';
  const existingByCode = new Map<string, Account>();
  const duplicateCodes: string[] = [];
  for (const acc of input.existingAccounts) {
    const c = String(acc?.code || '').trim();
    if (!c) continue;
    if (existingByCode.has(c)) {
      if (!duplicateCodes.includes(c)) duplicateCodes.push(c);
    } else {
      existingByCode.set(c, acc);
    }
  }

  const missingMap = new Map<string, MissingAccountProvisionSpec>();

  // 1. All standard accounts in STANDARD_CHART_ACCOUNTS
  for (const def of STANDARD_CHART_ACCOUNTS) {
    if (existingByCode.has(def.code)) continue;
    missingMap.set(def.code, {
      code: def.code,
      name: def.name,
      parentCode: def.parentCode,
      type: def.type,
      isGroup: def.isGroup,
      currency: def.code === '1101' ? 'YER' : baseCur,
      initialBalance: 0,
      reason: 'standard',
    });
  }

  // Helper to compute posted movement delta if creating an account that already has voucher lines
  const computePostedBalanceForCode = (code: string, type: AccountType): number => {
    const isDebitNormal = type === 'asset' || type === 'expense';
    let sum = 0;
    for (const v of input.vouchers) {
      if (!v || v.status === 'reversed') continue;
      for (const l of v.lines || []) {
        if (String(l?.accountCode || '').trim() !== code) continue;
        const d = Number(l.debit) || 0;
        const c = Number(l.credit) || 0;
        sum += isDebitNormal ? d - c : c - d;
      }
    }
    return Number(sum.toFixed(2));
  };

  // 2. Any accountCode referenced in active vouchers
  for (const v of input.vouchers) {
    if (!v || v.status === 'reversed') continue;
    for (const l of v.lines || []) {
      const rawCode = String(l?.accountCode || '').trim();
      const code = rawCode === '1102' ? '1101' : rawCode;
      if (!code || !/^[0-9A-Za-z-]+$/.test(code)) continue;
      if (existingByCode.has(code) || missingMap.has(code)) continue;

      const inferred = inferAccountClassificationFromCode(code);
      const matchedCashbox = (Object.entries(CASHBOX_ACCOUNT_CODES) as [keyof typeof CASHBOX_LABELS, string][]).find(
        ([, cbCode]) => cbCode === code
      )?.[0];
      const matchedExpCat = EXPENSE_CATEGORIES.find((ec) => ec.accountCode === code);
      const fallbackName =
        (matchedCashbox ? CASHBOX_LABELS[matchedCashbox] : '') ||
        matchedExpCat?.accountName ||
        String(l.accountName || '').trim() ||
        `حساب ${code}`;
      missingMap.set(code, {
        code,
        name: fallbackName.slice(0, 120),
        parentCode: inferred.parentCode,
        type: inferred.type,
        isGroup: false,
        currency: code === '1101' ? 'YER' : baseCur,
        initialBalance: computePostedBalanceForCode(code, inferred.type),
        reason: 'voucher_ref',
      });
    }
  }

  // 3. Any custom accountCode linked to a Party
  for (const p of input.parties) {
    const code = String(p?.accountCode || '').trim();
    if (!code || !/^[0-9A-Za-z-]+$/.test(code)) continue;
    if (existingByCode.has(code) || missingMap.has(code)) continue;
    const isSup = p.partyType === 'supplier';
    const type: AccountType = isSup ? 'liability' : 'asset';
    missingMap.set(code, {
      code,
      name: String(p.name || `حساب ${code}`).trim().slice(0, 120),
      parentCode: isSup ? '2101' : '1201',
      type,
      isGroup: false,
      currency: baseCur,
      initialBalance: computePostedBalanceForCode(code, type),
      reason: 'party_ref',
    });
  }

  // 4. Any accountCode in daily auto expenses
  for (const rule of input.settings.dailyAutoExpenses || []) {
    const code = String(rule?.accountCode || '').trim();
    if (!code || !/^[0-9A-Za-z-]+$/.test(code)) continue;
    if (existingByCode.has(code) || missingMap.has(code)) continue;
    const inferred = inferAccountClassificationFromCode(code);
    missingMap.set(code, {
      code,
      name: String(rule.title || `مصروف ${code}`).trim().slice(0, 120),
      parentCode: inferred.parentCode,
      type: inferred.type,
      isGroup: false,
      currency: baseCur,
      initialBalance: computePostedBalanceForCode(code, inferred.type),
      reason: 'auto_expense_ref',
    });
  }

  // 5. Any accountCode in shareholders
  for (const sh of input.settings.shareholders || []) {
    const code = String((sh as { accountCode?: string })?.accountCode || '').trim();
    if (!code || !/^[0-9A-Za-z-]+$/.test(code)) continue;
    if (existingByCode.has(code) || missingMap.has(code)) continue;
    missingMap.set(code, {
      code,
      name: String(sh.name || `شريك ${code}`).trim().slice(0, 120),
      parentCode: '3',
      type: 'equity',
      isGroup: false,
      currency: baseCur,
      initialBalance: computePostedBalanceForCode(code, 'equity'),
      reason: 'shareholder_ref',
    });
  }

  // Ensure parent groups for any dynamically discovered missing accounts exist too
  for (const spec of Array.from(missingMap.values())) {
    const pCode = spec.parentCode;
    if (!pCode || existingByCode.has(pCode) || missingMap.has(pCode)) continue;
    const stdParent = STANDARD_CHART_ACCOUNTS.find((s) => s.code === pCode);
    if (stdParent) {
      missingMap.set(stdParent.code, {
        code: stdParent.code,
        name: stdParent.name,
        parentCode: stdParent.parentCode,
        type: stdParent.type,
        isGroup: stdParent.isGroup,
        currency: baseCur,
        initialBalance: 0,
        reason: 'standard',
      });
    }
  }

  // Tree integrity check on existing accounts
  let orphanParentCount = 0;
  let circularParentCount = 0;
  for (const acc of input.existingAccounts) {
    const p = String(acc.parentCode || '').trim();
    if (!p) continue;
    if (p === acc.code) {
      circularParentCount += 1;
      continue;
    }
    if (!existingByCode.has(p) && !missingMap.has(p)) {
      orphanParentCount += 1;
      continue;
    }
    const visited = new Set<string>([acc.code]);
    let curParent = p;
    let steps = 0;
    while (curParent && steps < 12) {
      if (visited.has(curParent)) {
        circularParentCount += 1;
        break;
      }
      visited.add(curParent);
      curParent = String(existingByCode.get(curParent)?.parentCode || '').trim();
      steps += 1;
    }
  }

  const missing = Array.from(missingMap.values()).sort((a, b) =>
    compareAccountCodesNatural(a.code, b.code)
  );

  return { missing, orphanParentCount, circularParentCount, duplicateCodes };
}
