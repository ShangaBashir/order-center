import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;
const A4_WIDTH_PX = 794;

async function waitForAssets(container: HTMLElement) {
  if (document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }
  const imgs = Array.from(container.querySelectorAll('img'));
  await Promise.all(
    imgs.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete && img.naturalWidth > 0) return resolve();
          const done = () => resolve();
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', done, { once: true });
          setTimeout(done, 2500);
        })
    )
  );
}

/**
 * Downloads an exact A4 PDF matching the rendered InvoiceDocument preview.
 * Renders an unscaled off-screen clone at exact 794px (210mm) so mobile/scaled
 * previews never distort or clip the downloaded PDF.
 */
export async function downloadInvoicePdf(sourceEl: HTMLElement, filename: string): Promise<void> {
  const wrapper = document.createElement('div');
  wrapper.style.position = 'fixed';
  wrapper.style.left = '-10000px';
  wrapper.style.top = '0';
  wrapper.style.width = `${A4_WIDTH_PX}px`;
  wrapper.style.backgroundColor = '#ffffff';
  wrapper.style.zIndex = '-1';
  wrapper.style.pointerEvents = 'none';

  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.style.transform = 'none';
  clone.style.margin = '0';
  clone.style.boxShadow = 'none';
  clone.style.width = `${A4_WIDTH_PX}px`;
  wrapper.appendChild(clone);
  document.body.appendChild(wrapper);

  try {
    await waitForAssets(clone);
    const canvas = await html2canvas(clone, {
      scale: 2.5,
      useCORS: true,
      allowTaint: false,
      backgroundColor: '#ffffff',
      width: A4_WIDTH_PX,
      windowWidth: A4_WIDTH_PX,
      logging: false,
    });

    const imgData = canvas.toDataURL('image/png');
    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    const imgHeightMm = (canvas.height * A4_WIDTH_MM) / canvas.width;

    // Fit cleanly on a single A4 page if within 3mm tolerance (prevents blank page 2)
    if (imgHeightMm <= A4_HEIGHT_MM + 3) {
      const renderHeight = Math.min(imgHeightMm, A4_HEIGHT_MM);
      pdf.addImage(imgData, 'PNG', 0, 0, A4_WIDTH_MM, renderHeight, undefined, 'FAST');
    } else {
      // Multi-page invoice (many product rows): slice cleanly across A4 pages
      let remainingMm = imgHeightMm;
      let offsetMm = 0;
      let page = 0;
      while (remainingMm > 2) {
        if (page > 0) pdf.addPage();
        pdf.addImage(imgData, 'PNG', 0, -offsetMm, A4_WIDTH_MM, imgHeightMm, undefined, 'FAST');
        offsetMm += A4_HEIGHT_MM;
        remainingMm -= A4_HEIGHT_MM;
        page++;
      }
    }

    const safeFile = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
    pdf.save(safeFile);
  } finally {
    document.body.removeChild(wrapper);
  }
}

/**
 * Prints the InvoiceDocument on exact A4 paper with zero dashboard chrome and zero blank pages.
 */
export async function printInvoiceElement(sourceEl: HTMLElement, title = 'Invoice'): Promise<void> {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const doc = iframe.contentDocument || iframe.contentWindow?.document;
  if (!doc || !iframe.contentWindow) {
    document.body.removeChild(iframe);
    return;
  }

  const clone = sourceEl.cloneNode(true) as HTMLElement;
  clone.style.transform = 'none';
  clone.style.margin = '0 auto';
  clone.style.boxShadow = 'none';

  // Ensure absolute URL for logo image inside iframe
  const imgs = Array.from(clone.querySelectorAll('img'));
  for (const img of imgs) {
    const src = img.getAttribute('src');
    if (src && src.startsWith('/')) {
      img.setAttribute('src', `${window.location.origin}${src}`);
    }
  }

  doc.open();
  doc.write(`<!DOCTYPE html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${title.replace(/</g, '&lt;')}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800&family=Noto+Sans+Arabic:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
  <style>
    @page {
      size: A4 portrait;
      margin: 0;
    }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    [data-invoice-sheet="true"] {
      width: 210mm !important;
      min-height: 297mm !important;
      margin: 0 !important;
      box-shadow: none !important;
      page-break-after: avoid;
    }
  </style>
</head>
<body>${clone.outerHTML}</body>
</html>`);
  doc.close();

  await new Promise<void>((resolve) => {
    const finish = async () => {
      try {
        if (doc.fonts && doc.fonts.ready) {
          await doc.fonts.ready;
        }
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
