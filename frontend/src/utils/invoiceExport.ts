import { invoiceApi } from '../api';

const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1122;

let fontsReadyPromise: Promise<void> | null = null;

function ensureInvoiceFontsLoaded(): Promise<void> {
  if (fontsReadyPromise) return fontsReadyPromise;
  fontsReadyPromise = (async () => {
    if (document.fonts) {
      try {
        await Promise.all([
          document.fonts.load('400 16px "NRT Kurdish"', 'کۆمپانیای ئۆردەر سەنتەر'),
          document.fonts.load('400 16px "NRT"', 'شركة أوردر سنتر'),
          document.fonts.load('400 16px "Noto Sans Arabic"', '۰۱۲۳۷۸۹'),
          document.fonts.load('400 14px "Inter"', 'OrderCenter 123'),
          document.fonts.load('600 14px "Inter"', 'OrderCenter 123'),
          document.fonts.load('700 14px "Inter"', 'OrderCenter 123'),
        ]);
        await document.fonts.ready;
      } catch {}
    }
  })();
  return fontsReadyPromise;
}

export interface InvoicePdfOptions {
  title?: string;
  includeBlob?: boolean;
  includeBase64?: boolean;
}

export const WHATSAPP_PDF_OPTIONS: InvoicePdfOptions = {
  includeBlob: false,
  includeBase64: true,
};

function base64ToPdfBlob(base64: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: 'application/pdf' });
}

/**
 * Serializes any rendered A4 `[data-invoice-page="true"]` DOM container (Invoice or Financial Report)
 * into clean self-contained HTML for the unified backend Chromium vector PDF renderer.
 * Preserves exact DOM text, Kurdish Sorani Unicode codepoints, RTL/BiDi attributes, inline styles,
 * and pagination without touching html2canvas.
 */
export function serializeElementForPdf(sourceEl: HTMLElement): string {
  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.style.transform = 'none';
  clone.style.margin = '0';
  clone.style.gap = '0';
  clone.style.boxShadow = 'none';

  const pageNodes = clone.matches('[data-invoice-page="true"]')
    ? [clone]
    : Array.from(clone.querySelectorAll<HTMLElement>('[data-invoice-page="true"]'));

  for (const page of pageNodes) {
    page.style.width = `${A4_WIDTH_PX}px`;
    page.style.minWidth = `${A4_WIDTH_PX}px`;
    page.style.maxWidth = `${A4_WIDTH_PX}px`;
    page.style.height = `${A4_HEIGHT_PX}px`;
    page.style.minHeight = `${A4_HEIGHT_PX}px`;
    page.style.maxHeight = `${A4_HEIGHT_PX}px`;
    page.style.margin = '0';
    page.style.boxShadow = 'none';
    page.style.border = 'none';
    page.style.transform = 'none';
  }

  return clone.outerHTML;
}

/**
 * Generates a true vector A4 PDF with embedded Noto Sans Arabic + Inter fonts via the unified
 * backend Chromium (HarfBuzz + ICU BiDi) rendering engine.
 * Used identically for Invoice Download, Preview Export, WhatsApp Attachments, and Financial Reports.
 */
