import { FormEvent, useMemo, useState } from 'react';
import {
  Activity,
  Check,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { parseAuditDiffSummary } from '../../lib/auditDiff';
import {
  ASSIGNABLE_EMPLOYEE_NAVS,
  DEFAULT_EMPLOYEE_PERMISSIONS,
  generateRandomSalt,
  getEffectiveAllowedNavs,
  getEffectiveStaffPermissions,
  hashStaffPassword,
  hasStaffPassword,
  normalizeStaffAccounts,
  STAFF_ACTION_PERMISSION_ITEMS,
  STAFF_PERMISSION_PRESETS,
} from '../../lib/staffAuth';
import {
  AUDIT_ACTION_LABELS,
  AuditActionType,
  AuditLogEntry,
  exportToCsv,
  makeId,
  NavSection,
  StaffAccount,
  StaffActionPermissions,
  WorkspaceSettings,
} from '../../types/amh';

interface StaffManagementViewProps {
  settings: WorkspaceSettings;
  activeStaff: StaffAccount;
  auditLogs?: AuditLogEntry[];
  onSaveSettings: (
    patch: Partial<Omit<WorkspaceSettings, 'ownerId' | 'updatedAt'>>
  ) => Promise<void>;
  onLockAndSwitchUser: () => void;
}

export function StaffManagementView({
  settings,
  activeStaff,
  auditLogs = [],
  onSaveSettings,
  onLockAndSwitchUser,
}: StaffManagementViewProps) {
  const accounts = useMemo(
    () => normalizeStaffAccounts(settings.staffAccounts),
    [settings.staffAccounts]
  );

  const staffLoginEnabled = Boolean(settings.staffLoginEnabled);

  // Per-account inline password editing state
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>({});
  const [nameDrafts, setNameDrafts] = useState<Record<string, string>>({});
  const [visiblePasswords, setVisiblePasswords] = useState<Record<string, boolean>>({});
  const [collapsedPermissionsIds, setCollapsedPermissionsIds] = useState<Record<string, boolean>>({});

  const [activeSubTab, setActiveSubTab] = useState<'staff' | 'audit'>('staff');
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState<'all' | AuditActionType>('all');
  const [auditActorFilter, setAuditActorFilter] = useState<string>('all');

  // Add new employee form state
  const [showAddForm, setShowAddForm] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [newAllowedNavs, setNewAllowedNavs] = useState<NavSection[]>([
    'dashboard',
    'invoices',
    'inventory',
    'imeis',
    'parties',
  ]);
  const [newPermissions, setNewPermissions] = useState<StaffActionPermissions>({
    ...DEFAULT_EMPLOYEE_PERMISSIONS,
  });

  const [savingId, setSavingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const auditActors = useMemo(() => {
    const set = new Set<string>();
    for (const log of auditLogs) {
      if (log.actorName) set.add(log.actorName);
    }
    return Array.from(set);
  }, [auditLogs]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((log) => {
      if (auditActionFilter !== 'all' && log.action !== auditActionFilter) return false;
      if (auditActorFilter !== 'all' && log.actorName !== auditActorFilter) return false;
      if (!q) return true;
      return (
        log.summary.toLowerCase().includes(q) ||
        log.module.toLowerCase().includes(q) ||
        (log.docRef || '').toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q)
      );
    });
  }, [auditLogs, auditSearch, auditActionFilter, auditActorFilter]);

  const handleExportAuditCsv = () => {
    exportToCsv(
      `amh-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
      ['التاريخ', 'الوقت', 'المستخدم', 'الدور', 'نوع العملية', 'القسم', 'المرجع', 'التفاصيل'],
      filteredAuditLogs.map((l) => [
        l.date,
        l.time,
        l.actorName,
        l.actorRole === 'manager' ? 'مدير' : 'موظف',
        AUDIT_ACTION_LABELS[l.action] || l.action,
        l.module,
        l.docRef || '',
        l.summary,
      ])
    );
  };

  const flashNotice = (kind: 'ok' | 'err', text: string) => {
    setNotice({ kind, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const employeeCount = accounts.filter((a) => a.role === 'employee').length;
  const nextDefaultEmployeeName = `الموظف ${employeeCount + 1}`;

  const handleToggleLoginEnabled = async () => {
    setSavingId('toggle_gate');
    try {
      const next = !staffLoginEnabled;
      await onSaveSettings({
        staffAccounts: accounts,
        staffLoginEnabled: next,
      });
      flashNotice(
        'ok',
        next
          ? 'تم تفعيل شاشة تسجيل دخول المدير والموظفين عند فتح النظام.'
          : 'تم إيقاف القفل التلقائي عند الفتح (يمكنك دائماً تبديل المستخدم يدوياً).'
      );
    } catch {
      flashNotice('err', 'تعذر حفظ الإعداد. حاول مرة أخرى.');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAccountCredentials = async (account: StaffAccount) => {
    const rawName = String(nameDrafts[account.id] ?? account.name ?? '').trim();
    const rawPassword = passwordDrafts[account.id] ?? '';

    if (!rawName) {
      flashNotice('err', 'يرجى كتابة اسم الحساب.');
      return;
    }

    if (rawPassword.length > 0 && rawPassword.length < 4) {
      flashNotice('err', 'يجب أن تكون كلمة السر 4 أحرف أو أرقام على الأقل.');
      return;
    }

    setSavingId(account.id);
    try {
      let nextSalt = account.passwordSalt || '';
      let nextHash = account.passwordHash || '';
      if (rawPassword.length >= 4) {
        nextSalt = generateRandomSalt();
        nextHash = await hashStaffPassword(rawPassword, nextSalt);
      }

      const updated = accounts.map((a) =>
        a.id === account.id
          ? {
              ...a,
              name: rawName.slice(0, 80),
              passwordSalt: nextSalt,
              passwordHash: nextHash,
            }
          : a
      );

      // Automatically enable staff login gate when Manager sets their password for the first time
      const shouldEnableGate =
        staffLoginEnabled || (account.role === 'manager' && rawPassword.length >= 4);

      await onSaveSettings({
        staffAccounts: updated,
        staffLoginEnabled: shouldEnableGate,
      });

      setPasswordDrafts((prev) => ({ ...prev, [account.id]: '' }));
      flashNotice(
        'ok',
        rawPassword.length >= 4
          ? `تم حفظ بيانات وكلمة سر (${rawName}) بتشفير آمن ومزامنتها سحابياً.`
          : `تم تحديث اسم الحساب (${rawName}) بنجاح.`
      );
    } catch {
      flashNotice('err', 'تعذر حفظ بيانات الحساب.');
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleAccountActive = async (account: StaffAccount) => {
    if (account.role === 'manager') return;
    setSavingId(account.id);
    try {
      const updated = accounts.map((a) =>
        a.id === account.id ? { ...a, active: !a.active } : a
      );
      await onSaveSettings({ staffAccounts: updated });
      flashNotice(
        'ok',
        account.active
          ? `تم تعطيل حساب (${account.name}) مؤقتاً.`
          : `تم تفعيل حساب (${account.name}).`
      );
    } catch {
      flashNotice('err', 'تعذر تحديث حالة الموظف.');
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleAccountNav = async (account: StaffAccount, nav: NavSection) => {
    if (account.role === 'manager' || nav === 'staff') return;
    const current = new Set(getEffectiveAllowedNavs(account));
    if (current.has(nav)) {
      if (current.size <= 1) {
        flashNotice('err', 'يجب إبقاء قسم واحد على الأقل مفتوحاً للموظف.');
        return;
      }
      current.delete(nav);
    } else {
      current.add(nav);
    }

    const updated = accounts.map((a) =>
      a.id === account.id ? { ...a, allowedNavs: Array.from(current) } : a
    );
    setSavingId(account.id);
    try {
      await onSaveSettings({ staffAccounts: updated });
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleAccountPermission = async (
    account: StaffAccount,
    permKey: keyof StaffActionPermissions
  ) => {
    if (account.role === 'manager') return;
    const currentPerms = getEffectiveStaffPermissions(account);
    const nextPerms: StaffActionPermissions = {
      ...currentPerms,
      [permKey]: !currentPerms[permKey],
    };
    const updated = accounts.map((a) =>
      a.id === account.id ? { ...a, permissions: nextPerms } : a
    );
    setSavingId(account.id);
    try {
      await onSaveSettings({ staffAccounts: updated });
    } finally {
      setSavingId(null);
    }
  };

  const handleApplyPresetToAccount = async (
    account: StaffAccount,
    navs: NavSection[],
    permissions?: StaffActionPermissions
  ) => {
    if (account.role === 'manager') return;
    const updated = accounts.map((a) =>
      a.id === account.id
        ? {
            ...a,
            allowedNavs: [...navs],
            ...(permissions ? { permissions: { ...permissions } } : {}),
          }
        : a
    );
    setSavingId(account.id);
    try {
      await onSaveSettings({ staffAccounts: updated });
      flashNotice('ok', `تم تطبيق الصلاحيات على (${account.name}).`);
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteEmployee = async (account: StaffAccount) => {
    if (account.role === 'manager') return;
    setSavingId(account.id);
    try {
      const updated = accounts.filter((a) => a.id !== account.id);
      await onSaveSettings({ staffAccounts: updated });
      flashNotice('ok', `تم حذف حساب الموظف (${account.name}).`);
    } catch {
      flashNotice('err', 'تعذر حذف حساب الموظف.');
    } finally {
      setSavingId(null);
    }
  };

  const handleAddEmployee = async (e: FormEvent) => {
    e.preventDefault();
    if (accounts.length >= 30) {
      flashNotice('err', 'تم الوصول للحد الأقصى (30 حساباً).');
      return;
    }

    const cleanName = (newName.trim() || nextDefaultEmployeeName).slice(0, 80);
    if (newPassword.length < 4) {
      flashNotice('err', 'يرجى تعيين كلمة سر للموظف الجديد (4 أحرف أو أرقام على الأقل).');
      return;
    }

    setSavingId('add_new');
    try {
      const salt = generateRandomSalt();
      const hash = await hashStaffPassword(newPassword, salt);
      const nextEmployee: StaffAccount = {
        id: makeId('staff'),
        name: cleanName,
        role: 'employee',
        passwordSalt: salt,
        passwordHash: hash,
        allowedNavs: newAllowedNavs.length > 0 ? [...newAllowedNavs] : ['dashboard'],
        permissions: { ...newPermissions },
        active: true,
        createdAt: new Date().toISOString().slice(0, 10),
        lastLoginAt: '',
      };

      const updated = [...accounts, nextEmployee];
      await onSaveSettings({
        staffAccounts: updated,
        staffLoginEnabled: staffLoginEnabled || updated.some((a) => hasStaffPassword(a)),
      });

      setNewName('');
      setNewPassword('');
      setShowAddForm(false);
      flashNotice('ok', `تمت إضافة الموظف (${cleanName}) بنجاح وحفظ كلمة السر سحابياً.`);
    } catch {
      flashNotice('err', 'تعذر إضافة الموظف الجديد.');
    } finally {
      setSavingId(null);
    }
  };

  const toggleNewNav = (nav: NavSection) => {
    setNewAllowedNavs((prev) => {
      if (prev.includes(nav)) {
        return prev.length > 1 ? prev.filter((n) => n !== nav) : prev;
      }
      return [...prev, nav];
    });
  };

  const configuredCount = accounts.filter((a) => hasStaffPassword(a)).length;

  return (
    <div className="space-y-5">
      {/* Header Summary Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="w-11 h-11 rounded-xl bg-sky-50 border border-sky-200 text-sky-700 flex items-center justify-center shrink-0">
            <KeyRound className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-lg font-bold text-slate-900">
              المدير والموظفون وكلمات السر
            </h1>
            <p className="text-xs text-slate-600 mt-0.5">
              إدارة خانات الدخول داخل النظام الرئيسي (المدير، الموظف 1، وإضافة موظفين جدد) مع تحديد
              أقسام وصلاحيات كل موظف ومزامنتها تلقائياً على الكمبيوتر والهاتف.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-amh-write="true"
            onClick={() => {
              setNewName(nextDefaultEmployeeName);
              setShowAddForm(true);
            }}
            className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] text-xs font-bold rounded-xl inline-flex items-center gap-1.5 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            <span>إضافة موظف جديد</span>
          </button>
          <button
            type="button"
            onClick={onLockAndSwitchUser}
            className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold rounded-xl inline-flex items-center gap-1.5 transition-colors"
          >
            <Lock className="w-4 h-4" />
            <span>قفل الشاشة / تبديل المستخدم</span>
          </button>
        </div>
      </div>

      {/* Sub-Tabs: Staff & Permissions | Audit Log */}
      <div className="amh-seg-track amh-seg-scroll w-full sm:w-fit">
        <button
          type="button"
          onClick={() => setActiveSubTab('staff')}
          className={`amh-seg-btn-base transition-colors ${
            activeSubTab === 'staff' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>الموظفون والصلاحيات ({accounts.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('audit')}
          className={`amh-seg-btn-base transition-colors ${
            activeSubTab === 'audit' ? 'amh-seg-btn-active' : 'amh-seg-btn'
          }`}
        >
          <Activity className="w-3.5 h-3.5 shrink-0" />
          <span>سجل المراقبة والتدقيق ({auditLogs.length})</span>
        </button>
      </div>

      {/* Feedback Notice */}
      {notice && (
        <div
          className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
            notice.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeSubTab === 'audit' ? (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute right-3 top-2.5" />
                <input
                  type="text"
                  placeholder="بحث في سجل المراقبة (رقم المستند، الموظف، التفاصيل)..."
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  className="w-full text-xs border border-slate-300 rounded-lg pr-9 pl-3 py-2"
                />
              </div>
              <select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value as 'all' | AuditActionType)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="all">كل أنواع العمليات</option>
                {(Object.keys(AUDIT_ACTION_LABELS) as AuditActionType[]).map((k) => (
                  <option key={k} value={k}>
                    {AUDIT_ACTION_LABELS[k]}
                  </option>
                ))}
              </select>
              <select
                value={auditActorFilter}
                onChange={(e) => setAuditActorFilter(e.target.value)}
                className="text-xs border border-slate-300 rounded-lg px-2.5 py-2 bg-white"
              >
                <option value="all">كل المستخدمين</option>
                {auditActors.map((actor) => (
                  <option key={actor} value={actor}>
                    {actor}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={handleExportAuditCsv}
              disabled={filteredAuditLogs.length === 0}
              className="px-3.5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white rounded-lg inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              <span>تصدير CSV</span>
            </button>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              لا توجد حركات مسجلة في سجل المراقبة مطابقة للبحث حالياً.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <th className="text-right py-2.5 px-3">التاريخ والوقت</th>
                    <th className="text-right py-2.5 px-3">المستخدم</th>
                    <th className="text-right py-2.5 px-3">العملية</th>
                    <th className="text-right py-2.5 px-3">القسم</th>
                    <th className="text-right py-2.5 px-3">المرجع</th>
                    <th className="text-right py-2.5 px-3">التفاصيل</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredAuditLogs.slice(0, 150).map((log) => {
                    const parsed = parseAuditDiffSummary(log.summary);
                    return (
                      <tr key={log.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-2.5 px-3 font-mono text-slate-500 whitespace-nowrap">
                          {log.date} · {log.time}
                        </td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                          {log.actorName}
                          <span className="text-[10px] text-slate-400 mr-1">
                            ({log.actorRole === 'manager' ? 'مدير' : 'موظف'})
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded font-semibold text-[11px] ${
                              log.action === 'delete'
                                ? 'bg-rose-50 text-rose-700'
                                : log.action === 'shift_close'
                                ? 'bg-amber-50 text-amber-800'
                                : log.action === 'expense'
                                ? 'bg-orange-50 text-orange-700'
                                : 'bg-sky-50 text-sky-700'
                            }`}
                          >
                            {AUDIT_ACTION_LABELS[log.action] || log.action}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">{log.module}</td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 whitespace-nowrap">
                          {log.docRef || '—'}
                        </td>
                        <td className="py-2.5 px-3 text-slate-800 space-y-1.5">
                          <div>{parsed.text}</div>
                          {parsed.diffs.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                              {parsed.diffs.map((d, di) => (
                                <span
                                  key={`${log.id}_d_${di}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[10px] font-semibold"
                                >
                                  <span className="text-slate-600">{d.field}:</span>
                                  <span className="px-1 rounded bg-rose-100 text-rose-800 line-through font-mono" dir="ltr">
                                    {d.before}
                                  </span>
                                  <span className="text-slate-400">←</span>
                                  <span className="px-1 rounded bg-emerald-100 text-emerald-900 font-bold font-mono" dir="ltr">
                                    {d.after}
                                  </span>
                                </span>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <>
      {/* Login Gate Toggle & Quick Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-700" />
              <span>طلب كلمة سر المدير أو الموظف عند فتح النظام</span>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              عند التفعيل، تظهر شاشة اختيار المستخدم (المدير / الموظف 1 / ...) وكلمة السر فور فتح
              البرنامج على الكمبيوتر أو الهاتف.
            </p>
          </div>
          <button
            type="button"
            disabled={savingId === 'toggle_gate'}
            onClick={() => void handleToggleLoginEnabled()}
            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-colors shrink-0 ${
              staffLoginEnabled
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-slate-200'
            }`}
          >
            {staffLoginEnabled ? 'مُفعّل (قفل عند الفتح)' : 'غير مُفعّل — اضغط للتفعيل'}
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div>
            <div className="text-[11px] text-slate-500">المستخدم الحالي</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5">{activeStaff.name}</div>
            <div className="text-[11px] text-sky-700 font-medium mt-0.5">
              {configuredCount} من {accounts.length} حساب بكلمة سر
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center">
            <Users className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Add New Employee Drawer / Form */}
      {showAddForm && (
        <form
          onSubmit={handleAddEmployee}
          className="bg-sky-50/70 border-2 border-sky-300 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-sky-950 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-sky-700" />
              <span>إضافة موظف جديد للنظام</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="p-1 text-slate-500 hover:text-slate-900"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                اسم الموظف أو الوظيفة
              </label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder={nextDefaultEmployeeName}
                maxLength={80}
                className="w-full px-3.5 py-2.5 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-[#D9B23B]"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                كلمة السر الخاصة بالموظف (4 خانات فأكثر)
              </label>
              <div className="relative">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="مثال: 4829 أو كلمة سر خاصة"
                  autoComplete="new-password"
                  className="w-full px-3.5 py-2.5 pl-10 bg-white border border-slate-300 rounded-xl text-sm focus:outline-none focus:border-[#D9B23B]"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPassword((v) => !v)}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                >
                  {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* Quick Role Presets */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">قوالب صلاحيات جاهزة:</div>
            <div className="flex flex-wrap gap-2">
              {STAFF_PERMISSION_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setNewAllowedNavs([...preset.navs]);
                    setNewPermissions({ ...preset.permissions });
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-white border border-slate-300 hover:border-sky-500 hover:text-sky-800 rounded-lg transition-colors"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Custom Tab Permissions Checkboxes */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">
              الأقسام المسموح للموظف بفتحها ({newAllowedNavs.length} قسم):
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
              {ASSIGNABLE_EMPLOYEE_NAVS.map((item) => {
                const checked = newAllowedNavs.includes(item.id);
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleNewNav(item.id)}
                    className={`px-3 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 text-right transition-colors ${
                      checked
                        ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                        checked ? 'bg-white/20 text-white' : 'border border-slate-300'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Granular Action Permissions */}
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700">
              الصلاحيات الإجرائية الحساسة (الحذف · التعديل · التكلفة والأرباح · الصناديق):
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {STAFF_ACTION_PERMISSION_ITEMS.map((perm) => {
                const checked = Boolean(newPermissions[perm.key]);
                return (
                  <button
                    key={perm.key}
                    type="button"
                    onClick={() =>
                      setNewPermissions((prev) => ({
                        ...prev,
                        [perm.key]: !prev[perm.key],
                      }))
                    }
                    className={`p-2.5 rounded-lg border text-right flex items-start gap-2.5 transition-colors ${
                      checked
                        ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                        : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300'
                    }`}
                  >
                    <span
                      className={`w-4 h-4 mt-0.5 rounded flex items-center justify-center shrink-0 ${
                        checked ? 'bg-emerald-600 text-white' : 'border border-slate-300'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-xs font-bold">{perm.label}</span>
                      <span className="block text-[10px] text-slate-500 mt-0.5">
                        {perm.desc}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-xl hover:bg-slate-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={savingId === 'add_new'}
              className="px-5 py-2 text-xs font-bold bg-slate-900 hover:bg-slate-800 text-[#F4D87B] rounded-xl inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{savingId === 'add_new' ? 'جارٍ الإضافة...' : 'حفظ وإضافة الموظف'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Manager & Employees Cards Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {accounts.map((account) => {
          const isManager = account.role === 'manager';
          const configured = hasStaffPassword(account);
          const allowedNavs = getEffectiveAllowedNavs(account);
          const nameValue = nameDrafts[account.id] ?? account.name;
          const passwordValue = passwordDrafts[account.id] ?? '';
          const showPwd = Boolean(visiblePasswords[account.id]);
          const isPermsOpen = !collapsedPermissionsIds[account.id];
          const isBusy = savingId === account.id;

          return (
            <div
              key={account.id}
              className={`bg-white border rounded-2xl p-5 space-y-4 transition-all ${
                isManager
                  ? 'border-sky-300 ring-1 ring-sky-100'
                  : account.active
                  ? 'border-slate-200'
                  : 'border-slate-200 opacity-75 bg-slate-50/70'
              }`}
            >
              {/* Card Header */}
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      isManager
                        ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B]'
                        : account.active
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                        : 'bg-slate-200 text-slate-500'
                    }`}
                  >
                    {isManager ? (
                      <ShieldCheck className="w-5 h-5" />
                    ) : (
                      <UserCheck className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-sm text-slate-900 truncate">{account.name}</h3>
                      <span
                        className={`text-[11px] px-2 py-0.5 rounded-md font-semibold ${
                          isManager
                            ? 'bg-sky-100 text-sky-800'
                            : account.active
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-200 text-slate-600'
                        }`}
                      >
                        {isManager ? 'المدير (صلاحية كاملة)' : account.active ? 'موظف نشط' : 'موقوف'}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                      <span className={configured ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                        {configured ? '✓ كلمة السر محفوظة ومشفرة' : '⚠ لم يتم تعيين كلمة سر بعد'}
                      </span>
                      {account.lastLoginAt && (
                        <span className="font-mono-num">آخر دخول: {account.lastLoginAt}</span>
                      )}
                    </div>
                  </div>
                </div>

                {!isManager && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleAccountActive(account)}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border ${
                        account.active
                          ? 'bg-white border-slate-200 text-slate-700 hover:bg-amber-50 hover:text-amber-800'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                      }`}
                    >
                      {account.active ? 'إيقاف' : 'تفعيل'}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteEmployee(account)}
                      title="حذف الموظف"
                      className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Name & Password Slots */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {isManager ? 'اسم خانة المدير' : 'اسم الموظف'}
                  </label>
                  <input
                    type="text"
                    value={nameValue}
                    onChange={(e) =>
                      setNameDrafts((prev) => ({ ...prev, [account.id]: e.target.value }))
                    }
                    maxLength={80}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-300 rounded-lg text-xs font-medium focus:bg-white focus:outline-none focus:border-[#D9B23B]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    {configured ? 'تغيير كلمة السر (اختياري)' : 'تعيين كلمة السر (4 خانات فأكثر)'}
                  </label>
                  <div className="relative">
                    <input
                      type={showPwd ? 'text' : 'password'}
                      value={passwordValue}
                      onChange={(e) =>
                        setPasswordDrafts((prev) => ({ ...prev, [account.id]: e.target.value }))
                      }
                      placeholder={configured ? 'اكتب كلمة سر جديدة للتغيير' : 'أدخل كلمة السر هنا'}
                      autoComplete="new-password"
                      className="w-full px-3 py-2 pl-9 bg-slate-50 border border-slate-300 rounded-lg text-xs focus:bg-white focus:outline-none focus:border-[#D9B23B]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setVisiblePasswords((prev) => ({ ...prev, [account.id]: !prev[account.id] }))
                      }
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label="إظهار كلمة السر"
                    >
                      {showPwd ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              {/* Save Row + Permissions Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleSaveAccountCredentials(account)}
                  className="px-4 py-2 bg-slate-900 hover:bg-slate-800 text-[#F4D87B] text-xs font-bold rounded-lg inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isBusy ? 'جارٍ الحفظ...' : 'حفظ الاسم وكلمة السر'}</span>
                </button>

                {!isManager ? (
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedPermissionsIds((prev) => ({
                        ...prev,
                        [account.id]: !prev[account.id],
                      }))
                    }
                    className="px-3 py-2 text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg"
                  >
                    {isPermsOpen
                      ? `إخفاء الصلاحيات (${allowedNavs.length})`
                      : `فتح الصلاحيات المحددة (${allowedNavs.length})`}
                  </button>
                ) : (
                  <span className="text-[11px] font-semibold text-sky-800">
                    يمتلك صلاحية كاملة على جميع أقسام النظام وإدارة الموظفين
                  </span>
                )}
              </div>

              {/* Employee Permissions Editor */}
              {!isManager && isPermsOpen && (
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-600 ml-1">قالب سريع:</span>
                    {STAFF_PERMISSION_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleApplyPresetToAccount(account, preset.navs, preset.permissions)
                        }
                        className="px-2.5 py-1 text-[11px] font-semibold bg-white border border-slate-200 hover:border-sky-500 hover:text-sky-800 rounded-md"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>

                  {/* Granular Action Permissions */}
                  <div className="space-y-1.5 pt-1 border-t border-slate-200/80">
                    <div className="text-[11px] font-bold text-slate-700">
                      الصلاحيات الحساسة (الحذف، التعديل، الأرباح، الصناديق):
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {STAFF_ACTION_PERMISSION_ITEMS.map((perm) => {
                        const effectivePerms = getEffectiveStaffPermissions(account);
                        const enabled = effectivePerms[perm.key];
                        return (
                          <button
                            key={perm.key}
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleAccountPermission(account, perm.key)}
                            className={`p-2 rounded-lg border text-right transition-colors flex items-start gap-2 ${
                              enabled
                                ? 'bg-slate-900 hover:bg-slate-800 text-[#F4D87B] border-[#D9B23B]/50'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <span
                              className={`mt-0.5 w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${
                                enabled ? 'bg-white/20 text-white' : 'border border-slate-300'
                              }`}
                            >
                              {enabled && <Check className="w-2.5 h-2.5" />}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[11px] font-bold leading-tight">
                                {perm.label}
                              </div>
                              <div
                                className={`text-[10px] mt-0.5 leading-snug ${
                                  enabled ? 'text-sky-100' : 'text-slate-500'
                                }`}
                              >
                                {perm.desc}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="text-[11px] font-bold text-slate-700 pt-1 border-t border-slate-200/80">
                    الأقسام والشاشات المسموح بدخولها:
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {ASSIGNABLE_EMPLOYEE_NAVS.map((item) => {
                      const allowed = allowedNavs.includes(item.id);
                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleAccountNav(account, item.id)}
                          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium flex items-center gap-1.5 text-right transition-colors ${
                            allowed
                              ? 'bg-emerald-700 text-white border-emerald-700'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${
                              allowed ? 'bg-white/20 text-white' : 'border border-slate-300'
                            }`}
                          >
                            {allowed && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span className="truncate">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
        </>
      )}
    </div>
  );
}
