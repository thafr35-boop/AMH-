import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Pencil, Plus, Search, X } from 'lucide-react';
import { focusNextErpField } from '../lib/enterKeyNavigation';

export interface SearchableOption {
  value: string;
  label: string;
  subLabel?: string;
  meta?: string;
  keywords?: string;
}

export interface SearchableSelectHandle {
  openAndFocus: () => void;
  focusTrigger: () => void;
}

interface Props {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyOptionLabel?: string;
  emptyResultText?: string;
  onCreateNew?: (query: string) => void;
  createNewLabel?: (query: string) => string;
  onEditOption?: (value: string) => void;
  disabled?: boolean;
  className?: string;
  /** Optional data attribute for programmatic row/column Enter focus */
  triggerDataAttr?: Record<string, string>;
  /** Optional custom classes appended to the trigger button (e.g. h-11 rounded-xl) */
  triggerClassName?: string;
  /** Move to next ERP field automatically after selecting an option via Enter (default true) */
  advanceOnEnterSelect?: boolean;
  /** Optional custom callback to focus the exact next field after selection or Enter */
  onSelectAdvance?: () => void;
}

export const SearchableSelect = forwardRef<SearchableSelectHandle, Props>(function SearchableSelect(
  {
    options,
    value,
    onChange,
    placeholder = 'اختر...',
    searchPlaceholder = 'ابحث...',
    emptyOptionLabel,
    emptyResultText = 'لا توجد نتائج مطابقة للبحث',
    onCreateNew,
    createNewLabel,
    onEditOption,
    disabled = false,
    className = '',
    triggerDataAttr,
    triggerClassName = '',
    advanceOnEnterSelect = true,
    onSelectAdvance,
  },
  ref
) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [arrowNavigated, setArrowNavigated] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useImperativeHandle(
    ref,
    () => ({
      openAndFocus: () => {
        if (disabled) return;
        setOpen(true);
        const focusInput = () => {
          if (inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
          }
        };
        window.requestAnimationFrame(focusInput);
        window.setTimeout(focusInput, 35);
      },
      focusTrigger: () => {
        triggerRef.current?.focus();
      },
    }),
    [disabled]
  );

  const selectedOption = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value]
  );

  const normalizeSearch = (raw: string) =>
    (raw || '')
      .trim()
      .toLowerCase()
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/[أإآٱ]/g, 'ا')
      .replace(/ة/g, 'ه')
      .replace(/ى/g, 'ي')
      .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
      .replace(/\s+/g, ' ');

  const filtered = useMemo(() => {
    const q = normalizeSearch(query);
    if (!q) return options;
    const tokens = q.split(' ').filter(Boolean);
    return options.filter((opt) => {
      const hay = normalizeSearch(
        [opt.label, opt.subLabel, opt.meta, opt.keywords].filter(Boolean).join(' ')
      );
      return tokens.every((tok) => hay.includes(tok));
    });
  }, [options, query]);

  useEffect(() => {
    setHighlightedIdx(0);
    setArrowNavigated(false);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mousedown', handleOutside);
    };
  }, [open]);

  const advanceToNextField = () => {
    if (!advanceOnEnterSelect) return;
    if (onSelectAdvance) {
      window.requestAnimationFrame(() => {
        onSelectAdvance();
      });
      return;
    }
    if (triggerRef.current) {
      const triggerEl = triggerRef.current;
      window.requestAnimationFrame(() => {
        focusNextErpField(triggerEl);
      });
    }
  };

  const handleSelect = (val: string, advanceNext = false) => {
    onChange(val);
    setOpen(false);
    setQuery('');
    if (advanceNext) {
      advanceToNextField();
    }
  };

  const handleTriggerCreateNew = () => {
    if (!onCreateNew) return;
    const typed = query.trim();
    setOpen(false);
    setQuery('');
    onCreateNew(typed);
  };

  const resolvedCreateLabel = (q: string) => {
    if (createNewLabel) return createNewLabel(q);
    return q ? `إضافة "${q}" كحساب جديد` : 'إضافة جديد...';
  };

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        data-enter-focusable="true"
        {...(triggerDataAttr || {})}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey) {
              focusNextErpField(triggerRef.current, { reverse: true });
            } else if (value && !open) {
              // If already selected, pressing Enter smoothly glides to the next field (ArrowDown/Space opens picker)
              advanceToNextField();
            } else {
              setOpen(true);
            }
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={`w-full px-3 py-2 text-xs bg-white border rounded-lg flex items-center justify-between gap-2 text-right transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-sky-600 ${
          open
            ? 'border-sky-600 ring-2 ring-sky-600/20'
            : 'border-slate-300 hover:border-slate-400'
        } ${triggerClassName}`}
      >
        <span
          className={`truncate ${
            selectedOption ? 'text-slate-900 font-medium' : 'text-slate-500'
          }`}
        >
          {selectedOption ? selectedOption.label : emptyOptionLabel || placeholder}
        </span>

        <span className="flex items-center gap-1 shrink-0">
          {value && emptyOptionLabel !== undefined && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="مسح الاختيار"
              onClick={(e) => {
                e.stopPropagation();
                handleSelect('');
              }}
              className="p-0.5 text-slate-400 hover:text-slate-700 rounded"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </span>
      </button>

      {open && (
        <div className="absolute z-50 mt-1 w-full min-w-[260px] bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-200 bg-slate-50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                data-enter-ignore="true"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.preventDefault();
                    setOpen(false);
                    setQuery('');
                    triggerRef.current?.focus();
                  } else if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setArrowNavigated(true);
                    setHighlightedIdx((prev) =>
                      Math.min(prev + 1, Math.max(0, filtered.length - 1))
                    );
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setArrowNavigated(true);
                    setHighlightedIdx((prev) => Math.max(0, prev - 1));
                  } else if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!query.trim() && !arrowNavigated && (value || emptyOptionLabel !== undefined)) {
                      setOpen(false);
                      advanceToNextField();
                    } else if (filtered.length > 0) {
                      const pick = filtered[Math.min(highlightedIdx, filtered.length - 1)];
                      handleSelect(pick.value, true);
                    } else if (onCreateNew) {
                      handleTriggerCreateNew();
                    }
                  }
                }}
                placeholder={searchPlaceholder}
                className="w-full pr-8 pl-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>

          <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
            {emptyOptionLabel !== undefined && !query.trim() && (
              <button
                type="button"
                onClick={() => handleSelect('', true)}
                className={`w-full px-3 py-2 text-right text-xs flex items-center justify-between gap-2 hover:bg-slate-50 ${
                  value === '' ? 'bg-sky-50/70 text-sky-800 font-semibold' : 'text-slate-600'
                }`}
              >
                <span className="truncate">{emptyOptionLabel}</span>
                {value === '' && <Check className="w-3.5 h-3.5 text-sky-700 shrink-0" />}
              </button>
            )}

            {filtered.length === 0 ? (
              <div className="px-3 py-3 text-center space-y-2">
                <div className="text-[11px] text-slate-500">{emptyResultText}</div>
                {onCreateNew && (
                  <button
                    type="button"
                    onClick={handleTriggerCreateNew}
                    className="w-full px-3 py-2 text-xs font-bold bg-sky-700 text-white rounded-lg hover:bg-sky-800 flex items-center justify-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{resolvedCreateLabel(query.trim())}</span>
                  </button>
                )}
              </div>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isHighlighted = idx === highlightedIdx;
                return (
                  <div
                    key={opt.value}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                    className={`w-full flex items-center justify-between gap-1 transition-colors ${
                      isSelected
                        ? 'bg-sky-50 text-sky-900 font-semibold'
                        : isHighlighted
                        ? 'bg-slate-100 text-slate-900'
                        : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelect(opt.value, true)}
                      className="flex-1 min-w-0 px-3 py-2 text-right text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{opt.label}</div>
                        {opt.subLabel && (
                          <div className="text-[11px] text-slate-500 truncate">{opt.subLabel}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {opt.meta && (
                          <span className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                            {opt.meta}
                          </span>
                        )}
                        {isSelected && <Check className="w-3.5 h-3.5 text-sky-700" />}
                      </div>
                    </button>
                    {onEditOption && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpen(false);
                          setQuery('');
                          onEditOption(opt.value);
                        }}
                        title="تعديل بيانات الحساب"
                        className="px-2 py-2 text-slate-500 hover:text-sky-700 shrink-0"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {onCreateNew && filtered.length > 0 && (
            <div className="p-1.5 border-t border-slate-200 bg-slate-50">
              <button
                type="button"
                onClick={handleTriggerCreateNew}
                className="w-full px-2.5 py-1.5 text-[11px] font-bold text-sky-700 hover:bg-sky-50 border border-dashed border-sky-300 rounded-lg flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{resolvedCreateLabel(query.trim())}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