export async function generateInvoicePdfBlob(
  sourceEl: HTMLElement,
  filename: string,
  options: InvoicePdfOptions = {}
): Promise<{ blob: Blob; filename: string; base64: string }> {
  const { includeBlob = true, title } = options;
  await ensureInvoiceFontsLoaded();

  const safeFile = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  const html = serializeElementForPdf(sourceEl);

  const res = await invoiceApi.renderPdfFromHtml({
    html,
    filename: safeFile,
    title: title || safeFile.replace(/\.pdf$/i, ''),
  });

  const base64: string = res?.pdfBase64 || '';
  if (!base64 || base64.length < 100) {
    throw new Error('Server returned an empty PDF document.');
  }

  const blob = includeBlob ? base64ToPdfBlob(base64) : new Blob([], { type: 'application/pdf' });
  return {
    blob,
    filename: res?.filename || safeFile,
    base64,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

/**
 * Downloads a true vector A4 PDF matching the rendered InvoiceDocument or InvoiceReportView preview.
 */
export async function downloadInvoicePdf(sourceEl: HTMLElement, filename: string): Promise<void> {
  const { blob, filename: safeFile } = await generateInvoicePdfBlob(sourceEl, filename, {
    includeBlob: true,
    includeBase64: true,
  });
  triggerBlobDownload(blob, safeFile);
}

/**
 * Prints every `[data-invoice-page="true"]` A4 page cleanly on exact A4 paper
 * with embedded Noto Sans Arabic Kurdish typography, zero dashboard chrome, and zero blank extra pages.
 */
export async function printInvoiceElement(sourceEl: HTMLElement, title = 'Invoice'): Promise<void> {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '210mm';
  iframe.style.height = '297mm';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.style.transform = 'none';
  clone.style.margin = '0';
  clone.style.gap = '0';
  clone.style.boxShadow = 'none';

  const clonedPages = clone.matches('[data-invoice-page="true"]')
    ? [clone]
    : Array.from(clone.querySelectorAll<HTMLElement>('[data-invoice-page="true"]'));
  for (const page of clonedPages) {
    page.style.width = '';
    page.style.minWidth = '';
    page.style.maxWidth = '';
    page.style.height = '';
    page.style.minHeight = '';
    page.style.maxHeight = '';
    page.style.margin = '0';
    page.style.boxShadow = 'none';
    page.style.border = 'none';
  }

  const imgs = Array.from(clone.querySelectorAll('img'));
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src && src.startsWith('/')) {
      img.setAttribute('src', `${window.location.origin}${src}`);
    }
  }

  const origin = window.location.origin;

  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${title.replace(/</g, '&lt;')}</title>
  <style>
    @font-face {
      font-family: 'NRT Kurdish';
      src: url('${origin}/fonts/NRT-Reg.ttf') format('truetype');
      font-weight: 100 900;
      font-style: normal;
      font-display: block;
      unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF;
    }
    @font-face {
      font-family: 'NRT';
      src: url('${origin}/fonts/NRT-Reg.ttf') format('truetype');
      font-weight: 100 900;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Noto Sans Arabic';
      src: url('${origin}/fonts/NotoSansArabic-Regular.ttf') format('truetype');
      font-weight: 400;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Noto Sans Arabic';
      src: url('${origin}/fonts/NotoSansArabic-SemiBold.ttf') format('truetype');
      font-weight: 600;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Noto Sans Arabic';
      src: url('${origin}/fonts/NotoSansArabic-Bold.ttf') format('truetype');
      font-weight: 700 900;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Inter';
      src: url('${origin}/fonts/Inter-Regular.ttf') format('truetype');
      font-weight: 400 500;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Inter';
      src: url('${origin}/fonts/Inter-SemiBold.ttf') format('truetype');
      font-weight: 600;
      font-style: normal;
      font-display: block;
    }
    @font-face {
      font-family: 'Inter';
      src: url('${origin}/fonts/Inter-Bold.ttf') format('truetype');
      font-weight: 700 900;
      font-style: normal;
      font-display: block;
    }
    @page {
      size: portrait;
      margin: 0 !important;
    }
    * {
      box-sizing: border-box !important;
    }
    html, body {
      width: 100% !important;
      margin: 0 !important;
      padding: 0 !important;
      background: #ffffff !important;
      font-family: 'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    [dir="rtl"], [data-kurdish-notes="true"] {
      letter-spacing: 0 !important;
      font-feature-settings: "kern" 1, "liga" 1, "calt" 1;
    }
    [data-kurdish-notes="true"] {
      line-height: 1.85 !important;
      unicode-bidi: plaintext !important;
      white-space: pre-wrap !important;
      word-break: break-word !important;
    }
    [data-invoice-document="true"] {
      display: block !important;
      width: 100% !important;
      gap: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
    }
    [data-invoice-page="true"] {
      position: relative !important;
      width: 100vw !important;
      min-width: 100vw !important;
      max-width: 100vw !important;
      height: calc(100vh - 0.5px) !important;
      min-height: calc(100vh - 0.5px) !important;
      max-height: calc(100vh - 0.5px) !important;
      margin: 0 !important;
      box-shadow: none !important;
      border: none !important;
      overflow: hidden !important;
      page-break-after: always;
      break-after: page;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    [data-invoice-page="true"]:last-child {
      page-break-after: auto;
      break-after: auto;
    }
    [data-invoice-bg="true"] {
      position: absolute !important;
      top: -1px !important;
      left: -1px !important;
      width: calc(100% + 2px) !important;
      height: calc(100% + 2px) !important;
      max-width: none !important;
      max-height: none !important;
      object-fit: fill !important;
    }
  </style>
</head>
<body>${clone.outerHTML}</body>
</html>`);
  doc.close();

  await new Promise<void>((resolve) => {
    const finish = async () => {
      try {
        if (doc.fonts) {
          await Promise.all([
            doc.fonts.load('400 16px "NRT Kurdish"', 'کۆمپانیای ئۆردەر سەنتەر'),
            doc.fonts.load('400 16px "NRT"', 'شركة أوردر سنتر'),
            doc.fonts.load('400 16px "Noto Sans Arabic"', '۰۱۲۳۷۸۹'),
            doc.fonts.load('400 14px "Inter"', 'OrderCenter 123'),
          ]).catch(() => {});
          await doc.fonts.ready;
        }
        const iframeImgs = Array.from(doc.querySelectorAll('img'));
        await Promise.all(
          iframeImgs.map(
            (img) =>
              new Promise<void>((res) => {
                if (img.complete && img.naturalWidth > 0) return res();
                img.addEventListener('load', () => res(), { once: true });
                img.addEventListener('error', () => res(), { once: true });
                setTimeout(res, 2500);
              })
          )
        );
      } catch {}
      setTimeout(resolve, 200);
    };
    if (doc.readyState === 'complete') {
      finish();
    } else {
      iframe.onload = () => finish();
      setTimeout(resolve, 1500);
    }
  });

  const win = iframe.contentWindow;
  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 500);
  };
  win.onafterprint = cleanup;
  win.focus();
  win.print();
  setTimeout(cleanup, 15000);
}
