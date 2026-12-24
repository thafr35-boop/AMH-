import { BUILTIN_APP_UPDATES, resolveLatestAppVersion } from '../types/amh';

export const APP_VERSION = `v${resolveLatestAppVersion()}`;
export const APP_BUILD_DATE = BUILTIN_APP_UPDATES[0]?.date || '2026-12-19';
export const APP_LATEST_UPDATE_TITLE =
  BUILTIN_APP_UPDATES[0]?.title ||
  'مزامنة فورية قوية بين الهاتف والكمبيوتر، توحيد كشف الحساب مع تحصيل الديون، وتحسين تجربة الجوال وسطح المكتب';
