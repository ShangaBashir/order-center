import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;

let fontsReadyPromise: Promise<void> | null = null;

function ensureInvoiceFontsLoaded(): Promise<void> {
  if (fontsReadyPromise) return fontsReadyPromise;
  fontsReadyPromise = (async () => {
    if (document.fonts) {
      try {
        await Promise.all([
          document.fonts.load('400 16px "NRT Kurdish"', 'کوردی'),
          document.fonts.load('700 16px "NRT Kurdish"', 'کوردی'),
          document.fonts.load('400 16px "NRT"', 'کوردی'),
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

async function waitForAssets(container: HTMLElement) {
  await ensureInvoiceFontsLoaded();
  const imgs = Array.from(container.querySelectorAll('img'));
  const pendingImgs = imgs.filter((img) => !(img.complete && img.naturalWidth > 0));
  if (pendingImgs.length === 0) return;
  await Promise.all(
    pendingImgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) return resolve();
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 2000);
        })
    )
  );
}

export interface InvoicePdfOptions {
  scale?: number;
  imageFormat?: 'PNG' | 'JPEG';
  jpegQuality?: number;
  includeBlob?: boolean;
  includeBase64?: boolean;
}

/**
 * Fast, compact preset for instant WhatsApp PDF delivery (~120–200 KB per page,
 * crisp browser-shaped Kurdish text, ~5–10x faster render & upload than PNG@2.5x).
 */
export const WHATSAPP_PDF_OPTIONS: InvoicePdfOptions = {
  scale: 1.5,
  imageFormat: 'JPEG',
  jpegQuality: 0.85,
  includeBlob: false,
  includeBase64: true,
};

/**
 * Generates an exact A4 PDF matching the rendered InvoiceDocument preview.
 * Renders each `[data-invoice-page="true"]` A4 sheet individually at exact 794x1123px
 * so multi-page invoices keep crisp headers and footers on every PDF page with zero slicing artifacts.
 */
export async function generateInvoicePdfBlob(
  sourceEl: HTMLElement,
  filename: string,
  options: InvoicePdfOptions = {}
): Promise<{ blob: Blob; filename: string; base64: string }> {
  const {
    scale = 2,
    imageFormat = 'JPEG',
    jpegQuality = 0.92,
    includeBlob = true,
    includeBase64 = true,
  } = options;

  const pageNodes = Array.from(
    sourceEl.querySelectorAll<HTMLElement>('[data-invoice-page="true"]')
  );
  const targets = pageNodes.length > 0 ? pageNodes : [sourceEl];

  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const wrapper = document.createElement('div');
  wrapper.style.position = 'fixed';
  wrapper.style.left = '-10000px';
  wrapper.style.top = '0';
  wrapper.style.width = `${A4_WIDTH_PX}px`;
  wrapper.style.backgroundColor = '#ffffff';
  wrapper.style.zIndex = '-1';
  wrapper.style.pointerEvents = 'none';
  document.body.appendChild(wrapper);

  // Guard against Tailwind Preflight (`img { display: block }`) breaking html2canvas's
  // internal FontMetrics baseline probe, which otherwise shifts all rendered text downward.
  const baselineFixStyle = document.createElement('style');
  baselineFixStyle.setAttribute('data-html2canvas-baseline-fix', 'true');
  baselineFixStyle.textContent = `
    body > div > img[width="1"][height="1"],
    img[src^="data:image/gif;base64,R0lGODlhAQAB"] {
      display: inline-block !important;
      vertical-align: baseline !important;
    }
  `;
  document.head.appendChild(baselineFixStyle);

  try {
    for (let i = 0; i < targets.length; i++) {
      wrapper.innerHTML = '';
      const clone = targets[i].cloneNode(true) as HTMLElement;
      clone.style.transform = 'none';
      clone.style.margin = '0';
      clone.style.boxShadow = 'none';
      clone.style.border = 'none';
      clone.style.width = `${A4_WIDTH_PX}px`;
      clone.style.height = `${A4_HEIGHT_PX}px`;
      wrapper.appendChild(clone);

      await waitForAssets(clone);
      const canvas = await html2canvas(clone, {
        scale,
        useCORS: true,
        allowTaint: false,
        backgroundColor: '#ffffff',
        width: A4_WIDTH_PX,
        height: A4_HEIGHT_PX,
        windowWidth: A4_WIDTH_PX,
        windowHeight: A4_HEIGHT_PX,
        logging: false,
        onclone: (clonedDoc) => {
          const clonedFix = clonedDoc.createElement('style');
          clonedFix.textContent = `
            body > div > img[width="1"][height="1"],
            img[src^="data:image/gif;base64,R0lGODlhAQAB"] {
              display: inline-block !important;
              vertical-align: baseline !important;
            }
          `;
          clonedDoc.head.appendChild(clonedFix);
        },
      });

      const imgData =
        imageFormat === 'JPEG'
          ? canvas.toDataURL('image/jpeg', jpegQuality)
          : canvas.toDataURL('image/png');
      if (i > 0) pdf.addPage();
      pdf.addImage(imgData, imageFormat, 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
    }

    const safeFile = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
    const blob = includeBlob ? pdf.output('blob') : new Blob([], { type: 'application/pdf' });
    let base64 = '';
    if (includeBase64) {
      const dataUri = pdf.output('datauristring');
      base64 = dataUri.includes(',') ? dataUri.split(',')[1] : dataUri;
    }
    return { blob, filename: safeFile, base64 };
  } finally {
    if (baselineFixStyle.parentNode) document.head.removeChild(baselineFixStyle);
    if (wrapper.parentNode) document.body.removeChild(wrapper);
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Downloads an exact A4 PDF matching the rendered InvoiceDocument preview.
 */
export async function downloadInvoicePdf(sourceEl: HTMLElement, filename: string): Promise<void> {
  const { blob, filename: safeFile } = await generateInvoicePdfBlob(sourceEl, filename, {
    scale: 2,
    imageFormat: 'JPEG',
    jpegQuality: 0.92,
    includeBlob: true,
    includeBase64: false,
  });
  triggerBlobDownload(blob, safeFile);
}

/**
 * Prints every `[data-invoice-page="true"]` A4 page cleanly on exact A4 paper
 * with zero dashboard chrome, zero cut-off lines, and zero blank extra pages.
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

  // Strip fixed screen-preview pixel dimensions so print CSS fills 100% edge-to-edge on any portrait paper (A4 or Letter)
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

  // Ensure absolute URLs for all images (background & logo) inside the print iframe
  const imgs = Array.from(clone.querySelectorAll('img'));
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src && src.startsWith('/')) {
      img.setAttribute('src', `${window.location.origin}${src}`);
    }
  }

  const fontUrl = `${window.location.origin}/fonts/NRT-Reg.ttf`;

  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${title.replace(/</g, '&lt;')}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&display=swap" rel="stylesheet" />
  <style>
    @font-face {
      font-family: 'NRT';
      src: url('${fontUrl}') format('truetype');
      font-weight: 100 900;
      font-style: normal;
      font-display: swap;
    }
    @font-face {
      font-family: 'NRT Kurdish';
      src: url('${fontUrl}') format('truetype');
      font-weight: 100 900;
      font-style: normal;
      font-display: swap;
      unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF;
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
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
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
            doc.fonts.load('400 16px "NRT Kurdish"', 'کوردی'),
            doc.fonts.load('700 16px "NRT Kurdish"', 'کوردی'),
            doc.fonts.load('400 16px "NRT"', 'کوردی'),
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
      setTimeout(resolve, 250);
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
  // Fallback cleanup if browser doesn't fire onafterprint
  setTimeout(cleanup, 15000);
}
