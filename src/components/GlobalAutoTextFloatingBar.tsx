import { useEffect, useRef } from 'react';
import { dispatchSystemBarNotification } from '../lib/systemNotifications';
import type { GlobalAutoTextSchedulerController } from '../hooks/useGlobalAutoTextScheduler';

interface Props {
  scheduler: GlobalAutoTextSchedulerController;
  /** Kept for compatibility — notifications now strictly appear in the system Notification Bar only */
  isViewingCollectionsTab?: boolean;
  onOpenCollections?: () => void;
}

/**
 * Silent Notification-Bar Bridge for Global AutoText & Scheduled Reminders:
 * Renders ZERO floating banners or popups over the screen — forwards every status,
 * confirmation prompt, and completion message straight to the Notification Bar.
 */
export function GlobalAutoTextFloatingBar({ scheduler }: Props) {
  const { activeRunner, activeSmsRunner, pendingConfirmTask, notifFeedback, setNotifFeedback } =
    scheduler;

  const lastFeedbackRef = useRef<string | null>(null);
  const lastConfirmIdRef = useRef<string | null>(null);
  const lastWaRunRef = useRef<string | null>(null);
  const lastSmsRunRef = useRef<string | null>(null);

  useEffect(() => {
    if (!notifFeedback) {
      lastFeedbackRef.current = null;
      return;
    }
    if (lastFeedbackRef.current === notifFeedback) return;
    lastFeedbackRef.current = notifFeedback;
    dispatchSystemBarNotification('تحصيل الديون والتذكير — AMH', notifFeedback, {
      kind: 'reminder',
      navTarget: 'collections',
      actionKind: 'open_collections',
    });
    const timer = window.setTimeout(() => {
      setNotifFeedback((cur) => (cur === notifFeedback ? null : cur));
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [notifFeedback, setNotifFeedback]);

  useEffect(() => {
    if (!pendingConfirmTask) {
      lastConfirmIdRef.current = null;
      return;
    }
    if (lastConfirmIdRef.current === pendingConfirmTask.id) return;
    lastConfirmIdRef.current = pendingConfirmTask.id;
    dispatchSystemBarNotification(
      'حان موعد تذكير مجدول — AMH',
      `المهمة «${pendingConfirmTask.title}» جاهزة للإرسال لـ (${pendingConfirmTask.recipients.length}) عميل — افتح شريط الإشعارات للتأكيد.`,
      {
        kind: 'reminder',
        tag: `amh-confirm-${pendingConfirmTask.id}`,
        navTarget: 'collections',
        actionKind: 'open_collections',
      }
    );
  }, [pendingConfirmTask]);

  useEffect(() => {
    if (!activeRunner) {
      lastWaRunRef.current = null;
      return;
    }
    const key = `${activeRunner.taskId}_${activeRunner.recipients.length}`;
    if (lastWaRunRef.current === key) return;
    lastWaRunRef.current = key;
    dispatchSystemBarNotification(
      'جدولة واتساب التلقائية',
      `بدأ الإرسال للمهمة «${activeRunner.taskTitle}» (${activeRunner.recipients.length} مستلم).`,
      {
        kind: 'reminder',
        tag: `amh-wa-runner-${activeRunner.taskId}`,
        navTarget: 'collections',
        actionKind: 'open_collections',
      }
    );
  }, [activeRunner]);

  useEffect(() => {
    if (!activeSmsRunner) {
      lastSmsRunRef.current = null;
      return;
    }
    const key = `${activeSmsRunner.taskId}_${activeSmsRunner.recipients.length}`;
    if (lastSmsRunRef.current === key) return;
    lastSmsRunRef.current = key;
    dispatchSystemBarNotification(
      'إرسال SMS عبر شريحة الهاتف',
      `بدأ إرسال «${activeSmsRunner.taskTitle}» (${activeSmsRunner.recipients.length} مستلم).`,
      {
        kind: 'reminder',
        tag: `amh-sms-runner-${activeSmsRunner.taskId}`,
        navTarget: 'collections',
        actionKind: 'open_collections',
      }
    );
  }, [activeSmsRunner]);

  return null;
}
