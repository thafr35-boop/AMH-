/**
 * Prints a standalone HTML document reliably inside BOTH web iframes (AI Studio)
 * and Windows Desktop EXE (Edge --app mode) without using `window.open()`, which
 * is frequently blocked or swallows print jobs in embedded frames.
 */
export function printHtmlDocument(html: string): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;

  const existing = document.getElementById('amh-hidden-html-print-frame');
  if (existing && existing.parentNode) {
    existing.parentNode.removeChild(existing);
  }

  const iframe = document.createElement('iframe');
  iframe.id = 'amh-hidden-html-print-frame';
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '1px';
  iframe.style.height = '1px';
  iframe.style.opacity = '0.01';
  iframe.style.border = '0';
  iframe.style.pointerEvents = 'none';
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  const win = iframe.contentWindow;
  if (!doc || !win) {
    iframe.remove();
    return false;
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    try {
      win.removeEventListener('afterprint', cleanup);
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      } catch {
        // ignore
      }
    }, 300);
  };

  try {
    win.addEventListener('afterprint', cleanup);
  } catch {
    // ignore
  }

  // Strip any inline window.onload=window.print scripts so we trigger print cleanly once painted
  const cleanHtml = html.replace(
    /<script[^>]*>[\s\S]*?window\.print\(\)[\s\S]*?<\/script>/gi,
    ''
  );

  doc.open();
  doc.write(cleanHtml);
  doc.close();

  const triggerPrint = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try {
          win.focus();
          win.print();
        } catch {
          try {
            window.print();
          } catch {
            // ignore
          }
        }
      });
    });
    // Safety cleanup after 60s if browser doesn't fire afterprint
    setTimeout(cleanup, 60_000);
  };

  if (doc.readyState === 'complete') {
    setTimeout(triggerPrint, 60);
  } else {
    iframe.onload = () => setTimeout(triggerPrint, 60);
    setTimeout(triggerPrint, 400);
  }

  return true;
}
