import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import PDFDocument from 'pdfkit';
import { IInvoice } from '../models/Invoice';
import WebsiteContent from '../models/WebsiteContent';
import mongoose from 'mongoose';
import { memoryStore } from '../memoryStore';

const A4_W = 595.28; // 210mm in PDF points
const A4_H = 841.89; // 297mm in PDF points

const ASSETS_DIR = path.join(__dirname, '../../assets');
const FONT_NRT_PATH = path.join(ASSETS_DIR, 'NRT-Reg.ttf');
const BG_IMG_PATH = path.join(ASSETS_DIR, 'invoice-bg.png');
const LOGO_IMG_PATH = path.join(ASSETS_DIR, 'invoice-logo.png');
export const INVOICE_PDF_STORAGE_DIR = path.join(__dirname, '../../uploads/invoices');

interface PdfBusinessInfo {
  companyNameEn: string;
  descriptionKu: string;
  phonesLine: string;
  addressKu: string;
}

const DEFAULT_BIZ: PdfBusinessInfo = {
  companyNameEn: 'OrderCenter',
  descriptionKu: 'کڕین و هێنانەوەی کاڵاکانتان لە چین و وێبسایتە جیهانییەکان',
  phonesLine: '0770-156-6233 --- 0751-194-6651',
  addressKu: 'ناونیشان/ سلێمانی - بەختیاری تازە - خوار زانکۆی پۆلەتەکنیکی سلێمانی - خوار فەلافیلۆ',
};

const fmtUsdClean = (n: number): string => {
  const num = Number(n) || 0;
  const rounded = Math.round(num * 1000) / 1000;
  if (Number.isInteger(rounded)) return rounded.toLocaleString('en-US');
  return rounded.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
};

const formatDateDDMMYYYY = (raw?: string): string => {
  const trimmed = (raw || '').trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (iso) return `${iso[3]}/${iso[2]}/${iso[1]}`;
  const d = new Date(trimmed);
  if (!isNaN(d.getTime())) {
    const day = String(d.getDate()).padStart(2, '0');
    const month = String(d.getMonth() + 1).padStart(2, '0');
    return `${day}/${month}/${d.getFullYear()}`;
  }
  return trimmed || '—';
};

const hasRtlChars = (s: string): boolean => /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/.test(s || '');

async function loadBusinessInfo(): Promise<PdfBusinessInfo> {
  try {
    let general: any = null;
    if (mongoose.connection.readyState === 1) {
      const doc: any = await WebsiteContent.findOne({ contentKey: 'main_website_content' }).lean();
      general = doc?.general;
    } else {
      general = (memoryStore.getWebsiteContent() as any)?.general;
    }
    if (general) {
      const phones = [general.phone, general.secondaryPhone]
        .map((p: any) => String(p || '').trim().replace(/\s+/g, '-'))
        .filter(Boolean);
      return {
        companyNameEn: general.companyName?.en || DEFAULT_BIZ.companyNameEn,
        descriptionKu: DEFAULT_BIZ.descriptionKu,
        phonesLine: phones.length >= 2 ? phones.join(' --- ') : DEFAULT_BIZ.phonesLine,
        addressKu: DEFAULT_BIZ.addressKu,
      };
    }
  } catch {}
  return DEFAULT_BIZ;
}

