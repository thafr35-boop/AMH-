/**
 * Global Professional ERP Enter-Key Navigation Engine
 *
 * Makes pressing Enter anywhere in the ERP glide smoothly from one input field
 * to the next (auto-selecting text/numbers for instant typing), just like
 * desktop accounting systems (Onyx Pro / Al-Ameen / QuickBooks).
 *
 * Shortcuts:
 * - Enter: Move to next field (prevents premature form submit)
 * - Shift + Enter: Move to previous field (or insert newline inside <textarea>)
 * - Ctrl + Enter: Submit the active form immediately
 *
 * Opt-in / Opt-out attributes:
 * - data-enter-scope="true": Explicit container boundary for field traversal
 * - data-enter-skip="true": Skip helper buttons / delete buttons / search filters
 * - data-enter-ignore="true": Let component handle Enter completely on its own
 * - data-enter-newline="true": Allow Enter to insert newline in <textarea> (e.g. message templates)
 * - data-enter-focusable="true": Allow custom interactive controls (e.g. SearchableSelect) to receive Enter focus
 */

const FOCUSABLE_FIELD_SELECTOR = [
  'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="checkbox"]):not([type="radio"]):not([disabled]):not([readonly])',
  'select:not([disabled])',
  'textarea:not([disabled]):not([readonly])',
  '[data-enter-focusable="true"]:not([disabled])',
].join(', ');

function isElementVisible(el: HTMLElement): boolean {
  if (!el || !el.isConnected) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el.tabIndex === -1 && el.getAttribute('data-enter-focusable') !== 'true') return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.pointerEvents === 'none') {
    return false;
  }
  const rects = el.getClientRects();
  return rects.length > 0 && rects[0].width > 0 && rects[0].height > 0;
}

export function focusAndSelectField(el: HTMLElement | null | undefined): boolean {
  if (!el || !el.isConnected) return false;
  try {
    el.focus({ preventScroll: false });
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  } catch {
    try {
      el.focus();
    } catch {
      return false;
    }
  }

  if (el instanceof HTMLInputElement) {
    const selectableTypes = new Set(['text', 'number', 'tel', 'email', 'search', 'url', 'password']);
    if (selectableTypes.has((el.type || 'text').toLowerCase())) {
      window.requestAnimationFrame(() => {
        try {
          if (document.activeElement === el) {
            el.select();
          }
        } catch {
          // Some browsers restrict select() on certain input types
        }
      });
    }
  } else if (el instanceof HTMLTextAreaElement) {
    window.requestAnimationFrame(() => {
      try {
        if (document.activeElement === el) {
          el.select();
        }
      } catch {
        // Ignore selection error
      }
    });
  }
  return true;
}

export function focusErpSelector(
  selector: string,
  root: ParentNode = document,
  retries = 3
): void {
  const attempt = (left: number) => {
    const el = root.querySelector<HTMLElement>(selector);
    if (el && isElementVisible(el)) {
      focusAndSelectField(el);
      return;
    }
    if (left > 0) {
      window.requestAnimationFrame(() => attempt(left - 1));
    }
  };
  window.requestAnimationFrame(() => attempt(retries));
}

function resolveTraversalScope(el: HTMLElement): Element {
  return (
    el.closest('[data-enter-scope="true"]') ||
    el.closest('form') ||
    el.closest('[role="dialog"]') ||
    el.closest('.fixed.inset-0') ||
    el.closest('main') ||
    document.body
  );
}

function getOrderedScopeFields(scope: Element): HTMLElement[] {
  const nodes = Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_FIELD_SELECTOR));
  return nodes.filter((node) => {
    if (node.closest('[data-enter-skip="true"]')) return false;
    if (node.getAttribute('data-enter-skip') === 'true') return false;
    return isElementVisible(node);
  });
}

