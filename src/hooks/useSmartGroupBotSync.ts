import { useEffect, useMemo, useRef } from 'react';
import {
  Account,
  DEFAULT_WHATSAPP_GROUP_BOT_SETTINGS,
  InstallmentContract,
  Invoice,
  Party,
  Product,
  realTodayISO,
  RepairCard,
  Voucher,
  WhatsAppGroupBotSettings,
  WorkspaceSettings,
} from '../types/amh';
import { isFridayLocal } from '../lib/autoTextEngine';
import {
  buildDailyGroupExecutiveBriefing,
  buildSmartGroupIntelSnapshot,
} from '../lib/smartGroupIntel';
import {
  getCachedBackgroundWaStatus,
  sendGroupBotBriefing,
  subscribeBackgroundWaStatus,
  syncGroupBotSnapshot,
} from '../lib/whatsappBackgroundClient';
import { isPhoneDevice } from '../lib/appMode';

function getCurrentLocalHHMM(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Keeps the server-side Smart Accountant WhatsApp Group Bot synchronized with
 * live ERP business intelligence and dispatches the proactive daily executive
 * briefing at the configured time (automatically skipping Friday).
 */
export function useSmartGroupBotSync(params: {
  uid: string;
  loading: boolean;
  isOnline: boolean;
  accounts: Account[];
  parties: Party[];
  products: Product[];
  invoices: Invoice[];
  vouchers: Voucher[];
  repairs: RepairCard[];
  installments: InstallmentContract[];
  settings: WorkspaceSettings;
  onSaveSettings: (patch: Partial<WorkspaceSettings>) => Promise<void>;
}) {
  const {
    uid,
    loading,
    isOnline,
    accounts,
    parties,
    products,
    invoices,
    vouchers,
    repairs,
    installments,
    settings,
    onSaveSettings,
  } = params;

  const botConfig: WhatsAppGroupBotSettings = useMemo(
    () => ({
      ...DEFAULT_WHATSAPP_GROUP_BOT_SETTINGS,
      ...(settings.whatsappGroupBot || {}),
    }),
    [settings.whatsappGroupBot]
  );

  const dataRef = useRef({
    accounts,
    parties,
    products,
    invoices,
    vouchers,
    repairs,
    installments,
    settings,
  });
  dataRef.current = {
    accounts,
    parties,
    products,
    invoices,
    vouchers,
    repairs,
    installments,
    settings,
  };

  const botConfigRef = useRef(botConfig);
  botConfigRef.current = botConfig;
  const lastSyncedFingerprintRef = useRef<string>('');
  const sendingBriefingRef = useRef<boolean>(false);

  // 1. Debounced live snapshot push to server WhatsApp Group Bot whenever ERP data changes
  //    Computed inside the debounced timer so it NEVER blocks main-thread UI interactions!
  useEffect(() => {
    if (loading || !isOnline || !botConfig.enabled || isPhoneDevice()) return;
    if (
      parties.length === 0 &&
      products.length === 0 &&
      invoices.length === 0 &&
      vouchers.length === 0
    ) {
      return;
    }

    const timer = window.setTimeout(() => {
      const currentData = dataRef.current;
      if (
        currentData.parties.length === 0 &&
        currentData.products.length === 0 &&
        currentData.invoices.length === 0 &&
        currentData.vouchers.length === 0
      ) {
        return;
      }
      const intel = buildSmartGroupIntelSnapshot(currentData);
      const fingerprint = JSON.stringify({
        today: intel.todayDate,
        sales: intel.todaySummary.salesCount,
        receipts: intel.todaySummary.receiptsCount,
        debtors: intel.totals.totalDebtorsCount,
        debtText: intel.totals.totalDebtText,
        partiesLen: intel.partiesDirectory.length,
        productsLen: intel.productsDirectory.length,
        lowStock: intel.totals.lowStockCount,
        stagnant: intel.totals.stagnantCount,
        cash: intel.cashboxesSummary.totalText,
        unpaidTop: intel.unpaidRecentCreditInvoices[0]?.invoiceNo || '',
        cfgUrl: botConfig.inviteUrl,
        cfgEnabled: botConfig.enabled,
        cfgReplyAll: botConfig.triggerMode
          ? botConfig.triggerMode === 'all'
          : botConfig.replyToAllMessages !== false,
        cfgTriggerMode:
          botConfig.triggerMode || (botConfig.replyToAllMessages === false ? 'wake_word' : 'all'),
        cfgWakeWords: (botConfig.wakeWords || []).join('|'),
        cfgTime: botConfig.briefingTime,
      });

      if (fingerprint === lastSyncedFingerprintRef.current) return;

      const effectiveMode =
        botConfig.triggerMode || (botConfig.replyToAllMessages === false ? 'wake_word' : 'all');
      void syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
        enabled: botConfig.enabled,
        inviteUrl: botConfig.inviteUrl,
        autoDailyBriefing: botConfig.autoDailyBriefing,
        briefingTime: botConfig.briefingTime,
        replyToAllMessages: effectiveMode === 'all',
        triggerMode: effectiveMode,
        wakeWords: botConfig.wakeWords,
        lastBriefingDate: botConfig.lastBriefingDate,
      }).then((res) => {
        if (res.ok) {
          lastSyncedFingerprintRef.current = fingerprint;
        }
      });
    }, 4000);

    return () => window.clearTimeout(timer);
  }, [
    loading,
    isOnline,
    accounts,
    parties,
    products,
    invoices,
    vouchers,
    repairs,
    installments,
    settings,
    botConfig,
  ]);

  // 1b. Immediately re-push snapshot whenever background WhatsApp transitions to connected
  useEffect(() => {
    if (loading || !isOnline || isPhoneDevice()) return;
    let wasConnected = getCachedBackgroundWaStatus().connected;
    return subscribeBackgroundWaStatus((st) => {
      if (st.connected && !wasConnected && botConfigRef.current.enabled) {
        const currentData = dataRef.current;
        if (
          currentData.parties.length === 0 &&
          currentData.products.length === 0 &&
          currentData.invoices.length === 0 &&
          currentData.vouchers.length === 0
        ) {
          wasConnected = st.connected;
          return;
        }
        lastSyncedFingerprintRef.current = '';
        const intel = buildSmartGroupIntelSnapshot(currentData);
        const effectiveConnectedMode =
          botConfigRef.current.triggerMode ||
          (botConfigRef.current.replyToAllMessages === false ? 'wake_word' : 'all');
        void syncGroupBotSnapshot(intel as unknown as Record<string, unknown>, {
          enabled: botConfigRef.current.enabled,
          inviteUrl: botConfigRef.current.inviteUrl,
          autoDailyBriefing: botConfigRef.current.autoDailyBriefing,
          briefingTime: botConfigRef.current.briefingTime,
          replyToAllMessages: effectiveConnectedMode === 'all',
          triggerMode: effectiveConnectedMode,
          wakeWords: botConfigRef.current.wakeWords,
          lastBriefingDate: botConfigRef.current.lastBriefingDate,
        });
      }
      wasConnected = st.connected;
    });
  }, [loading, isOnline]);

  // 2. Proactive Daily Executive Briefing Scheduler — runs strictly on Computer (!isPhoneDevice())
  useEffect(() => {
    if (loading || !isOnline || isPhoneDevice()) return;

    const checkAndDispatchDailyBriefing = async () => {
      if (isPhoneDevice()) return;
      const cfg = botConfigRef.current;
      if (!cfg.enabled || !cfg.autoDailyBriefing) return;
      if (sendingBriefingRef.current) return;

      // Skip Friday strictly as requested for all automatic messages
      if (isFridayLocal()) return;

      const today = realTodayISO();
      const localKey = `amh_group_bot_briefing_sent_${uid}_${today}`;
      const declinedKey = `amh_group_bot_briefing_declined_${uid}_${today}`;
      if (cfg.lastBriefingDate === today) return;
      try {
        if (window.localStorage.getItem(localKey) === '1') return;
        if (window.sessionStorage.getItem(declinedKey) === '1') return;
      } catch {
        // ignore storage read error
      }

      const targetTime = /^\d{2}:\d{2}$/.test(cfg.briefingTime || '') ? cfg.briefingTime : '09:30';
      if (getCurrentLocalHHMM() < targetTime) return;

      const waStatus = getCachedBackgroundWaStatus();
      if (!waStatus.connected) return;

      const currentIntel = buildSmartGroupIntelSnapshot(dataRef.current);
      sendingBriefingRef.current = true;
      try {
        // Ensure latest snapshot is synced before briefing
        const briefingMode =
          cfg.triggerMode || (cfg.replyToAllMessages === false ? 'wake_word' : 'all');
        await syncGroupBotSnapshot(currentIntel as unknown as Record<string, unknown>, {
          enabled: cfg.enabled,
          inviteUrl: cfg.inviteUrl,
          autoDailyBriefing: cfg.autoDailyBriefing,
          briefingTime: targetTime,
          replyToAllMessages: briefingMode === 'all',
          triggerMode: briefingMode,
          wakeWords: cfg.wakeWords,
        });
        const msg = buildDailyGroupExecutiveBriefing(currentIntel);
        const res = await sendGroupBotBriefing(msg, 'briefing', { isAutomatic: true });
        if (res.cancelledByUser) {
          try {
            window.sessionStorage.setItem(declinedKey, '1');
          } catch {
            // ignore
          }
          return;
        }
        if (res.ok) {
          try {
            window.localStorage.setItem(localKey, '1');
          } catch {
            // ignore
          }
          await onSaveSettings({
            whatsappGroupBot: {
              ...cfg,
              groupJid: res.groupJid || cfg.groupJid || '',
              groupName: res.groupName || cfg.groupName || '',
              lastBriefingDate: today,
            },
          });
        }
      } finally {
        sendingBriefingRef.current = false;
      }
    };

    const initialTimer = window.setTimeout(() => {
      void checkAndDispatchDailyBriefing();
    }, 12_000);
    const interval = window.setInterval(() => {
      void checkAndDispatchDailyBriefing();
    }, 60_000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [uid, loading, isOnline, onSaveSettings]);
}