export function buildSafeInvoiceFilename(invoice: Pick<IInvoice, 'invoiceId' | 'customerName'>): string {
  const safeCustomer = (invoice.customerName || 'customer')
    .replace(/[^\w\u0600-\u06FF-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 32) || 'customer';
  return `Invoice_${invoice.invoiceId}_${safeCustomer}.pdf`;
}

function computeInvoiceRevisionHash(invoice: IInvoice): string {
  const digestInput = JSON.stringify({
    invoiceId: invoice.invoiceId,
    invoiceDate: invoice.invoiceDate,
    customerName: invoice.customerName,
    customerPhone: invoice.customerPhone,
    customerAddress: invoice.customerAddress,
    items: invoice.items,
    subtotalUsd: invoice.subtotalUsd,
    discountUsd: invoice.discountUsd,
    advancePaymentUsd: invoice.advancePaymentUsd,
    remainingBalanceUsd: invoice.remainingBalanceUsd,
    payments: (invoice.payments || []).map((p) => ({
      amountUsd: p.amountUsd,
      paidAt: p.paidAt,
      paymentType: p.paymentType,
    })),
    notes: invoice.notes,
  });
  return crypto.createHash('sha256').update(digestInput).digest('hex').slice(0, 16);
}

/**
 * Generates an exact Kurdish A4 PDF buffer purely on the backend (no browser/Puppeteer required),
 * matching the OrderCenter wave-background A4 design with NRT-Reg.ttf Kurdish typography.
 * Admin-only payment notes are NEVER included.
 */
export async function generateInvoicePdfBuffer(invoice: IInvoice): Promise<Buffer> {
  const biz = await loadBusinessInfo();
  const hasNrtFont = fs.existsSync(FONT_NRT_PATH);
  const hasBgImg = fs.existsSync(BG_IMG_PATH);
  const hasLogoImg = fs.existsSync(LOGO_IMG_PATH);

  const items = Array.isArray(invoice.items) ? invoice.items : [];
  const subtotalUsd = Number(invoice.subtotalUsd) || 0;
  const discountUsd = Number(invoice.discountUsd) || 0;
  const advanceUsd = Number(invoice.advancePaymentUsd) || 0;
  const remainingUsd = Math.max(0, Number(invoice.remainingBalanceUsd) || 0);
  const netTotalUsd = Math.max(0, subtotalUsd - discountUsd);
  const isPaid = remainingUsd <= 0 && (netTotalUsd > 0 || advanceUsd > 0);
  const collectedPct =
    netTotalUsd > 0 ? Math.min(100, Math.round((advanceUsd / netTotalUsd) * 100)) : isPaid ? 100 : 0;

  const displayDate = formatDateDDMMYYYY(invoice.invoiceDate);
  const invoiceYear =
    /^(\d{4})/.exec(invoice.invoiceDate || '')?.[1] || String(new Date().getFullYear());

  const recordedPayments = Array.isArray(invoice.payments)
    ? invoice.payments.filter((p) => (Number(p.amountUsd) || 0) > 0)
    : [];
  const displayPayments =
    recordedPayments.length > 0
      ? recordedPayments.map((p, idx) => ({
          num: idx + 1,
          dateLabel: formatDateDDMMYYYY(p.paidAt || invoice.invoiceDate),
          amountUsd: Number(p.amountUsd) || 0,
          isFull: p.paymentType === 'full',
        }))
      : advanceUsd > 0
        ? [
            {
              num: 1,
              dateLabel: displayDate,
              amountUsd: advanceUsd,
              isFull: remainingUsd <= 0,
            },
          ]
        : [];

  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      autoFirstPage: true,
      info: {
        Title: `Invoice #${invoice.invoiceId} — ${invoice.customerName}`,
        Author: biz.companyNameEn,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    if (hasNrtFont) {
      doc.registerFont('NRT', FONT_NRT_PATH);
    }
    const kuFont = hasNrtFont ? 'NRT' : 'Helvetica';
    const enBold = 'Helvetica-Bold';
    const enReg = 'Helvetica';

    const marginX = 34;
    const contentW = A4_W - marginX * 2;
    const footerReserve = 122;
    const pageBottomNoFooter = A4_H - 36;
    const pageBottomWithFooter = A4_H - footerReserve;

    const drawPageChrome = (isFirstPage: boolean) => {
      if (hasBgImg) {
        doc.image(BG_IMG_PATH, 0, 0, { width: A4_W, height: A4_H });
      }
      // Mask bottom waves initially; we redraw bottom waves + footer only on the final page
      doc.save();
      doc.rect(0, A4_H - 145, A4_W, 145).fill('#ffffff');
      doc.restore();

      // Header: Brand title + Kurdish subtitle (every page)
      doc.fillColor('#2d2d2d').font(enBold).fontSize(30).text(biz.companyNameEn, marginX + 14, 28, {
        lineBreak: false,
      });
      doc
        .fillColor('#444444')
        .font(kuFont)
        .fontSize(9.5)
        .text(biz.descriptionKu, marginX + 14, 64, {
          width: 310,
          align: 'left',
        });

      // Phone numbers ONLY on Page 1
      if (isFirstPage) {
        doc
          .fillColor('#222222')
          .font(enBold)
          .fontSize(10.5)
          .text(biz.phonesLine, A4_W - marginX - 210, 44, {
            width: 204,
            align: 'right',
            lineBreak: false,
          });
      }

      if (isFirstPage) {
        // Customer Info 4 rows (Left) + Invoice# (Right)
        const infoTop = 94;
        const labelX = marginX + 24;
        const boxX = labelX + 58;
        const boxW = 190;
        const rowH = 21;
        const rowGap = 5;

        const infoRows = [
          { label: 'Name:', value: invoice.customerName || '—', bold: false },
          { label: 'Date:', value: displayDate, bold: false },
          { label: 'Phone:', value: invoice.customerPhone || '—', bold: true },
          { label: 'Address:', value: invoice.customerAddress || '—', bold: false },
        ];

        infoRows.forEach((r, i) => {
          const ry = infoTop + i * (rowH + rowGap);
          doc.fillColor('#2b2b2b').font(enBold).fontSize(10.5).text(r.label, labelX, ry + 5, {
            width: 56,
            lineBreak: false,
          });
          doc.save();
          doc.rect(boxX, ry, boxW, rowH).fill('#f2f2f2');
          doc.restore();
          const useKu = hasRtlChars(r.value);
          doc
            .fillColor(r.bold ? '#222222' : '#333333')
            .font(useKu ? kuFont : r.bold ? enBold : enReg)
            .fontSize(r.bold ? 9.5 : 9.5)
            .text(r.value, boxX + 6, ry + (useKu ? 4 : 6), {
              width: boxW - 12,
              align: 'center',
              ellipsis: true,
              lineBreak: false,
            });
        });

        const lastRowY = infoTop + 3 * (rowH + rowGap);
        doc
          .fillColor('#222222')
          .font(enBold)
          .fontSize(10.5)
          .text(`Invoice#${invoice.invoiceId}`, A4_W - marginX - 150, lastRowY + 5, {
            width: 140,
            align: 'right',
            lineBreak: false,
          });

        const divY = lastRowY + rowH + 12;
        doc.save();
        doc.rect(marginX, divY, contentW, 1.5).fill('#222222');
        doc.restore();
        return divY + 14;
      }

      const divY = 92;
      doc.save();
      doc.rect(marginX, divY, contentW, 1.5).fill('#222222');
      doc.restore();
      return divY + 16;
    };

    const drawFooterOnLastPage = () => {
      // Restore bottom wave graphics on final page
      if (hasBgImg) {
        doc.save();
        doc.rect(0, A4_H - 145, A4_W, 145).clip();
        doc.image(BG_IMG_PATH, 0, 0, { width: A4_W, height: A4_H });
        doc.restore();
      }

      // Signature line + Name (bottom-left, no handwritten scribble)
      const sigX = marginX + 30;
      const sigW = 115;
      const sigLineY = A4_H - 78;
      doc.save();
      doc.rect(sigX, sigLineY, sigW, 0.8).fill('#777777');
      doc.restore();

      doc
        .fillColor('#2b2b2b')
        .font(kuFont)
        .fontSize(11.5)
        .text('واژام یاسین قادر', sigX, sigLineY + 6, {
          width: sigW,
          align: 'center',
        });

      // Maroon circular logo + Kurdish address (bottom-right)
      const logoSize = 42;
      const logoX = A4_W - marginX - logoSize;
      const logoY = A4_H - 54;
      if (hasLogoImg) {
        doc.image(LOGO_IMG_PATH, logoX, logoY, { width: logoSize, height: logoSize });
      }
      doc
        .fillColor('#444444')
        .font(kuFont)
        .fontSize(8.8)
        .text(biz.addressKu, marginX + 10, logoY + 14, {
          width: logoX - marginX - 20,
          align: 'right',
        });
    };

    // RTL Table columns (left-to-right coordinates): [کۆی گشتی | نرخی تاک | بڕ | ناوی کاڵا]
    const colTotalW = contentW * 0.2;
    const colUnitW = contentW * 0.2;
    const colQtyW = contentW * 0.12;
    const colNameW = contentW - colTotalW - colUnitW - colQtyW;

    const colTotalX = marginX;
    const colUnitX = colTotalX + colTotalW;
    const colQtyX = colUnitX + colUnitW;
    const colNameX = colQtyX + colQtyW;

    const drawTableHeader = (y: number): number => {
      const h = 30;
      doc.save();
      doc.rect(marginX, y, contentW, h).fill('#e6e6e6');
      doc.strokeColor('#cccccc').lineWidth(0.7);
      doc.moveTo(colUnitX, y).lineTo(colUnitX, y + h).stroke();
      doc.moveTo(colQtyX, y).lineTo(colQtyX, y + h).stroke();
      doc.moveTo(colNameX, y).lineTo(colNameX, y + h).stroke();
      doc.restore();

      doc.fillColor('#2c2c2c').font(kuFont).fontSize(9.8);
      doc.text('کۆی گشتی', colTotalX, y + 8, { width: colTotalW, align: 'center' });
      doc.text('نرخی تاک', colUnitX, y + 8, { width: colUnitW, align: 'center' });
      doc.text('بڕ', colQtyX, y + 8, { width: colQtyW, align: 'center' });
      doc.text('ناوی کاڵا', colNameX, y + 8, { width: colNameW, align: 'center' });
      return y + h;
    };

    let y = drawPageChrome(true);
    let tableHeaderDrawn = false;

    const ensurePageSpace = (neededH: number, reserveFooter = false) => {
      const limit = reserveFooter ? pageBottomWithFooter : pageBottomNoFooter;
      if (y + neededH > limit) {
        doc.addPage({ size: 'A4', margin: 0 });
        y = drawPageChrome(false);
        tableHeaderDrawn = false;
      }
    };

    // 1. Products Table
    if (items.length === 0) {
      y = drawTableHeader(y);
      doc.fillColor('#9ca3af').font(kuFont).fontSize(9.5).text('هیچ کاڵایەک زیاد نەکراوە', marginX, y + 10, {
        width: contentW,
        align: 'center',
      });
      y += 34;
    } else {
      items.forEach((item, idx) => {
        const nameStr = String(item.productName || '');
        const useKu = hasRtlChars(nameStr);
        doc.font(useKu ? kuFont : enReg).fontSize(9.5);
        const textH = doc.heightOfString(nameStr || ' ', { width: colNameW - 14, align: 'center' });
        const rowH = Math.max(27, textH + 14);

        ensurePageSpace(rowH + (tableHeaderDrawn ? 0 : 30));
        if (!tableHeaderDrawn) {
          y = drawTableHeader(y);
          tableHeaderDrawn = true;
        }

        doc.save();
        doc.rect(marginX, y, contentW, rowH).fill(idx % 2 === 0 ? '#ffffff' : '#f2f2f2');
        doc.strokeColor('#dedede').lineWidth(0.6);
        doc.moveTo(colUnitX, y).lineTo(colUnitX, y + rowH).stroke();
        doc.moveTo(colQtyX, y).lineTo(colQtyX, y + rowH).stroke();
        doc.moveTo(colNameX, y).lineTo(colNameX, y + rowH).stroke();
        doc.restore();

        const midY = y + Math.max(6, (rowH - 12) / 2);
        doc.fillColor('#333333').font(enReg).fontSize(9.5);
        doc.text(fmtUsdClean(item.totalUsd), colTotalX, midY, { width: colTotalW, align: 'center', lineBreak: false });
        doc.text(fmtUsdClean(item.unitPriceUsd), colUnitX, midY, { width: colUnitW, align: 'center', lineBreak: false });
        doc.text(fmtUsdClean(item.quantity), colQtyX, midY, { width: colQtyW, align: 'center', lineBreak: false });

        doc
          .fillColor('#333333')
          .font(useKu ? kuFont : enReg)
          .fontSize(9.5)
          .text(nameStr, colNameX + 7, y + Math.max(5, (rowH - textH) / 2), {
            width: colNameW - 14,
            align: 'center',
          });

        y += rowH;
      });
    }

    // 2. Financial Summary (ڕاپۆرتی کڕین:)
    const summaryH = 92;
    ensurePageSpace(summaryH + 14);
    y += 14;

    doc.fillColor('#333333').font(kuFont).fontSize(10).text('ڕاپۆرتی کڕین:', marginX, y, {
      width: contentW,
      align: 'right',
    });
    y += 20;

    const halfW = (contentW - 8) / 2;
    const cellH = 26;
    const summaryCells = [
      // Row 1: Right = Total USD, Left = Discount
      { x: marginX + halfW + 8, y, label: 'کۆی گشتی بە دۆلار:', value: fmtUsdClean(subtotalUsd) },
      { x: marginX, y, label: 'داشکاندن', value: fmtUsdClean(discountUsd) },
      // Row 2: Right = Advance Payment, Left = Remaining Balance
      { x: marginX + halfW + 8, y: y + cellH + 8, label: 'بڕی پێشەکی:', value: fmtUsdClean(advanceUsd) },
      { x: marginX, y: y + cellH + 8, label: 'بڕی ماوە:', value: fmtUsdClean(remainingUsd) },
    ];

    summaryCells.forEach((cell) => {
      doc.save();
      doc.rect(cell.x, cell.y, halfW, cellH).fill('#f2f2f2');
      doc.restore();
      doc.fillColor('#2c2c2c').font(enBold).fontSize(9.5).text(cell.value, cell.x + 10, cell.y + 8, {
        width: halfW * 0.45,
        align: 'left',
        lineBreak: false,
      });
      doc.fillColor('#2c2c2c').font(kuFont).fontSize(9.5).text(cell.label, cell.x + halfW * 0.42, cell.y + 6, {
        width: halfW * 0.58 - 10,
        align: 'right',
        lineBreak: false,
      });
    });
    y += cellH * 2 + 16;

    // 3. Payment Trail + Notes ALWAYS kept together above the footer
    const trimmedNotes = (invoice.notes || '').trim();
    const trailH = 58 + displayPayments.length * 38;
    let notesH = 0;
    if (trimmedNotes) {
      doc.font(hasRtlChars(trimmedNotes) ? kuFont : enReg).fontSize(9);
      const textH = doc.heightOfString(trimmedNotes, { width: contentW - 22 });
      notesH = Math.max(46, textH + 30);
    }

    // Reserve space for Payment Trail + Notes + Footer together so they stay on the same page above the footer
    const combinedBottomH = trailH + (notesH > 0 ? notesH + 12 : 0) + 12;
    if (y + combinedBottomH > pageBottomWithFooter) {
      doc.addPage({ size: 'A4', margin: 0 });
      y = drawPageChrome(false);
    } else {
      y += 10;
    }

    // Draw Payment Trail Card (Admin notes NEVER included)
    const cardTop = y;
    doc.save();
    doc.rect(marginX, cardTop, contentW, trailH).fill('#ffffff');
    doc.rect(marginX, cardTop, contentW, trailH).strokeColor('#dedede').lineWidth(0.8).stroke();
    doc.rect(marginX, cardTop, 3, trailH).fill('#7a1c24');
    doc.restore();

    // Maroon count circle
    doc.save();
    doc.circle(marginX + 24, cardTop + 24, 11).fill('#7a1c24');
    doc.restore();
    doc
      .fillColor('#ffffff')
      .font(enBold)
      .fontSize(9)
      .text(String(displayPayments.length), marginX + 13, cardTop + 20, { width: 22, align: 'center', lineBreak: false });

    doc
      .fillColor('#222222')
      .font(enBold)
      .fontSize(9.8)
      .text(
        `Payment trail · ${displayPayments.length} ${displayPayments.length === 1 ? 'entry' : 'entries'}`,
        marginX + 44,
        cardTop + 14,
        { lineBreak: false }
      );
    doc
      .fillColor('#777777')
      .font(enReg)
      .fontSize(8.5)
      .text(
        remainingUsd > 0 ? `$${fmtUsdClean(remainingUsd)} still open` : 'Paid in full — $0 open',
        marginX + 44,
        cardTop + 27,
        { lineBreak: false }
      );

    // Progress bar (right side)
    const barW = 115;
    const barX = marginX + contentW - barW - 14;
    const barY = cardTop + 18;
    doc.save();
    doc.roundedRect(barX, barY, barW, 4, 2).fill('#e6e6e6');
    if (collectedPct > 0) {
      doc.roundedRect(barX, barY, (barW * collectedPct) / 100, 4, 2).fill('#7a1c24');
    }
    doc.restore();
    doc
      .fillColor('#666666')
      .font(enReg)
      .fontSize(8)
      .text(`${collectedPct}% collected`, barX, barY + 8, { width: barW, align: 'right', lineBreak: false });

    let py = cardTop + 48;
    displayPayments.forEach((entry, idx) => {
      if (idx > 0) {
        doc.save();
        doc.rect(marginX + 14, py - 4, contentW - 28, 0.6).fill('#f0f0f0');
        doc.restore();
      }
      doc.save();
      doc.circle(marginX + 24, py + 11, 8.5).fillAndStroke('#ffffff', '#d4d4d4');
      doc.restore();
      doc
        .fillColor('#555555')
        .font(enReg)
        .fontSize(8)
        .text(String(entry.num), marginX + 15.5, py + 8, { width: 17, align: 'center', lineBreak: false });

      doc.fillColor('#222222').font(enBold).fontSize(9).text(entry.dateLabel, marginX + 44, py + 2, { lineBreak: false });
      doc
        .fillColor('#222222')
        .font(enBold)
        .fontSize(9)
        .text(`$${fmtUsdClean(entry.amountUsd)}`, marginX + 44, py + 14, { lineBreak: false });

      const entryPaid = isPaid && (idx === displayPayments.length - 1 || entry.isFull);
      const badgeLabel = entryPaid ? 'PAID' : 'PARTIAL';
      const badgeW = entryPaid ? 42 : 52;
      const badgeX = marginX + contentW - badgeW - 14;
      doc.save();
      doc
        .rect(badgeX, py + 1, badgeW, 14)
        .fillAndStroke(entryPaid ? '#f0fdf4' : '#fdf9f0', entryPaid ? '#86efac' : '#d4b072');
      doc.restore();
      doc
        .fillColor(entryPaid ? '#166534' : '#9a6b24')
        .font(enBold)
        .fontSize(7.5)
        .text(badgeLabel, badgeX, py + 5, { width: badgeW, align: 'center', lineBreak: false });

      const refStr = `Cash · PAY-${invoiceYear}-${invoice.invoiceId}${displayPayments.length > 1 ? `-${entry.num}` : ''}`;
      doc
        .fillColor('#888888')
        .font(enReg)
        .fontSize(8)
        .text(refStr, marginX + contentW - 160 - 14, py + 18, { width: 160, align: 'right', lineBreak: false });

      py += 38;
    });

    y = cardTop + trailH + 12;

    // 4. Customer-facing Notes (if present)
    if (trimmedNotes) {
      const noteUseKu = hasRtlChars(trimmedNotes);
      doc.save();
      doc.rect(marginX, y, contentW, notesH).fillAndStroke('#f7f7f7', '#e5e5e5');
      doc.restore();

      doc.fillColor('#333333').font(kuFont).fontSize(9.5).text('تێبینی:', marginX + 10, y + 6, {
        width: contentW - 20,
        align: 'right',
      });
      doc
        .fillColor('#4b5563')
        .font(noteUseKu ? kuFont : enReg)
        .fontSize(9)
        .text(trimmedNotes, marginX + 10, y + 22, {
          width: contentW - 20,
          align: noteUseKu ? 'right' : 'left',
        });
    }

    // 5. Footer ONLY on the final page
    drawFooterOnLastPage();

    doc.end();
  });
}

