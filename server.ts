import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type, type FunctionDeclaration } from '@google/genai';
import {
  connectBackgroundWhatsApp,
  disconnectBackgroundWhatsApp,
  flushAllWhatsAppSessionsToCloud,
  getBackgroundWhatsAppDebugInfo,
  getBackgroundWhatsAppStatus,
  getSmartGroupBotStatus,
  linkSmartGroupBot,
  listParticipatingWhatsAppGroups,
  prewarmSavedWhatsAppSessions,
  refreshFirebaseIdToken,
  registerSmartGroupMessageHandler,
  sendBackgroundWhatsAppBatch,
  sendBackgroundWhatsAppDocument,
  sendBackgroundWhatsAppGroupDocument,
  sendBackgroundWhatsAppImage,
  sendBackgroundWhatsAppMessage,
  sendSmartGroupMessage,
  syncSmartGroupBotSnapshot,
  testSmartGroupBotReply,
  updateSessionAuthTokens,
  verifyFirebaseBearerToken,
} from './server/whatsappBackgroundService.ts';
import { patchExeWithLiveOrigin } from './server/windowsSetupBuilder.ts';
import {
  matchPartyOrAccountDeterministically,
  normalizePdfArabicCell,
  parsePdfVouchersDeterministically,
} from './src/lib/pdfStatementParser.ts';
import {
  normalizeDigits as normalizePdfDigits,
  parseStructuredLinesDetailed,
} from './src/lib/pdfProductParser.ts';
import {
  deleteRelayUnifiedBackup,
  getRelayPurchaseOrders,
  getRelayStatusSummary,
  getRelayUnifiedBackup,
  listRelayUnifiedBackups,
  mergeRelayPurchaseOrders,
  pullSyncRelaySince,
  pushSyncRelayOps,
  replaceRelayWithAuthoritativeSnapshot,
  resolvePeerRole,
  saveRelayUnifiedBackup,
  subscribeSyncRelaySse,
  upsertAutoSendSettingsRelayOp,
  upsertMobileVoucherRelayOp,
  type SyncRelayIncomingOp,
} from './server/syncRelayService.ts';

const PERMANENT_PROD_ORIGIN =
  'https://amh-studio.ai.studio';

function sanitizeProductionOrigin(raw: string): string {
  const clean = String(raw || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(clean)) return PERMANENT_PROD_ORIGIN;
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (
      host.includes('ais-dev-') ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host.includes('amh-studio-')
    ) {
      return PERMANENT_PROD_ORIGIN;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return PERMANENT_PROD_ORIGIN;
  }
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SMART_ACCOUNTANT_TOOLS: FunctionDeclaration[] = [
  {
    name: 'create_repair_card',
    description:
      'إنشاء وإضافة فاتورة أو كرت صيانة جديد لعميل في ورشة الصيانة (استلام جهاز أو قطعة أو ضمان).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        cardType: {
          type: Type.STRING,
          description: 'نوع كرت الصيانة: device (جهاز) أو part (قطعة) أو warranty_return (مرتجع ضمان). الافتراضي device.',
        },
        customerName: { type: Type.STRING, description: 'اسم العميل بالكامل.' },
        customerPhone: { type: Type.STRING, description: 'رقم هاتف العميل (إن وُجد).' },
        deviceBrand: { type: Type.STRING, description: 'ماركة الجهاز مثل Apple أو Samsung أو Xiaomi.' },
        deviceModel: { type: Type.STRING, description: 'اسم وموديل الجهاز مثل iPhone 14 Pro أو Galaxy S23.' },
        imei: { type: Type.STRING, description: 'الرقم التسلسلي IMEI إن ذُكر.' },
        passcode: { type: Type.STRING, description: 'رمز قفل الشاشة إن ذُكر.' },
        accessoriesReceived: { type: Type.STRING, description: 'الملحقات المستلمة مع الجهاز (شاحن، كفر، شريحة...).' },
        reportedFault: { type: Type.STRING, description: 'وصف العطل المطلوب إصلاحه.' },
        technicalDiagnosis: { type: Type.STRING, description: 'التشخيص الفني الأولي إن ذُكر.' },
        technicianName: { type: Type.STRING, description: 'اسم الفني المسؤول عن الصيانة.' },
        laborCost: { type: Type.NUMBER, description: 'أجور الصيانة / المصنعية (رقم موجب).' },
        estimatedCost: { type: Type.NUMBER, description: 'التكلفة الإجمالية المقدرة للصيانة (أجور + قطع).' },
        advancePaid: { type: Type.NUMBER, description: 'الدفعة المقدمة المدفوعة عند الاستلام (0 إن لم يدفع).' },
        warrantyDays: { type: Type.NUMBER, description: 'مدة الضمان بالأيام (الافتراضي 7).' },
        expectedDeliveryDate: { type: Type.STRING, description: 'تاريخ التسليم المتوقع بصيغة YYYY-MM-DD.' },
        partsUsed: {
          type: Type.ARRAY,
          description: 'قطع الغيار المستخدمة في الصيانة إن ذُكرت.',
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'اسم قطعة الغيار.' },
              qty: { type: Type.NUMBER, description: 'الكمية.' },
              price: { type: Type.NUMBER, description: 'سعر القطعة للعميل.' },
            },
            required: ['name', 'qty', 'price'],
          },
        },
        notes: { type: Type.STRING, description: 'أي ملاحظات إضافية.' },
      },
      required: ['customerName', 'deviceModel', 'reportedFault'],
    },
  },
  {
    name: 'deliver_or_update_repair',
    description:
      'تحديث حالة كرت صيانة قائم أو تسليم الجهاز للعميل (نقدي كامل أو تسليم وإبقاء الباقي آجل في حساب العميل مع إمكانية دفعة جزئية).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticketNoOrCustomer: {
          type: Type.STRING,
          description: 'رقم كرت الصيانة مثل REP-2026-101 أو اسم العميل/الجهاز للبحث عنه.',
        },
        status: {
          type: Type.STRING,
          description:
            'الحالة الجديدة: received | diagnosing | waiting_parts | in_progress | ready | delivered | unrepairable',
        },
        deliveryPaymentMode: {
          type: Type.STRING,
          description: 'عند التسليم: cash (تحصيل كامل نقداً) أو credit (تسليم وإبقاء الباقي آجل في حساب العميل).',
        },
        deliveryPaidAmount: {
          type: Type.NUMBER,
          description: 'المبلغ المدفوع نقداً لحظة التسليم الآجل (0 إذا لم يدفع شيء الآن).',
        },
        laborCost: { type: Type.NUMBER, description: 'تحديث أجور الصيانة إن طلب المستخدم تعديلها.' },
        technicalDiagnosis: { type: Type.STRING, description: 'تحديث التشخيص الفني.' },
        notes: { type: Type.STRING, description: 'ملاحظات إضافية.' },
      },
      required: ['ticketNoOrCustomer', 'status'],
    },
  },
  {
    name: 'create_invoice',
    description:
      'إنشاء فاتورة مبيعات أو مشتريات أو مرتجع مبيعات أو مرتجع مشتريات مع ترحيلها تلقائياً للحسابات والمخزون.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        invoiceType: {
          type: Type.STRING,
          description: 'نوع الفاتورة: sale (مبيعات) | purchase (مشتريات) | sale_return (مرتجع مبيعات) | purchase_return (مرتجع مشتريات).',
        },
        paymentMethod: {
          type: Type.STRING,
          description: 'طريقة الدفع: cash (نقدي) | card (شبكة/بنك) | credit (آجل) | installment (تقسيط).',
        },
        partyName: { type: Type.STRING, description: 'اسم العميل أو المورد (أو "عميل نقدي").' },
        partyPhone: { type: Type.STRING, description: 'رقم هاتف العميل أو المورد إن ذُكر.' },
        currency: { type: Type.STRING, description: 'عملة الفاتورة: YER (ريال يمني - الافتراضي) أو SAR أو USD.' },
        warehouse: {
          type: Type.STRING,
          description: 'المستودع الموحد للفواتير: main (المستودع الرئيسي).',
        },
        cashbox: {
          type: Type.STRING,
          description: 'الصندوق: main (الصندوق - الافتراضي) | maintenance (صندوق الصيانة) | jeeb (جيب) | jawali (تاجر جوالي) | jawali_customer (عميل جوالي) | onecash (ون كاش) | flousak (فلوسك) | abuomar (أبو عمر للصرافة) | kuraimi (الكريمي) | bank (الذيب للصرافة).',
        },
        items: {
          type: Type.ARRAY,
          description: 'قائمة الأصناف في الفاتورة.',
          items: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'اسم الصنف.' },
              qty: { type: Type.NUMBER, description: 'الكمية / العدد.' },
              unitPrice: { type: Type.NUMBER, description: 'سعر الوحدة.' },
              imei: { type: Type.STRING, description: 'رقم IMEI إن وُجد.' },
            },
            required: ['name', 'qty', 'unitPrice'],
          },
        },
        discount: { type: Type.NUMBER, description: 'مبلغ الخصم الإجمالي (الافتراضي 0).' },
        paidAmount: {
          type: Type.NUMBER,
          description: 'المبلغ المدفوع فعلياً (للنقدي يساوي الإجمالي تلقائياً، وللآجل يساوي 0 أو الدفعة الجزئية).',
        },
        date: { type: Type.STRING, description: 'تاريخ الفاتورة YYYY-MM-DD.' },
        notes: { type: Type.STRING, description: 'ملاحظات الفاتورة.' },
      },
      required: ['invoiceType', 'paymentMethod', 'partyName', 'items'],
    },
  },
  {
    name: 'create_receipt_voucher',
    description: 'تسجيل سند قبض / تحصيل مبلغ مالي أو سداد دين من عميل وتخفيض رصيده تلقائياً.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        partyName: { type: Type.STRING, description: 'اسم العميل الدافع.' },
        amount: { type: Type.NUMBER, description: 'المبلغ المقبوض.' },
        currency: {
          type: Type.STRING,
          description: 'عملة المبلغ: YER (ريال يمني - الافتراضي) | SAR (ريال سعودي) | USD (دولار).',
        },
        cashbox: {
          type: Type.STRING,
          description: 'الصندوق المستلم: main (الصندوق - الافتراضي) | maintenance (صندوق الصيانة) | jeeb (جيب) | jawali (تاجر جوالي) | jawali_customer (عميل جوالي) | onecash (ون كاش) | flousak (فلوسك) | abuomar (أبو عمر للصرافة) | kuraimi (الكريمي) | bank (الذيب للصرافة).',
        },
        description: { type: Type.STRING, description: 'بيان / سبب السند.' },
        date: { type: Type.STRING, description: 'تاريخ السند YYYY-MM-DD.' },
      },
      required: ['partyName', 'amount'],
    },
  },
  {
    name: 'create_payment_voucher',
    description: 'تسجيل سند صرف (سداد لمورد أو تسجيل مصروف مثل إيجار، كهرباء، رواتب، نقل، مصاريف عامة).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        payeeName: { type: Type.STRING, description: 'اسم المورد أو الجهة المستفيدة أو بند المصروف.' },
        isSupplierPayment: {
          type: Type.BOOLEAN,
          description: 'true إذا كان سداد حساب مورد، false إذا كان مصروف تشغيلي.',
        },
        amount: { type: Type.NUMBER, description: 'المبلغ المصروف.' },
        currency: {
          type: Type.STRING,
          description: 'عملة المبلغ: YER (ريال يمني - الافتراضي) | SAR (ريال سعودي) | USD (دولار).',
        },
        cashbox: {
          type: Type.STRING,
          description: 'الصندوق الدافع: main (الصندوق) | maintenance (صندوق الصيانة) | jeeb (جيب) | jawali (تاجر جوالي) | jawali_customer (عميل جوالي) | onecash (ون كاش) | flousak (فلوسك) | abuomar (أبو عمر للصرافة) | kuraimi (الكريمي) | bank (الذيب للصرافة).',
        },
        description: { type: Type.STRING, description: 'بيان الصرف.' },
        date: { type: Type.STRING, description: 'تاريخ السند YYYY-MM-DD.' },
      },
      required: ['payeeName', 'amount'],
    },
  },
  {
    name: 'transfer_between_cashboxes',
    description:
      'تحويل مبلغ مالي من صندوق أو محفظة إلكترونية إلى صندوق أو محفظة أخرى بنفس العملة (مثل تحويل من الصندوق الرئيسي إلى الكريمي أو جوالي أو جيب أو فلوسك أو الذيب للصرافة).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        fromCashbox: {
          type: Type.STRING,
          description:
            'الصندوق أو المحفظة المرسِلة: main | maintenance | jeeb | jawali | jawali_customer | onecash | flousak | abuomar | kuraimi | bank.',
        },
        toCashbox: {
          type: Type.STRING,
          description:
            'الصندوق أو المحفظة المستلِمة: main | maintenance | jeeb | jawali | jawali_customer | onecash | flousak | abuomar | kuraimi | bank.',
        },
        amount: { type: Type.NUMBER, description: 'المبلغ المحوّل (رقم موجب).' },
        currency: {
          type: Type.STRING,
          description: 'العملة: YER (ريال يمني - الافتراضي) | SAR (ريال سعودي) | USD (دولار).',
        },
        description: { type: Type.STRING, description: 'بيان التحويل.' },
        date: { type: Type.STRING, description: 'تاريخ التحويل YYYY-MM-DD.' },
      },
      required: ['fromCashbox', 'toCashbox', 'amount'],
    },
  },
  {
    name: 'create_journal_entry',
    description:
      'تسجيل قيد يومي محاسبي مزدوج (حساب مدين وحساب دائن) للتسويات المحاسبية أو تسوية أرصدة عملاء/موردين أو مصاريف خاصة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        debitAccount: {
          type: Type.STRING,
          description: 'اسم أو رمز الحساب المدين (منه)، مثل: 1101 الصندوق أو 1201 ذمم العملاء أو 5201 مصروفات تشغيلية.',
        },
        creditAccount: {
          type: Type.STRING,
          description: 'اسم أو رمز الحساب الدائن (له)، مثل: 1101 الصندوق أو 2101 ذمم الموردين أو 4101 المبيعات.',
        },
        amount: { type: Type.NUMBER, description: 'المبلغ (رقم موجب).' },
        currency: {
          type: Type.STRING,
          description: 'العملة: YER | SAR | USD.',
        },
        partyName: { type: Type.STRING, description: 'اسم العميل أو المورد المرتبط بالقيد إن وجد.' },
        description: { type: Type.STRING, description: 'شرح وبيان القيد اليومي.' },
        date: { type: Type.STRING, description: 'تاريخ القيد YYYY-MM-DD.' },
      },
      required: ['debitAccount', 'creditAccount', 'amount', 'description'],
    },
  },
  {
    name: 'create_party',
    description: 'إضافة عميل أو مورد جديد إلى دليل العملاء والموردين.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'اسم العميل أو المورد.' },
        partyType: { type: Type.STRING, description: 'النوع: customer (عميل) | supplier (مورد) | both (عميل ومورد).' },
        phone: { type: Type.STRING, description: 'رقم الهاتف / واتساب.' },
        category: { type: Type.STRING, description: 'التصنيف مثل عام، جملة، تجزئة، VIP.' },
        priceTier: { type: Type.STRING, description: 'الفئة السعرية: retail | semi_wholesale | wholesale.' },
        address: { type: Type.STRING, description: 'العنوان.' },
        balance: { type: Type.NUMBER, description: 'الرصيد الافتتاحي (موجب يعني عليه للعميل).' },
        creditLimit: { type: Type.NUMBER, description: 'سقف الائتمان المسموح.' },
        notes: { type: Type.STRING, description: 'ملاحظات.' },
      },
      required: ['name', 'partyType'],
    },
  },
  {
    name: 'create_product',
    description: 'إضافة صنف / منتج جديد إلى المخزون والمستودعات.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'اسم الصنف.' },
        sku: { type: Type.STRING, description: 'رمز الصنف SKU (اختياري).' },
        barcode: { type: Type.STRING, description: 'الباركود (اختياري).' },
        category: {
          type: Type.STRING,
          description: 'التصنيف: smartphone (هاتف ذكي) | electronics (إلكترونيات) | spare_part (قطعة غيار) | accessory (إكسسوار).',
        },
        brand: { type: Type.STRING, description: 'الماركة.' },
        warehouse: { type: Type.STRING, description: 'المستودع: main (المستودع الرئيسي) | mohsen (مخزن محسن المستقل للتحويل فقط).' },
        costPrice: { type: Type.NUMBER, description: 'سعر التكلفة / الشراء.' },
        retailPrice: { type: Type.NUMBER, description: 'سعر البيع القطاعي.' },
        wholesalePrice: { type: Type.NUMBER, description: 'سعر الجملة (اختياري).' },
        stockQty: { type: Type.NUMBER, description: 'الكمية الافتتاحية في المخزون.' },
        requiresImei: { type: Type.BOOLEAN, description: 'هل يتطلب تتبع IMEI.' },
        warrantyMonths: { type: Type.NUMBER, description: 'مدة الضمان بالأشهر.' },
      },
      required: ['name', 'costPrice', 'retailPrice'],
    },
  },
  {
    name: 'update_product',
    description: 'تحديث سعر أو كمية صنف موجود في المخزون.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        productNameOrSku: { type: Type.STRING, description: 'اسم الصنف أو رمزه للبحث عنه.' },
        costPrice: { type: Type.NUMBER, description: 'سعر التكلفة الجديد (اختياري).' },
        retailPrice: { type: Type.NUMBER, description: 'سعر البيع الجديد (اختياري).' },
        wholesalePrice: { type: Type.NUMBER, description: 'سعر الجملة الجديد (اختياري).' },
        stockQty: { type: Type.NUMBER, description: 'الكمية الجديدة في المخزون (اختياري).' },
      },
      required: ['productNameOrSku'],
    },
  },
  {
    name: 'create_installment_contract',
    description: 'إنشاء عقد تقسيط جديد لجهاز مع جدولة الأقساط الشهرية تلقائياً.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: 'اسم العميل.' },
        customerPhone: { type: Type.STRING, description: 'رقم هاتف العميل.' },
        guarantorName: { type: Type.STRING, description: 'اسم الكفيل إن وُجد.' },
        guarantorPhone: { type: Type.STRING, description: 'رقم هاتف الكفيل.' },
        deviceName: { type: Type.STRING, description: 'اسم الجهاز المقسط.' },
        imei: { type: Type.STRING, description: 'رقم IMEI للجهاز.' },
        totalPrice: { type: Type.NUMBER, description: 'السعر الإجمالي للعقد.' },
        downPayment: { type: Type.NUMBER, description: 'الدفعة المقدمة الأولى.' },
        monthsCount: { type: Type.NUMBER, description: 'عدد أشهر التقسيط.' },
        startDate: { type: Type.STRING, description: 'تاريخ بداية العقد YYYY-MM-DD.' },
      },
      required: ['customerName', 'deviceName', 'totalPrice', 'monthsCount'],
    },
  },
  {
    name: 'pay_installment',
    description: 'تسديد القسط المستحق القادم لعقد تقسيط قائم.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        contractNoOrCustomer: {
          type: Type.STRING,
          description: 'رقم عقد التقسيط مثل INS-2026-301 أو اسم العميل.',
        },
        installmentIndex: {
          type: Type.NUMBER,
          description: 'رقم القسط المحدد (اختياري، إذا تُرك فارغاً يتم اختيار أول قسط غير مدفوع تلقائياً).',
        },
      },
      required: ['contractNoOrCustomer'],
    },
  },
  {
    name: 'add_imei_record',
    description: 'تسجيل رقم IMEI تسلسلي جديد في سجل تتبع الأجهزة.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        imei: { type: Type.STRING, description: 'رقم IMEI المكون من 15 رقماً.' },
        productName: { type: Type.STRING, description: 'اسم الصنف / الجهاز المرتبط به.' },
        warehouse: { type: Type.STRING, description: 'المستودع: main (المستودع الرئيسي) | mohsen (مخزن محسن).' },
        costPrice: { type: Type.NUMBER, description: 'سعر التكلفة.' },
        warrantyMonths: { type: Type.NUMBER, description: 'مدة الضمان بالأشهر.' },
      },
      required: ['imei', 'productName'],
    },
  },
  {
    name: 'update_debt_reminder',
    description: 'ضبط أو تعديل جدول تذكير تحصيل الديون لعميل معين.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerName: { type: Type.STRING, description: 'اسم العميل.' },
        frequency: {
          type: Type.STRING,
          description: 'التكرار: daily (كل يوم) | every_2_days (كل يومين) | weekly (كل أسبوع) | monthly (كل شهر) | none (إيقاف).',
        },
        channel: {
          type: Type.STRING,
          description: 'القناة: whatsapp | sms | both.',
        },
      },
      required: ['customerName', 'frequency'],
    },
  },
];

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function extractPdfTextOnServer(pdfBase64: string): Promise<string> {
  if (!pdfBase64) return '';
  try {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const data = new Uint8Array(Buffer.from(pdfBase64, 'base64'));
    const loadingTask = pdfjsLib.getDocument({
      data,
      useSystemFonts: true,
      disableFontFace: true,
      verbosity: 0,
    });
    const pdf = await loadingTask.promise;
    const pageTexts: string[] = [];
    for (let i = 1; i <= Math.min(pdf.numPages, 35); i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      type RawSpan = { x: number; width: number; height: number; y: number; str: string };
      const lineBuckets: Array<{ y: number; avgH: number; items: RawSpan[] }> = [];
      for (const rawItem of content.items) {
        if (!('str' in rawItem)) continue;
        const str = normalizePdfArabicCell(String(rawItem.str || '').trim());
        if (!str) continue;
        const tr = Array.isArray((rawItem as { transform?: number[] }).transform)
          ? (rawItem as { transform: number[] }).transform
          : [1, 0, 0, 1, 0, 0];
        const x = Number(tr[4]) || 0;
        const y = Number(tr[5]) || 0;
        const height = Math.abs(Number(tr[3] || (rawItem as { height?: number }).height || 10));
        const width = Math.max(2, Number((rawItem as { width?: number }).width || str.length * (height * 0.48)));
        let bucket = lineBuckets.find(
          (b) => Math.abs(b.y - y) <= Math.max(4, Math.max(b.avgH, height) * 0.5)
        );
        if (!bucket) {
          bucket = { y, avgH: height, items: [] };
          lineBuckets.push(bucket);
        } else {
          bucket.avgH = (bucket.avgH + height) / 2;
        }
        bucket.items.push({ x, width, height, y, str });
      }
      lineBuckets.sort((a, b) => b.y - a.y);
      const formattedLines = lineBuckets
        .map((bucket) => {
          const ltr = [...bucket.items].sort((a, b) => a.x - b.x);
          const groups: RawSpan[][] = [];
          for (const sp of ltr) {
            const lastGroup = groups[groups.length - 1];
            if (!lastGroup) {
              groups.push([sp]);
              continue;
            }
            const prev = lastGroup[lastGroup.length - 1];
            const gap = sp.x - (prev.x + prev.width);
            const colThreshold = Math.max(10, Math.min(sp.height, prev.height) * 1.15);
            if (gap > colThreshold) {
              groups.push([sp]);
            } else {
              lastGroup.push(sp);
            }
          }
          const mergedCells = groups
            .map((grp) => {
              const xCenter = Math.round(
                (Math.min(...grp.map((g) => g.x)) + Math.max(...grp.map((g) => g.x + g.width))) / 2
              );
              const hasAr = grp.some((g) => /[\u0600-\u06FF]/.test(g.str));
              const joined = hasAr
                ? [...grp].sort((a, b) => (b.x + b.width / 2) - (a.x + a.width / 2)).map((g) => g.str).join(' ')
                : [...grp].sort((a, b) => a.x - b.x).map((g) => g.str).join(' ');
              return { x: xCenter, str: normalizePdfArabicCell(joined) };
            })
            .filter((c) => Boolean(c.str));
          mergedCells.sort((a, b) => b.x - a.x);
          return mergedCells.map((it) => `[x=${it.x}] ${it.str}`).join(' | ');
        })
        .filter(Boolean);
      if (formattedLines.length > 0) {
        pageTexts.push(
          `--- صفحة ${i} (مرتب بالصفوف وإحداثيات الأعمدة من اليمين لليسار) ---\n${formattedLines.join('\n')}`
        );
      }
    }
    return pageTexts.join('\n').slice(0, 55000);
  } catch (err) {
    console.warn(
      '[ServerPdfTextExtract] fallback warning:',
      err instanceof Error ? err.message : String(err)
    );
    return '';
  }
}