export function focusNextErpField(
  current: HTMLElement | null | undefined,
  options?: { reverse?: boolean; scope?: Element | null }
): boolean {
  if (!current) return false;
  const scope = options?.scope || resolveTraversalScope(current);
  const fields = getOrderedScopeFields(scope);
  if (fields.length === 0) return false;

  let idx = fields.indexOf(current);
  if (idx === -1) {
    // Current element might be inside a wrapper or was skipped; find its closest document-order neighbor
    const posFlag = options?.reverse
      ? Node.DOCUMENT_POSITION_PRECEDING
      : Node.DOCUMENT_POSITION_FOLLOWING;
    const candidate = options?.reverse
      ? [...fields].reverse().find((f) => Boolean(current.compareDocumentPosition(f) & posFlag))
      : fields.find((f) => Boolean(current.compareDocumentPosition(f) & posFlag));
    if (candidate) return focusAndSelectField(candidate);
    return false;
  }

  const nextIdx = options?.reverse ? idx - 1 : idx + 1;
  if (nextIdx >= 0 && nextIdx < fields.length) {
    return focusAndSelectField(fields[nextIdx]);
  }

  // If moving forward past the very last field inside a <form>, focus the primary submit button
  if (!options?.reverse) {
    const form = current.closest('form');
    if (form) {
      const submitBtn = form.querySelector<HTMLElement>(
        'button[type="submit"]:not([disabled]), input[type="submit"]:not([disabled])'
      );
      if (submitBtn && isElementVisible(submitBtn)) {
        submitBtn.focus();
        submitBtn.scrollIntoView({ block: 'nearest' });
        return true;
      }
    }
  }

  return false;
}

export function installGlobalEnterNavigation(): () => void {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return;
    if (e.isComposing || e.defaultPrevented) return;

    const target = e.target as HTMLElement | null;
    if (!target || !(target instanceof HTMLElement)) return;

    // Ctrl + Enter => Instant ERP Save / Submit enclosing form
    if (e.ctrlKey || e.metaKey) {
      const form = target.closest('form');
      if (form) {
        e.preventDefault();
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit();
        } else {
          const submitBtn = form.querySelector<HTMLButtonElement>(
            'button[type="submit"]:not([disabled])'
          );
          submitBtn?.click();
        }
      }
      return;
    }

    if (e.altKey) return;
    if (target.closest('[data-enter-ignore="true"]')) return;
    if (target.isContentEditable) return;

    const tag = target.tagName.toUpperCase();

    // Preserve native Enter on buttons, links, menu options, and custom comboboxes
    if (
      tag === 'BUTTON' ||
      tag === 'A' ||
      target.getAttribute('role') === 'button' ||
      target.getAttribute('role') === 'option' ||
      target.getAttribute('role') === 'menuitem'
    ) {
      return;
    }

    if (tag === 'INPUT') {
      const inputType = ((target as HTMLInputElement).type || 'text').toLowerCase();
      if (
        inputType === 'submit' ||
        inputType === 'button' ||
        inputType === 'reset' ||
        inputType === 'file' ||
        inputType === 'checkbox' ||
        inputType === 'radio'
      ) {
        return;
      }
      // If an autocomplete combobox dropdown is actively expanded, let it handle Enter
      if (
        target.getAttribute('role') === 'combobox' &&
        target.getAttribute('aria-expanded') === 'true'
      ) {
        return;
      }
      // Do not hijack standalone search bars outside data-entry forms/tables unless explicitly scoped
      if (
        inputType === 'search' &&
        !target.closest('form') &&
        !target.closest('[data-enter-scope="true"]')
      ) {
        return;
      }
    }

    if (tag === 'TEXTAREA') {
      // Shift+Enter or message-template editors allow normal newlines
      if (e.shiftKey || target.getAttribute('data-enter-newline') === 'true') {
        return;
      }
    }

    if (tag !== 'INPUT' && tag !== 'SELECT' && tag !== 'TEXTAREA') {
      return;
    }

    // Check explicit target jump selector if defined on the field
    const explicitNext = target.getAttribute('data-enter-next');
    if (explicitNext && !e.shiftKey) {
      e.preventDefault();
      focusErpSelector(explicitNext);
      return;
    }

    // Move smoothly to next (or previous with Shift+Enter) field inside current form/modal/screen
    const moved = focusNextErpField(target, { reverse: e.shiftKey });
    if (moved) {
      e.preventDefault();
    } else if (tag === 'INPUT' && target.closest('form')) {
      // Even if no next field found, prevent accidental premature form submission on plain Enter
      e.preventDefault();
    }
  };

  document.addEventListener('keydown', handleKeyDown, false);
  return () => {
    document.removeEventListener('keydown', handleKeyDown, false);
  };
}