/**
 * Retrieves the cached Kurdish A4 PDF from secure server storage if the invoice has not changed,
 * or generates and stores a fresh PDF on the backend automatically.
 */
export async function getOrGenerateInvoicePdf(
  invoice: IInvoice
): Promise<{ buffer: Buffer; filename: string; filePath: string; cacheHit: boolean }> {
  if (!fs.existsSync(INVOICE_PDF_STORAGE_DIR)) {
    fs.mkdirSync(INVOICE_PDF_STORAGE_DIR, { recursive: true });
  }

  const filename = buildSafeInvoiceFilename(invoice);
  const revHash = computeInvoiceRevisionHash(invoice);
  const storedName = `inv_${String(invoice.invoiceId || 'draft').replace(/[^\w-]/g, '')}_${revHash}.pdf`;
  const filePath = path.join(INVOICE_PDF_STORAGE_DIR, storedName);

  if (fs.existsSync(filePath)) {
    const stat = fs.statSync(filePath);
    if (stat.size > 500) {
      return {
        buffer: fs.readFileSync(filePath),
        filename,
        filePath,
        cacheHit: true,
      };
    }
  }

  const buffer = await generateInvoicePdfBuffer(invoice);
  fs.writeFileSync(filePath, buffer);
  return {
    buffer,
    filename,
    filePath,
    cacheHit: false,
  };
}