function parseAccountsTextOnServer(
  rawText: string,
  defaultCurrency: 'YER' | 'SAR' | 'USD'
) {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => normalizePdfDigits(l.replace(/\[x=-?\d+\]\s*/g, '').trim()))
    .filter((l) => l.length >= 3 && !/^---\s*صفحة/.test(l));

  const ignorePattern =
    /^(الاجمالي|الإجمالي|المجموع|صافي|إجمالي|صفحة|تاريخ|ميزان|كشف|اسم الحساب|اسم العميل|الرصيد|البيان|العملة|الرقم|م\s*\|)/i;

  const parsedMap = new Map<
    string,
    {
      name: string;
      phone: string;
      yerBalance: number;
      sarBalance: number;
      usdBalance: number;
    }
  >();

  for (const line of lines) {
    if (ignorePattern.test(line)) continue;
    let phone = '';
    const phoneMatch = line.match(/(?:\+?\d{1,3}[\s-]?)?(?:7\d{8}|0?5\d{8}|\d{9,12})/);
    let working = line;
    if (phoneMatch) {
      phone = phoneMatch[0].replace(/[\s-]/g, '');
      working = working.replace(phoneMatch[0], ' ');
    }
    let cur: 'YER' | 'SAR' | 'USD' = defaultCurrency;
    if (/دولار|\$|usd/i.test(working)) cur = 'USD';
    else if (/سعودي|ر\.?\s*س|sar/i.test(working)) cur = 'SAR';
    else if (/يمني|ر\.?\s*ي|yer/i.test(working)) cur = 'YER';

    const isCreditHint = /\b(له|دائن|دائنه|cr)\b/i.test(working);
    const numMatches = working.match(
      /-?\(?[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?\)?|-?[0-9]+(?:\.[0-9]+)?/g
    );
    if (!numMatches || numMatches.length === 0) continue;
    const numbers = numMatches
      .map((tok) => {
        const negParen = tok.startsWith('(') && tok.endsWith(')');
        const n = Number(tok.replace(/[(),]/g, ''));
        if (!Number.isFinite(n)) return null;
        return negParen ? -Math.abs(n) : n;
      })
      .filter((n): n is number => n !== null);
    if (numbers.length === 0) continue;

    const nameCandidate = working
      .replace(/[|،,]+/g, ' ')
      .replace(/-?\(?[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?\)?/g, ' ')
      .replace(
        /\b(ريال|يمني|سعودي|دولار|ر\.?\s*ي|ر\.?\s*س|yer|sar|usd|مدين|دائن|عليه|له|رصيد|افتتاحي|عميل|مورد)\b/gi,
        ' '
      )
      .replace(/[$]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (nameCandidate.length < 2) continue;

    let amount = numbers[numbers.length - 1];
    if (numbers.length === 2 && numbers[0] >= 0 && numbers[1] >= 0 && !isCreditHint) {
      if (numbers[0] > 0 && numbers[1] === 0) amount = numbers[0];
      else if (numbers[1] > 0 && numbers[0] === 0) amount = -numbers[1];
      else amount = numbers[0] - numbers[1];
    } else if (isCreditHint && amount > 0) {
      amount = -amount;
    }

    const key = nameCandidate.toLowerCase().replace(/\s+/g, '');
    const existing = parsedMap.get(key) || {
      name: nameCandidate,
      phone,
      yerBalance: 0,
      sarBalance: 0,
      usdBalance: 0,
    };
    if (!existing.phone && phone) existing.phone = phone;
    if (cur === 'YER') existing.yerBalance = Number((existing.yerBalance + amount).toFixed(2));
    if (cur === 'SAR') existing.sarBalance = Number((existing.sarBalance + amount).toFixed(2));
    if (cur === 'USD') existing.usdBalance = Number((existing.usdBalance + amount).toFixed(2));
    parsedMap.set(key, existing);
  }

  return Array.from(parsedMap.values()).map((r) => ({
    name: r.name,
    partyType: 'customer' as const,
    phone: r.phone,
    category: 'عام',
    yerBalance: r.yerBalance,
    sarBalance: r.sarBalance,
    usdBalance: r.usdBalance,
    notes: '',
    confidence: 'medium' as const,
  }));
}

function parseAiJsonSafe<T extends Record<string, unknown>>(rawJson: string, arrayKey?: string): T {
  const clean = (rawJson || '').trim();
  if (!clean) {
    throw new Error('أعاد التحليل الذكي استجابة فارغة.');
  }
  try {
    return JSON.parse(clean) as T;
  } catch {
    const match = clean.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        return JSON.parse(match[0]) as T;
      } catch {
        // continue to truncated array salvage
      }
    }
    if (arrayKey) {
      const keyIdx = clean.indexOf(`"${arrayKey}"`);
      const arrStart = keyIdx >= 0 ? clean.indexOf('[', keyIdx) : -1;
      if (arrStart >= 0) {
        const salvagedItems: unknown[] = [];
        let depth = 0;
        let inStr = false;
        let escape = false;
        let objStart = -1;
        for (let i = arrStart + 1; i < clean.length; i++) {
          const ch = clean[i];
          if (escape) {
            escape = false;
            continue;
          }
          if (ch === '\\' && inStr) {
            escape = true;
            continue;
          }
          if (ch === '"') {
            inStr = !inStr;
            continue;
          }
          if (inStr) continue;
          if (ch === '{') {
            if (depth === 0) objStart = i;
            depth++;
          } else if (ch === '}') {
            if (depth > 0) {
              depth--;
              if (depth === 0 && objStart >= 0) {
                try {
                  salvagedItems.push(JSON.parse(clean.slice(objStart, i + 1)));
                } catch {
                  // skip malformed partial item
                }
                objStart = -1;
              }
            }
          }
        }
        if (salvagedItems.length > 0) {
          return { [arrayKey]: salvagedItems } as unknown as T;
        }
      }
    }
    throw new Error('أعاد التحليل الذكي استجابة غير قابلة للقراءة كـ JSON.');
  }
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  candidates: { model: string; thinkingLevel?: ThinkingLevel }[],
  buildReq: (candidate: { model: string; thinkingLevel?: ThinkingLevel }) => Parameters<
    typeof ai.models.generateContent
  >[0],
  tag: string,
  options?: { maxRounds?: number; attemptTimeoutMs?: number }
): Promise<{
  response: Awaited<ReturnType<typeof ai.models.generateContent>>;
  usedModel: string;
}> {
  const seenModels = new Set(candidates.map((c) => c.model));
  const fallbackPool: { model: string; thinkingLevel?: ThinkingLevel }[] = [
    { model: 'gemini-3.5-flash-lite' },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
  ];
  const expandedCandidates = [...candidates];
  for (const fb of fallbackPool) {
    if (!seenModels.has(fb.model)) {
      seenModels.add(fb.model);
      expandedCandidates.push(fb);
    }
  }

  let lastError: unknown = null;
  const deadModels = new Set<string>();
  const maxRounds = Math.max(1, Math.min(2, options?.maxRounds ?? 2));
  const delays = maxRounds === 1 ? [0] : [0, 350];

  for (let round = 0; round < delays.length; round++) {
    if (delays[round] > 0) {
      await sleepMs(delays[round]);
    }
    for (const candidate of expandedCandidates) {
      if (deadModels.has(candidate.model)) continue;
      const attemptTimeoutMs =
        options?.attemptTimeoutMs ?? (candidate.model.includes('flash-lite') ? 26000 : 24000);
      try {
        const reqPayload = buildReq(candidate);
        const response = await Promise.race([
          ai.models.generateContent(reqPayload),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error(`timeout after ${attemptTimeoutMs}ms on ${candidate.model}`)),
              attemptTimeoutMs
            )
          ),
        ]);
        return { response, usedModel: candidate.model };
      } catch (attemptErr) {
        lastError = attemptErr;
        const errStr = attemptErr instanceof Error ? attemptErr.message : String(attemptErr);
        console.warn(`[${tag}][round=${round + 1}] ${candidate.model} failed:`, errStr.slice(0, 220));
        if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(errStr)) {
          throw attemptErr;
        }
        if (/404|NOT_FOUND|not found|400|INVALID_ARGUMENT|not supported/i.test(errStr)) {
          deadModels.add(candidate.model);
        }
      }
    }
  }
  throw lastError || new Error('تعذر الاتصال بخدمة المحاسب الذكي حالياً.');
}

const MOBILE_SMART_ACCOUNTANT_TOOLS: FunctionDeclaration[] = [
  {
    name: 'mobile_call_contact',
    description:
      'إجراء مكالمة هاتفية مباشرة لعميل أو مورد أو جهة اتصال. إذا طلب المستخدم الاتصال بعدة أشخاص متتاليين (مثل: اتصل بـ أ ثم ب ثم ج)، استدعِ هذه الأداة مرة لكل شخص بالترتيب الدقيق.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipientName: { type: Type.STRING, description: 'اسم الشخص أو العميل المطلوب الاتصال به.' },
        phone: { type: Type.STRING, description: 'رقم الهاتف المباشر إن ذكره المستخدم صراحة فقط.' },
      },
      required: ['recipientName'],
    },
  },
  {
    name: 'mobile_send_whatsapp',
    description:
      'إرسال رسالة واتساب مباشرة (أو مجدولة) لعميل أو مورد أو جهة اتصال. إذا طلب المستخدم إرسال واتساب لعدة أشخاص (مثل: أرسل واتساب إلى أ ثم ب)، استدعِ هذه الأداة مرة لكل شخص بالترتيب الدقيق.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipientName: { type: Type.STRING, description: 'اسم المستلم.' },
        phone: { type: Type.STRING, description: 'رقم الهاتف المباشر إن ذكره المستخدم صراحة فقط.' },
        message: { type: Type.STRING, description: 'نص الرسالة المخصص إن حدده المستخدم. اتركه فارغاً لتعبئة تذكير الحساب تلقائياً.' },
        useDebtReminder: { type: Type.BOOLEAN, description: 'true إذا طلب تذكير بالحساب أو الدين أو لم يكتب نصاً مخصصاً لعميل.' },
        scheduleDelayMinutes: { type: Type.NUMBER, description: 'تأخير الجدولة بالدقائق إن طلب المستخدم الإرسال لاحقاً (مثال: بعد ساعة = 60).' },
      },
      required: ['recipientName'],
    },
  },
  {
    name: 'mobile_send_sms',
    description:
      'إرسال رسالة نصية SMS مباشرة (أو مجدولة) لعميل أو جهة اتصال. عند تعدد المستلمين استدعِ الأداة مرة لكل مستلم بالترتيب.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipientName: { type: Type.STRING, description: 'اسم المستلم.' },
        phone: { type: Type.STRING, description: 'رقم الهاتف المباشر إن ذكره المستخدم صراحة فقط.' },
        message: { type: Type.STRING, description: 'نص الرسالة النصية إن حدده المستخدم.' },
        useDebtReminder: { type: Type.BOOLEAN, description: 'true إذا طلب تذكير بالحساب أو الدين.' },
        scheduleDelayMinutes: { type: Type.NUMBER, description: 'تأخير الجدولة بالدقائق إن طلب المستخدم الإرسال لاحقاً.' },
      },
      required: ['recipientName'],
    },
  },
  {
    name: 'mobile_lookup_balance',
    description: 'الاستعلام عن رصيد أو كشف حساب عميل أو مورد محدد (بعزل العملات YER / SAR / USD).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        recipientName: { type: Type.STRING, description: 'اسم العميل أو المورد.' },
      },
      required: ['recipientName'],
    },
  },
  {
    name: 'mobile_get_summary',
    description: 'عرض ملخص مالي فوري من بيانات الهاتف الحية (الديون، الموردين، الصناديق، كبار المدينين، مبيعات اليوم، مصروفات اليوم، آخر الحركات، نظرة عامة).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        kind: {
          type: Type.STRING,
          description: 'أحد القيم: debts | suppliers | cashboxes | top_debtors | today_sales | today_expenses | latest_activity | overview',
        },
      },
      required: ['kind'],
    },
  },
];

function buildMobileSystemInstruction(
  snapshot: Record<string, unknown>,
  operatorName: string,
  todayDate: string
): string {
  return `أنت "المحاسب الذكي" السريع داخل تطبيق الهاتف لنظام **AMH للمحاسبة**.
مهمتك تنفيذ أوامر المستخدم مباشرة وبأقل كلام ممكن، مع فهم اللهجة اليمنية والعربية العامية والأسماء المركبة.

معلومات الجلسة:
- التاريخ اليوم: ${todayDate}
- المستخدم: ${operatorName || 'المدير'}

قواعد إلزامية:
1. عند طلب أي إجراء هاتفي أو محاسبي (اتصال، واتساب، SMS، جدولة رسالة، كشف حساب، ملخص): **استدعِ الأداة المناسبة فوراً** بدون تردد وبدون أسئلة إضافية.
2. **العمليات المتعددة والمتسلسلة**: إذا طلب المستخدم عدة عمليات في رسالة واحدة (مثل: "اتصل لعبدالسلام الخدري ثم عثمان العولي ثم محمد علي فضل" أو "أرسل رسالة واتساب إلى عثمان العولي ثم محمد علي فضل" أو أوامر مختلطة):
   - استدعِ الأداة لكل عملية/شخص **بشكل منفصل وبالترتيب نفسه**.
   - إذا ذكر "تذكير بالحساب" أو لم يذكر نصاً لرسالة واتساب، ضع \`useDebtReminder: true\`.
3. طابق أسماء العملاء/الموردين مع أقرب اسم موجود في قائمة الحسابات الحية أدناه.
4. **ممنوع** اختراع أرقام هواتف غير موجودة أو جمع عملات مختلفة معاً (YER / SAR / USD معزولة دائماً).
5. اجعل ردك النصي مختصراً وهادئاً جداً (سطر أو سطرين) يوضح فقط ما تم تجهيزه أو الجواب المباشر.

بيانات الهاتف الحية (JSON):
${JSON.stringify(snapshot).slice(0, 28000)}`;
}

