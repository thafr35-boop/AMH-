import { doc, serverTimestamp, writeBatch as rawWriteBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { isPhoneReadOnlyMode, PHONE_READ_ONLY_MESSAGE } from './appMode';
import {
  type EmbeddedBatchOp,
  isEmbeddedLocalModeActive,
  localCommitBatch,
} from './embeddedDesktopDb';
import {
  addMonthsISO,
  CurrencyCode,
  DEFAULT_SETTINGS,
  getDefaultRatesForBase,
  makeId,
  todayISO,
} from '../types/amh';
import { STANDARD_CHART_ACCOUNTS } from './standardAccounts';

function writeBatch(firestore: typeof db) {
  if (isEmbeddedLocalModeActive()) {
    const ops: EmbeddedBatchOp[] = [];
    const localBatch = {
      set: (ref: { path?: string }, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
        ops.push({ type: 'set', path: ref?.path || '', data: data || {}, merge: Boolean(opts?.merge) });
        return localBatch;
      },
      update: (ref: { path?: string }, patch: Record<string, unknown>) => {
        ops.push({ type: 'update', path: ref?.path || '', data: patch || {} });
        return localBatch;
      },
      delete: (ref: { path?: string }) => {
        ops.push({ type: 'delete', path: ref?.path || '' });
        return localBatch;
      },
      commit: () => localCommitBatch(ops),
    };
    return localBatch as unknown as ReturnType<typeof rawWriteBatch>;
  }
  return rawWriteBatch(firestore);
}

export async function seedStandardAccounts(ownerId: string, currency: CurrencyCode = 'YER') {
  if (isPhoneReadOnlyMode()) {
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
  const batch = writeBatch(db);
  const now = serverTimestamp();

  for (const acc of STANDARD_CHART_ACCOUNTS) {
    const id = `acc_${ownerId.slice(0, 6)}_${acc.code}`;
    batch.set(doc(db, 'accounts', id), {
      ownerId,
      code: acc.code,
      name: acc.name,
      parentCode: acc.parentCode,
      type: acc.type,
      isGroup: acc.isGroup,
      currency: acc.code === '1101' ? 'YER' : currency,
      balance: acc.demoBalance ?? 0,
      createdAt: now,
      updatedAt: now,
    });
  }

  // Save default settings
  batch.set(doc(db, 'settings', ownerId), {
    ownerId,
    ...DEFAULT_SETTINGS,
    baseCurrency: currency,
    exchangeRates: getDefaultRatesForBase(currency),
    updatedAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'accounts');
  }
}

export async function seedFullDemoWorkspace(ownerId: string, currency: CurrencyCode = 'YER') {
  if (isPhoneReadOnlyMode()) {
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
  await seedStandardAccounts(ownerId, currency);

  const batch = writeBatch(db);
  const now = serverTimestamp();
  const today = todayISO();

  // 1. Suppliers & Customers (Parties)
  const sup1Id = makeId('pty');
  const sup2Id = makeId('pty');
  const sup3Id = makeId('pty');
  const cus1Id = makeId('pty');
  const cus2Id = makeId('pty');
  const cus3Id = makeId('pty');

  const parties = [
    {
      id: sup1Id,
      name: 'شركة النخبة لتوزيع الهواتف الذكية',
      partyType: 'supplier',
      phone: '+966 55 410 2200',
      email: 'orders@nokhba-mobile.com',
      address: 'منطقة الموزعين — البرج التقني',
      accountCode: '2101',
      priceTier: 'wholesale',
      creditLimit: 50000,
      loyaltyPoints: 0,
      balance: -6400,
      notes: 'المورد الرئيسي لأجهزة Apple و Samsung',
    },
    {
      id: sup2Id,
      name: 'مؤسسة الدقة لقطع غيار الصيانة',
      partyType: 'supplier',
      phone: '+966 54 880 1190',
      email: 'sales@diqqa-parts.com',
      address: 'سوق الإلكترونيات المركزي — بوابة 4',
      accountCode: '2101',
      priceTier: 'wholesale',
      creditLimit: 15000,
      loyaltyPoints: 0,
      balance: -3400,
      notes: 'شاشات أصلية وبطاريات وآيسيات شحن',
    },
    {
      id: sup3Id,
      name: 'دار المستقبل للإكسسوارات والملحقات',
      partyType: 'supplier',
      phone: '+966 50 772 9044',
      email: 'supply@future-acc.com',
      address: 'الحي التجاري الشرقي',
      accountCode: '2101',
      priceTier: 'wholesale',
      creditLimit: 10000,
      loyaltyPoints: 0,
      balance: 0,
      notes: 'شواحن Anker وكابلات وحمايات شاشات',
    },
    {
      id: cus1Id,
      name: 'طارق عبد الله السالم',
      partyType: 'customer',
      phone: '+966 56 320 4411',
      email: 'tariq.salem@example.com',
      address: 'حي الياسمين — شارع الملك فهد',
      accountCode: '1201',
      priceTier: 'retail',
      creditLimit: 3000,
      loyaltyPoints: 420,
      balance: 1200,
      notes: 'عميل دائم في المبيعات والتقسيط',
    },
    {
      id: cus2Id,
      name: 'متجر الأفق للاتصالات (نصف جملة)',
      partyType: 'customer',
      phone: '+966 59 112 7733',
      email: 'procurement@ofoq-telecom.com',
      address: 'السوق المركزي — محل رقم 18',
      accountCode: '1201',
      priceTier: 'semi_wholesale',
      creditLimit: 12000,
      loyaltyPoints: 890,
      balance: 2220,
      notes: 'يشتري كميات أسبوعية بأسعار نصف الجملة',
    },
    {
      id: cus3Id,
      name: 'نورة محمد القحطاني',
      partyType: 'customer',
      phone: '+966 53 601 8822',
      email: 'noura.q@example.com',
      address: 'حي العليا',
      accountCode: '1201',
      priceTier: 'retail',
      creditLimit: 2000,
      loyaltyPoints: 250,
      balance: 0,
      notes: 'عميلة صيانة ومبيعات أجهزة',
    },
  ];

  for (const p of parties) {
    batch.set(doc(db, 'parties', p.id), {
      ownerId,
      name: p.name,
      partyType: p.partyType,
      phone: p.phone,
      email: p.email,
      address: p.address,
      accountCode: p.accountCode,
      priceTier: p.priceTier,
      creditLimit: p.creditLimit,
      loyaltyPoints: p.loyaltyPoints,
      balance: p.balance,
      notes: p.notes,
      createdAt: now,
      updatedAt: now,
    });
  }

  // 2. Products (with assigned Suppliers & Low-Stock Thresholds)
  const p1Id = makeId('prd');
  const p2Id = makeId('prd');
  const p3Id = makeId('prd');
  const p4Id = makeId('prd');
  const p5Id = makeId('prd');
  const p6Id = makeId('prd');
  const p7Id = makeId('prd');

  const products = [
    {
      id: p1Id,
      sku: 'IPH-16PM-256',
      barcode: '194253981201',
      name: 'iPhone 16 Pro Max 256GB تيتانيوم صحراوي',
      category: 'smartphone',
      brand: 'Apple',
      warehouse: 'main',
      unit: 'جهاز',
      supplierId: sup1Id,
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      requiresImei: true,
      costPrice: 1120,
      retailPrice: 1299,
      semiWholesalePrice: 1245,
      wholesalePrice: 1195,
      stockQty: 4,
      minStock: 3,
      warrantyMonths: 12,
    },
    {
      id: p2Id,
      sku: 'SAM-S25U-512',
      barcode: '880609512345',
      name: 'Samsung Galaxy S25 Ultra 512GB رمادي تيتانيوم',
      category: 'smartphone',
      brand: 'Samsung',
      warehouse: 'main',
      unit: 'جهاز',
      supplierId: sup1Id,
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      requiresImei: true,
      costPrice: 1050,
      retailPrice: 1240,
      semiWholesalePrice: 1180,
      wholesalePrice: 1130,
      stockQty: 2, // Below minStock -> triggers low-stock alert!
      minStock: 4,
      warrantyMonths: 24,
    },
    {
      id: p3Id,
      sku: 'IPAD-AIR-M2',
      barcode: '194253771122',
      name: 'Apple iPad Air M2 11-inch Wi-Fi 128GB',
      category: 'electronics',
      brand: 'Apple',
      warehouse: 'main',
      unit: 'جهاز',
      supplierId: sup1Id,
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      requiresImei: true,
      costPrice: 540,
      retailPrice: 649,
      semiWholesalePrice: 615,
      wholesalePrice: 585,
      stockQty: 5,
      minStock: 2,
      warrantyMonths: 12,
    },
    {
      id: p4Id,
      sku: 'PRT-OLED-15P',
      barcode: '700112233445',
      name: 'شاشة OLED أصلية iPhone 15 Pro (فحص وكالة)',
      category: 'spare_part',
      brand: 'Apple Parts',
      warehouse: 'main',
      unit: 'قطعة',
      supplierId: sup2Id,
      supplierName: 'مؤسسة الدقة لقطع غيار الصيانة',
      requiresImei: false,
      costPrice: 145,
      retailPrice: 230,
      semiWholesalePrice: 205,
      wholesalePrice: 185,
      stockQty: 2, // Low stock alert!
      minStock: 5,
      warrantyMonths: 3,
    },
    {
      id: p5Id,
      sku: 'PRT-BAT-S24U',
      barcode: '700112233499',
      name: 'بطارية أصلية Samsung S24 Ultra 5000mAh',
      category: 'spare_part',
      brand: 'Samsung Parts',
      warehouse: 'main',
      unit: 'قطعة',
      supplierId: sup2Id,
      supplierName: 'مؤسسة الدقة لقطع غيار الصيانة',
      requiresImei: false,
      costPrice: 24,
      retailPrice: 55,
      semiWholesalePrice: 45,
      wholesalePrice: 38,
      stockQty: 14,
      minStock: 5,
      warrantyMonths: 6,
    },
    {
      id: p6Id,
      sku: 'PRT-IC-TRISTAR',
      barcode: '700112233555',
      name: 'آيسي شحن أصلي U2 / Hydra لأجهزة آيفون',
      category: 'spare_part',
      brand: 'MicroParts',
      warehouse: 'main',
      unit: 'قطعة',
      supplierId: sup2Id,
      supplierName: 'مؤسسة الدقة لقطع غيار الصيانة',
      requiresImei: false,
      costPrice: 9,
      retailPrice: 35,
      semiWholesalePrice: 25,
      wholesalePrice: 18,
      stockQty: 3, // Low stock alert!
      minStock: 10,
      warrantyMonths: 1,
    },
    {
      id: p7Id,
      sku: 'ACC-ANK-65W',
      barcode: '194644098765',
      name: 'شاحن Anker GaNPrime السريع 65W مع كابل USB-C',
      category: 'accessory',
      brand: 'Anker',
      warehouse: 'main',
      unit: 'علبة',
      supplierId: sup3Id,
      supplierName: 'دار المستقبل للإكسسوارات والملحقات',
      requiresImei: false,
      costPrice: 28,
      retailPrice: 49,
      semiWholesalePrice: 42,
      wholesalePrice: 36,
      stockQty: 26,
      minStock: 8,
      warrantyMonths: 18,
    },
  ];

  for (const pr of products) {
    batch.set(doc(db, 'products', pr.id), {
      ownerId,
      sku: pr.sku,
      barcode: pr.barcode,
      name: pr.name,
      category: pr.category,
      brand: pr.brand,
      warehouse: pr.warehouse,
      unit: pr.unit,
      supplierId: pr.supplierId,
      supplierName: pr.supplierName,
      requiresImei: pr.requiresImei,
      costPrice: pr.costPrice,
      retailPrice: pr.retailPrice,
      semiWholesalePrice: pr.semiWholesalePrice,
      wholesalePrice: pr.wholesalePrice,
      stockQty: pr.stockQty,
      minStock: pr.minStock,
      warrantyMonths: pr.warrantyMonths,
      createdAt: now,
      updatedAt: now,
    });
  }

  // 3. IMEI Records
  const imeis = [
    {
      id: makeId('imei'),
      imei: '358492091234561',
      imei2: '358492091234562',
      productId: p1Id,
      productName: 'iPhone 16 Pro Max 256GB تيتانيوم صحراوي',
      brand: 'Apple',
      color: 'تيتانيوم صحراوي',
      storage: '256GB',
      status: 'in_stock',
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      purchaseInvoiceNo: 'PUR-2026-001',
      purchaseDate: today,
      purchasePrice: 1120,
      customerName: '',
      saleInvoiceNo: '',
      saleDate: '',
      salePrice: 0,
      warrantyExpiry: '',
      notes: 'جهاز جديد بختم الوكالة',
    },
    {
      id: makeId('imei'),
      imei: '358492091234889',
      imei2: '358492091234890',
      productId: p1Id,
      productName: 'iPhone 16 Pro Max 256GB تيتانيوم صحراوي',
      brand: 'Apple',
      color: 'تيتانيوم صحراوي',
      storage: '256GB',
      status: 'sold',
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      purchaseInvoiceNo: 'PUR-2026-001',
      purchaseDate: today,
      purchasePrice: 1120,
      customerName: 'طارق عبد الله السالم',
      saleInvoiceNo: 'INV-2026-1001',
      saleDate: today,
      salePrice: 1299,
      warrantyExpiry: addMonthsISO(today, 12),
      notes: 'تم البيع مع كفالة سنة كاملة',
    },
    {
      id: makeId('imei'),
      imei: '352910447821903',
      imei2: '352910447821904',
      productId: p2Id,
      productName: 'Samsung Galaxy S25 Ultra 512GB رمادي تيتانيوم',
      brand: 'Samsung',
      color: 'رمادي تيتانيوم',
      storage: '512GB',
      status: 'in_stock',
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      purchaseInvoiceNo: 'PUR-2026-002',
      purchaseDate: today,
      purchasePrice: 1050,
      customerName: '',
      saleInvoiceNo: '',
      saleDate: '',
      salePrice: 0,
      warrantyExpiry: '',
      notes: 'ضمان الوكيل سنتين',
    },
    {
      id: makeId('imei'),
      imei: '356771098443210',
      imei2: '',
      productId: p3Id,
      productName: 'Apple iPad Air M2 11-inch Wi-Fi 128GB',
      brand: 'Apple',
      color: 'أزرق سماوي',
      storage: '128GB',
      status: 'in_stock',
      supplierName: 'شركة النخبة لتوزيع الهواتف الذكية',
      purchaseInvoiceNo: 'PUR-2026-002',
      purchaseDate: today,
      purchasePrice: 540,
      customerName: '',
      saleInvoiceNo: '',
      saleDate: '',
      salePrice: 0,
      warrantyExpiry: '',
      notes: '',
    },
  ];

  for (const im of imeis) {
    const { id: imeiDocId, ...imeiData } = im;
    batch.set(doc(db, 'imeis', imeiDocId), {
      ownerId,
      ...imeiData,
      createdAt: now,
      updatedAt: now,
    });
  }

  // 4. Sample Posted Invoices
  const inv1Id = makeId('inv');
  const inv2Id = makeId('inv');

  batch.set(doc(db, 'invoices', inv1Id), {
    ownerId,
    invoiceNo: 'INV-2026-1001',
    invoiceType: 'sale',
    paymentMethod: 'cash',
    partyId: cus1Id,
    partyName: 'طارق عبد الله السالم',
    partyEmail: 'tariq.salem@example.com',
    warehouse: 'main',
    currency,
    exchangeRate: 1,
    items: [
      {
        productId: p1Id,
        name: 'iPhone 16 Pro Max 256GB تيتانيوم صحراوي',
        sku: 'IPH-16PM-256',
        qty: 1,
        unitPrice: 1299,
        costPrice: 1120,
        imei: '358492091234889',
        total: 1299,
      },
      {
        productId: p7Id,
        name: 'شاحن Anker GaNPrime السريع 65W مع كابل USB-C',
        sku: 'ACC-ANK-65W',
        qty: 1,
        unitPrice: 49,
        costPrice: 28,
        imei: '',
        total: 49,
      },
    ],
    subtotal: 1348,
    discount: 0,
    taxRate: 0,
    tax: 0,
    total: 1348,
    paidAmount: 1348,
    remainingAmount: 0,
    templateStyle: 'modern',
    emailSentAt: today,
    status: 'posted',
    notes: 'تم تسليم الجهاز مع فاتورة الضمان الأصلية',
    date: today,
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'invoices', inv2Id), {
    ownerId,
    invoiceNo: 'INV-2026-1002',
    invoiceType: 'sale',
    paymentMethod: 'credit',
    partyId: cus2Id,
    partyName: 'متجر الأفق للاتصالات (نصف جملة)',
    partyEmail: 'procurement@ofoq-telecom.com',
    warehouse: 'main',
    currency,
    exchangeRate: 1,
    items: [
      {
        productId: p7Id,
        name: 'شاحن Anker GaNPrime السريع 65W مع كابل USB-C',
        sku: 'ACC-ANK-65W',
        qty: 10,
        unitPrice: 42,
        costPrice: 28,
        imei: '',
        total: 420,
      },
    ],
    subtotal: 420,
    discount: 20,
    taxRate: 0,
    tax: 0,
    total: 400,
    paidAmount: 200,
    remainingAmount: 200,
    templateStyle: 'classic',
    emailSentAt: '',
    status: 'posted',
    notes: 'دفعة أولى نقدية والباقي آجل 15 يوم',
    date: today,
    createdAt: now,
    updatedAt: now,
  });

  // 5. Maintenance Workshop Cards (Device, Part, Warranty Return — including 1 delayed)
  const rep1Id = makeId('rep');
  const rep2Id = makeId('rep');
  const rep3Id = makeId('rep');

  const pastDate = new Date(Date.now() - 3 * 86400000).toISOString().slice(0, 10);

  batch.set(doc(db, 'repairs', rep1Id), {
    ownerId,
    ticketNo: 'MNT-2026-401',
    cardType: 'device',
    customerId: cus3Id,
    customerName: 'نورة محمد القحطاني',
    customerPhone: '+966 53 601 8822',
    deviceBrand: 'Apple',
    deviceModel: 'iPhone 15 Pro',
    imei: '354491088776543',
    passcode: '124580',
    accessoriesReceived: 'الجهاز بدون شريحة وبدون كفر',
    reportedFault: 'كسر في الشاشة الأمامية وتوقف اللمس الجزئي',
    technicalDiagnosis: 'تم فحص اللوحة الأم سليمة، يلزم تبديل شاشة OLED أصلية ونقل بيانات True Tone',
    technicianName: 'المهندس عبدالرحمن ظافر',
    status: 'ready',
    estimatedCost: 270,
    partsCost: 230,
    laborCost: 40,
    totalCost: 270,
    advancePaid: 100,
    remainingAmount: 170,
    warrantyDays: 90,
    partsUsed: [
      { productId: p4Id, name: 'شاشة OLED أصلية iPhone 15 Pro (فحص وكالة)', qty: 1, cost: 145, price: 230 },
    ],
    expectedDeliveryDate: today,
    deliveredAt: '',
    parentTicketNo: '',
    smsNotified: true,
    notes: 'تم إرسال إشعار جاهزية الاستلام للعميلة',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'repairs', rep2Id), {
    ownerId,
    ticketNo: 'MNT-2026-402',
    cardType: 'device',
    customerId: cus1Id,
    customerName: 'طارق عبد الله السالم',
    customerPhone: '+966 56 320 4411',
    deviceBrand: 'Samsung',
    deviceModel: 'Galaxy S24 Ultra',
    imei: '359980112233445',
    passcode: 'نمط L',
    accessoriesReceived: 'الجهاز مع القلم S-Pen',
    reportedFault: 'الجهاز لا يشحن نهائياً ويسخن عند توصيل الشاحن',
    technicalDiagnosis: 'عطل في دائرة الشحن والبطارية تحتاج تبديل',
    technicianName: 'المهندس عبدالرحمن ظافر',
    status: 'in_progress',
    estimatedCost: 110,
    partsCost: 55,
    laborCost: 55,
    totalCost: 110,
    advancePaid: 30,
    remainingAmount: 80,
    warrantyDays: 60,
    partsUsed: [
      { productId: p5Id, name: 'بطارية أصلية Samsung S24 Ultra 5000mAh', qty: 1, cost: 24, price: 55 },
    ],
    expectedDeliveryDate: pastDate, // Delayed repair alert!
    deliveredAt: '',
    parentTicketNo: '',
    smsNotified: false,
    notes: 'تأخر التسليم بانتظار اختبار استقرار الشحن 24 ساعة',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'repairs', rep3Id), {
    ownerId,
    ticketNo: 'MNT-2026-403',
    cardType: 'part',
    customerId: cus2Id,
    customerName: 'متجر الأفق للاتصالات (نصف جملة)',
    customerPhone: '+966 59 112 7733',
    deviceBrand: 'Apple',
    deviceModel: 'لوحة أم iPhone 14 Pro Max (قطعة منفصلة)',
    imei: 'MB-14PM-8821',
    passcode: '',
    accessoriesReceived: 'لوحة أم مفكوكة فقط',
    reportedFault: 'شورت على خط التغذية الرئيسي VDD_MAIN',
    technicalDiagnosis: 'تم تحديد المكثف التالف وتبديل آيسي الشحن',
    technicianName: 'المهندس عبدالرحمن ظافر',
    status: 'diagnosing',
    estimatedCost: 95,
    partsCost: 35,
    laborCost: 60,
    totalCost: 95,
    advancePaid: 0,
    remainingAmount: 95,
    warrantyDays: 30,
    partsUsed: [],
    expectedDeliveryDate: addMonthsISO(today, 0),
    deliveredAt: '',
    parentTicketNo: '',
    smsNotified: false,
    notes: 'صيانة بوردات لتاجر جملة',
    createdAt: now,
    updatedAt: now,
  });

  // 6. Installment Contract
  const ins1Id = makeId('ins');
  const schedule = Array.from({ length: 6 }, (_, i) => ({
    index: i + 1,
    dueDate: addMonthsISO(today, i),
    amount: 175,
    paidAmount: i === 0 ? 175 : 0,
    status: i === 0 ? 'paid' : 'pending',
    paidDate: i === 0 ? today : '',
  }));

  batch.set(doc(db, 'installments', ins1Id), {
    ownerId,
    contractNo: 'INS-2026-301',
    invoiceNo: 'INV-2026-0995',
    customerId: cus1Id,
    customerName: 'طارق عبد الله السالم',
    customerPhone: '+966 56 320 4411',
    guarantorName: 'سعد عبد الله السالم',
    guarantorPhone: '+966 55 900 1122',
    deviceName: 'Samsung Galaxy S25 Ultra 512GB رمادي تيتانيوم',
    imei: '352910447821555',
    totalPrice: 1350,
    downPayment: 300,
    financedAmount: 1050,
    monthsCount: 6,
    monthlyAmount: 175,
    paidTotal: 475,
    remainingTotal: 875,
    nextDueDate: schedule[1].dueDate,
    status: 'active',
    schedule,
    createdAt: now,
    updatedAt: now,
  });

  // 7. Posted Accounting Vouchers
  const v1Id = makeId('vch');
  const v2Id = makeId('vch');
  const v3Id = makeId('vch');

  batch.set(doc(db, 'vouchers', v1Id), {
    ownerId,
    voucherNo: 'VCH-2026-001',
    voucherType: 'journal',
    sourceModule: 'invoice',
    sourceRef: 'INV-2026-1001',
    date: today,
    currency,
    totalAmount: 1550.2,
    description: 'قيد مبيعات آلي — فاتورة رقم INV-2026-1001 (طارق عبد الله السالم)',
    cashbox: 'main',
    partyName: 'طارق عبد الله السالم',
    lines: [
      { accountCode: '1101', accountName: 'الصندوق', debit: 1550.2, credit: 0, memo: 'تحصيل نقدي' },
      { accountCode: '4101', accountName: 'مبيعات الهواتف والإلكترونيات', debit: 0, credit: 1348, memo: 'صافي المبيعات' },
      { accountCode: '2102', accountName: 'ضريبة القيمة المضافة المستحقة', debit: 0, credit: 202.2, memo: 'ضريبة 15%' },
    ],
    status: 'posted',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'vouchers', v2Id), {
    ownerId,
    voucherNo: 'VCH-2026-002',
    voucherType: 'receipt',
    sourceModule: 'repair',
    sourceRef: 'MNT-2026-401',
    date: today,
    currency,
    totalAmount: 100,
    description: 'سند قبض دفعة مقدمة صيانة — بطاقة MNT-2026-401 (نورة محمد القحطاني)',
    cashbox: 'main',
    partyName: 'نورة محمد القحطاني',
    lines: [
      { accountCode: '1101', accountName: 'الصندوق', debit: 100, credit: 0, memo: 'عربون صيانة شاشة' },
      { accountCode: '4102', accountName: 'إيرادات ورشة الصيانة', debit: 0, credit: 100, memo: 'إيراد ورشة الصيانة' },
    ],
    status: 'posted',
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'vouchers', v3Id), {
    ownerId,
    voucherNo: 'VCH-2026-003',
    voucherType: 'receipt',
    sourceModule: 'installment',
    sourceRef: 'INS-2026-301',
    date: today,
    currency,
    totalAmount: 175,
    description: 'تحصيل القسط الشهري #1 — عقد تقسيط INS-2026-301',
    cashbox: 'main',
    partyName: 'طارق عبد الله السالم',
    lines: [
      { accountCode: '1101', accountName: 'الصندوق', debit: 175, credit: 0, memo: 'سداد قسط شهري' },
      { accountCode: '1202', accountName: 'ذمم عقود التقسيط', debit: 0, credit: 175, memo: 'تخفيض رصيد القسط' },
    ],
    status: 'posted',
    createdAt: now,
    updatedAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'demo_seed');
  }
}