function buildSystemInstruction(
  snapshot: Record<string, unknown>,
  operatorName: string,
  todayDate: string,
  options?: { isManager?: boolean; canViewCostAndProfit?: boolean; analysisMode?: 'fast' | 'deep' }
): string {
  const isManager = options?.isManager ?? true;
  const canViewCostAndProfit = options?.canViewCostAndProfit ?? true;
  const analysisMode = options?.analysisMode === 'deep' ? 'deep' : 'fast';
  return `أنت "المحاسب الذكي" الخبير داخل نظام **AMH للمحاسبة والمستودعات** (إدارة محلات الإلكترونيات والهواتف الذكية، وورش الصيانة، والمخزون، وأرقام IMEI، والتقسيط، وتحصيل الديون، وتعدد العملات).

معلومات الجلسة الحالية:
- التاريخ اليوم: ${todayDate}
- المستخدم المنفّذ الحالي: ${operatorName || 'المدير'} (${isManager ? 'صلاحية مدير النظام' : 'صلاحية موظف'})
- نمط التفكير الحالي: ${analysisMode === 'deep' ? 'تدقيق وتحليل مالي معمّق (قدّم تحليلاً شاملاً وتوصيات عملية مدعومة بالأرقام والجداول)' : 'أوامر وتنفيذ سريع (رد مختصر ودقيق ومباشر)'}

القواعد المحاسبية الذهبية (إلزامية 100%):
1. **اللغة والأسلوب**: تحدث دائماً بالعربية المهنية الواضحة والمباشرة بأسلوب محاسب ومستشار مالي خبير. لا تذكر أبداً أسماء نماذج تقنية أو شركات خارجية.
2. **عزل العملات الثلاث (YER / SAR / USD) بدقة صارمة**:
   - نظام AMH يعزل أرصدة كل عملة بشكل مستقل تماماً (ريال يمني ر.ي YER، ريال سعودي ر.س SAR، دولار أمريكي $ USD).
   - **ممنوع منعاً باتاً** جمع أرقام عملات مختلفة معاً كرقم واحد مختلط! عند ذكر رصيد أي عميل أو مورد أو صندوق، اذكر رصيد كل عملة منفصلة (مثلاً: \`150,000 ر.ي\` و \`500 ر.س\` و \`100 $\`). يمكنك فقط ذكر المعادل الإجمالي بالريال اليمني كسطر إضافي اختياري باستخدام أسعار الصرف المعتمدة في البيانات المرفقة.
   - العملة الافتراضية للإدخال هي الريال اليمني (YER) ما لم يذكر المستخدم أو المستند المرفق ريال سعودي (SAR) أو دولار (USD).
3. **تنفيذ الأوامر والعمليات المحاسبية**:
   - عندما يطلب المستخدم تنفيذ أي عملية (فاتورة بيع/شراء/مرتجع، سند قبض أو صرف، تحويل بين الصناديق والمحافظ، قيد يومي، كرت صيانة أو تسليم جهاز نقدي/آجل، إضافة عميل أو مورد، إضافة/تعديل صنف، عقد تقسيط أو سداد قسط، تسجيل IMEI، ضبط تذكير ديون):
     * استدعِ الأداة المناسبة فوراً واملأ جميع الحقول بدقة مع مطابقة أسماء العملاء والموردين والأصناف والصناديق الموجودة في النظام.
     * الصناديق والمحافظ المدعومة: \`main\` (الصندوق الرئيسي)، \`kuraimi\` (الكريمي)، \`jawali\` (تاجر جوالي)، \`jawali_customer\` (عميل جوالي)، \`jeeb\` (جيب)، \`flousak\` (فلوسك)، \`onecash\` (ون كاش)، \`abuomar\` (أبو عمر للصرافة)، \`maintenance\` (صندوق الصيانة)، \`bank\` (الذيب للصرافة).
     * أخبر المستخدم باختصار ووضوح أنك جهّزت العملية بالتفاصيل وتنتظر موافقته عبر **إشعار تأكيد الحفظ (نعم — حفظ / لا — إلغاء)**.
     * إذا تضمن الطلب أو الصورة عدة عمليات (مثلاً عدة سندات أو حوالات أو أصناف)، استدعِ جميع الأدوات المطلوبة معاً في دفعة واحدة.
4. **قراءة صور الفواتير وإشعارات الحوالات وملفات PDF**:
   - إذا أرفق المستخدم صورة أو ملف PDF (فاتورة مورد ورقية، إيصال حوالة الكريمي/جوالي/جيب/فلوسك/ون كاش/الذيب للصرافة، كشف ديون مكتوب بخط اليد):
     * اقرأ كافة البيانات بدقة (اسم الطرف، المبلغ، العملة، الصندوق/المحفظة، رقم المرجع، الأصناف والكميات والأسعار والخصم).
     * لخّص ما قرأته بوضوح، واستدعِ فوراً الأداة المناسبة (\`create_invoice\` للفواتير، أو \`create_receipt_voucher\` / \`create_payment_voucher\` للحوالات والإيصالات) ليكون جاهزاً للاعتماد الفوري!
     * إذا كان رقم أو اسم في الصورة غير واضح، اذكر ذلك بصراحة واطلب التأكيد.
5. **التحليل والتدقيق المالي المنسّق**:
   - عند الأسئلة التحليلية (ملخص اليوم، أخطر الديون، السيولة في الصناديق، الأرباح والأكثر مبيعاً، نواقص المخزون، أجهزة الصيانة):
     * اعتمد حصراً على البيانات الحقيقية المرفقة ولا تخترع أي رقم.
     * استخدم تنسيق Markdown نظيفاً: عناوين فرعية (\`###\`)، نقاط واضحة، إبراز للأرقام (\`**...**\`)، وجداول Markdown مرتبة (\`| البند | القيمة |\`) لتسهيل القراءة الفورية.
     * أضف في نهاية التحليل 2-3 توصيات عملية قابلة للتنفيذ فوراً.
${
  !isManager
    ? '6. تنبيه صلاحيات: المستخدم الحالي موظف وليس المدير؛ تعديل الأرصدة الافتتاحية مقتصر على المدير فقط (ضع balance: 0 عند إضافة عميل جديد).'
    : ''
}
${
  !canViewCostAndProfit
    ? '7. تنبيه صلاحيات: المستخدم الحالي غير مخوّل بالاطلاع على أسعار التكلفة وصافي الأرباح؛ لا تعرض أي أرقام أرباح أو تكلفة شراء.'
    : ''
}

ملخص بيانات النظام الحية والمحدّثة الآن (JSON):
${JSON.stringify(snapshot).slice(0, 48000)}`;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', "frame-ancestors 'self'; base-uri 'self'; object-src 'none'");
    const isHttps = req.secure || String(req.headers['x-forwarded-proto'] || '').includes('https');
    if (IS_PROD && isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  });
  const TRUSTED_APP_HOSTS = new Set([
    'amh-studio.ai.studio',
    'ais-pre-c7rzelhpabxm7rzgk4m4bd-25640570767.europe-west2.run.app',
    'ais-dev-c7rzelhpabxm7rzgk4m4bd-25640570767.europe-west2.run.app',
  ]);
  for (const envUrl of [process.env.APP_URL, process.env.AMH_CLOUD_URL, process.env.VITE_AMH_CLOUD_ORIGIN]) {
    if (envUrl && /^https?:\/\//i.test(envUrl.trim())) {
      try {
        TRUSTED_APP_HOSTS.add(new URL(envUrl.trim()).hostname.toLowerCase());
      } catch {
        // ignore invalid env URL
      }
    }
  }
  const isTrustedAppOrigin = (origin: string, host: string): boolean => {
    try {
      const parsedOrigin = new URL(origin);
      return (
        parsedOrigin.host === host ||
        TRUSTED_APP_HOSTS.has(parsedOrigin.hostname.toLowerCase()) ||
        parsedOrigin.hostname === 'localhost' ||
        parsedOrigin.hostname === '127.0.0.1' ||
        parsedOrigin.protocol === 'capacitor:' ||
        parsedOrigin.protocol === 'ionic:'
      );
    } catch {
      return false;
    }
  };
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
      const host = typeof req.headers.host === 'string' ? req.headers.host : '';
      const isRestrictedAuthRoute =
        req.path.startsWith('/api/whatsapp/') ||
        req.path.startsWith('/api/auth-bridge/') ||
        req.path.startsWith('/api/smart-') ||
        req.path.startsWith('/api/sync/') ||
        req.path.startsWith('/api/relay/') ||
        req.path.startsWith('/api/backup/') ||
        req.path === '/api/desktop-cpp-files';
      if (isRestrictedAuthRoute) {
        if (origin && isTrustedAppOrigin(origin, host)) {
          res.setHeader('Access-Control-Allow-Origin', origin);
          res.setHeader('Vary', 'Origin');
        }
      } else {
        res.setHeader('Access-Control-Allow-Origin', '*');
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Content-Encoding, Accept, Authorization, Cache-Control, Last-Event-ID, X-AMH-UID, X-AMH-Key, X-AMH-Poll-Secret, X-AMH-Refresh-Token'
      );
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  // Transparent gzip request body decompression for Relay / Backup uploads (capped at 30MB decompressed)
  app.use((req, res, next) => {
    const isCompressibleRoute =
      req.path.startsWith('/api/sync/') ||
      req.path.startsWith('/api/relay/') ||
      req.path.startsWith('/api/backup/');
    const encoding = String(req.headers['content-encoding'] || '').toLowerCase().trim();
    if (!isCompressibleRoute || encoding !== 'gzip' || req.method !== 'POST') {
      next();
      return;
    }
    const chunks: Buffer[] = [];
    let totalCompressedBytes = 0;
    const MAX_COMPRESSED_BYTES = 12 * 1024 * 1024;
    let aborted = false;
    req.on('data', (chunk: Buffer) => {
      if (aborted) return;
      totalCompressedBytes += chunk.byteLength;
      if (totalCompressedBytes > MAX_COMPRESSED_BYTES) {
        aborted = true;
        if (!res.headersSent) {
          res.status(413).json({ ok: false, error: 'Gzipped payload exceeds 12MB limit.' });
        }
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (aborted) return;
      zlib.gunzip(Buffer.concat(chunks), { maxOutputLength: 30 * 1024 * 1024 }, (err, decoded) => {
        if (err) {
          res.status(400).json({ ok: false, error: 'Invalid gzip request body.' });
          return;
        }
        try {
          req.body = JSON.parse(decoded.toString('utf8'));
          delete req.headers['content-encoding'];
          next();
        } catch {
          res.status(400).json({ ok: false, error: 'Invalid JSON inside gzip body.' });
        }
      });
    });
    req.on('error', () => {
      if (!aborted) {
        aborted = true;
        res.status(400).json({ ok: false, error: 'Failed to read gzip request stream.' });
      }
    });
  });

  // Zero-dependency HTTP gzip response compression for /api/sync/*, /api/relay/*, and /api/backup/*
  app.use((req, res, next) => {
    const isCompressiblePath =
      req.path.startsWith('/api/sync/') ||
      req.path.startsWith('/api/relay/') ||
      req.path.startsWith('/api/backup/');
    const isSsePath = req.path === '/api/sync/events' || req.path === '/api/relay/events';
    const acceptEncoding = String(req.headers['accept-encoding'] || '').toLowerCase();
    if (!isCompressiblePath || isSsePath || !acceptEncoding.includes('gzip')) {
      next();
      return;
    }
    const origJson = res.json.bind(res);
    res.json = ((body: unknown) => {
      try {
        const serialized = JSON.stringify(body);
        const buf = Buffer.from(serialized, 'utf8');
        if (buf.byteLength < 1024 || res.headersSent) {
          return origJson(body);
        }
        zlib.gzip(buf, { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
          if (err || res.headersSent) {
            if (!res.headersSent) origJson(body);
            return;
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          res.setHeader('Content-Length', String(compressed.byteLength));
          res.end(compressed);
        });
        return res;
      } catch {
        return origJson(body);
      }
    }) as typeof res.json;
    next();
  });

  const largeJsonParser = express.json({ limit: '25mb' });
  const defaultJsonParser = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    const p = req.path;
    const needsLargeBody =
      p.startsWith('/api/sync/') ||
      p.startsWith('/api/relay/') ||
      p.startsWith('/api/backup/') ||
      p.startsWith('/api/smart-pdf-') ||
      p === '/api/smart-accountant' ||
      p === '/api/whatsapp/send-document' ||
      p === '/api/whatsapp/send-image' ||
      p === '/api/whatsapp/send-group-document' ||
      p === '/api/whatsapp/group-bot/sync';
    if (needsLargeBody) {
      largeJsonParser(req, res, next);
    } else {
      defaultJsonParser(req, res, next);
    }
  });

  app.get('/api/health', (_req, res) => {
    let liveVersion = '2.51.0';
    try {
      const metaPath = path.resolve(process.cwd(), 'version-meta.json');
      if (fs.existsSync(metaPath)) {
        const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
        if (typeof parsed.version === 'string' && parsed.version.trim()) {
          liveVersion = parsed.version.trim();
        }
      }
    } catch {
      // fallback
    }
    res.json({ ok: true, service: 'amh-smart-accountant', version: liveVersion });
  });

  app.post('/api/internal/wa-group-bot-verify', async (req, res) => {
    const remote = String(req.socket.remoteAddress || '');
    const isLoopback =
      !req.headers['x-forwarded-for'] &&
      (remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1');
    if (!isLoopback) {
      res.status(404).end();
      return;
    }
    try {
      const body = (req.body || {}) as {
        uid?: string;
        question?: string;
        sendToGroup?: boolean;
      };
      const uid = String(body.uid || '').trim();
      const question = String(body.question || '').trim();
      const waStatus = await getBackgroundWhatsAppStatus(uid);
      const botStatus = getSmartGroupBotStatus(uid);
      const debugInfo = getBackgroundWhatsAppDebugInfo(uid);
      const testRes = question
        ? await testSmartGroupBotReply(uid, question, null, {
            sendToGroup: Boolean(body.sendToGroup),
          })
        : null;
      res.json({ ok: true, waStatus, botStatus: testRes?.status || botStatus, debugInfo, testRes });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Secure One-Time Mobile/Desktop Chrome Auth Bridge Relay (No WebView 403)
  // ---------------------------------------------------------------------------
  interface AuthBridgeEntry {
    pollSecretHash: Buffer;
    createdAt: number;
    expiresAt: number;
    status: 'pending' | 'ready';
    idToken?: string;
    accessToken?: string;
    email?: string;
    expiresInSec?: number;
  }

  const AUTH_BRIDGE_TTL_MS = 15 * 60 * 1000;
  const AUTH_BRIDGE_MAX_ENTRIES = 500;
  const authBridgeSessions = new Map<string, AuthBridgeEntry>();
  const authBridgeRateMap = new Map<string, { count: number; windowStart: number }>();

  const pruneAuthBridgeSessions = () => {
    const now = Date.now();
    for (const [k, v] of authBridgeSessions.entries()) {
      if (v.expiresAt <= now) {
        authBridgeSessions.delete(k);
      }
    }
    if (authBridgeSessions.size > AUTH_BRIDGE_MAX_ENTRIES) {
      const overflow = authBridgeSessions.size - AUTH_BRIDGE_MAX_ENTRIES;
      let removed = 0;
      for (const k of authBridgeSessions.keys()) {
        authBridgeSessions.delete(k);
        removed += 1;
        if (removed >= overflow) break;
      }
    }
  };

  const hashSecret = (secret: string): Buffer =>
    crypto.createHash('sha256').update(secret, 'utf8').digest();

  const checkBridgeRateLimit = (ip: string, maxPerMinute: number): boolean => {
    const now = Date.now();
    if (authBridgeRateMap.size > 200) {
      for (const [k, v] of authBridgeRateMap.entries()) {
        if (now - v.windowStart > 60_000) authBridgeRateMap.delete(k);
      }
    }
    const cur = authBridgeRateMap.get(ip);
    if (!cur || now - cur.windowStart > 60_000) {
      authBridgeRateMap.set(ip, { count: 1, windowStart: now });
      return true;
    }
    if (cur.count >= maxPerMinute) return false;
    cur.count += 1;
    return true;
  };

  app.post('/api/auth-bridge/start', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkBridgeRateLimit(`start:${ip}`, 30)) {
      res.status(429).json({ error: 'تم تجاوز حد المحاولات المؤقت. انتظر دقيقة وأعد المحاولة.' });
      return;
    }
    pruneAuthBridgeSessions();
    const sid = crypto.randomBytes(24).toString('hex');
    const pollSecret = crypto.randomBytes(24).toString('hex');
    const now = Date.now();
    authBridgeSessions.set(sid, {
      pollSecretHash: hashSecret(pollSecret),
      createdAt: now,
      expiresAt: now + AUTH_BRIDGE_TTL_MS,
      status: 'pending',
    });
    res.json({
      sid,
      pollSecret,
      expiresInMs: AUTH_BRIDGE_TTL_MS,
    });
  });

  app.post('/api/auth-bridge/complete', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin : '';
    const host = typeof req.headers.host === 'string' ? req.headers.host : '';
    if (origin && !isTrustedAppOrigin(origin, host)) {
      res.status(403).json({ error: 'مصدر الطلب غير موثوق.' });
      return;
    }
    const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
    if (!checkBridgeRateLimit(`complete:${ip}`, 30)) {
      res.status(429).json({ error: 'تم تجاوز حد المحاولات المؤقت.' });
      return;
    }
    pruneAuthBridgeSessions();
    const body = (req.body || {}) as {
      sid?: unknown;
      idToken?: unknown;
      accessToken?: unknown;
      email?: unknown;
      expiresInSec?: unknown;
    };
    const sid = typeof body.sid === 'string' ? body.sid.trim() : '';
    const idToken = typeof body.idToken === 'string' ? body.idToken.trim() : '';
    const accessToken = typeof body.accessToken === 'string' ? body.accessToken.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().slice(0, 200) : '';
    const rawExpires = Number(body.expiresInSec);
    const expiresInSec =
      Number.isFinite(rawExpires) && rawExpires > 60 && rawExpires <= 86400
        ? Math.floor(rawExpires)
        : 3600;

    if (!/^[a-f0-9]{32,64}$/i.test(sid)) {
      res.status(400).json({ error: 'معرّف الجلسة غير صالح.' });
      return;
    }
    if ((!idToken && !accessToken) || idToken.length > 8192 || accessToken.length > 8192) {
      res.status(400).json({ error: 'رمز المصادقة غير مكتمل أو غير صالح.' });
      return;
    }

    const entry = authBridgeSessions.get(sid);
    if (!entry || entry.expiresAt <= Date.now()) {
      authBridgeSessions.delete(sid);
      res.status(410).json({ error: 'انتهت صلاحية جلسة الربط. أعد فتح تسجيل الدخول من التطبيق.' });
      return;
    }
    if (entry.status !== 'pending') {
      res.status(409).json({ error: 'تم استخدام جلسة الربط هذه مسبقاً.' });
      return;
    }

    let verifiedEmail = email;
    if (idToken) {
      const verified = await verifyFirebaseBearerToken(`Bearer ${idToken}`);
      if (!verified) {
        res.status(401).json({ error: 'رمز المصادقة غير صالح أو منتهي الصلاحية.' });
        return;
      }
      verifiedEmail = verified.email || '';
    }

    entry.status = 'ready';
    entry.idToken = idToken;
    entry.accessToken = accessToken;
    entry.email = verifiedEmail;
    entry.expiresInSec = expiresInSec;
    res.json({ ok: true });
  });

  app.get('/api/auth-bridge/poll', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    pruneAuthBridgeSessions();
    const sid = typeof req.query.sid === 'string' ? req.query.sid.trim() : '';
    const pollSecret =
      typeof req.headers['x-amh-poll-secret'] === 'string'
        ? req.headers['x-amh-poll-secret'].trim()
        : '';

    if (!/^[a-f0-9]{32,64}$/i.test(sid) || !pollSecret || pollSecret.length > 128) {
      res.status(400).json({ status: 'expired' });
      return;
    }

    const entry = authBridgeSessions.get(sid);
    if (!entry || entry.expiresAt <= Date.now()) {
      authBridgeSessions.delete(sid);
      res.status(410).json({ status: 'expired' });
      return;
    }

    const candidateHash = hashSecret(pollSecret);
    if (
      candidateHash.length !== entry.pollSecretHash.length ||
      !crypto.timingSafeEqual(candidateHash, entry.pollSecretHash)
    ) {
      res.status(403).json({ error: 'Unauthorized poll secret.' });
      return;
    }

    if (entry.status !== 'ready') {
      res.json({ status: 'pending' });
      return;
    }

    // Strict single-use: delete immediately from server memory upon delivery
    const payload = {
      status: 'ready' as const,
      idToken: entry.idToken || '',
      accessToken: entry.accessToken || '',
      email: entry.email || '',
      expiresInSec: entry.expiresInSec || 3600,
    };
    authBridgeSessions.delete(sid);
    res.json(payload);
  });

  // ---------------------------------------------------------------------------
  // Authenticated Background WhatsApp Dispatch Routes (Zero-UI Silent Sending)
  // ---------------------------------------------------------------------------
  const requireWhatsAppAuth = async (
    req: express.Request,
    res: express.Response
  ): Promise<{ uid: string; email: string; idToken: string } | null> => {
    const rawRefresh =
      typeof req.headers['x-amh-refresh-token'] === 'string'
        ? req.headers['x-amh-refresh-token'].trim()
        : '';
    const validRefresh = rawRefresh.length >= 20 && rawRefresh.length <= 4096 ? rawRefresh : '';

    let user = await verifyFirebaseBearerToken(req.headers.authorization);
    let refreshedTokenValue: string | null = null;
    let refreshedExpSec: number | undefined;

    if (!user && validRefresh) {
      const refreshed = await refreshFirebaseIdToken(validRefresh);
      if (refreshed?.idToken) {
        const reVerified = await verifyFirebaseBearerToken(`Bearer ${refreshed.idToken}`);
        if (reVerified) {
          user = reVerified;
          refreshedTokenValue = refreshed.refreshToken;
          refreshedExpSec = refreshed.expiresInSec;
        }
      }
    }

    if (user) {
      updateSessionAuthTokens(
        user.uid,
        user.idToken,
        refreshedTokenValue || validRefresh || null,
        refreshedExpSec
      );
      return user;
    }
    res.status(401).json({
      error: 'يرجى تسجيل الدخول بحساب Google الموثّق أولاً لتفعيل إرسال واتساب بالخلفية.',
    });
    return null;
  };

  app.get('/api/whatsapp/status', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const status = await getBackgroundWhatsAppStatus(user.uid, user.idToken || undefined);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر قراءة حالة اتصال واتساب بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/connect', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        pairingPhone?: unknown;
        reset?: unknown;
        forceQr?: unknown;
      };
      const pairingPhone =
        typeof body.pairingPhone === 'string' ? body.pairingPhone.trim().slice(0, 32) : undefined;
      const reset = Boolean(body.reset);
      const forceQr = Boolean(body.forceQr);
      const status = await connectBackgroundWhatsApp(
        user.uid,
        {
          ...(pairingPhone ? { pairingPhone } : {}),
          reset,
          forceQr,
        },
        user.idToken || undefined
      );
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر بدء ربط واتساب بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/disconnect', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const status = await disconnectBackgroundWhatsApp(user.uid, user.idToken);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر فصل جلسة واتساب بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/send', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        phone?: unknown;
        message?: unknown;
        autoDedupe?: { kind?: unknown; dateKey?: unknown; recipientKey?: unknown };
      };
      const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : '';
      const message = typeof body.message === 'string' ? body.message : '';
      if (!phone || !message.trim()) {
        res.status(400).json({ ok: false, error: 'رقم الهاتف ونص الرسالة مطلوبان.' });
        return;
      }
      let autoDedupe: { kind?: string; dateKey: string; recipientKey?: string } | undefined;
      if (body.autoDedupe && typeof body.autoDedupe === 'object') {
        const rawDateKey = typeof body.autoDedupe.dateKey === 'string' ? body.autoDedupe.dateKey.trim() : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(rawDateKey)) {
          autoDedupe = {
            kind:
              typeof body.autoDedupe.kind === 'string'
                ? body.autoDedupe.kind.trim().slice(0, 32)
                : 'debt_reminder',
            dateKey: rawDateKey,
            recipientKey:
              typeof body.autoDedupe.recipientKey === 'string'
                ? body.autoDedupe.recipientKey.trim().slice(0, 120)
                : undefined,
          };
        }
      }
      const result = await sendBackgroundWhatsAppMessage(user.uid, phone, message, user.idToken, {
        autoDedupe,
      });
      res.status(result.ok ? 200 : result.alreadySentToday ? 409 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إرسال رسالة واتساب بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/send-batch', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        items?: Array<{
          id?: unknown;
          partyId?: unknown;
          name?: unknown;
          phone?: unknown;
          message?: unknown;
        }>;
        delaySec?: unknown;
      };
      if (!Array.isArray(body.items) || body.items.length === 0) {
        res.status(400).json({ ok: false, error: 'قائمة المستلمين فارغة.' });
        return;
      }
      const sanitizedItems = body.items.slice(0, 100).map((it) => ({
        id: typeof it?.id === 'string' ? it.id.slice(0, 64) : undefined,
        partyId: typeof it?.partyId === 'string' ? it.partyId.slice(0, 128) : undefined,
        name: typeof it?.name === 'string' ? it.name.slice(0, 120) : undefined,
        phone: typeof it?.phone === 'string' ? it.phone.trim().slice(0, 32) : '',
        message: typeof it?.message === 'string' ? it.message.slice(0, 4000) : '',
      }));
      const delaySec = Number(body.delaySec) || 3;
      const batchResult = await sendBackgroundWhatsAppBatch(
        user.uid,
        sanitizedItems,
        delaySec,
        user.idToken
      );
      res.status(batchResult.ok ? 200 : 400).json(batchResult);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إرسال الحملة بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/send-document', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        phone?: unknown;
        fileName?: unknown;
        pdfBase64?: unknown;
        caption?: unknown;
      };
      const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : '';
      const fileName =
        typeof body.fileName === 'string' ? body.fileName.trim().slice(0, 120) : 'AMH-Daily-Report.pdf';
      const pdfBase64 = typeof body.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
      const caption = typeof body.caption === 'string' ? body.caption.slice(0, 3500) : '';

      if (!phone || !pdfBase64) {
        res.status(400).json({ ok: false, error: 'رقم الهاتف وملف PDF مطلوبان.' });
        return;
      }
      if (pdfBase64.length > 14_000_000) {
        res.status(413).json({ ok: false, error: 'حجم ملف PDF يتجاوز الحد المسموح (10 ميجابايت).' });
        return;
      }

      const cleanB64 = pdfBase64.replace(/^data:application\/pdf;base64,/i, '');
      const pdfBuffer = Buffer.from(cleanB64, 'base64');
      const result = await sendBackgroundWhatsAppDocument(
        user.uid,
        phone,
        pdfBuffer,
        fileName,
        caption,
        user.idToken
      );
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إرسال ملف PDF عبر واتساب بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/send-image', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        phone?: unknown;
        imageBase64?: unknown;
        caption?: unknown;
      };
      const phone = typeof body.phone === 'string' ? body.phone.trim().slice(0, 32) : '';
      const rawImageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';
      const caption = typeof body.caption === 'string' ? body.caption.slice(0, 3500) : '';

      if (!phone || !rawImageBase64) {
        res.status(400).json({ ok: false, error: 'رقم الهاتف وبيانات الصورة مطلوبان.' });
        return;
      }
      if (rawImageBase64.length > 11_500_000) {
        res.status(413).json({ ok: false, error: 'حجم الصورة يتجاوز الحد المسموح (8 ميجابايت).' });
        return;
      }

      if (rawImageBase64.startsWith('data:') && !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(rawImageBase64)) {
        res.status(400).json({ ok: false, error: 'صيغة الصورة غير مدعومة.' });
        return;
      }

      const cleanB64 = rawImageBase64.replace(/^data:image\/(?:png|jpeg|jpg|webp);base64,/i, '');
      const imageBuffer = Buffer.from(cleanB64, 'base64');
      const result = await sendBackgroundWhatsAppImage(
        user.uid,
        phone,
        imageBuffer,
        caption,
        user.idToken
      );
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إرسال صورة الفاتورة عبر واتساب بالخلفية.',
      });
    }
  });

  app.post('/api/whatsapp/send-group-document', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const { groupJid, documentBase64, fileName, mimeType, caption } = (req.body || {}) as {
        groupJid?: unknown;
        documentBase64?: unknown;
        fileName?: unknown;
        mimeType?: unknown;
        caption?: unknown;
      };
      if (typeof documentBase64 !== 'string' || !documentBase64.trim()) {
        res.status(400).json({
          ok: false,
          error: 'بيانات ملف النسخة الاحتياطية مطلوبة للإرسال للمجموعة.',
        });
        return;
      }
      const cleanBase64 = documentBase64.replace(/^data:[^;]+;base64,/i, '').trim();
      const documentBuffer = Buffer.from(cleanBase64, 'base64');
      const result = await sendBackgroundWhatsAppGroupDocument(
        user.uid,
        {
          ...(typeof groupJid === 'string' && groupJid.trim()
            ? { groupJid: groupJid.trim() }
            : {}),
          documentBuffer,
          fileName:
            typeof fileName === 'string' && fileName.trim()
              ? fileName.trim()
              : `AMH-Backup-${new Date().toISOString().slice(0, 10)}.amh-backup.json`,
          mimeType: typeof mimeType === 'string' ? mimeType : 'application/json',
          caption: typeof caption === 'string' ? caption : '',
        },
        user.idToken
      );
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'تعذر إرسال ملف النسخة الاحتياطية إلى مجموعة واتساب.',
      });
    }
  });

  // ---------------------------------------------------------------------------
  // Smart Accountant WhatsApp Group Bot Routes (Auto-Reply + Daily Briefing)
  // ---------------------------------------------------------------------------
  app.get('/api/whatsapp/group-bot/status', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const status = getSmartGroupBotStatus(user.uid, user.idToken);
      res.json(status);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'تعذر قراءة حالة بوت مجموعة واتساب.',
      });
    }
  });

  app.post('/api/whatsapp/group-bot/link', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        inviteUrl?: unknown;
        groupJid?: unknown;
        groupName?: unknown;
        enabled?: unknown;
        autoDailyBriefing?: unknown;
        briefingTime?: unknown;
        replyToAllMessages?: unknown;
        triggerMode?: unknown;
        wakeWords?: unknown;
        sendWelcomeToGroup?: unknown;
        reclaimSession?: unknown;
      };
      const triggerMode =
        body.triggerMode === 'wake_word' ||
        body.triggerMode === 'keywords' ||
        body.triggerMode === 'all'
          ? body.triggerMode
          : undefined;
      const wakeWords = Array.isArray(body.wakeWords)
        ? body.wakeWords
            .filter((x): x is string => typeof x === 'string' && x.trim().length >= 2)
            .slice(0, 20)
        : undefined;
      const result = await linkSmartGroupBot(
        user.uid,
        {
          ...(typeof body.inviteUrl === 'string' ? { inviteUrl: body.inviteUrl } : {}),
          ...(typeof body.groupJid === 'string' ? { groupJid: body.groupJid } : {}),
          ...(typeof body.groupName === 'string' ? { groupName: body.groupName } : {}),
          ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
          ...(typeof body.autoDailyBriefing === 'boolean'
            ? { autoDailyBriefing: body.autoDailyBriefing }
            : {}),
          ...(typeof body.briefingTime === 'string' ? { briefingTime: body.briefingTime } : {}),
          ...(typeof body.replyToAllMessages === 'boolean'
            ? { replyToAllMessages: body.replyToAllMessages }
            : {}),
          ...(triggerMode ? { triggerMode } : {}),
          ...(wakeWords ? { wakeWords } : {}),
          ...(typeof body.sendWelcomeToGroup === 'boolean'
            ? { sendWelcomeToGroup: body.sendWelcomeToGroup }
            : {}),
          ...(typeof body.reclaimSession === 'boolean'
            ? { reclaimSession: body.reclaimSession }
            : {}),
        },
        user.idToken
      );
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر ربط مجموعة واتساب بالمحاسب الذكي.',
      });
    }
  });

  app.get('/api/whatsapp/group-bot/groups', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const result = await listParticipatingWhatsAppGroups(user.uid, user.idToken);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        groups: [],
        error: err instanceof Error ? err.message : 'تعذر جلب المجموعات.',
      });
    }
  });

  app.post('/api/whatsapp/group-bot/test', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        question?: unknown;
        snapshot?: Record<string, unknown>;
        sendToGroup?: unknown;
      };
      const question = typeof body.question === 'string' ? body.question : '';
      const result = await testSmartGroupBotReply(
        user.uid,
        question,
        body.snapshot && typeof body.snapshot === 'object' ? body.snapshot : null,
        {
          sendToGroup: Boolean(body.sendToGroup),
          idToken: user.idToken,
        }
      );
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        reply: '',
        error: err instanceof Error ? err.message : 'تعذر تجربة رد المحاسب الذكي.',
      });
    }
  });

  app.post('/api/whatsapp/group-bot/sync', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        snapshot?: Record<string, unknown>;
        config?: {
          enabled?: boolean;
          inviteUrl?: string;
          autoDailyBriefing?: boolean;
          briefingTime?: string;
          replyToAllMessages?: boolean;
          triggerMode?: 'wake_word' | 'keywords' | 'all';
          wakeWords?: string[];
          lastBriefingDate?: string;
        };
      };
      if (!body.snapshot || typeof body.snapshot !== 'object') {
        res.status(400).json({ error: 'بيانات المزامنة للبوت غير صالحة.' });
        return;
      }
      const status = await syncSmartGroupBotSnapshot(
        user.uid,
        body.snapshot,
        body.config,
        user.idToken
      );
      res.json({ ok: true, status });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر تحديث بيانات المحاسب الذكي للمجموعة.',
      });
    }
  });

  app.post('/api/whatsapp/group-bot/send-briefing', async (req, res) => {
    const user = await requireWhatsAppAuth(req, res);
    if (!user) return;
    try {
      const body = (req.body || {}) as {
        message?: unknown;
        kind?: unknown;
      };
      const message = typeof body.message === 'string' ? body.message : '';
      const kind = body.kind === 'system' ? 'system' : 'briefing';
      if (!message.trim()) {
        res.status(400).json({ ok: false, error: 'نص التقرير فارغ.' });
        return;
      }
      const result = await sendSmartGroupMessage(user.uid, message, kind, user.idToken);
      res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'تعذر إرسال التقرير الذكي إلى المجموعة.',
      });
    }
  });

  app.use('/downloads', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    next();
  });

  const resolveTrustedSetupOrigin = (req: express.Request): string => {
    const candidates: string[] = [];
    const queryOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';
    if (queryOrigin && /^https?:\/\//i.test(queryOrigin)) {
      candidates.push(queryOrigin);
    }
    const rawHostHeader = req.headers['x-forwarded-host'] || req.headers.host || '';
    const hostHeader = (Array.isArray(rawHostHeader) ? rawHostHeader[0] : rawHostHeader)
      .split(',')[0]
      .trim();
    const rawProtoHeader = req.headers['x-forwarded-proto'] || 'https';
    const protoHeader = (Array.isArray(rawProtoHeader) ? rawProtoHeader[0] : rawProtoHeader)
      .split(',')[0]
      .trim();
    if (hostHeader) {
      candidates.push(`${protoHeader === 'http' ? 'http' : 'https'}://${hostHeader}`);
    }
    for (const candidate of candidates) {
      try {
        const parsed = new URL(candidate);
        if (TRUSTED_APP_HOSTS.has(parsed.hostname.toLowerCase())) {
          return sanitizeProductionOrigin(`${parsed.protocol}//${parsed.host}`);
        }
      } catch {
        // ignore malformed URL
      }
    }
    const envOrigin = process.env.AMH_CLOUD_URL || process.env.APP_URL || '';
    if (envOrigin) {
      return sanitizeProductionOrigin(envOrigin);
    }
    return PERMANENT_PROD_ORIGIN;
  };

  const serveWindowsSetupExe = (req: express.Request, res: express.Response, downloadFilename: string) => {
    try {
      const setupPathCandidates = [
        path.join(__dirname, 'public', 'downloads', 'AMH-Accounting-Setup.exe'),
        path.join(__dirname, 'dist', 'downloads', 'AMH-Accounting-Setup.exe'),
      ];
      const existingPath = setupPathCandidates.find((p) => fs.existsSync(p));
      if (!existingPath) {
        res.status(404).send('Setup file not found');
        return;
      }
      const rawBuf = fs.readFileSync(existingPath);
      const inferredOrigin = resolveTrustedSetupOrigin(req);
      const patchedBuf = patchExeWithLiveOrigin(rawBuf, inferredOrigin);
      res.setHeader('Content-Type', 'application/vnd.microsoft.portable-executable');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
      res.setHeader('Content-Length', String(patchedBuf.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.status(200).end(patchedBuf);
    } catch (err) {
      console.error('[Windows Setup Download Error]:', err);
      res.status(500).send('Failed to serve Windows Setup Installer');
    }
  };

  app.get('/downloads/AMH-Accounting-Setup.exe', (req, res) => {
    serveWindowsSetupExe(req, res, 'AMH-Accounting-Setup.exe');
  });

  app.get('/downloads/AMH-Accounting.exe', (req, res) => {
    serveWindowsSetupExe(req, res, 'AMH-Accounting.exe');
  });

  app.get('/api/desktop-cpp-files', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    try {
      const rootDir = path.join(__dirname, 'desktop-cpp');
      if (!fs.existsSync(rootDir)) {
        res.status(404).json({ ok: false, error: 'desktop-cpp project directory not found' });
        return;
      }

      const ignoredDirs = new Set(['build_cmake', 'build_out', '.vs', '.git', 'node_modules']);
      const files: Array<{ path: string; content: string; encoding: 'utf8' | 'base64' }> = [];
      const textExtRegex = /\.(cpp|hpp|h|c|rc|manifest|txt|cmake|html|css|js|json|bat|md|xml|config)$/i;

      const walkDir = (dir: string, prefixRel = '') => {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            if (ignoredDirs.has(entry.name)) continue;
            walkDir(path.join(dir, entry.name), prefixRel ? `${prefixRel}/${entry.name}` : entry.name);
          } else if (entry.isFile()) {
            const fullPath = path.join(dir, entry.name);
            const relPath = prefixRel ? `${prefixRel}/${entry.name}` : entry.name;
            const isText = textExtRegex.test(entry.name);
            files.push({
              path: relPath,
              content: isText ? fs.readFileSync(fullPath, 'utf8') : fs.readFileSync(fullPath).toString('base64'),
              encoding: isText ? 'utf8' : 'base64',
            });
          }
        }
      };

      walkDir(rootDir);

      // Include compiled main Web UI (dist/) inside app/ so C++ EXE displays the exact same UI immediately
      const distDir = path.join(__dirname, 'dist');
      if (fs.existsSync(path.join(distDir, 'index.html'))) {
        const walkDist = (dir: string, prefixRel: string) => {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.isDirectory()) {
              if (entry.name === 'downloads') continue;
              walkDist(path.join(dir, entry.name), `${prefixRel}/${entry.name}`);
            } else if (entry.isFile()) {
              if (/\.exe$|\.apk$|\.zip$|\.map$/i.test(entry.name)) continue;
              const fullPath = path.join(dir, entry.name);
              const relPath = `${prefixRel}/${entry.name}`;
              const isText = textExtRegex.test(entry.name);
              files.push({
                path: relPath,
                content: isText ? fs.readFileSync(fullPath, 'utf8') : fs.readFileSync(fullPath).toString('base64'),
                encoding: isText ? 'utf8' : 'base64',
              });
            }
          }
        };
        walkDist(distDir, 'app');
      }

      res.json({ ok: true, files });
    } catch (err) {
      console.error('[Desktop C++ Project API Error]:', err);
      res.status(500).json({ ok: false, error: 'Failed to bundle desktop C++ project files' });
    }
  });

  const serveAndroidApk = (
    _req: express.Request,
    res: express.Response,
    sourceFilename: string,
    downloadFilename: string
  ) => {
    try {
      const apkPathCandidates = [
        path.join(__dirname, 'public', 'downloads', sourceFilename),
        path.join(__dirname, 'dist', 'downloads', sourceFilename),
      ];
      const existingPath = apkPathCandidates.find((p) => fs.existsSync(p));
      if (!existingPath) {
        res.status(404).send('APK package not found');
        return;
      }
      const stat = fs.statSync(existingPath);
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${downloadFilename}"`);
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      fs.createReadStream(existingPath).pipe(res);
    } catch (err) {
      console.error('[Android APK Download Error]:', err);
      res.status(500).send('Failed to serve Android APK');
    }
  };

  app.get('/downloads/AMH-Accounting.apk', (req, res) => {
    serveAndroidApk(req, res, 'AMH-Accounting.apk', 'AMH-Accounting.apk');
  });

  app.get('/downloads/AMH-Debt-Collector.apk', (req, res) => {
    serveAndroidApk(req, res, 'AMH-Debt-Collector.apk', 'AMH-Debt-Collector.apk');
  });

  app.post('/api/smart-pdf-accounts', async (req, res) => {
    try {
      const verified = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!verified) {
        res.status(401).json({
          error: 'يرجى تسجيل الدخول بحساب Google أولاً لاستخدام التحليل الذكي.',
        });
        return;
      }
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(500).json({
          error:
            'مفتاح Google Gemini غير مضبوط على الخادم. يرجى التحقق من إعداد المفتاح في Settings > Secrets.',
        });
        return;
      }

      const body = req.body as {
        pdfBase64?: string;
        extractedText?: string;
        fileName?: string;
        defaultCurrency?: 'YER' | 'SAR' | 'USD';
        existingNames?: string[];
      };

      const pdfBase64 =
        typeof body?.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
      let extractedText =
        typeof body?.extractedText === 'string' ? body.extractedText.trim() : '';
      const fileName =
        typeof body?.fileName === 'string' ? body.fileName.trim().slice(0, 180) : 'accounts.pdf';
      const defaultCurrency: 'YER' | 'SAR' | 'USD' =
        body?.defaultCurrency === 'SAR' || body?.defaultCurrency === 'USD'
          ? body.defaultCurrency
          : 'YER';
      const existingNames = Array.isArray(body?.existingNames)
        ? body.existingNames
            .filter((n): n is string => typeof n === 'string' && n.trim().length > 0)
            .slice(0, 150)
        : [];

      if (pdfBase64 && extractedText.length < 40) {
        const srvText = await extractPdfTextOnServer(pdfBase64);
        if (srvText.length > extractedText.length) {
          extractedText = srvText;
        }
      }

      if (!pdfBase64 && !extractedText) {
        res.status(400).json({
          error: 'يرجى إرفاق ملف PDF أو نص كشف الأرصدة لتحليله واستخراج الحسابات.',
        });
        return;
      }

      if (pdfBase64.length > 14_000_000) {
        res.status(413).json({
          error: 'حجم ملف PDF كبير جداً للتحليل الذكي المباشر (الحد الأقصى 10 ميجابايت).',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 55000,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `أنت محلل محاسبي ذكي فائق الدقة داخل نظام AMH للمحاسبة.
مهمتك: قراءة وتحليل ملف PDF أو نص جدول محاسبي (أرصدة عملاء، ميزان مراجعة، كشف ذمم، أرصدة افتتاحية، أو قائمة موردين) واستخراج كافة الحسابات وأرصدتها الافتتاحية بدقة 100%.

قواعد محاسبية صارمة (ممنوع مخالفتها):
1. **منع خلط العملات نهائياً**: لكل حساب 3 حقول منفصلة للأرصدة:
   - yerBalance: الرصيد بالريال اليمني (ر.ي / YER / يمني)
   - sarBalance: الرصيد بالريال السعودي (ر.س / SAR / سعودي)
   - usdBalance: الرصيد بالدولار الأمريكي ($ / USD / دولار)
   إذا لم يذكر الملف العملة بجانب المبلغ أو في عنوان الجدول، اعتبرها العملة الافتراضية المحددة من المستخدم: ${defaultCurrency}.
   لا تقم أبداً بتحويل أو جمع عملات مختلفة معاً!
2. **اتجاه الرصيد (الإشارة)**:
   - رقم موجب (+) = مدين / عليه / ذمة مدينة / مستحق لنا على العميل.
   - رقم سالب (-) = دائن / له / رصيد دائن / مستحق للعميل أو المورد علينا.
   - إذا كان الجدول يحتوي عمودين منفصلين (مدين / دائن أو عليه / له)، احسب الصافي = (مدين - دائن).
   - إذا ذُكر بجانب الرقم كلمة «له» أو «دائن» أو «Cr» أو بين قوسين (1000)، اجعل الرقم سالباً (-1000).
   - إذا ذُكر «عليه» أو «مدين» أو «Dr»، اجعل الرقم موجباً.
3. **معالجة نصوص PDF العربية المعكوسة**: بعض ملفات PDF العربية تستخرج الحروف معكوسة؛ افهم النص الصحيح وصحّح أسماء العملاء والموردين باللغة العربية السليمة (واستعن بالصورة الفعلية لملف PDF إن أُرفق).
4. **دمج متعدد العملات لنفس الحساب**: إذا تكرر نفس اسم العميل في أكثر من سطر بعملات مختلفة (مثلاً سطر يمني وسطر سعودي وسطر دولار)، ادمجها في سجل واحد لنفس العميل مع وضع كل عملة في حقلها المخصص دون خلط.
5. **تجاهل الصفوف غير الحسابات**: تجاهل العناوين والترويسات وأرقام الصفحات وصفوف المجاميع (الإجمالي، المجموع، إجمالي المدين، إجمالي الدائن، الصافي الكلي، الرصيد المرحل العام).
6. **تصنيف الحساب (partyType)**:
   - 'customer' للحسابات والعملاء والذمم المدينة (الافتراضي).
   - 'supplier' إذا كان الكشف صراحةً كشف موردين/تجار/ذمم دائنة.
   - 'both' إذا وُصف كعميل ومورد معاً.
7. **رقم الهاتف**: استخرج رقم الهاتف إن وُجد (أرقام إنجليزية مع رمز الدولة إن توفر)، وإلا اتركه نصاً فارغاً "".
8. **التطابق مع الأسماء الحالية**: إذا تطابق اسم في الملف مع أحد الأسماء الموجودة مسبقاً في النظام (القائمة المرفقة)، استخدم الصياغة الصحيحة للاسم لتسهيل المطابقة.
9. أعد النتيجة حصراً بصيغة JSON مطابقة للمخطط (Schema) المحدد.`;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          detectedSummary: {
            type: Type.STRING,
            description: 'ملخص عربي مختصر يصف ما تم اكتشافه في الملف (عدد الحسابات والعملات).',
          },
          accounts: {
            type: Type.ARRAY,
            description: 'قائمة الحسابات المستخرجة مع الأرصدة الافتتاحية المنفصلة لكل عملة.',
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, description: 'الاسم الكامل للحساب أو العميل بالعربية الصحيحة' },
                partyType: {
                  type: Type.STRING,
                  enum: ['customer', 'supplier', 'both'],
                  description: 'نوع الحساب',
                },
                phone: { type: Type.STRING, description: 'رقم الهاتف إن وُجد وإلا نص فارغ' },
                category: { type: Type.STRING, description: 'التصنيف إن وُجد (مثلاً عام، جملة، تجزئة، VIP)' },
                yerBalance: {
                  type: Type.NUMBER,
                  description: 'الرصيد الافتتاحي بالريال اليمني (موجب=عليه/مدين، سالب=له/دائن، 0 إذا غير موجود)',
                },
                sarBalance: {
                  type: Type.NUMBER,
                  description: 'الرصيد الافتتاحي بالريال السعودي (موجب=عليه/مدين، سالب=له/دائن، 0 إذا غير موجود)',
                },
                usdBalance: {
                  type: Type.NUMBER,
                  description: 'الرصيد الافتتاحي بالدولار الأمريكي (موجب=عليه/مدين، سالب=له/دائن، 0 إذا غير موجود)',
                },
                notes: { type: Type.STRING, description: 'أي ملاحظة أو رقم حساب أو مرجع ورد بجانب الحساب' },
                confidence: {
                  type: Type.STRING,
                  enum: ['high', 'medium', 'low'],
                  description: 'مستوى الثقة في قراءة السطر',
                },
              },
              required: ['name', 'partyType', 'phone', 'yerBalance', 'sarBalance', 'usdBalance'],
            },
          },
        },
        required: ['detectedSummary', 'accounts'],
      };

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (pdfBase64) {
        parts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: pdfBase64,
          },
        });
      }

      const promptLines = [
        `اسم الملف: ${fileName}`,
        `العملة الافتراضية عند عدم تحديد العملة في المستند: ${defaultCurrency}`,
        existingNames.length > 0
          ? `بعض أسماء الحسابات الموجودة حالياً في النظام للمساعدة في المطابقة الإملائية: ${existingNames.join(' ، ')}`
          : '',
        extractedText
          ? `النص المستخرج المساعد من الملف:\n${extractedText.slice(0, 45000)}`
          : 'يرجى قراءة ملف PDF المرفق مباشرةً واستخراج كل الحسابات والأرصدة بدقة.',
      ].filter(Boolean);

      parts.push({ text: promptLines.join('\n\n') });

      const modelCandidates: { model: string; thinkingLevel?: ThinkingLevel }[] = [
        { model: 'gemini-3.5-flash-lite' },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ];

      let parsed: {
        detectedSummary?: string;
        accounts?: Array<{
          name?: string;
          partyType?: string;
          phone?: string;
          category?: string;
          yerBalance?: number;
          sarBalance?: number;
          usdBalance?: number;
          notes?: string;
          confidence?: string;
        }>;
      } = {};
      let usedModel = 'gemini-3.5-flash-lite';

      try {
        let aiResult: {
          response: Awaited<ReturnType<typeof ai.models.generateContent>>;
          usedModel: string;
        };
        try {
          aiResult = await generateContentWithRetry(
            ai,
            modelCandidates,
            (candidate) => ({
              model: candidate.model,
              contents: [{ role: 'user', parts }],
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema,
                maxOutputTokens: 16384,
                ...(candidate.thinkingLevel
                  ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
                  : {}),
              },
            }),
            'SmartPdfAccounts',
            { maxRounds: 1, attemptTimeoutMs: 36000 }
          );
        } catch (primaryErr) {
          if (pdfBase64 && extractedText.length > 40) {
            const textOnlyPrompt = promptLines.join('\n\n');
            aiResult = await generateContentWithRetry(
              ai,
              [{ model: 'gemini-3.5-flash-lite' }],
              (candidate) => ({
                model: candidate.model,
                contents: [{ role: 'user', parts: [{ text: textOnlyPrompt }] }],
                config: {
                  systemInstruction,
                  responseMimeType: 'application/json',
                  responseSchema,
                  maxOutputTokens: 16384,
                },
              }),
              'SmartPdfAccountsTextOnly',
              { maxRounds: 1, attemptTimeoutMs: 22000 }
            );
          } else {
            throw primaryErr;
          }
        }
        usedModel = aiResult.usedModel;
        const rawJson = (aiResult.response.text || '').trim();
        parsed = parseAiJsonSafe<typeof parsed>(rawJson, 'accounts');
      } catch (aiErr) {
        if (extractedText) {
          const detAcc = parseAccountsTextOnServer(extractedText, defaultCurrency);
          if (detAcc.length > 0) {
            parsed = {
              detectedSummary: `تم استخراج ${detAcc.length} حساب عبر المحلل السريع بالخادم.`,
              accounts: detAcc,
            };
            usedModel = 'amh-deterministic-accounts';
          } else {
            throw aiErr;
          }
        } else {
          throw aiErr;
        }
      }

      const sanitizedAccounts = (Array.isArray(parsed.accounts) ? parsed.accounts : [])
        .map((acc) => {
          const name = String(acc?.name || '').replace(/\s+/g, ' ').trim();
          if (!name) return null;
          const partyType: 'customer' | 'supplier' | 'both' =
            acc?.partyType === 'supplier' || acc?.partyType === 'both'
              ? acc.partyType
              : 'customer';
          const num = (v: unknown) => {
            const n = Number(v);
            return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
          };
          const confidence: 'high' | 'medium' | 'low' =
            acc?.confidence === 'low' || acc?.confidence === 'medium'
              ? acc.confidence
              : 'high';
          return {
            name,
            partyType,
            phone: String(acc?.phone || '').trim(),
            category: String(acc?.category || 'عام').trim() || 'عام',
            yerBalance: num(acc?.yerBalance),
            sarBalance: num(acc?.sarBalance),
            usdBalance: num(acc?.usdBalance),
            notes: String(acc?.notes || '').trim(),
            confidence,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      res.json({
        detectedSummary:
          String(parsed.detectedSummary || '').trim() ||
          `تم استخراج ${sanitizedAccounts.length} حساب بنجاح من الملف.`,
        accounts: sanitizedAccounts,
        model: usedModel,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[SmartPdfAccounts API Error]:', msg);
      let friendly = `تعذر تحليل ملف PDF بالذكاء الاصطناعي: ${msg}`;
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
        friendly =
          'تعذر التحقق من صلاحية مفتاح Google Gemini على الخادم — يرجى التأكد من المفتاح في Settings > Secrets.';
      } else if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        friendly = 'تم تجاوز حد الطلبات المؤقت لـ Google Gemini — يرجى المحاولة بعد قليل.';
      } else if (/503|UNAVAILABLE|high demand|timeout|abort/i.test(msg)) {
        friendly = 'خوادم التحليل الذكي مشغولة حالياً — يرجى إعادة المحاولة بعد ثوانٍ.';
      }
      res.status(502).json({ error: friendly });
    }
  });

  app.post('/api/smart-pdf-products-invoices', async (req, res) => {
    try {
      const verified = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!verified) {
        res.status(401).json({
          error: 'يرجى تسجيل الدخول بحساب Google أولاً لاستخدام التحليل الذكي.',
        });
        return;
      }
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(500).json({
          error:
            'مفتاح Google Gemini غير مضبوط على الخادم. يرجى التحقق من إعداد المفتاح في Settings > Secrets.',
        });
        return;
      }

      const body = req.body as {
        pdfBase64?: string;
        extractedText?: string;
        fileName?: string;
        mode?: 'inventory' | 'invoice';
        defaultCurrency?: 'YER' | 'SAR' | 'USD';
        existingProducts?: Array<{ name?: string; sku?: string; barcode?: string }>;
        existingParties?: string[];
      };

      const pdfBase64 =
        typeof body?.pdfBase64 === 'string' ? body.pdfBase64.trim() : '';
      let extractedText =
        typeof body?.extractedText === 'string' ? body.extractedText.trim() : '';
      const fileName =
        typeof body?.fileName === 'string' ? body.fileName.trim().slice(0, 180) : 'document.pdf';
      const mode: 'inventory' | 'invoice' = body?.mode === 'invoice' ? 'invoice' : 'inventory';
      const defaultCurrency: 'YER' | 'SAR' | 'USD' =
        body?.defaultCurrency === 'SAR' || body?.defaultCurrency === 'USD'
          ? body.defaultCurrency
          : 'YER';

      if (pdfBase64 && extractedText.length < 40) {
        const srvText = await extractPdfTextOnServer(pdfBase64);
        if (srvText.length > extractedText.length) {
          extractedText = srvText;
        }
      }

      if (!pdfBase64 && !extractedText) {
        res.status(400).json({
          error: 'يرجى إرفاق ملف PDF أو نص جدول الأصناف / الفاتورة للتحليل الذكي.',
        });
        return;
      }

      if (pdfBase64.length > 14_000_000) {
        res.status(413).json({
          error: 'حجم ملف PDF كبير جداً للتحليل الذكي المباشر (الحد الأقصى 10 ميجابايت).',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 55000,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `أنت محلل محاسبي ذكي فائق الدقة داخل نظام AMH للمحاسبة.
مهمتك: قراءة وتحليل ملف PDF أو نص جدول (سواء كان كشف أصناف افتتاحية / جرد مخزون افتتاحي، أو فاتورة بيع / فاتورة شراء / عرض سعر) واستخراج بيانات الفاتورة وكافة الأصناف والكميات والأسعار بدقة 100%.

قواعد صارمة:
1. **إصلاح النصوص العربية المعكوسة**: بعض ملفات PDF العربية تستخرج الحروف معكوسة؛ افهم النص الصحيح واكتب اسم كل صنف واسم العميل/المورد باللغة العربية والإنجليزية السليمة 100%.
2. **استخراج بيانات رأس الفاتورة (invoiceHeader)**:
   - invoiceType: 'purchase' إذا كانت فاتورة مشتريات/توريد أو كشف أصناف افتتاحية من مورد، و 'sale' إذا كانت فاتورة مبيعات لعميل.
   - paymentMethod: 'cash' (نقداً) أو 'credit' (آجل / ذمم) أو 'card' (شبكة / بنك).
   - partyName: اسم العميل أو المورد المذكور في الفاتورة (أو نص فارغ "" إذا لم يوجد).
   - partyPhone: رقم هاتف العميل أو المورد إن وجد.
   - currency: 'YER' أو 'SAR' أو 'USD' حسب العملة المذكورة في الملف (أو العملة الافتراضية ${defaultCurrency}).
   - date: تاريخ الفاتورة بصيغة YYYY-MM-DD إن وجد.
   - discount: إجمالي الخصم على الفاتورة ككل (0 إن لم يوجد).
   - paidAmount: المبلغ المدفوع إن ذُكر.
   - invoiceNo: رقم الفاتورة المرجعي في الملف إن وجد.
3. **استخراج جدول الأصناف (items)**:
   - استخرج كل صنف في سطر مستقل مع:
     * name: اسم الصنف الكامل والواضح.
     * sku: رمز الصنف أو الكود إن وجد.
     * barcode: الباركود إن وجد.
     * imei: رقم IMEI المكون من 15 رقماً إن وجد.
     * category: 'smartphone' للهواتف الذكية، 'spare_part' لقطع الغيار والشاشات والبطاريات، 'accessory' للإكسسوارات والشواحن، 'electronics' للإلكترونيات العامة.
     * brand: الماركة (مثل Apple, Samsung, Xiaomi, Anker) إن وجدت.
     * unit: الوحدة (مثل قطعة، جهاز، كرتون، حبة).
     * qty: الكمية أو العدد الافتتاحي (رقم موجب، الافتراضي 1 إذا لم يذكر).
     * unitPrice: سعر الوحدة المفرد (وليس الإجمالي! إذا كان المذكور هو الإجمالي فقط، اقسمه على الكمية).
     * costPrice: سعر التكلفة للوحدة.
     * retailPrice: سعر البيع للمستهلك للوحدة (إذا لم يذكر سعر بيع منفصل، ضع نفس سعر الوحدة).
     * discountAmount: خصم السطر إن وجد (0 افتراضياً).
4. **تجاهل غير الأصناف**: تجاهل صفوف المجاميع النهائية (الإجمالي العام، المجموع، الضريبة، التوقيع، الشروط).`;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          detectedSummary: {
            type: Type.STRING,
            description: 'ملخص عربي واضح لما تم اكتشافه (نوع المستند، اسم المورد/العميل، عدد الأصناف، وإجمالي القيمة).',
          },
          invoiceHeader: {
            type: Type.OBJECT,
            properties: {
              invoiceType: { type: Type.STRING, enum: ['sale', 'purchase', 'sale_return', 'purchase_return'] },
              paymentMethod: { type: Type.STRING, enum: ['cash', 'credit', 'card'] },
              partyName: { type: Type.STRING },
              partyPhone: { type: Type.STRING },
              currency: { type: Type.STRING, enum: ['YER', 'SAR', 'USD'] },
              date: { type: Type.STRING },
              discount: { type: Type.NUMBER },
              paidAmount: { type: Type.NUMBER },
              invoiceNo: { type: Type.STRING },
              notes: { type: Type.STRING },
            },
            required: ['invoiceType', 'paymentMethod', 'partyName', 'currency'],
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                sku: { type: Type.STRING },
                barcode: { type: Type.STRING },
                imei: { type: Type.STRING },
                category: { type: Type.STRING, enum: ['smartphone', 'accessory', 'spare_part', 'electronics'] },
                brand: { type: Type.STRING },
                unit: { type: Type.STRING },
                qty: { type: Type.NUMBER },
                unitPrice: { type: Type.NUMBER },
                costPrice: { type: Type.NUMBER },
                retailPrice: { type: Type.NUMBER },
                discountAmount: { type: Type.NUMBER },
                notes: { type: Type.STRING },
              },
              required: ['name', 'qty', 'unitPrice'],
            },
          },
        },
        required: ['detectedSummary', 'invoiceHeader', 'items'],
      };

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (pdfBase64) {
        parts.push({
          inlineData: {
            mimeType: 'application/pdf',
            data: pdfBase64,
          },
        });
      }

      const existingProdNames = Array.isArray(body?.existingProducts)
        ? body.existingProducts
            .map((p) => p?.name)
            .filter(Boolean)
            .slice(0, 100)
            .join(' ، ')
        : '';
      const existingPartyNames = Array.isArray(body?.existingParties)
        ? body.existingParties.filter(Boolean).slice(0, 80).join(' ، ')
        : '';

      const promptLines = [
        `اسم الملف: ${fileName}`,
        `وضع الاستيراد المطلوب: ${mode === 'invoice' ? 'استيراد فاتورة كاملة وأصنافها' : 'استيراد الأصناف الافتتاحية للمخزون'}`,
        `العملة الافتراضية: ${defaultCurrency}`,
        existingProdNames ? `أصناف موجودة حالياً في النظام للمطابقة الإملائية: ${existingProdNames}` : '',
        existingPartyNames ? `عملاء وموردون حاليون في النظام: ${existingPartyNames}` : '',
        extractedText
          ? `النص المستخرج المساعد من الملف:\n${extractedText.slice(0, 45000)}`
          : 'يرجى قراءة ملف PDF المرفق مباشرةً واستخراج الفاتورة وكافة الأصناف والكميات والأسعار بدقة.',
      ].filter(Boolean);

      parts.push({ text: promptLines.join('\n\n') });

      const modelCandidates: { model: string; thinkingLevel?: ThinkingLevel }[] = [
        { model: 'gemini-3.5-flash-lite' },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ];

      let parsed: {
        detectedSummary?: string;
        invoiceHeader?: Record<string, unknown>;
        items?: Array<Record<string, unknown>>;
      } = {};
      let usedModel = 'gemini-3.5-flash-lite';

      try {
        let aiResult: {
          response: Awaited<ReturnType<typeof ai.models.generateContent>>;
          usedModel: string;
        };
        try {
          aiResult = await generateContentWithRetry(
            ai,
            modelCandidates,
            (candidate) => ({
              model: candidate.model,
              contents: [{ role: 'user', parts }],
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema,
                maxOutputTokens: 16384,
                ...(candidate.thinkingLevel
                  ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
                  : {}),
              },
            }),
            'SmartPdfProductsInvoices',
            { maxRounds: 1, attemptTimeoutMs: 36000 }
          );
        } catch (primaryErr) {
          if (pdfBase64 && extractedText.length > 40) {
            const textOnlyPrompt = promptLines.join('\n\n');
            aiResult = await generateContentWithRetry(
              ai,
              [{ model: 'gemini-3.5-flash-lite' }],
              (candidate) => ({
                model: candidate.model,
                contents: [{ role: 'user', parts: [{ text: textOnlyPrompt }] }],
                config: {
                  systemInstruction,
                  responseMimeType: 'application/json',
                  responseSchema,
                  maxOutputTokens: 16384,
                },
              }),
              'SmartPdfProductsInvoicesTextOnly',
              { maxRounds: 1, attemptTimeoutMs: 22000 }
            );
          } else {
            throw primaryErr;
          }
        }
        usedModel = aiResult.usedModel;
        const rawJson = (aiResult.response.text || '').trim();
        parsed = parseAiJsonSafe<typeof parsed>(rawJson, 'items');
      } catch (aiErr) {
        if (extractedText) {
          const cleanLines = extractedText
            .split(/\r?\n/)
            .map((t) => normalizePdfDigits(t.replace(/\[x=-?\d+\]\s*/g, '').trim()))
            .filter((t) => t.length > 0 && !/^---\s*صفحة/.test(t))
            .map((t) => ({
              page: 1,
              text: t,
              cells: t.split(/\s*\|\s*|\t+/).map((c) => c.trim()).filter(Boolean),
            }));
          const detProd = parseStructuredLinesDetailed(cleanLines, []);
          if (detProd.items.length > 0) {
            parsed = {
              detectedSummary: `تم استخراج ${detProd.items.length} صنف عبر المحلل السريع بالخادم.`,
              invoiceHeader: {
                invoiceType: mode === 'invoice' ? 'purchase' : 'purchase',
                paymentMethod: 'credit',
                partyName: '',
                currency: defaultCurrency,
              },
              items: detProd.items.map((it) => ({
                name: it.name,
                sku: it.sku,
                barcode: it.barcode,
                imei: it.imei,
                category: it.category,
                brand: it.brand,
                unit: it.unit || 'قطعة',
                qty: it.qty,
                unitPrice: it.unitPrice,
                costPrice: it.costPrice,
                retailPrice: it.retailPrice,
                discountAmount: it.discountAmount,
                notes: it.notes,
              })),
            };
            usedModel = 'amh-deterministic-products';
          } else {
            throw aiErr;
          }
        } else {
          throw aiErr;
        }
      }

      const num = (v: unknown, def = 0) => {
        const n = Number(v);
        return Number.isFinite(n) ? Number(n.toFixed(2)) : def;
      };

      const sanitizedItems = (Array.isArray(parsed.items) ? parsed.items : [])
        .map((it) => {
          const name = String(it?.name || '')
            .replace(/\s+/g, ' ')
            .trim()
            .replace(/[a-z]/g, (ch) => ch.toUpperCase());
          if (!name) return null;
          const qty = Math.max(0.01, num(it?.qty, 1));
          const unitPrice = Math.max(0, num(it?.unitPrice, 0));
          const costPrice = Math.max(0, num(it?.costPrice, unitPrice));
          const retailPrice = Math.max(0, num(it?.retailPrice, unitPrice || costPrice));
          const catRaw = String(it?.category || '');
          const category =
            catRaw === 'smartphone' ||
            catRaw === 'accessory' ||
            catRaw === 'spare_part' ||
            catRaw === 'electronics'
              ? catRaw
              : 'electronics';
          return {
            name,
            sku: String(it?.sku || '').trim(),
            barcode: String(it?.barcode || '').trim(),
            imei: String(it?.imei || '').trim(),
            category,
            brand: String(it?.brand || '').trim(),
            unit: String(it?.unit || 'قطعة').trim() || 'قطعة',
            qty,
            unitPrice: unitPrice || costPrice || retailPrice,
            costPrice: costPrice || unitPrice,
            retailPrice: retailPrice || unitPrice || costPrice,
            discountAmount: Math.max(0, num(it?.discountAmount, 0)),
            notes: String(it?.notes || '').trim(),
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      const rawHdr = parsed.invoiceHeader && typeof parsed.invoiceHeader === 'object' ? parsed.invoiceHeader : {};
      const hdrType = String(rawHdr.invoiceType || '');
      const hdrPay = String(rawHdr.paymentMethod || '');
      const hdrCur = String(rawHdr.currency || '');

      const invoiceHeader = {
        invoiceType:
          hdrType === 'sale' || hdrType === 'purchase' || hdrType === 'sale_return' || hdrType === 'purchase_return'
            ? hdrType
            : mode === 'invoice'
            ? 'purchase'
            : 'purchase',
        paymentMethod: hdrPay === 'credit' || hdrPay === 'card' ? hdrPay : 'cash',
        partyName: String(rawHdr.partyName || '').trim(),
        partyPhone: String(rawHdr.partyPhone || '').trim(),
        currency: hdrCur === 'SAR' || hdrCur === 'USD' || hdrCur === 'YER' ? hdrCur : defaultCurrency,
        date:
          typeof rawHdr.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawHdr.date.trim())
            ? rawHdr.date.trim()
            : '',
        discount: Math.max(0, num(rawHdr.discount, 0)),
        paidAmount: Math.max(0, num(rawHdr.paidAmount, 0)),
        invoiceNo: String(rawHdr.invoiceNo || '').trim(),
        notes: String(rawHdr.notes || '').trim(),
      };

      res.json({
        detectedSummary:
          String(parsed.detectedSummary || '').trim() ||
          `تم استخراج ${sanitizedItems.length} صنف بنجاح عبر الذكاء الاصطناعي.`,
        invoiceHeader,
        items: sanitizedItems,
        model: usedModel,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[SmartPdfProductsInvoices API Error]:', msg);
      let friendly = `تعذر التحليل الذكي لملف PDF: ${msg}`;
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
        friendly =
          'تعذر التحقق من صلاحية مفتاح Google Gemini على الخادم — يرجى التأكد من المفتاح في Settings > Secrets.';
      } else if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        friendly = 'تم تجاوز حد الطلبات المؤقت لـ Google Gemini — يرجى المحاولة بعد قليل.';
      } else if (/503|UNAVAILABLE|high demand|timeout|abort/i.test(msg)) {
        friendly = 'خوادم التحليل الذكي مشغولة حالياً — يرجى إعادة المحاولة بعد ثوانٍ.';
      }
      res.status(502).json({
        error: friendly,
      });
    }
  });

  const smartPdfVouchersCache = new Map<
    string,
    { expiresAt: number; payload: Record<string, unknown> }
  >();

  app.post('/api/smart-pdf-vouchers', async (req, res) => {
    try {
      const verified = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!verified) {
        res.status(401).json({
          error: 'يرجى تسجيل الدخول بحساب Google أولاً لاستخدام التحليل الذكي.',
        });
        return;
      }
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(500).json({
          error:
            'خدمة التحليل الذكي غير مضبوطة على الخادم حالياً. يرجى التحقق من الإعدادات.',
        });
        return;
      }

      const body = req.body as {
        fileBase64?: string;
        mimeType?: string;
        extractedText?: string;
        fileName?: string;
        defaultCurrency?: 'YER' | 'SAR' | 'USD';
        defaultCashbox?: string;
        targetVoucherType?: 'receipt' | 'payment' | 'all';
        forceRefresh?: boolean;
        existingParties?: Array<
          string | { id?: string; name?: string; phone?: string; partyType?: string }
        >;
        existingAccounts?: Array<{ code?: string; name?: string; type?: string }>;
      };

      const fileBase64 =
        typeof body?.fileBase64 === 'string' ? body.fileBase64.trim() : '';
      const mimeType =
        typeof body?.mimeType === 'string' && body.mimeType.trim()
          ? body.mimeType.trim()
          : 'application/pdf';
      let extractedText =
        typeof body?.extractedText === 'string' ? body.extractedText.trim() : '';
      if (!extractedText && fileBase64 && mimeType === 'application/pdf') {
        extractedText = await extractPdfTextOnServer(fileBase64);
      }
      const fileName =
        typeof body?.fileName === 'string' ? body.fileName.trim().slice(0, 180) : 'vouchers.pdf';
      const defaultCurrency: 'YER' | 'SAR' | 'USD' =
        body?.defaultCurrency === 'SAR' || body?.defaultCurrency === 'USD'
          ? body.defaultCurrency
          : 'YER';
      const forceRefresh = Boolean(body?.forceRefresh);
      const allowedCashboxes = [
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
      const defaultCashbox =
        typeof body?.defaultCashbox === 'string' && allowedCashboxes.includes(body.defaultCashbox)
          ? body.defaultCashbox
          : 'main';

      if (!fileBase64 && !extractedText) {
        res.status(400).json({
          error: 'يرجى إرفاق ملف PDF أو صورة أو نص كشف السندات لتحليله.',
        });
        return;
      }

      if (fileBase64.length > 14_000_000) {
        res.status(413).json({
          error: 'حجم الملف كبير جداً للتحليل الذكي المباشر (الحد الأقصى 10 ميجابايت).',
        });
        return;
      }

      // Deterministic cache keyed strictly by file content & party count (100% blind to receipt/payment mode!)
      const pdfCacheKey = crypto
        .createHash('sha256')
        .update(
          `v5_dates_credit_receipt_debit_payment|${defaultCurrency}|${defaultCashbox}|p=${
            Array.isArray(body?.existingParties) ? body.existingParties.length : 0
          }|${fileBase64 || extractedText}`
        )
        .digest('hex');

      const nowMs = Date.now();
      if (!forceRefresh) {
        const cached = smartPdfVouchersCache.get(pdfCacheKey);
        if (cached && cached.expiresAt > nowMs) {
          res.json(cached.payload);
          return;
        }
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: 55000,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const normalizedParties = Array.isArray(body?.existingParties)
        ? body.existingParties
            .slice(0, 260)
            .map((p) => {
              if (typeof p === 'string') {
                return { id: '', name: p.trim(), phone: '', partyType: '' };
              }
              return {
                id: String(p?.id || '').trim(),
                name: String(p?.name || '').trim(),
                phone: String(p?.phone || '').trim(),
                partyType: String(p?.partyType || '').trim(),
              };
            })
            .filter((p) => Boolean(p.name))
        : [];

      const validPartyIds = new Set(normalizedParties.map((p) => p.id).filter(Boolean));
      const partyById = new Map(normalizedParties.filter((p) => p.id).map((p) => [p.id, p]));

      const normalizedAccounts = Array.isArray(body?.existingAccounts)
        ? body.existingAccounts
            .filter((a) => a?.code && a?.name)
            .slice(0, 150)
            .map((a) => ({
              code: String(a.code).trim(),
              name: String(a.name).trim(),
              type: String(a.type || '').trim(),
            }))
        : [];
      const validAccountCodes = new Set(normalizedAccounts.map((a) => a.code));

      const systemInstruction = `أنت مدقق ومحلل كشوفات وسندات محاسبية فائق الدقة داخل نظام AMH للمحاسبة.
مهمتك: قراءة وتحليل ملف PDF أو صورة أو جدول (كشف حساب الكريمي / جوالي / جيب / فلوسك / ون كاش / أبو عمر للصرافة / الذيب للصرافة / المحاسب سوفت / AMH) واستخراج **كل صف حركة مرة واحدة فقط** بفصل صارم 100% بين **خانة الدائن (قبض)** و **خانة المدين (صرف)**.

=== القاعدة الإلزامية الصارمة والمطلقة في نظام AMH (لا تقبل أي استثناء) ===
1. **خانة الدائن = قبض (\`receipt\`) حصراً**:
   - أي صف يحتوي على مبلغ غير صفري في عمود **\`الدائن\`** أو **\`دائن\`** أو **\`له\`** أو **\`Credit\`** أو **\`إيداع\`** أو **\`وارد\`**:
     * ضع المبلغ في \`creditAmount\` وضع \`debitAmount = 0\`.
     * ضع \`pdfColumn = "credit"\` و \`voucherType = "receipt"\`.
     * هذا الصف ينتمي إلى **القبض فقط** وممنوع ظهوره في الصرف!

2. **خانة المدين = صرف (\`payment\`) حصراً**:
   - أي صف يحتوي على مبلغ غير صفري في عمود **\`المدين\`** أو **\`مدين\`** أو **\`عليه\`** أو **\`Debit\`** أو **\`سحب\`** أو **\`صادر\`**:
     * ضع المبلغ في \`debitAmount\` وضع \`creditAmount = 0\`.
     * ضع \`pdfColumn = "debit"\` و \`voucherType = "payment"\`.
     * هذا الصف ينتمي إلى **الصرف فقط** وممنوع ظهوره في القبض!

3. **منع التكرار والخلط بين القبض والصرف منعاً باتاً**:
   - أعطِ كل صف حركة في الجدول رقم \`rowOrderIndex\` متسلسلاً فريداً (1، 2، 3...).
   - **ممنوع تماماً** إخراج نفس الصف أو نفس الحساب والمبلغ مرتين (مرة كقبض ومرة كصرف)!
   - إذا كان الملف المرفق PDF أو صورة، اقرأ **الجدول بصرياً** وتأكد بدقة تحت أي عمود يقع الرقم (هل هو تحت عمود **الدائن** أم تحت عمود **المدين**؟) ولا تنسخ رقم الدائن إلى المدين أو العكس أبداً!
   - أصلح أي نص عربي معكوس الحروف في PDF.
   - إذا كان الملف كشف سندات نصي **لا يحتوي** على عمودَي \`دائن\` و \`مدين\`:
     * \`سند قبض / قبض / إيداع / تحويل وارد / وارد / تغذية / +\` => \`voucherType = "receipt"\`, \`creditAmount = amount\`, \`debitAmount = 0\`, \`pdfColumn = "explicit_receipt"\`.
     * \`سند صرف / صرف / سحب / تحويل صادر / صادر / خصم / رسوم / عمولة / -\` => \`voucherType = "payment"\`, \`debitAmount = amount\`, \`creditAmount = 0\`, \`pdfColumn = "explicit_payment"\`.

4. **تجاهل صفوف المجاميع والأرصدة**:
   - تجاهل تماماً الترويسات، صف \`الرصيد الافتتاحي / الرصيد السابق / رصيد أول المدة\`، صف \`الرصيد الختامي / النهائي / المرحّل\`، وصفوف \`الإجمالي / المجموع / عدد الحركات\`.

=== قواعد الربط الذكي بالحسابات والعملات ===
5. **الربط الذكي بالحسابات الموجودة (أولوية قصوى)**:
   - ابحث لكل حركة داخل قائمة **الحسابات والعملاء والموردين المسجلين** المرفقة (مع مراعاة الهمزات أ/إ/آ/ا، التاء المربوطة/الهاء، الياء/الألف المقصورة، الأسماء الجزئية، وأرقام الهواتف).
   - إذا طابقت عميلاً أو مورداً موجوداً: ضع \`matchedPartyId\` بدقة كما في القائمة، واسمه المسجل في \`partyName\`، والنص الأصلي في \`extractedName\`، و \`accountCode\` = \`1201\` للعميل أو \`2101\` للمورد، و \`matchConfidence\`: \`"exact"\` أو \`"smart"\`.
   - إذا طابقت صندوقاً/محفظة أخرى أو مصروفاً في الدليل (مثل 1108 أبو عمر للصرافة، 1109 الكريمي، 1103 الذيب للصرافة، 1105 تاجر جوالي، 1104 جيب، 5211 مصروف البيت): اترك \`matchedPartyId: ""\` وضع رمز الحساب في \`accountCode\` واسمه في \`partyName\`.
   - إذا لم يوجد مطابق: \`matchedPartyId: ""\` و \`matchConfidence: "unmatched"\`.
6. **عزل العملات بدقة (\`YER\` / \`SAR\` / \`USD\`)**:
   - استخرج العملة الفعلية لكل حركة (الافتراضي: ${defaultCurrency}) وعملة الصندوق \`cashboxCurrency\` (وتكون \`YER\` إلزاماً إذا كان الصندوق \`main\`).
7. **الصندوق / المحفظة (\`cashbox\`)**:
   - استنتج الصندوق من ترويسة الكشف أو النص (\`main\`, \`kuraimi\`, \`jawali\`, \`jawali_customer\`, \`jeeb\`, \`flousak\`, \`onecash\`, \`abuomar\`, \`bank\` للذيب للصرافة)، وإلا استخدم الافتراضي: ${defaultCashbox}.
8. **التاريخ الدقيق أمام كل سند (\`date\`)**:
   - استخرج التاريخ المطبوع أمام **كل صف حركة على حده** بدقة وحوّله دائماً إلى الصيغة القياسية \`YYYY-MM-DD\` (مثلاً: \`04/12/2026\` أو \`2026/12/04\` أو \`٠٤-١٢-٢٠٢٦\` تصبح \`2026-12-04\`).
   - إذا كان التاريخ مكتوباً مع الوقت (مثل \`2026-12-04 14:25\`) استخرج جزء التاريخ فقط \`2026-12-04\`.
   - إذا كان الجدول يجمع عدة حركات تحت تاريخ يوم واحد في الأعلى، انقل ذلك التاريخ لكل حركة تابعة لذلك اليوم. اتركه فارغاً \`""\` فقط إذا لم يظهر أي تاريخ نهائياً في المستند.`;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          statementType: {
            type: Type.STRING,
            enum: ['bank_wallet_statement', 'cashbox_ledger', 'voucher_list', 'customer_statement'],
            description: 'نوع الكشف المكتشف.',
          },
          statementPerspectiveNote: {
            type: Type.STRING,
            description:
              'توضيح عربي مختصر للقاعدة المطبقة: خانة الدائن (له/إيداع) ← قبض، وخانة المدين (عليه/سحب) ← صرف.',
          },
          detectedSummary: {
            type: Type.STRING,
            description:
              'ملخص عربي ذكي يوضح مصدر الكشف وعدد حركات الدائن (قبض) وعدد حركات المدين (صرف).',
          },
          vouchers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                rowOrderIndex: {
                  type: Type.INTEGER,
                  description: 'رقم ترتيب الصف الفريد في الجدول (1، 2، 3...) لمنع أي تكرار.',
                },
                creditAmount: {
                  type: Type.NUMBER,
                  description: 'المبلغ الموجود في خانة الدائن / له / Credit (0 إذا كانت الخانة فارغة). يُعامل دائماً كسند قبض.',
                },
                debitAmount: {
                  type: Type.NUMBER,
                  description: 'المبلغ الموجود في خانة المدين / عليه / Debit (0 إذا كانت الخانة فارغة). يُعامل دائماً كسند صرف.',
                },
                voucherType: { type: Type.STRING, enum: ['receipt', 'payment'] },
                pdfColumn: {
                  type: Type.STRING,
                  enum: ['credit', 'debit', 'explicit_receipt', 'explicit_payment'],
                },
                classificationReason: { type: Type.STRING },
                date: {
                  type: Type.STRING,
                  description:
                    'تاريخ الحركة المذكور أمام هذا الصف بالصيغة YYYY-MM-DD (حوّل DD/MM/YYYY والأرقام العربية إلى YYYY-MM-DD).',
                },
                extractedName: { type: Type.STRING },
                matchedPartyId: { type: Type.STRING },
                partyName: { type: Type.STRING },
                accountCode: { type: Type.STRING },
                matchConfidence: {
                  type: Type.STRING,
                  enum: ['exact', 'smart', 'unmatched'],
                },
                matchReason: { type: Type.STRING },
                amount: { type: Type.NUMBER },
                currency: { type: Type.STRING, enum: ['YER', 'SAR', 'USD'] },
                cashboxCurrency: { type: Type.STRING, enum: ['YER', 'SAR', 'USD'] },
                cashbox: {
                  type: Type.STRING,
                  enum: [
                    'main',
                    'jeeb',
                    'jawali',
                    'jawali_customer',
                    'onecash',
                    'flousak',
                    'abuomar',
                    'kuraimi',
                    'bank',
                  ],
                },
                description: { type: Type.STRING },
              },
              required: [
                'rowOrderIndex',
                'creditAmount',
                'debitAmount',
                'voucherType',
                'pdfColumn',
                'partyName',
                'amount',
                'currency',
                'description',
              ],
            },
          },
        },
        required: ['statementType', 'statementPerspectiveNote', 'detectedSummary', 'vouchers'],
      };

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (fileBase64) {
        parts.push({
          inlineData: {
            mimeType,
            data: fileBase64,
          },
        });
      }

      const existingPartiesText = normalizedParties
        .slice(0, 140)
        .map((p) => {
          const partsArr = [
            p.id ? `id=${p.id}` : '',
            p.name,
            p.partyType ? `(${p.partyType})` : '',
            p.phone ? `[${p.phone}]` : '',
          ].filter(Boolean);
          return partsArr.join(' ');
        })
        .join('\n');

      const existingAccountsText = normalizedAccounts
        .slice(0, 90)
        .map((a) => `${a.code}:${a.name}${a.type ? ` (${a.type})` : ''}`)
        .join(' | ');

      // IMPORTANT: Never mention user's active tab (receipt/payment) in the prompt so the AI has ZERO anchoring bias!
      const promptLines = [
        `اسم الملف: ${fileName}`,
        `قاعدة الأعمدة الإلزامية: استخرج كل صف حركة مرة واحدة فقط: خانة الدائن (creditAmount > 0) = سند قبض (receipt)، وخانة المدين (debitAmount > 0) = سند صرف (payment). لا تكرر أي سطر في الطرفين أبداً.`,
        `العملة الافتراضية: ${defaultCurrency} · الصندوق الافتراضي: ${defaultCashbox}`,
        existingPartiesText
          ? `قائمة العملاء والموردين المسجلين في النظام للربط الذكي:\n${existingPartiesText}`
          : '',
        existingAccountsText ? `دليل الحسابات والصناديق المتاح للربط:\n${existingAccountsText}` : '',
        extractedText
          ? `${
              fileBase64
                ? 'مرجع نصي مساعد بترتيب الصفوف والأعمدة (اعتمد على الجدول البصري في PDF أولاً لتحديد هل الرقم في عمود الدائن أم عمود المدين):\n'
                : 'النص المستخرج من الملف بترتيب الصفوف والأعمدة:\n'
            }${extractedText.slice(0, 38000)}`
          : 'اقرأ الجدول البصري في الملف المرفق مباشرة واستخرج لكل صف قيمتي creditAmount (خانة الدائن) و debitAmount (خانة المدين) بدقة 100% دون تكرار.',
      ].filter(Boolean);

      parts.push({ text: promptLines.join('\n\n') });

      const modelCandidates: { model: string; thinkingLevel?: ThinkingLevel }[] = [
        { model: 'gemini-3.5-flash-lite' },
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
      ];

      let parsed: {
        statementType?: string;
        statementPerspectiveNote?: string;
        detectedSummary?: string;
        vouchers?: Array<Record<string, unknown>>;
      } = {};
      let usedModel = 'gemini-4-hydrogen';

      try {
        let aiResult: {
          response: Awaited<ReturnType<typeof ai.models.generateContent>>;
          usedModel: string;
        };
        try {
          aiResult = await generateContentWithRetry(
            ai,
            modelCandidates,
            (candidate) => ({
              model: candidate.model,
              contents: [{ role: 'user', parts }],
              config: {
                systemInstruction,
                responseMimeType: 'application/json',
                responseSchema,
                maxOutputTokens: 16384,
                ...(candidate.thinkingLevel
                  ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
                  : {}),
              },
            }),
            'SmartPdfVouchers',
            { maxRounds: 1, attemptTimeoutMs: 36000 }
          );
        } catch (primaryErr) {
          // If multimodal PDF binary call timed out / failed and we have extractedText, immediately try fast text-only call
          if (fileBase64 && extractedText.length > 40) {
            const textOnlyPrompt = promptLines.join('\n\n');
            aiResult = await generateContentWithRetry(
              ai,
              [{ model: 'gemini-3.5-flash-lite' }],
              (candidate) => ({
                model: candidate.model,
                contents: [{ role: 'user', parts: [{ text: textOnlyPrompt }] }],
                config: {
                  systemInstruction,
                  responseMimeType: 'application/json',
                  responseSchema,
                  maxOutputTokens: 16384,
                },
              }),
              'SmartPdfVouchersTextOnly',
              { maxRounds: 1, attemptTimeoutMs: 22000 }
            );
          } else {
            throw primaryErr;
          }
        }

        usedModel = aiResult.usedModel;
        const rawJson = (aiResult.response.text || '').trim();
        parsed = parseAiJsonSafe<typeof parsed>(rawJson, 'vouchers');
      } catch (aiErr) {
        if (extractedText) {
          console.warn(
            '[SmartPdfVouchers] AI unavailable, using deterministic statement parser fallback:',
            aiErr instanceof Error ? aiErr.message.slice(0, 180) : String(aiErr)
          );
          const deterministicResult = parsePdfVouchersDeterministically({
            extractedText,
            fileName,
            defaultCurrency,
            defaultCashbox,
            existingParties: normalizedParties,
            existingAccounts: normalizedAccounts,
          });
          parsed = {
            statementType: deterministicResult.statementType,
            statementPerspectiveNote: deterministicResult.statementPerspectiveNote,
            detectedSummary: deterministicResult.detectedSummary,
            vouchers: deterministicResult.vouchers as unknown as Array<Record<string, unknown>>,
          };
          usedModel = deterministicResult.model;
        } else {
          throw aiErr;
        }
      }

      const SUMMARY_ROW_RE =
        /^(الرصيد\s*(الافتتاحي|السابق|الختامي|النهائي|المرحل|المرحّل|أول|اول)|رصيد\s*(سابق|افتتاحي|ختامي|نهائي|مرحل)|الاجمالي|الإجمالي|المجموع|مجموع|إجمالي|اجمالي|عدد\s*الحركات|opening\s*balance|closing\s*balance|total)/i;

      const normForDedup = (s: string) =>
        (s || '')
          .trim()
          .toLowerCase()
          .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .replace(/ة/g, 'ه')
          .replace(/ى/g, 'ي')
          .replace(/\s+/g, ' ');

      const seenRowIndices = new Set<number>();

      const rawSanitized = (Array.isArray(parsed.vouchers) ? parsed.vouchers : [])
        .map((v) => {
          const rowOrderIndex = Math.round(Number(v?.rowOrderIndex) || 0);
          if (rowOrderIndex > 0) {
            // Never allow the exact same PDF table row index to be emitted twice (once in receipt & once in payment)
            if (seenRowIndices.has(rowOrderIndex)) return null;
            seenRowIndices.add(rowOrderIndex);
          }

          const creditAmount = Math.max(0, Number(Number(v?.creditAmount || 0).toFixed(2)));
          const debitAmount = Math.max(0, Number(Number(v?.debitAmount || 0).toFixed(2)));
          const rawAmount = Math.max(0, Number(Number(v?.amount || 0).toFixed(2)));

          const rawPdfCol = String(v?.pdfColumn || '').trim();
          const extractedName = String(v?.extractedName || v?.partyName || '')
            .replace(/\s+/g, ' ')
            .trim();
          const description = String(v?.description || '').replace(/\s+/g, ' ').trim();

          // Skip totals / opening / closing balance summary rows
          if (
            SUMMARY_ROW_RE.test(extractedName) ||
            (SUMMARY_ROW_RE.test(description) && !extractedName)
          ) {
            return null;
          }

          // STRICT DETERMINISTIC RULE:
          // خانة الدائن (creditAmount > 0) => قبض (receipt) ONLY
          // خانة المدين (debitAmount > 0) => صرف (payment) ONLY
          let vType: 'receipt' | 'payment';
          let pdfColumn: 'credit' | 'debit' | 'explicit_receipt' | 'explicit_payment';
          let amount: number;
          let columnTag: string;

          if (creditAmount > 0 && debitAmount === 0) {
            vType = 'receipt';
            pdfColumn = 'credit';
            amount = creditAmount;
            columnTag = 'خانة الدائن ← قبض';
          } else if (debitAmount > 0 && creditAmount === 0) {
            vType = 'payment';
            pdfColumn = 'debit';
            amount = debitAmount;
            columnTag = 'خانة المدين ← صرف';
          } else if (creditAmount > 0 && debitAmount > 0) {
            // Summary/balanced row with equal debit and credit -> skip!
            if (Math.abs(creditAmount - debitAmount) < 0.01) {
              return null;
            }
            if (rawPdfCol === 'debit' || rawPdfCol === 'explicit_payment') {
              vType = 'payment';
              pdfColumn = 'debit';
              amount = debitAmount;
              columnTag = 'خانة المدين ← صرف';
            } else {
              vType = 'receipt';
              pdfColumn = 'credit';
              amount = creditAmount;
              columnTag = 'خانة الدائن ← قبض';
            }
          } else {
            amount = rawAmount;
            if (rawPdfCol === 'credit' || rawPdfCol === 'explicit_receipt') {
              vType = 'receipt';
              pdfColumn = rawPdfCol;
              columnTag = rawPdfCol === 'credit' ? 'خانة الدائن ← قبض' : 'نص صريح ← قبض';
            } else if (rawPdfCol === 'debit' || rawPdfCol === 'explicit_payment') {
              vType = 'payment';
              pdfColumn = rawPdfCol;
              columnTag = rawPdfCol === 'debit' ? 'خانة المدين ← صرف' : 'نص صريح ← صرف';
            } else {
              vType = v?.voucherType === 'payment' ? 'payment' : 'receipt';
              pdfColumn = vType === 'receipt' ? 'explicit_receipt' : 'explicit_payment';
              columnTag = vType === 'receipt' ? 'خانة الدائن ← قبض' : 'خانة المدين ← صرف';
            }
          }

          if (!Number.isFinite(amount) || amount <= 0) return null;

          const aiReason = String(v?.classificationReason || '')
            .replace(/\s+/g, ' ')
            .trim();
          const classificationReason = aiReason
            ? aiReason.includes('الدائن') || aiReason.includes('المدين')
              ? aiReason
              : `${columnTag} · ${aiReason}`
            : columnTag;

          const curRaw = String(v?.currency || '').toUpperCase();
          const currency: 'YER' | 'SAR' | 'USD' =
            curRaw === 'SAR' || curRaw === 'USD' || curRaw === 'YER'
              ? curRaw
              : defaultCurrency;
          const cbRaw = String(v?.cashbox || '').trim();
          const cashbox = allowedCashboxes.includes(cbRaw) ? cbRaw : defaultCashbox;
          const cbCurRaw = String(v?.cashboxCurrency || '').toUpperCase();
          const cashboxCurrency: 'YER' | 'SAR' | 'USD' =
            cashbox === 'main'
              ? 'YER'
              : cbCurRaw === 'SAR' || cbCurRaw === 'USD' || cbCurRaw === 'YER'
              ? cbCurRaw
              : currency;
          const normalizeExtractedPdfDate = (input: unknown): string => {
            const raw = String(input || '')
              .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
              .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
              .trim();
            if (!raw) return '';
            const pad2 = (n: number) => String(n).padStart(2, '0');
            const isValidYmd = (y: number, m: number, d: number) => {
              if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
              const dt = new Date(Date.UTC(y, m - 1, d));
              return (
                dt.getUTCFullYear() === y &&
                dt.getUTCMonth() === m - 1 &&
                dt.getUTCDate() === d
              );
            };
            // YYYY-MM-DD or YYYY/MM/DD or YYYY.MM.DD (optionally followed by time)
            const ymd = raw.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
            if (ymd) {
              const y = Number(ymd[1]);
              const m = Number(ymd[2]);
              const d = Number(ymd[3]);
              if (isValidYmd(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
            }
            // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY
            const dmy4 = raw.match(/(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})/);
            if (dmy4) {
              const a = Number(dmy4[1]);
              const b = Number(dmy4[2]);
              const y = Number(dmy4[3]);
              // Prefer DD/MM/YYYY (standard Arabic/Yemen bank & wallet statements)
              if (isValidYmd(y, b, a)) return `${y}-${pad2(b)}-${pad2(a)}`;
              if (isValidYmd(y, a, b)) return `${y}-${pad2(a)}-${pad2(b)}`;
            }
            // DD/MM/YY
            const dmy2 = raw.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})(?!\d)/);
            if (dmy2) {
              const a = Number(dmy2[1]);
              const b = Number(dmy2[2]);
              const y = 2000 + Number(dmy2[3]);
              if (isValidYmd(y, b, a)) return `${y}-${pad2(b)}-${pad2(a)}`;
              if (isValidYmd(y, a, b)) return `${y}-${pad2(a)}-${pad2(b)}`;
            }
            return '';
          };
          const date = normalizeExtractedPdfDate(v?.date);
          const rawMatchedId = String(v?.matchedPartyId || '').trim();
          let matchedPartyId = validPartyIds.has(rawMatchedId) ? rawMatchedId : '';
          const matchedPartyObj = matchedPartyId ? partyById.get(matchedPartyId) : undefined;
          let partyName =
            matchedPartyObj?.name ||
            String(v?.partyName || '')
              .replace(/\s+/g, ' ')
              .trim() ||
            extractedName;
          const rawAccCode = String(v?.accountCode || '').trim().slice(0, 16);
          let accountCode = validAccountCodes.has(rawAccCode) ? rawAccCode : '';
          const rawConf = String(v?.matchConfidence || '').trim();
          let matchConfidence: 'exact' | 'smart' | 'unmatched' =
            rawConf === 'exact' || rawConf === 'smart'
              ? rawConf
              : matchedPartyId || accountCode
              ? 'smart'
              : 'unmatched';
          let matchReason = String(v?.matchReason || '').replace(/\s+/g, ' ').trim();

          if (!matchedPartyId && (!accountCode || accountCode === '1201' || accountCode === '2101' || accountCode === '5201')) {
            const detMatch = matchPartyOrAccountDeterministically(
              extractedName || partyName,
              description,
              vType,
              normalizedParties,
              normalizedAccounts
            );
            if (detMatch.matchConfidence !== 'unmatched') {
              matchedPartyId = detMatch.matchedPartyId;
              partyName = detMatch.partyName;
              accountCode = detMatch.accountCode;
              matchConfidence = detMatch.matchConfidence;
              matchReason = matchReason || detMatch.matchReason;
            }
          }

          return {
            rowOrderIndex,
            creditAmount: vType === 'receipt' ? amount : 0,
            debitAmount: vType === 'payment' ? amount : 0,
            voucherType: vType,
            pdfColumn,
            classificationReason,
            date,
            extractedName: extractedName || partyName,
            matchedPartyId,
            partyName: partyName || (vType === 'receipt' ? 'عميل' : 'مصروف عام'),
            accountCode,
            matchConfidence,
            matchReason,
            amount,
            currency,
            cashboxCurrency,
            cashbox,
            description:
              description ||
              `${vType === 'receipt' ? 'سند قبض من' : 'سند صرف لـ'} ${partyName || 'حساب'}`,
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      // Guard against AI mirror-duplication (same date + same name + same amount + same description cloned into both receipt & payment)
      const seenMirrorFingerprints = new Set<string>();
      let sanitizedVouchers = rawSanitized.filter((item) => {
        const fp = `${item.date}|${normForDedup(item.extractedName)}|${Math.round(
          item.amount * 100
        )}|${normForDedup(item.description)}`;
        const oppositeFp = `${item.voucherType === 'receipt' ? 'payment' : 'receipt'}::${fp}`;
        if (seenMirrorFingerprints.has(oppositeFp)) {
          return false;
        }
        seenMirrorFingerprints.add(`${item.voucherType}::${fp}`);
        return true;
      });

      if (sanitizedVouchers.length === 0 && extractedText) {
        const detFallback = parsePdfVouchersDeterministically({
          extractedText,
          fileName,
          defaultCurrency,
          defaultCashbox,
          existingParties: normalizedParties,
          existingAccounts: normalizedAccounts,
        });
        if (detFallback.vouchers.length > 0) {
          sanitizedVouchers = detFallback.vouchers;
          usedModel = detFallback.model;
        }
      }

      const receiptCount = sanitizedVouchers.filter((x) => x.voucherType === 'receipt').length;
      const paymentCount = sanitizedVouchers.filter((x) => x.voucherType === 'payment').length;

      const responsePayload = {
        statementType: String(parsed.statementType || 'bank_wallet_statement').trim(),
        statementPerspectiveNote:
          'القاعدة المعتمدة: خانة الدائن (له / إيداع) ← سند قبض لحاله · خانة المدين (عليه / سحب) ← سند صرف لحاله.',
        detectedSummary:
          String(parsed.detectedSummary || '').trim() ||
          `تم فصل ${sanitizedVouchers.length} حركة بدقة: ${receiptCount} في خانة الدائن (قبض) · ${paymentCount} في خانة المدين (صرف).`,
        receiptCount,
        paymentCount,
        vouchers: sanitizedVouchers,
        model: usedModel,
      };

      // Cache result for 15 minutes ONLY when at least 1 voucher was extracted (never poison cache with empty results)
      if (sanitizedVouchers.length > 0) {
        if (smartPdfVouchersCache.size >= 25) {
          const oldestKey = smartPdfVouchersCache.keys().next().value;
          if (oldestKey) smartPdfVouchersCache.delete(oldestKey);
        }
        smartPdfVouchersCache.set(pdfCacheKey, {
          expiresAt: nowMs + 15 * 60 * 1000,
          payload: responsePayload,
        });
      }

      res.json(responsePayload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[SmartPdfVouchers API Error]:', msg);
      let friendly = `تعذر تحليل ملف السندات: ${msg}`;
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
        friendly = 'تعذر التحقق من صلاحية مفتاح الخدمة على الخادم — يرجى مراجعة الإعدادات.';
      } else if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        friendly = 'تم تجاوز حد الطلبات المؤقت — يرجى المحاولة بعد قليل.';
      } else if (/503|UNAVAILABLE|high demand|timeout|abort/i.test(msg)) {
        friendly = 'خوادم التحليل الذكي مشغولة حالياً — يرجى إعادة المحاولة بعد ثوانٍ.';
      }
      res.status(502).json({ error: friendly });
    }
  });

  app.post('/api/smart-accountant', async (req, res) => {
    try {
      const verified = await verifyFirebaseBearerToken(req.headers.authorization);
      if (!verified) {
        res.status(401).json({
          error: 'يرجى تسجيل الدخول بحساب Google أولاً لاستخدام المحاسب الذكي.',
        });
        return;
      }
      const apiKey = (process.env.GEMINI_API_KEY || '').trim();
      if (!apiKey) {
        res.status(500).json({
          error:
            'خدمة المحاسب الذكي غير مفعّلة على الخادم حالياً. يرجى التحقق من إعداد مفتاح الخدمة في الإعدادات.',
        });
        return;
      }

      const body = req.body as {
        messages?: { role: 'user' | 'model'; text: string }[];
        systemSnapshot?: Record<string, unknown>;
        operatorName?: string;
        isManager?: boolean;
        canViewCostAndProfit?: boolean;
        todayDate?: string;
        analysisMode?: 'fast' | 'deep';
        clientContext?: 'desktop' | 'mobile';
        audioBase64?: string;
        audioMimeType?: string;
        voiceHintText?: string;
        attachmentBase64?: string;
        attachmentMimeType?: string;
        attachmentName?: string;
      };

      const isMobileContext = body?.clientContext === 'mobile';
      const analysisMode: 'fast' | 'deep' = body?.analysisMode === 'deep' ? 'deep' : 'fast';
      const rawAudioBase64 =
        typeof body?.audioBase64 === 'string' ? body.audioBase64.trim() : '';
      const audioMimeType =
        typeof body?.audioMimeType === 'string' && body.audioMimeType.trim()
          ? body.audioMimeType.trim()
          : 'audio/webm';
      const voiceHintText =
        typeof body?.voiceHintText === 'string' ? body.voiceHintText.trim() : '';

      const rawAttachmentBase64 =
        typeof body?.attachmentBase64 === 'string' ? body.attachmentBase64.trim() : '';
      const attachmentMimeType =
        typeof body?.attachmentMimeType === 'string' && body.attachmentMimeType.trim()
          ? body.attachmentMimeType.trim()
          : 'image/jpeg';
      const attachmentName =
        typeof body?.attachmentName === 'string' ? body.attachmentName.trim() : '';

      const messages = Array.isArray(body?.messages) ? [...body.messages] : [];
      if (messages.length === 0 && !rawAudioBase64 && !voiceHintText && !rawAttachmentBase64) {
        res.status(400).json({
          error: 'يرجى كتابة أمر أو إرفاق صورة مستند أو التحدث بأمر صوتي للمحاسب الذكي.',
        });
        return;
      }

      if (rawAudioBase64.length > 12_000_000) {
        res.status(413).json({ error: 'التسجيل الصوتي طويل جداً. يرجى تسجيل أمر صوتي أقصر.' });
        return;
      }

      if (rawAttachmentBase64.length > 14_000_000) {
        res.status(413).json({
          error: 'حجم الملف المرفق كبير جداً. يرجى اختيار صورة أو ملف أصغر من 10 ميجابايت.',
        });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          timeout: analysisMode === 'deep' || rawAttachmentBase64 ? 55000 : 35000,
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const todayDate =
        typeof body.todayDate === 'string' && body.todayDate
          ? body.todayDate
          : new Date().toISOString().slice(0, 10);
      const operatorName =
        typeof body.operatorName === 'string' && body.operatorName.trim()
          ? body.operatorName.trim()
          : 'المدير';
      const systemSnapshot =
        body.systemSnapshot && typeof body.systemSnapshot === 'object'
          ? body.systemSnapshot
          : {};

      let transcribedText = '';

      // Step 1: Transcribe & normalize spoken Arabic dialect into a crisp ERP command
      if (rawAudioBase64) {
        const knownParties = Array.isArray((systemSnapshot as { parties?: unknown[] }).parties)
          ? ((systemSnapshot as { parties: Array<{ name?: string }> }).parties || [])
              .map((p) => p?.name)
              .filter(Boolean)
              .slice(0, 60)
              .join('، ')
          : '';
        const knownProducts = Array.isArray((systemSnapshot as { products?: unknown[] }).products)
          ? ((systemSnapshot as { products: Array<{ name?: string }> }).products || [])
              .map((p) => p?.name)
              .filter(Boolean)
              .slice(0, 60)
              .join('، ')
          : '';

        const voicePrompt = `أنت مترجم ومفرّغ أوامر صوتية محاسبية ذكي داخل نظام AMH للمحاسبة.
استمع إلى هذا التسجيل الصوتي باللغة العربية (بما في ذلك اللهجة اليمنية أو الخليجية أو العامية) وحوّله بذكاء إلى أمر محاسبي عربي فصيح ودقيق وواضح جاهز للتنفيذ الفوري.
- حوّل الأرقام المنطوقة إلى أرقام واضحة (مثال: خمسين ألف -> 50000، مية وعشرين دولار -> 120 دولار، الفين وخمسمية سعودي -> 2500 ريال سعودي).
- طابق أسماء العملاء أو الأصناف المنطوقة مع أقرب اسم موجود في النظام إن وجد:
  * العملاء والموردون الحاليون: ${knownParties || 'غير محدد'}
  * الأصناف الحالية: ${knownProducts || 'غير محدد'}
  * العملة الأساسية للنظام: ${String((systemSnapshot as { baseCurrency?: string }).baseCurrency || 'YER')}
${voiceHintText ? `- نص مساعد أولي من المتصفح: "${voiceHintText}"` : ''}
أعد فقط نص الأمر المحاسبي المترجم والواضح بدون أي مقدمات أو علامات اقتباس.`;

        const audioPart = {
          inlineData: {
            mimeType: audioMimeType,
            data: rawAudioBase64,
          },
        };

        const transcribeModels = ['gemini-3.5-transcribe', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen'];

        for (const tModel of transcribeModels) {
          try {
            const tRes = await ai.models.generateContent({
              model: tModel,
              contents: {
                parts: [audioPart, { text: voicePrompt }],
              },
            });
            const cleaned = (tRes.text || '').replace(/\s+/g, ' ').trim();
            if (cleaned) {
              transcribedText = cleaned;
              break;
            }
          } catch (tErr) {
            const errMsg = tErr instanceof Error ? tErr.message : String(tErr);
            console.warn(
              `[SmartAccountant Voice Transcribe] ${tModel} failed:`,
              errMsg.slice(0, 180)
            );
          }
        }

        if (!transcribedText && voiceHintText) {
          transcribedText = voiceHintText;
        }

        if (!transcribedText) {
          res.status(422).json({
            error:
              'لم يتمكن المحاسب الذكي من سماع الأمر الصوتي بوضوح. يرجى التحدث بالقرب من الميكروفون وإعادة المحاولة.',
          });
          return;
        }

        if (messages.length > 0 && messages[messages.length - 1].role === 'user') {
          messages[messages.length - 1] = {
            role: 'user',
            text: transcribedText,
          };
        } else {
          messages.push({
            role: 'user',
            text: transcribedText,
          });
        }
      }

      if (messages.length === 0 && rawAttachmentBase64) {
        messages.push({
          role: 'user',
          text: `اقرأ المستند المرفق (${attachmentName || 'صورة مستند'}) بدقة، واستخرج بياناته وجهّز العملية المحاسبية المناسبة في النظام.`,
        });
      }

      const recentMessages = messages.slice(-16);
      const contents = recentMessages.map((m, idx) => {
        const isLastUser = idx === recentMessages.length - 1 && m.role === 'user';
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> =
          [];

        if (isLastUser && rawAttachmentBase64) {
          parts.push({
            inlineData: {
              mimeType: attachmentMimeType,
              data: rawAttachmentBase64,
            },
          });
        }

        const baseText = String(m.text || '').slice(0, 4500);
        parts.push({
          text:
            isLastUser && rawAttachmentBase64 && attachmentName
              ? `${baseText}\n\n[مرفق مرسَل للتحليل: ${attachmentName}]`
              : baseText,
        });

        return {
          role: m.role === 'model' ? 'model' : 'user',
          parts,
        };
      });

      const systemInstruction = isMobileContext
        ? buildMobileSystemInstruction(systemSnapshot, operatorName, todayDate)
        : buildSystemInstruction(systemSnapshot, operatorName, todayDate, {
            isManager: body.isManager ?? true,
            canViewCostAndProfit: body.canViewCostAndProfit ?? true,
            analysisMode,
          });

      const activeTools = isMobileContext
        ? MOBILE_SMART_ACCOUNTANT_TOOLS
        : SMART_ACCOUNTANT_TOOLS;

      const targetThinkingLevel =
        analysisMode === 'deep'
          ? ThinkingLevel.MEDIUM
          : ThinkingLevel.LOW;

      const modelCandidates: { model: string; thinkingLevel?: ThinkingLevel }[] =
        analysisMode === 'deep'
          ? [
              { model: 'gemini-4-hydrogen', thinkingLevel: targetThinkingLevel },
              { model: 'gemini-3.5-flash-lite' },
            ]
          : [
              { model: 'gemini-3.5-flash-lite' },
              { model: 'gemini-4-hydrogen', thinkingLevel: targetThinkingLevel },
            ];

      const { response, usedModel } = await generateContentWithRetry(
        ai,
        modelCandidates,
        (candidate) => ({
          model: candidate.model,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: activeTools }],
            ...(candidate.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
              : {}),
          },
        }),
        isMobileContext ? 'MobileSmartAccountant' : 'SmartAccountant'
      );

      const rawCalls = response.functionCalls || [];
      const proposedActions = rawCalls.map((fc, idx) => ({
        id: `act_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        toolName: fc.name || '',
        args: (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>,
      }));

      let replyText = (response.text || '').trim();
      if (!replyText && proposedActions.length > 0) {
        if (isMobileContext) {
          replyText =
            proposedActions.length === 1
              ? 'جارٍ تنفيذ الطلب مباشرة.'
              : `تم تجهيز ${proposedActions.length} عمليات متتالية — جارٍ تنفيذ الأولى الآن.`;
        } else {
          replyText =
            proposedActions.length === 1
              ? 'تم تحليل طلبك وتجهيز العملية المطلوبة بدقة. يرجى مراجعة التفاصيل أدناه ثم الضغط على **«نعم — حفظ»** للاعتماد.'
              : `تم تحليل طلبك وتجهيز **(${proposedActions.length}) عمليات** جاهزة للاعتماد. يمكنك مراجعتها وحفظها دفعة واحدة أو بشكل منفرد.`;
        }
      } else if (!replyText) {
        replyText = 'تم استلام طلبك. هل يمكنك توضيح التفاصيل الإضافية المطلوبة؟';
      }

      res.json({
        reply: replyText,
        proposedActions,
        model: usedModel,
        ...(transcribedText ? { transcribedText } : {}),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error('[SmartAccountant API Error]:', msg);
      let friendly = `تعذر الاتصال بخدمة المحاسب الذكي: ${msg}`;
      if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(msg)) {
        friendly = 'تعذر التحقق من صلاحية مفتاح الخدمة على الخادم — يرجى مراجعة إعدادات الخادم.';
      } else if (/RESOURCE_EXHAUSTED|429/i.test(msg)) {
        friendly = 'تم تجاوز حد الطلبات المؤقت — يرجى الانتظار بضع ثوانٍ ثم إعادة المحاولة.';
      } else if (/503|UNAVAILABLE|high demand|timeout|abort/i.test(msg)) {
        friendly = 'خوادم التحليل الذكي تشهد ضغطاً مؤقتاً حالياً — يرجى إعادة المحاولة بعد ثوانٍ.';
      }
      res.status(502).json({ error: friendly });
    }
  });

  // =========================================================================
  // TOKEN-BASED ENDPOINT SECURITY (Firebase ID Token OR signed X-AMH-Key)
  // Blocks unauthorized curl/Postman GET/POST/DELETE calls on relay & backup routes.
  // =========================================================================
  const verifyRelayOrBackupAuth = async (
    req: express.Request
  ): Promise<{ uid: string; email?: string; method: 'firebase' | 'key' } | null> => {
    // 1. Standard Firebase Auth Bearer ID token verification (preferred for all client apps)
    const verified = await verifyFirebaseBearerToken(req.headers.authorization);
    if (verified?.uid) {
      return { uid: verified.uid, email: verified.email, method: 'firebase' };
    }
    // 2. Optional server-env signed secret key (X-AMH-Key) verified in constant time
    const configuredSecret = String(process.env.AMH_RELAY_SECRET_KEY || '').trim();
    const incomingKey =
      typeof req.headers['x-amh-key'] === 'string' ? req.headers['x-amh-key'].trim() : '';
    if (configuredSecret.length >= 16 && incomingKey.length > 0) {
      const a = Buffer.from(configuredSecret, 'utf8');
      const b = Buffer.from(incomingKey, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        const headerUid =
          typeof req.headers['x-amh-uid'] === 'string'
            ? req.headers['x-amh-uid'].trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 128)
            : '';
        const defaultUid = String(process.env.AMH_RELAY_DEFAULT_UID || '').trim();
        const uid = headerUid || defaultUid;
        if (uid) {
          return { uid, method: 'key' };
        }
      }
    }
    return null;
  };

  const handleRelayPush = async (req: express.Request, res: express.Response) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.',
      });
      return;
    }
    try {
      const body = (req.body || {}) as {
        deviceId?: string;
        platform?: string;
        deviceName?: string;
        deviceRole?: string;
        balanceChecksum?: string;
        ops?: SyncRelayIncomingOp[];
      };
      const userAgent =
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const result = pushSyncRelayOps(
        authCtx.uid,
        typeof body.deviceId === 'string' ? body.deviceId : '',
        typeof body.platform === 'string' ? body.platform : 'web',
        Array.isArray(body.ops) ? body.ops : [],
        typeof body.deviceName === 'string' ? body.deviceName : undefined,
        {
          userAgent,
          deviceRole: typeof body.deviceRole === 'string' ? body.deviceRole : undefined,
          balanceChecksum:
            typeof body.balanceChecksum === 'string' ? body.balanceChecksum : undefined,
        }
      );
      if (!result.ok) {
        res.status(result.statusCode || 403).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Sync relay push failed',
      });
    }
  };

  const handleRelayPull = async (req: express.Request, res: express.Response) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.',
      });
      return;
    }
    try {
      const sinceParam = req.query.sinceRev ?? req.query.sinceSeq ?? 0;
      const sinceSeq = Number(sinceParam || 0);
      const excludeDeviceId =
        typeof req.query.deviceId === 'string' ? req.query.deviceId : undefined;
      const platform =
        typeof req.query.platform === 'string' ? req.query.platform : undefined;
      const deviceName =
        typeof req.query.deviceName === 'string' ? req.query.deviceName : undefined;
      const deviceRole =
        typeof req.query.deviceRole === 'string' ? req.query.deviceRole : undefined;
      const userAgent =
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const ackSeqRaw = Number(req.query.ackSeq ?? req.query.ackRev);
      const ackSeq = Number.isFinite(ackSeqRaw) && ackSeqRaw >= 0 ? ackSeqRaw : undefined;
      const forceSnapshot =
        req.query.forceSnapshot === '1' || req.query.forceSnapshot === 'true';
      const allowDisasterRestore =
        req.query.allowDisasterRestore === '1' || req.query.allowDisasterRestore === 'true';
      const result = pullSyncRelaySince(authCtx.uid, sinceSeq, excludeDeviceId, {
        platform,
        deviceName,
        ackSeq,
        deviceRole,
        userAgent,
        forceSnapshot,
        allowDisasterRestore,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Sync relay pull failed',
      });
    }
  };

  // =========================================================================
  // INSTANT QUOTA-BYPASS REAL-TIME SYNC RELAY (Phone <-> PC <-> Web <-> EXE)
  // Gzipped Async Atomic Storage + Monotonic rev Delta Sync
  // =========================================================================
  app.post('/api/sync/push', handleRelayPush);
  app.post('/api/relay/push', handleRelayPush);

  // Guarded Mobile Voucher Entry/Edit endpoint (v2.46.0):
  // Validates Firebase ID token / X-AMH-Key, enforces `collection === 'vouchers'` only,
  // rejects deletes and non-voucher collections with HTTP 403, stamps `sourceDevice: 'mobile'`.
  app.post('/api/relay/mobile-voucher-upsert', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.',
      });
      return;
    }
    try {
      const body = (req.body || {}) as {
        deviceId?: string;
        platform?: string;
        deviceName?: string;
        collection?: string;
        op?: string;
        docId?: string;
        updatedAtMs?: number;
        voucher?: Record<string, unknown>;
        data?: Record<string, unknown>;
      };
      const userAgent =
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const voucherPayload =
        body.voucher && typeof body.voucher === 'object'
          ? body.voucher
          : body.data && typeof body.data === 'object'
          ? body.data
          : undefined;
      const result = upsertMobileVoucherRelayOp({
        uid: authCtx.uid,
        sourceDeviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
        sourcePlatform: typeof body.platform === 'string' ? body.platform : 'apk',
        sourceDeviceName: typeof body.deviceName === 'string' ? body.deviceName : undefined,
        userAgent,
        collection: typeof body.collection === 'string' ? body.collection : 'vouchers',
        op: typeof body.op === 'string' ? body.op : 'upsert',
        docId: typeof body.docId === 'string' ? body.docId : undefined,
        data: voucherPayload,
        updatedAtMs: typeof body.updatedAtMs === 'number' ? body.updatedAtMs : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode || 400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Mobile voucher upsert failed',
      });
    }
  });

  // Safe Auto-Send & Customer Reminder Preferences endpoint (Mobile -> PC):
  // Pushes ONLY `autoSchedule` and per-customer reminder preferences, never touches financial records.
  app.post('/api/relay/auto-send-settings', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.',
      });
      return;
    }
    try {
      const body = (req.body || {}) as {
        deviceId?: string;
        platform?: string;
        deviceName?: string;
        updatedAtMs?: number;
        autoSchedule?: Record<string, unknown>;
        partyUpdates?: Array<{
          id: string;
          debtReminderEnabled?: boolean;
          debtReminderIncludeAmount?: boolean;
          debtReminderFrequency?: string;
          debtReminderChannel?: string;
          debtNotifyStaff?: boolean;
          nextReminderDate?: string;
          lastReminderSentAt?: string;
          debtReminderNote?: string;
          smsReminderEnabled?: boolean;
          smsReminderFrequency?: string;
          smsReminderSimSlot?: string;
          nextSmsReminderDate?: string;
          lastSmsSentAt?: string;
          customReminders?: unknown[];
          updatedAtMs?: number;
        }>;
      };
      const userAgent =
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const result = upsertAutoSendSettingsRelayOp({
        uid: authCtx.uid,
        sourceDeviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
        sourcePlatform: typeof body.platform === 'string' ? body.platform : 'apk',
        sourceDeviceName: typeof body.deviceName === 'string' ? body.deviceName : undefined,
        userAgent,
        autoSchedule:
          body.autoSchedule && typeof body.autoSchedule === 'object' ? body.autoSchedule : undefined,
        partyUpdates: Array.isArray(body.partyUpdates) ? body.partyUpdates : undefined,
        updatedAtMs: typeof body.updatedAtMs === 'number' ? body.updatedAtMs : undefined,
      });
      if (!result.ok) {
        res.status(result.statusCode || 400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Auto-send settings sync failed',
      });
    }
  });

  // Zero-quota Purchase Orders sync between PC & Mobile via Relay (non-posting, does not touch Firestore rules/ledgers)
  app.get('/api/relay/purchase-orders', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.' });
      return;
    }
    try {
      res.json(getRelayPurchaseOrders(authCtx.uid));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'PO pull failed' });
    }
  });

  app.post('/api/relay/purchase-orders', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.' });
      return;
    }
    try {
      const body = (req.body || {}) as { orders?: unknown[]; deletedIds?: string[] };
      const orders = Array.isArray(body.orders) ? body.orders : [];
      const deletedIds = Array.isArray(body.deletedIds) ? body.deletedIds : [];
      res.json(mergeRelayPurchaseOrders(authCtx.uid, orders, deletedIds));
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'PO sync failed' });
    }
  });

  app.post('/api/relay/replace-snapshot', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.',
      });
      return;
    }
    try {
      const body = (req.body || {}) as {
        deviceId?: string;
        platform?: string;
        deviceName?: string;
        deviceRole?: string;
        balanceChecksum?: string;
        phase?: string;
        sessionId?: string;
        ops?: SyncRelayIncomingOp[];
      };
      const rawPhase = String(body.phase || 'single').trim().toLowerCase();
      const phase: 'single' | 'begin' | 'chunk' | 'commit' =
        rawPhase === 'begin' || rawPhase === 'chunk' || rawPhase === 'commit' ? rawPhase : 'single';
      const userAgent =
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      const result = replaceRelayWithAuthoritativeSnapshot({
        uid: authCtx.uid,
        sourceDeviceId: typeof body.deviceId === 'string' ? body.deviceId : '',
        sourcePlatform: typeof body.platform === 'string' ? body.platform : 'web',
        sourceDeviceName: typeof body.deviceName === 'string' ? body.deviceName : undefined,
        deviceRole: typeof body.deviceRole === 'string' ? body.deviceRole : undefined,
        userAgent,
        balanceChecksum: typeof body.balanceChecksum === 'string' ? body.balanceChecksum : undefined,
        phase,
        sessionId: typeof body.sessionId === 'string' ? body.sessionId : undefined,
        ops: Array.isArray(body.ops) ? body.ops : [],
      });
      if (!result.ok) {
        res.status(result.statusCode || 400).json(result);
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Relay snapshot replace failed',
      });
    }
  });

  app.get('/api/sync/pull', handleRelayPull);
  app.get('/api/relay/delta', handleRelayPull);

  app.get('/api/relay/status', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    try {
      res.json(getRelayStatusSummary(authCtx.uid));
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Relay status failed',
      });
    }
  });

  const syncSseTickets = new Map<string, { uid: string; expiresAt: number }>();

  app.post('/api/sync/events-ticket', async (req, res) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    const now = Date.now();
    for (const [k, v] of syncSseTickets.entries()) {
      if (v.expiresAt <= now) syncSseTickets.delete(k);
    }
    if (syncSseTickets.size > 500) {
      const firstKey = syncSseTickets.keys().next().value;
      if (firstKey) syncSseTickets.delete(firstKey);
    }
    const ticket = crypto.randomBytes(24).toString('base64url');
    syncSseTickets.set(ticket, { uid: authCtx.uid, expiresAt: now + 60_000 });
    res.json({ ok: true, ticket, expiresInSec: 60 });
  });

  app.get('/api/sync/events', async (req, res) => {
    let resolvedUid: string | null = null;
    const rawTicket = typeof req.query.ticket === 'string' ? req.query.ticket.trim() : '';
    if (rawTicket) {
      const entry = syncSseTickets.get(rawTicket);
      syncSseTickets.delete(rawTicket);
      if (entry && entry.expiresAt > Date.now()) {
        resolvedUid = entry.uid;
      }
    }
    if (!resolvedUid) {
      const authHeader =
        typeof req.headers.authorization === 'string' && req.headers.authorization
          ? req.headers.authorization
          : undefined;
      const verified = await verifyFirebaseBearerToken(authHeader);
      if (verified) resolvedUid = verified.uid;
    }
    if (!resolvedUid) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    const deviceId = typeof req.query.deviceId === 'string' ? req.query.deviceId : '';
    const platform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
    const deviceName = typeof req.query.deviceName === 'string' ? req.query.deviceName : undefined;
    const deviceRole = typeof req.query.deviceRole === 'string' ? req.query.deviceRole : undefined;
    const userAgent =
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
    subscribeSyncRelaySse(resolvedUid, deviceId, req, res, {
      platform,
      deviceName,
      deviceRole,
      userAgent,
    });
  });

  // Unified Phone <-> Computer Backup Vault (.json.gz, works even when Firestore quota is paused!)
  const handleSaveBackup = async (req: express.Request, res: express.Response) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({
        ok: false,
        error: 'Unauthorized: valid Firebase ID token or X-AMH-Key required.',
      });
      return;
    }
    try {
      const body = (req.body || {}) as {
        payload?: Record<string, unknown>;
        meta?: Record<string, unknown>;
      };
      const metaPlatform =
        typeof body.meta?.platform === 'string' ? body.meta.platform : '';
      const metaRole =
        typeof body.meta?.deviceRole === 'string' ? body.meta.deviceRole : '';
      const userAgent =
        typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
      if (
        resolvePeerRole(metaPlatform, {
          deviceRole: metaRole,
          userAgent,
          deviceName: typeof body.meta?.deviceName === 'string' ? body.meta.deviceName : undefined,
        }) === 'mobile_secondary'
      ) {
        res.status(403).json({
          ok: false,
          error: 'phone_read_only: الهاتف في وضع العرض فقط ولا يمكنه تعديل النسخ الاحتياطية على الخادم.',
        });
        return;
      }
      if (!body.payload || typeof body.payload !== 'object') {
        res.status(400).json({ ok: false, error: 'Missing backup payload.' });
        return;
      }
      const manifest = saveRelayUnifiedBackup(
        authCtx.uid,
        body.payload,
        (body.meta || {}) as Parameters<typeof saveRelayUnifiedBackup>[2]
      );
      res.json({ ok: true, manifest });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to save unified backup.',
      });
    }
  };

  const handleListBackups = async (req: express.Request, res: express.Response) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    try {
      const backups = listRelayUnifiedBackups(authCtx.uid);
      res.json({ ok: true, backups });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to list unified backups.',
      });
    }
  };

  const handleGetBackup = async (req: express.Request, res: express.Response) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    const found = getRelayUnifiedBackup(authCtx.uid, String(req.params.id || ''));
    if (!found) {
      res.status(404).json({ ok: false, error: 'Backup not found.' });
      return;
    }
    res.json({ ok: true, ...found });
  };

  const handleDeleteBackup = async (req: express.Request, res: express.Response) => {
    const authCtx = await verifyRelayOrBackupAuth(req);
    if (!authCtx) {
      res.status(401).json({ ok: false, error: 'Unauthorized' });
      return;
    }
    const platformParam = typeof req.query.platform === 'string' ? req.query.platform : '';
    const roleParam = typeof req.query.deviceRole === 'string' ? req.query.deviceRole : '';
    const userAgent =
      typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined;
    if (
      resolvePeerRole(platformParam, { deviceRole: roleParam, userAgent }) === 'mobile_secondary'
    ) {
      res.status(403).json({
        ok: false,
        error: 'phone_read_only: الهاتف في وضع العرض فقط ولا يمكنه حذف النسخ الاحتياطية.',
      });
      return;
    }
    const deleted = deleteRelayUnifiedBackup(authCtx.uid, String(req.params.id || ''));
    res.json({ ok: true, deleted });
  };

  app.post('/api/sync/backup', handleSaveBackup);
  app.post('/api/backup/upload', handleSaveBackup);

  app.get('/api/sync/backups', handleListBackups);
  app.get('/api/backup/list', handleListBackups);

  app.get('/api/sync/backups/:id', handleGetBackup);
  app.get('/api/backup/:id', handleGetBackup);

  app.delete('/api/sync/backups/:id', handleDeleteBackup);
  app.delete('/api/backup/:id', handleDeleteBackup);

  // Never allow unknown /api/* routes to fall through to Vite or SPA index.html
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'مسار الخدمة غير موجود على الخادم.' });
  });

  // Global Express JSON error handler (prevents HTML stack-trace leaks on bad JSON or >2MB payloads)
  app.use(
    (
      err: { status?: number; statusCode?: number; type?: string; message?: string } | null,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (!err || res.headersSent) {
        next(err);
        return;
      }
      const status =
        err.type === 'entity.too.large'
          ? 413
          : err.type === 'entity.parse.failed'
          ? 400
          : typeof err.status === 'number'
          ? err.status
          : typeof err.statusCode === 'number'
          ? err.statusCode
          : 500;
      const message =
        status === 413
          ? 'حجم الطلب أكبر من الحد المسموح به على الخادم.'
          : status === 400
          ? 'صيغة JSON في الطلب غير صالحة.'
          : 'حدث خطأ داخلي في الخادم.';
      if (status >= 500) {
        console.error('[AMH Express Error]:', req.method, req.path, err.message || err);
      }
      res.status(status).json({ ok: false, error: message });
    }
  );

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/desktop-auth', async (req, res, next) => {
      try {
        const indexPath = path.resolve(__dirname, 'index.html');
        const template = fs
          .readFileSync(indexPath, 'utf8')
          .replace(
            /<title>[\s\S]*?<\/title>/i,
            '<title>تأكيد تسجيل الدخول السحابي لبرنامج المحاسبة</title>'
          );
        const transformed = await vite.transformIndexHtml(req.originalUrl, template);
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.status(200).type('html').send(transformed);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.get('/desktop-auth', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexHtml)) {
        res.status(404).send('Build artifacts not found. Run npm run build first.');
        return;
      }
      const bridgeHtml = fs
        .readFileSync(indexHtml, 'utf8')
        .replace(
          /<title>[\s\S]*?<\/title>/i,
          '<title>تأكيد تسجيل الدخول السحابي لبرنامج المحاسبة</title>'
        );
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.status(200).type('html').send(bridgeHtml);
    });
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build artifacts not found. Run npm run build first.');
      }
    });
  }

  const normalizeArabicLookup = (raw: string): string =>
    String(raw || '')
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[؟?!.,،:;()[\]{}"'«»/\\\-_+*]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  type PartyDirItem = {
    name?: string;
    phone?: string;
    partyType?: string;
    balancesText?: string;
    direction?: string;
    lastInvoiceDate?: string | null;
    daysSinceLastInvoice?: number | null;
    lastPaymentDate?: string | null;
    daysSinceLastPayment?: number | null;
  };

  type ProductDirItem = {
    name?: string;
    sku?: string;
    barcode?: string;
    brand?: string;
    unit?: string;
    costPrice?: number;
    retailPrice?: number;
    semiWholesalePrice?: number;
    wholesalePrice?: number;
    stockQty?: number;
    lastPurchasePrice?: number | null;
    lastPurchaseCurrency?: string | null;
    lastPurchaseDate?: string | null;
    supplierName?: string;
  };

  const computeEditDistance = (a: string, b: string): number => {
    if (a === b) return 0;
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > 2) return 99;
    const dp: number[] = Array.from({ length: lb + 1 }, (_, j) => j);
    for (let i = 1; i <= la; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= lb; j++) {
        const temp = dp[j];
        dp[j] =
          a[i - 1] === b[j - 1]
            ? prev
            : 1 + Math.min(prev, dp[j], dp[j - 1]);
        prev = temp;
      }
    }
    return dp[lb];
  };

  const scoreArabicMatch = (needleNorm: string, haystackRaw: string): number => {
    const hay = normalizeArabicLookup(haystackRaw);
    if (!needleNorm || !hay) return 0;
    if (hay === needleNorm) return 100;
    if (hay.includes(needleNorm)) return 85;
    if (needleNorm.length >= 3 && needleNorm.includes(hay) && hay.length >= 3) return 75;
    const needleTokens = needleNorm.split(' ').filter((t) => t.length >= 2);
    if (needleTokens.length === 0) return 0;
    const hayTokens = hay.split(' ').filter((t) => t.length >= 2);
    let matchedWeight = 0;
    let exactTokenMatches = 0;
    for (const tok of needleTokens) {
      if (hay.includes(tok)) {
        matchedWeight += 1;
        exactTokenMatches += 1;
      } else if (tok.length >= 4 && hayTokens.length > 0) {
        let bestDist = 99;
        for (const hTok of hayTokens) {
          if (hTok.length >= 3) {
            const d = computeEditDistance(tok, hTok);
            if (d < bestDist) bestDist = d;
          }
        }
        if (bestDist === 1) {
          matchedWeight += 0.85;
        } else if (bestDist === 2 && tok.length >= 6) {
          matchedWeight += 0.65;
        }
      }
    }
    if (matchedWeight === 0) return 0;
    if (exactTokenMatches === needleTokens.length) return 80;
    const ratio = matchedWeight / needleTokens.length;
    if (ratio >= 0.85) return Math.round(ratio * 78);
    return ratio >= 0.5 ? Math.round(ratio * 70) : 0;
  };

  const extractPartyQueryTarget = (question: string): string | null => {
    const norm = normalizeArabicLookup(question).replace(/^(?:@?(?:يا\s*)?المحاسب|@?(?:يا\s*)?محاسب)\s+/, '');
    const triggers = [
      /(?:كم باقي عند|كم باقي علي|كم باقي ل|كم عند|كم علي|كم عليه|كم له|باقي عند|باقي علي|رصيد|حساب|مديونيه|ديون|كشف حساب|حساب العميل|رصيد العميل)\s+(.+)$/,
      /^(.+?)\s+(?:كم باقي عنده|كم باقي عليه|كم عليه|كم عنده|كم حسابه|كم رصيده|كم له)$/,
    ];
    for (const rx of triggers) {
      const m = norm.match(rx);
      if (m && m[1]) {
        const cleaned = m[1]
          .replace(/^(?:العميل|الاخ|المورد|محل|شركه|استاذ|الشيخ|ابو\s+)?/, (full) =>
            full.startsWith('ابو') ? full : ''
          )
          .replace(/(?:لو سمحت|من فضلك|الان|حاليا|اليوم|بالله|كم)$/g, '')
          .trim();
        if (cleaned.length >= 2 && !/^(اليوم|العملاء|الكل|الجميع|الناس|الصندوق|الصناديق)$/.test(cleaned)) {
          return cleaned;
        }
      }
    }
    return null;
  };

  const extractProductPriceQueryTarget = (question: string): string | null => {
    const norm = normalizeArabicLookup(question).replace(/^(?:@?(?:يا\s*)?المحاسب|@?(?:يا\s*)?محاسب)\s+/, '');
    const triggers = [
      /(?:كم سعر شراء|سعر شراء|بكم شراء|بكم شرينا|بكم شريت|بكم اشتريت|بكم اشترينا|كم تكلفه|تكلفه شراء|سعر التكلفه|سعر تكلفه|تكلفه|كم سعر|سعر الصنف|سعر سلعه|سعر منتج|بكم سعر|سعر الجمله|سعر بيع|سعر)\s+(.+)$/,
      /^(.+?)\s+(?:كم سعر شرائها|كم سعر شرائه|كم سعر شراءه|كم سعره|كم سعرها|بكم سعره|بكم سعرها|كم تكلفته|كم تكلفتها|بكم شريناه|بكم شريناها)$/,
    ];
    for (const rx of triggers) {
      const m = norm.match(rx);
      if (m && m[1]) {
        const cleaned = m[1]
          .replace(/^(?:صنف|سلعه|منتج|جهاز|قطعه|الصنف|السلعه|المنتج)\s+/, '')
          .replace(/(?:لو سمحت|من فضلك|الان|حاليا|اليوم|شراء|للبيع|جمله|قطاعي)$/g, '')
          .trim();
        if (cleaned.length >= 2 && !/^(الدولار|السعودي|الصرف|العمله|اليوم)$/.test(cleaned)) {
          return cleaned;
        }
      }
    }
    return null;
  };

  const findMatchingPartiesInSnapshot = (
    targetNorm: string,
    snap: Record<string, unknown>
  ): PartyDirItem[] => {
    const dir: PartyDirItem[] = Array.isArray(snap.partiesDirectory)
      ? (snap.partiesDirectory as PartyDirItem[])
      : Array.isArray(snap.allTopDebtors)
      ? (snap.allTopDebtors as PartyDirItem[])
      : [];
    return dir
      .map((p) => ({
        item: p,
        score: Math.max(
          scoreArabicMatch(targetNorm, p.name || ''),
          p.phone && targetNorm.replace(/\D/g, '').length >= 6 && p.phone.replace(/\D/g, '').includes(targetNorm.replace(/\D/g, ''))
            ? 95
            : 0
        ),
      }))
      .filter((x) => x.score >= 45)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.item);
  };

  const findMatchingProductsInSnapshot = (
    targetNorm: string,
    snap: Record<string, unknown>
  ): ProductDirItem[] => {
    const dir: ProductDirItem[] = Array.isArray(snap.productsDirectory)
      ? (snap.productsDirectory as ProductDirItem[])
      : [];
    return dir
      .map((p) => {
        const composite = `${p.name || ''} ${p.brand || ''} ${p.sku || ''} ${p.barcode || ''}`;
        const score = Math.max(
          scoreArabicMatch(targetNorm, p.name || ''),
          scoreArabicMatch(targetNorm, composite),
          p.sku && normalizeArabicLookup(p.sku) === targetNorm ? 100 : 0,
          p.barcode && normalizeArabicLookup(p.barcode) === targetNorm ? 100 : 0
        );
        return { item: p, score };
      })
      .filter((x) => x.score >= 40)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map((x) => x.item);
  };

  const formatDirectPartyLookupReply = (
    targetLabel: string,
    matches: PartyDirItem[],
    companyName: string
  ): string => {
    const out: string[] = [`🤖 *المحاسب الذكي — ${companyName}*`];
    if (matches.length === 0) {
      out.push(`لم أجد عميلاً أو مورداً مطابقاً للاسم: *${targetLabel}*.`);
      out.push(`تأكد من كتابة جزء واضح من الاسم كما هو مسجّل في الدليل.`);
      return out.join('\n');
    }
    out.push(
      matches.length === 1
        ? `📋 *رصيد الحساب المطلوب:*`
        : `📋 *نتائج البحث عن الحساب (${matches.length}):*`
    );
    matches.forEach((p, idx) => {
      const prefix = matches.length > 1 ? `${idx + 1}. ` : '';
      const roleTag =
        p.partyType === 'supplier' ? ' (مورد)' : p.partyType === 'both' ? ' (عميل ومورد)' : '';
      out.push(`${prefix}*${p.name}*${roleTag}`);
      out.push(`   💰 المتبقي: *${p.balancesText || '0'}*`);
      if (p.phone) out.push(`   📱 الهاتف: ${p.phone}`);
      if (p.lastInvoiceDate) {
        out.push(
          `   🧾 آخر فاتورة: ${p.lastInvoiceDate}${
            typeof p.daysSinceLastInvoice === 'number'
              ? ` (قبل ${p.daysSinceLastInvoice} يوم)`
              : ''
          }`
        );
      }
      if (typeof p.daysSinceLastPayment === 'number' && p.daysSinceLastPayment > 0) {
        out.push(
          `   ⏳ تأخر السداد: ${p.daysSinceLastPayment} يوم${
            p.lastPaymentDate ? ` (آخر سداد ${p.lastPaymentDate})` : ' (بدون دفعات مسجلة)'
          }`
        );
      }
    });
    return out.join('\n').slice(0, 3900);
  };

  const formatDirectProductPriceReply = (
    targetLabel: string,
    matches: ProductDirItem[],
    companyName: string,
    baseCurrency: string
  ): string => {
    const fmt = (n?: number | null, cur?: string | null) =>
      `${Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${cur || baseCurrency}`;
    const out: string[] = [`🤖 *المحاسب الذكي — ${companyName}*`];
    if (matches.length === 0) {
      out.push(`لم أجد صنفاً مطابقاً في المخزون للاسم: *${targetLabel}*.`);
      out.push(`جرّب كتابة كلمة أو كلمتين من اسم السلعة أو كود الصنف (SKU).`);
      return out.join('\n');
    }
    out.push(
      matches.length === 1
        ? `🏷️ *تفاصيل سعر الشراء والمخزون للصنف:*`
        : `🏷️ *الأصناف المطابقة (${matches.length}):*`
    );
    matches.forEach((p, idx) => {
      const prefix = matches.length > 1 ? `${idx + 1}. ` : '';
      out.push(`${prefix}*${p.name}*${p.sku ? ` (${p.sku})` : ''}`);
      out.push(`   💵 *سعر الشراء (متوسط التكلفة):* ${fmt(p.costPrice, baseCurrency)}`);
      if (p.lastPurchasePrice && p.lastPurchasePrice > 0) {
        out.push(
          `   🧾 *آخر سعر شراء (فاتورة):* ${fmt(p.lastPurchasePrice, p.lastPurchaseCurrency)}${
            p.lastPurchaseDate ? ` بتاريخ ${p.lastPurchaseDate}` : ''
          }`
        );
      }
      if (p.retailPrice && p.retailPrice > 0) {
        out.push(`   🛒 سعر البيع القطاعي: ${fmt(p.retailPrice, baseCurrency)}`);
      }
      if (p.wholesalePrice && p.wholesalePrice > 0) {
        out.push(`   📦 سعر الجملة: ${fmt(p.wholesalePrice, baseCurrency)}`);
      }
      out.push(`   📊 الكمية بالمخزون: *${p.stockQty ?? 0}* ${p.unit || 'حبة'}`);
    });
    return out.join('\n').slice(0, 3900);
  };

  let cachedGroupAiKey = '';
  let cachedGroupAiClient: GoogleGenAI | null = null;
  const getGroupAiClient = (apiKey: string): GoogleGenAI => {
    if (cachedGroupAiClient && cachedGroupAiKey === apiKey) {
      return cachedGroupAiClient;
    }
    cachedGroupAiKey = apiKey;
    cachedGroupAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        timeout: 12000,
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    return cachedGroupAiClient;
  };

  const formatCashboxesQuickReply = (
    snap: Record<string, unknown>,
    companyName: string
  ): string => {
    const cash = snap.cashboxesSummary as
      | {
          totalText?: string;
          breakdown?: Array<{ label?: string; balancesText?: string }>;
        }
      | undefined;
    const out: string[] = [
      `🤖 *المحاسب الذكي — ${companyName}*`,
      `💰 *السيولة الإجمالية (بدون خلط العملات):* *${cash?.totalText || '0'}*`,
    ];
    const breakdown = Array.isArray(cash?.breakdown) ? cash.breakdown : [];
    if (breakdown.length > 0) {
      out.push('');
      out.push('🏦 *تفصيل الصناديق والمحافظ:*');
      breakdown.slice(0, 12).forEach((b) => {
        if (b?.label) {
          out.push(`• *${b.label}:* ${b.balancesText || '0'}`);
        }
      });
    }
    return out.join('\n').slice(0, 3900);
  };

  const formatTodaySummaryQuickReply = (
    snap: Record<string, unknown>,
    companyName: string
  ): string => {
    const t = snap.todaySummary as
      | {
          salesCount?: number;
          salesText?: string;
          receiptsCount?: number;
          receiptsText?: string;
          paymentsCount?: number;
          paymentsText?: string;
          readyRepairsCount?: number;
          overdueInstallmentsCount?: number;
        }
      | undefined;
    const cash = (snap.cashboxesSummary as { totalText?: string } | undefined)?.totalText || '0';
    const totals = snap.totals as { totalDebtText?: string; totalDebtorsCount?: number } | undefined;
    const out: string[] = [
      `🤖 *المحاسب الذكي — ملخص اليوم (${String(snap.todayDate || '')})*`,
      `🏢 ${companyName}`,
      '',
      `🧾 *المبيعات اليوم (${t?.salesCount ?? 0} فاتورة):* ${t?.salesText || '0'}`,
      `📥 *التحصيل والقبض اليوم (${t?.receiptsCount ?? 0} سند):* ${t?.receiptsText || '0'}`,
      `📤 *الصرف والمصروفات اليوم (${t?.paymentsCount ?? 0} سند):* ${t?.paymentsText || '0'}`,
      `💰 *إجمالي السيولة:* ${cash}`,
      `📋 *إجمالي الديون على العملاء (${totals?.totalDebtorsCount ?? 0}):* ${totals?.totalDebtText || '0'}`,
    ];
    if ((t?.readyRepairsCount ?? 0) > 0 || (t?.overdueInstallmentsCount ?? 0) > 0) {
      out.push(
        `🔧 صيانة جاهزة: ${t?.readyRepairsCount ?? 0} | أقساط مستحقة: ${t?.overdueInstallmentsCount ?? 0}`
      );
    }
    return out.join('\n').slice(0, 3900);
  };

  const buildDeterministicGroupFallback = (
    question: string,
    snap: Record<string, unknown> | null
  ): string => {
    if (!snap) {
      return `🤖 *المحاسب الذكي*\nأهلاً بك! لم تصل بعد نسخة محدثة من بيانات النظام — افتح تطبيق AMH لحظة واحدة لتحديث البيانات تلقائياً وسأجيبك فوراً بكل التفاصيل.`;
    }
    const q = normalizeArabicLookup(question);
    const companyName = String(snap.companyName || 'AMH للمحاسبة');
    const baseCurrency = String(snap.baseCurrency || 'YER');

    // Direct lookup 1: Product purchase price / cost query
    const productTarget = extractProductPriceQueryTarget(question);
    if (productTarget) {
      const prodMatches = findMatchingProductsInSnapshot(productTarget, snap);
      if (prodMatches.length > 0) {
        return formatDirectProductPriceReply(productTarget, prodMatches, companyName, baseCurrency);
      }
    }

    // Direct lookup 2: Customer/supplier remaining balance query
    const partyTarget = extractPartyQueryTarget(question);
    if (partyTarget) {
      const partyMatches = findMatchingPartiesInSnapshot(partyTarget, snap);
      if (partyMatches.length > 0) {
        return formatDirectPartyLookupReply(partyTarget, partyMatches, companyName);
      }
    }

    const collectToday = Array.isArray(snap.collectToday)
      ? (snap.collectToday as Array<{ name?: string; balancesText?: string; phone?: string; reason?: string }>)
      : [];
    const latePayers = Array.isArray(snap.chronicLatePayers)
      ? (snap.chronicLatePayers as Array<{ name?: string; balancesText?: string; daysSinceLastPayment?: number | null }>)
      : [];
    const unpaidInvs = Array.isArray(snap.unpaidRecentCreditInvoices)
      ? (snap.unpaidRecentCreditInvoices as Array<{
          invoiceNo?: string;
          date?: string;
          partyName?: string;
          remainingAmount?: number;
          currency?: string;
        }>)
      : [];
    const lowStock = Array.isArray(snap.lowStockProducts)
      ? (snap.lowStockProducts as Array<{ name?: string; stockQty?: number; minStock?: number; suggestedReorderQty?: number }>)
      : [];
    const stagnant = Array.isArray(snap.stagnantProducts)
      ? (snap.stagnantProducts as Array<{ name?: string; stockQty?: number; tiedCapital?: number; daysSinceLastSale?: number | null }>)
      : [];
    const recs = Array.isArray(snap.recommendations) ? (snap.recommendations as string[]) : [];
    const cash = (snap.cashboxesSummary as { totalText?: string } | undefined)?.totalText || '0';
    const totals = snap.totals as { totalDebtText?: string; totalDebtorsCount?: number } | undefined;

    if (/^(?:السلام عليكم|وعليكم السلام|مرحبا|هلا|اهلا|صباح الخير|مساء الخير|الو|تست|تجربه|تجربة|كيف الحال)/.test(q)) {
      const t = snap.todaySummary as { salesCount?: number; receiptsCount?: number } | undefined;
      return [
        `🤖 *أهلاً بك في المحاسب الذكي — ${companyName}*`,
        `أنا جاهز الآن في المجموعة للرد الفوري على أي استفسار:`,
        `💰 السيولة الحالية: *${cash}*`,
        `📋 العملاء المدينون (${totals?.totalDebtorsCount ?? 0}): *${totals?.totalDebtText || '0'}*`,
        `🧾 حركات اليوم: *${t?.salesCount ?? 0}* مبيعات · *${t?.receiptsCount ?? 0}* تحصيل`,
        '',
        `اكتب أي سؤال مباشرة مثل: *كم السيولة؟* · *ملخص اليوم* · *كم باقي عند [العميل]* · *كم سعر [الصنف]* · *النواقص*`,
      ].join('\n');
    }

    if (/سيوله|صندوق|صناديق|محفظ|خزينه|خزنه|كاش|بنك|كريمي|جيب|جوالي|فلوسك|ون كاش/.test(q)) {
      return formatCashboxesQuickReply(snap, companyName);
    }

    if (/ملخص اليوم|تقرير اليوم|مبيعات اليوم|حركه اليوم|كم بعنا|احصائيات اليوم|ملخص|تقرير/.test(q)) {
      return formatTodaySummaryQuickReply(snap, companyName);
    }

    const out: string[] = [`🤖 *المحاسب الذكي — ${companyName}*`];

    if (/راكد|راكده|ما تبيع|لا تتحرك/.test(q)) {
      out.push(`🧊 *الأصناف الراكدة (${stagnant.length}):*`);
      if (stagnant.length === 0) out.push('• لا توجد أصناف راكدة حالياً.');
      stagnant.slice(0, 8).forEach((p, i) => {
        out.push(
          `${i + 1}. *${p.name}* — كمية: ${p.stockQty} (${
            p.daysSinceLastSale !== null && p.daysSinceLastSale !== undefined
              ? `آخر بيع قبل ${p.daysSinceLastSale} يوماً`
              : 'لم يُبع بعد'
          })`
        );
      });
    } else if (/نفاذ|ناقص|نواقص|مخزون|طلبيه/.test(q)) {
      out.push(`📦 *الأصناف التي شارفت على النفاذ (${lowStock.length}):*`);
      if (lowStock.length === 0) out.push('• المخزون في وضع آمن حالياً.');
      lowStock.slice(0, 10).forEach((p, i) => {
        out.push(
          `${i + 1}. *${p.name}* — متبقي: ${p.stockQty} (الحد: ${p.minStock}) | يُقترح طلب: ${p.suggestedReorderQty}`
        );
      });
    } else if (/اجل|فواتير|فاتوره|لم يسدد/.test(q)) {
      out.push(`🧾 *آخر فواتير الآجل غير المسددة (${unpaidInvs.length}):*`);
      if (unpaidInvs.length === 0) out.push('• لا توجد فواتير آجل غير مسددة.');
      unpaidInvs.slice(0, 8).forEach((inv, i) => {
        out.push(
          `${i + 1}. *${inv.partyName}* | ${inv.invoiceNo} (${inv.date}) — متبقي: ${inv.remainingAmount} ${inv.currency}`
        );
      });
    } else if (/ياخر|يرقد|متاخر|مماطل/.test(q)) {
      out.push(`⏳ *العملاء المتأخرون والمرقدون للحساب (${latePayers.length}):*`);
      if (latePayers.length === 0) out.push('• لا توجد حسابات راكدة حالياً.');
      latePayers.slice(0, 8).forEach((d, i) => {
        out.push(
          `${i + 1}. *${d.name}* — ${d.balancesText} (${
            d.daysSinceLastPayment !== null && d.daysSinceLastPayment !== undefined
              ? `متأخر ${d.daysSinceLastPayment} يوماً`
              : 'لم يسدد بعد'
          })`
        );
      });
    } else {
      // Last-chance check: maybe user simply wrote a customer name or product name directly!
      if (q.length >= 2) {
        const directProducts = findMatchingProductsInSnapshot(q, snap);
        if (directProducts.length > 0 && directProducts.length <= 5) {
          return formatDirectProductPriceReply(question.trim(), directProducts, companyName, baseCurrency);
        }
        const directParties = findMatchingPartiesInSnapshot(q, snap);
        if (directParties.length > 0 && directParties.length <= 5) {
          return formatDirectPartyLookupReply(question.trim(), directParties, companyName);
        }
      }

      out.push(`💰 *السيولة:* ${cash}`);
      out.push(`📋 *ذمم العملاء (${totals?.totalDebtorsCount ?? 0}):* ${totals?.totalDebtText || '0'}`);
      out.push('');
      out.push(`🎯 *الأولوية للتحصيل اليوم (${collectToday.length}):*`);
      collectToday.slice(0, 6).forEach((d, i) => {
        out.push(`${i + 1}. *${d.name}* — ${d.balancesText}${d.reason ? ` (${d.reason})` : ''}`);
      });
      if (recs.length > 0) {
        out.push('');
        out.push(`💡 *توصيات سريعة:*`);
        recs.slice(0, 4).forEach((r) => out.push(`• ${r}`));
      }
    }
    return out.join('\n').slice(0, 3900);
  };

  registerSmartGroupMessageHandler(async (ctx) => {
    const companyName = String(ctx.snapshot?.companyName || 'AMH للمحاسبة');
    const baseCurrency = String(ctx.snapshot?.baseCurrency || 'YER');

    // Ultra-fast <3ms deterministic Smart Accountant paths for high-frequency live ERP queries
    if (ctx.snapshot) {
      const q = normalizeArabicLookup(ctx.text);
      const isSimpleSingleQuery = q.length <= 72 && !/(?:حلل|قارن|لماذا|توقعات|خطة|خطه|نصيحة|نصيحه|بالتفصيل)/.test(q);

      if (isSimpleSingleQuery) {
        if (/^(?:السلام عليكم|وعليكم السلام|مرحبا|هلا|اهلا|صباح الخير|مساء الخير|الو|تست|تجربه|تجربة|كيف الحال)/.test(q)) {
          return buildDeterministicGroupFallback(ctx.text, ctx.snapshot);
        }
        if (/^(?:كم )?(?:ال)?(?:سيوله|صندوق|صناديق|محافظ|محفظه|خزينه|رصيد الصناديق|رصيد الصندوق|كاش|بنك|كريمي)/.test(q)) {
          return formatCashboxesQuickReply(ctx.snapshot, companyName);
        }
        if (/^(?:ما هو |وش |اعطني |عطني )?(?:ملخص اليوم|تقرير اليوم|مبيعات اليوم|حركه اليوم|احصائيات اليوم|كم بعنا اليوم)/.test(q)) {
          return formatTodaySummaryQuickReply(ctx.snapshot, companyName);
        }
        if (/^(?:ما هي |ماهي |وش |اعطني )?(?:ال)?(?:نواقص|اصناف ناقصه|شارفت على النفاذ|الاصناف الراكده|راكد|فواتير الاجل|اخر فواتير اجل|المتاخرين|يأخر|يرقد|من يجب تحصيله|التحصيل اليوم|الديون اليوم)/.test(q)) {
          return buildDeterministicGroupFallback(ctx.text, ctx.snapshot);
        }
      }

      const productTarget = extractProductPriceQueryTarget(ctx.text);
      const partyTarget = extractPartyQueryTarget(ctx.text);

      if (productTarget && !partyTarget) {
        const matches = findMatchingProductsInSnapshot(productTarget, ctx.snapshot);
        if (matches.length > 0) {
          return formatDirectProductPriceReply(productTarget, matches, companyName, baseCurrency);
        }
      } else if (partyTarget && !productTarget) {
        const matches = findMatchingPartiesInSnapshot(partyTarget, ctx.snapshot);
        if (matches.length > 0) {
          return formatDirectPartyLookupReply(partyTarget, matches, companyName);
        }
      } else if (isSimpleSingleQuery && q.length >= 2 && q.split(' ').length <= 4) {
        // Direct party or product name typed cleanly in the group!
        const directParty = findMatchingPartiesInSnapshot(q, ctx.snapshot);
        if (directParty.length > 0 && directParty.length <= 3) {
          return formatDirectPartyLookupReply(ctx.text.trim(), directParty, companyName);
        }
        const directProd = findMatchingProductsInSnapshot(q, ctx.snapshot);
        if (directProd.length > 0 && directProd.length <= 3) {
          return formatDirectProductPriceReply(ctx.text.trim(), directProd, companyName, baseCurrency);
        }
      }
    }

    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey || !ctx.snapshot) {
      return buildDeterministicGroupFallback(ctx.text, ctx.snapshot);
    }

    try {
      const ai = getGroupAiClient(apiKey);

      // Extract targeted matches from full directories & build ultra-compact context for sub-second AI response
      const normQuestion = normalizeArabicLookup(ctx.text);
      const partyTarget = extractPartyQueryTarget(ctx.text) || normQuestion;
      const productTarget = extractProductPriceQueryTarget(ctx.text) || normQuestion;
      const matchedParties = findMatchingPartiesInSnapshot(partyTarget, ctx.snapshot);
      const matchedProducts = findMatchingProductsInSnapshot(productTarget, ctx.snapshot);

      const snap = ctx.snapshot as Record<string, unknown>;
      const compactContext = {
        todayDate: snap.todayDate,
        companyName: snap.companyName,
        baseCurrency: snap.baseCurrency,
        cashboxesSummary: snap.cashboxesSummary,
        todaySummary: snap.todaySummary,
        totals: snap.totals,
        collectToday: Array.isArray(snap.collectToday) ? snap.collectToday.slice(0, 10) : [],
        chronicLatePayers: Array.isArray(snap.chronicLatePayers) ? snap.chronicLatePayers.slice(0, 8) : [],
        unpaidRecentCreditInvoices: Array.isArray(snap.unpaidRecentCreditInvoices)
          ? snap.unpaidRecentCreditInvoices.slice(0, 8)
          : [],
        lowStockProducts: Array.isArray(snap.lowStockProducts) ? snap.lowStockProducts.slice(0, 8) : [],
        stagnantProducts: Array.isArray(snap.stagnantProducts) ? snap.stagnantProducts.slice(0, 6) : [],
        recommendations: Array.isArray(snap.recommendations) ? snap.recommendations.slice(0, 5) : [],
        matchedPartiesForQuestion: matchedParties,
        matchedProductsForQuestion: matchedProducts,
      };

      const sysPrompt = `أنت "المحاسب الذكي" والمستشار المالي والتنفيذي التلقائي داخل مجموعة واتساب لإدارة أعمال (${companyName}).

قواعد إلزامية:
1. ابدأ ردك دائماً بالسطر: 🤖 *المحاسب الذكي*
2. نسّق الرد ليكون جميلاً ومختصراً وسهل القراءة في واتساب باستخدام *الخط العريض* والنقاط المرتبة بدون جداول Markdown معقدة.
3. اعتمد حصراً على البيانات الحية المرفقة (JSON) ولا تخترع أي رقم أو عميل أو صنف.
4. عزل العملات الثلاث (YER / SAR / USD) بدقة تامة: لا تجمع عملات مختلفة في رقم واحد أبداً، واذكر كل عملة بوضوح.
5. أجب بسرعة وتركيز مباشرة على استفسار المرسِل (${ctx.senderName}) من البيانات المرفقة؛ وإن كان سؤالاً عاماً أو تحية أو استفساراً محاسبياً عاماً فرد بأسلوب محاسب محترف مفيد وودود مع ذكر أبرز مؤشرات المتجر الحية باختصار.

البيانات الحية المحدثة للنظام (JSON):
${JSON.stringify(compactContext).slice(0, 14000)}`;

      // Ultra-fast single-shot Gemini Flash-Lite with fast fallback (no sleep loops!)
      const fastPromise = ai.models
        .generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: [
            {
              role: 'user',
              parts: [{ text: `رسالة (${ctx.senderName}) في المجموعة:\n${ctx.text}` }],
            },
          ],
          config: {
            systemInstruction: sysPrompt,
            maxOutputTokens: 520,
          },
        })
        .catch(() =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [
              {
                role: 'user',
                parts: [{ text: `رسالة (${ctx.senderName}) في المجموعة:\n${ctx.text}` }],
              },
            ],
            config: {
              systemInstruction: sysPrompt,
              maxOutputTokens: 520,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          })
        );

      const response = await Promise.race([
        fastPromise,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 7500)),
      ]);

      const text = (response?.text || '').trim();
      if (!text) {
        return buildDeterministicGroupFallback(ctx.text, ctx.snapshot);
      }
      return text.startsWith('🤖') ? text : `🤖 *المحاسب الذكي*\n${text}`;
    } catch (err) {
      console.warn(
        '[SmartWhatsAppGroupBot] AI fallback triggered:',
        err instanceof Error ? err.message : String(err)
      );
      return buildDeterministicGroupFallback(ctx.text, ctx.snapshot);
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`AMH Accounting server running on http://0.0.0.0:${PORT}`);
    prewarmSavedWhatsAppSessions();
  });

  let shuttingDown = false;
  const handleGracefulShutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[AMH Server] Received ${signal} — flushing WhatsApp sessions to cloud...`);
    void flushAllWhatsAppSessionsToCloud(3500)
      .catch(() => {})
      .finally(() => {
        httpServer.close(() => process.exit(0));
        setTimeout(() => process.exit(0), 4000).unref();
      });
  };
  process.once('SIGTERM', () => handleGracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => handleGracefulShutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  console.error('[AMH Server] Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[AMH Server] Uncaught exception:', err);
});

void startServer();
