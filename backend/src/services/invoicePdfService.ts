import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import PDFDocument from 'pdfkit';
import { IInvoice } from '../models/Invoice';
import WebsiteContent from '../models/WebsiteContent';
import mongoose from 'mongoose';
import { memoryStore } from '../memoryStore';
import {
  findChromiumExecutable,
  generateInvoicePdfWithChromium,
} from './chromiumPdfService';
import { resolveInvoiceApprovalImages } from './stampSignatureService';
import { paginateInvoiceSmart } from '../utils/invoicePagination';

const parseImageDataUri = (dataUri: string | null | undefined, label: string): Buffer | null => {
  if (!dataUri || typeof dataUri !== 'string') return null;
  const match = /^data:image\/(png|jpe?g|webp);base64,(.+)$/i.exec(dataUri.trim());
  if (!match) return null;
  const fmt = match[1].toLowerCase();
  if (fmt === 'webp') {
    console.warn(`[InvoicePDF] PDFKit cannot natively decode WebP ${label} image. Upload a PNG or install Chromium for WebP support.`);
    return null;
  }
  try {
    return Buffer.from(match[2], 'base64');
  } catch (e) {
    console.error(`[InvoicePDF] Failed to decode ${label} image data URI:`, e);
    return null;
  }
};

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
  companyNameEn: 'Order Center Company',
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

/**
 * Reorders words/tokens of an RTL Kurdish/Arabic string into visual LTR order for PDFKit
 * (PDFKit shapes individual Kurdish glyphs via fontkit, but lays out space-separated words LTR).
 * Keeps contiguous Latin/numeric tokens in their natural LTR order and mirrors trailing punctuation.
 */
const toPdfKitRtlLine = (line: string): string => {
  if (!hasRtlChars(line)) return line;
  const rawTokens = line.trim().split(/\s+/).filter(Boolean);
  if (rawTokens.length === 0) return '';

  // Detach leading/trailing punctuation like ":" or "/" so it stays on the visual left of RTL phrases
  const tokens: string[] = [];
  for (const tok of rawTokens) {
    const m = /^([:/\-.,!?()]+)?(.*?)([:/\-.,!?()]+)?$/.exec(tok);
    if (!m || !m[2]) {
      tokens.push(tok);
      continue;
    }
    const [, lead, core, trail] = m;
    if (lead) tokens.push(lead);
    tokens.push(core);
    if (trail) tokens.push(trail);
  }

  // Group contiguous pure-LTR runs (Latin letters / digits) so they do not reverse internally
  const groups: string[] = [];
  let ltrRun: string[] = [];
  const flushLtr = () => {
    if (ltrRun.length > 0) {
      groups.push(ltrRun.join(' '));
      ltrRun = [];
    }
  };

  for (const tok of tokens) {
    const isLtrWord = /[A-Za-z0-9]/.test(tok) && !hasRtlChars(tok);
    if (isLtrWord) {
      ltrRun.push(tok);
    } else {
      flushLtr();
      groups.push(tok);
    }
  }
  flushLtr();

  return groups.reverse().join('  ');
};

const toPdfKitRtl = (text: string): string => {
  if (!hasRtlChars(text)) return text;
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => toPdfKitRtlLine(line))
    .join('\n');
};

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
        companyNameEn: DEFAULT_BIZ.companyNameEn,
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

function computeInvoiceRevisionHash(
  invoice: IInvoice,
  livePlacement?: { stamp?: any; signature?: any }
): string {
  const digestInput = JSON.stringify({
    layoutVersion: 14,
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
    refunds: (invoice.refunds || []).map((r) => ({
      refundRef: r.refundRef,
      amountUsd: r.amountUsd,
      reason: r.reason,
      refundedAt: r.refundedAt,
    })),
    notes: invoice.notes,
    approval: invoice.approval
      ? {
          stampApplied: Boolean(invoice.approval.stampApplied),
          signatureApplied: Boolean(invoice.approval.signatureApplied),
          stampVersionId: invoice.approval.stampVersionId || null,
          signatureVersionId: invoice.approval.signatureVersionId || null,
          stampPlacement: invoice.approval.stampApplied ? (livePlacement?.stamp || invoice.approval.stampPlacement || null) : null,
          signaturePlacement: invoice.approval.signatureApplied ? (livePlacement?.signature || invoice.approval.signaturePlacement || null) : null,
        }
      : null,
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

  // Primary engine: Headless Chromium + HarfBuzz + embedded Noto Sans Arabic TTF
  // Guarantees full Unicode Kurdish Sorani shaping, true UBA BiDi, and vector embedded fonts.
  if (findChromiumExecutable()) {
    try {
      return await generateInvoicePdfWithChromium(invoice, biz);
    } catch (chromiumErr) {
      console.error('[InvoicePDF] Chromium PDF render failed; falling back to PDFKit:', chromiumErr);
    }
  }

  const hasNrtFont = fs.existsSync(FONT_NRT_PATH);
  const hasBgImg = fs.existsSync(BG_IMG_PATH);
  const hasLogoImg = fs.existsSync(LOGO_IMG_PATH);
  const approvalAssets = await resolveInvoiceApprovalImages(invoice.approval || null);
  const signatureImgBuf = invoice.approval?.signatureApplied
    ? parseImageDataUri(approvalAssets.signatureDataUri, 'signature')
    : null;
  const stampImgBuf = invoice.approval?.stampApplied
    ? parseImageDataUri(approvalAssets.stampDataUri, 'stamp')
    : null;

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
  const recordedRefunds = Array.isArray(invoice.refunds)
    ? invoice.refunds.filter((r) => (Number(r.amountUsd) || 0) > 0)
    : [];

  const totalPaymentsReceivedUsd =
    recordedPayments.length > 0
      ? Math.round(recordedPayments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0) * 100) / 100
      : advanceUsd;
  const totalRefundedUsd =
    Math.round(recordedRefunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0) * 100) / 100;
  const netPaymentsRetainedUsd = Math.max(
    0,
    Math.round((totalPaymentsReceivedUsd - totalRefundedUsd) * 100) / 100
  );

  type PdfTrailItem =
    | {
        kind: 'payment';
        payNum: number;
        sortTs: number;
        orderIdx: number;
        dateLabel: string;
        amountUsd: number;
        isFull: boolean;
      }
    | {
        kind: 'refund';
        sortTs: number;
        orderIdx: number;
        dateLabel: string;
        amountUsd: number;
        reason: string;
        refundRef: string;
      };

  const paymentItems: PdfTrailItem[] =
    recordedPayments.length > 0
      ? recordedPayments.map((p, idx) => ({
          kind: 'payment' as const,
          payNum: idx + 1,
          sortTs: new Date(p.paidAt || invoice.invoiceDate || 0).getTime() || 0,
          orderIdx: idx,
          dateLabel: formatDateDDMMYYYY(p.paidAt || invoice.invoiceDate),
          amountUsd: Number(p.amountUsd) || 0,
          isFull: p.paymentType === 'full',
        }))
      : advanceUsd > 0
        ? [
            {
              kind: 'payment' as const,
              payNum: 1,
              sortTs: new Date(invoice.invoiceDate || 0).getTime() || 0,
              orderIdx: 0,
              dateLabel: displayDate,
              amountUsd: advanceUsd,
              isFull: remainingUsd <= 0,
            },
          ]
        : [];

  const refundItems: PdfTrailItem[] = recordedRefunds.map((r, idx) => ({
    kind: 'refund' as const,
    sortTs: new Date(r.refundedAt || invoice.invoiceDate || 0).getTime() || 0,
    orderIdx: 10000 + idx,
    dateLabel: formatDateDDMMYYYY(r.refundedAt || invoice.invoiceDate),
    amountUsd: Number(r.amountUsd) || 0,
    reason: String(r.reason || '').trim() || 'Customer Refund',
    refundRef: String(r.refundRef || `REF-${invoiceYear}-${String(idx + 1).padStart(4, '0')}`),
  }));

  const displayTrail: PdfTrailItem[] = [...paymentItems, ...refundItems].sort((a, b) =>
    a.sortTs !== b.sortTs ? a.sortTs - b.sortTs : a.orderIdx - b.orderIdx
  );
  const paymentCountTotal = paymentItems.length;
  const hasRefunds = refundItems.length > 0;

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
    const pageBottomNoFooter = A4_H - 42;
    const pageBottomWithFooter = A4_H - footerReserve;

    // Computes optically centered Y coordinate for single-line text inside a box of (boxY, boxH)
    const centeredTextY = (boxY: number, boxH: number, isKurdishFont = false): number => {
      const lh = doc.currentLineHeight(false);
      return boxY + (boxH - lh) / 2 + (isKurdishFont ? -0.5 : 0.8);
    };

    const drawPageFooter = () => {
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
        .text(toPdfKitRtl('واژام یاسین قادر'), sigX, sigLineY + 6, {
          width: sigW,
          align: 'center',
        });

      // Overlay applied Authorized Signature & Company Stamp using exact CSS-to-PDFKit scale (794px -> 595.28pt)
      const scale = A4_W / 794;
      const boxLeftPt = 78 * scale;
      const boxBottomFromPageBottomPt = 92 * scale;
      const drawApprovalImg = (
        imgBuf: Buffer | null,
        placement: { widthPx?: number; offsetX?: number; offsetY?: number } | undefined,
        baseBottomPx: number,
        maxHeightPx: number,
        label: string
      ) => {
        if (!imgBuf) return;
        try {
          const widthPx = Number(placement?.widthPx) || (label === 'stamp' ? 120 : 140);
          const offsetX = Number(placement?.offsetX) || 0;
          const offsetY = Number(placement?.offsetY) || 0;
          const fitW = Math.max(20, widthPx * scale);
          const fitH = maxHeightPx * scale;
          const leftPt = boxLeftPt + offsetX * scale;
          const bottomFromBottomPt = boxBottomFromPageBottomPt + (baseBottomPx - offsetY) * scale;
          const topPt = A4_H - bottomFromBottomPt - fitH;
          doc.image(imgBuf, leftPt, topPt, {
            fit: [fitW, fitH],
            align: 'center',
            valign: 'bottom',
          });
        } catch (imgErr) {
          console.error(`[InvoicePDF] Failed to embed ${label} image into PDF:`, imgErr);
        }
      };

      const sigPlacementActive = approvalAssets.signaturePlacement || invoice.approval?.signaturePlacement;
      const stPlacementActive = approvalAssets.stampPlacement || invoice.approval?.stampPlacement;
      const sigMaxH = Math.min(220, Math.round((Number(sigPlacementActive?.widthPx) || 140) * 0.79));
      const stMaxH = Math.min(260, Math.round((Number(stPlacementActive?.widthPx) || 120) * 1.17));

      drawApprovalImg(signatureImgBuf, sigPlacementActive, 38, sigMaxH, 'signature');
      drawApprovalImg(stampImgBuf, stPlacementActive, 16, stMaxH, 'stamp');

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
        .text(toPdfKitRtl(biz.addressKu), marginX + 10, logoY + 14, {
          width: logoX - marginX - 20,
          align: 'right',
        });
    };

    const drawPageChrome = (isFirstPage: boolean) => {
      if (hasBgImg) {
        doc.image(BG_IMG_PATH, 0, 0, { width: A4_W, height: A4_H });
      }
      // Keep bottom wave background design on EVERY page (signature, address & logo draw once on the last page)

      // Header: Brand title + Kurdish subtitle (every page, spanning to right edge of customer boxes)
      doc.fillColor('#2d2d2d').font(enBold).fontSize(24).text(biz.companyNameEn, marginX + 14, 30, {
        lineBreak: false,
      });
      doc
        .fillColor('#444444')
        .font(kuFont)
        .fontSize(10.5)
        .text(toPdfKitRtl(biz.descriptionKu), marginX + 14, 59, {
          width: 280,
          align: 'left',
          lineBreak: false,
        });

      // Phone numbers ONLY on Page 1
      if (isFirstPage) {
        doc
          .fillColor('#222222')
          .font(enBold)
          .fontSize(10.5)
          .text(biz.phonesLine, A4_W - marginX - 210, 40, {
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
          doc.fillColor('#2b2b2b').font(enBold).fontSize(10.5);
          doc.text(r.label, labelX, centeredTextY(ry, rowH, false), {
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
            .fontSize(9.5);
          doc.text(useKu ? toPdfKitRtl(r.value) : r.value, boxX + 6, centeredTextY(ry, rowH, useKu), {
            width: boxW - 12,
            align: 'center',
            ellipsis: true,
            lineBreak: false,
          });
        });

        const lastRowY = infoTop + 3 * (rowH + rowGap);
        doc.fillColor('#222222').font(enBold).fontSize(10.5);
        doc.text(`Invoice#${invoice.invoiceId}`, A4_W - marginX - 150, centeredTextY(lastRowY, rowH, false), {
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
      const headerTextY = centeredTextY(y, h, true);
      doc.text(toPdfKitRtl('کۆی گشتی'), colTotalX, headerTextY, { width: colTotalW, align: 'center', lineBreak: false });
      doc.text(toPdfKitRtl('نرخی تاک'), colUnitX, headerTextY, { width: colUnitW, align: 'center', lineBreak: false });
      doc.text(toPdfKitRtl('بڕ'), colQtyX, headerTextY, { width: colQtyW, align: 'center', lineBreak: false });
      doc.text(toPdfKitRtl('ناوی کاڵا'), colNameX, headerTextY, { width: colNameW, align: 'center', lineBreak: false });
      return y + h;
    };

    // Measure actual block heights in PDFKit points and run the shared smart A4 keep-together planner
    const itemMeasuredHeights = items.map((item) => {
      const nameStr = String(item.productName || '');
      const useKu = hasRtlChars(nameStr);
      doc.font(useKu ? kuFont : enReg).fontSize(9.5);
      const textH = doc.heightOfString(nameStr || ' ', { width: colNameW - 14, align: 'center' });
      return Math.max(27, textH + 14);
    });

    const trimmedNotes = (invoice.notes || '').replace(/\r\n/g, '\n').trim();
    const noteParagraphs = trimmedNotes ? trimmedNotes.split('\n') : [];
    const noteMeasuredLines = noteParagraphs.map((line) => {
      const isKu = hasRtlChars(line);
      doc.font(isKu ? kuFont : enReg).fontSize(9);
      const h = line.trim()
        ? Math.max(13, doc.heightOfString(line, { width: contentW - 24, lineGap: 3 }) + 3)
        : 10;
      return { text: line, height: h };
    });

    const refundSummaryStripH = hasRefunds ? 44 : 0;
    const trailEntryHeights = displayTrail.map((e) => (e.kind === 'refund' ? 48 : 38));

    // Exact usable body heights in PDFKit points for Page 1 (chrome ends ~209pt) & Page 2+ (chrome ends ~108pt)
    const plan = paginateInvoiceSmart({
      limits: {
        page1WithFooter: A4_H - 209 - footerReserve,
        page1NoFooter: A4_H - 209 - 32,
        pageNextNoFooter: A4_H - 108 - 32,
        pageNextWithFooter: A4_H - 108 - footerReserve,
      },
      tableTopMargin: 0,
      tableHeaderHeight: 30,
      emptyTableBodyHeight: 34,
      itemHeights: itemMeasuredHeights,
      summaryHeight: 106,
      paymentTrail: {
        visible: true,
        topMargin: 10,
        chromeHeight: 58 + refundSummaryStripH,
        entryHeights: trailEntryHeights,
      },
      notes: {
        topMargin: 12,
        chromeHeight: 34,
        lines: noteMeasuredLines,
      },
    });

    const halfW = (contentW - 8) / 2;
    const cellH = 26;

    plan.forEach((pagePlan, pageIdx) => {
      if (pageIdx > 0) {
        doc.addPage({ size: 'A4', margin: 0 });
      }
      let y = drawPageChrome(pageIdx === 0);

      // 1. Products Table (with repeated header on continuation pages)
      if (pagePlan.showItemsTable) {
        if (items.length === 0) {
          y = drawTableHeader(y);
          doc.fillColor('#9ca3af').font(kuFont).fontSize(9.5).text(toPdfKitRtl('هیچ کاڵایەک زیاد نەکراوە'), marginX, y + 10, {
            width: contentW,
            align: 'center',
          });
          y += 34;
        } else if (pagePlan.itemIndices.length > 0) {
          y = drawTableHeader(y);
          pagePlan.itemIndices.forEach((itemIdx) => {
            const item = items[itemIdx];
            const nameStr = String(item.productName || '');
            const useKu = hasRtlChars(nameStr);
            doc.font(useKu ? kuFont : enReg).fontSize(9.5);
            const textH = doc.heightOfString(nameStr || ' ', { width: colNameW - 14, align: 'center' });
            const rowH = Math.max(27, textH + 14);

            doc.save();
            doc.rect(marginX, y, contentW, rowH).fill(itemIdx % 2 === 0 ? '#ffffff' : '#f2f2f2');
            doc.strokeColor('#dedede').lineWidth(0.6);
            doc.moveTo(colUnitX, y).lineTo(colUnitX, y + rowH).stroke();
            doc.moveTo(colQtyX, y).lineTo(colQtyX, y + rowH).stroke();
            doc.moveTo(colNameX, y).lineTo(colNameX, y + rowH).stroke();
            doc.restore();

            doc.fillColor('#333333').font(enReg).fontSize(9.5);
            const midY = centeredTextY(y, rowH, false);
            doc.text(fmtUsdClean(item.totalUsd), colTotalX, midY, { width: colTotalW, align: 'center', lineBreak: false });
            doc.text(fmtUsdClean(item.unitPriceUsd), colUnitX, midY, { width: colUnitW, align: 'center', lineBreak: false });
            doc.text(fmtUsdClean(item.quantity), colQtyX, midY, { width: colQtyW, align: 'center', lineBreak: false });

            doc
              .fillColor('#333333')
              .font(useKu ? kuFont : enReg)
              .fontSize(9.5)
              .text(useKu ? toPdfKitRtl(nameStr) : nameStr, colNameX + 7, y + Math.max(5, (rowH - textH) / 2 + (useKu ? -0.5 : 0.6)), {
                width: colNameW - 14,
                align: 'center',
              });

            y += rowH;
          });
        }
      }

      // 2. Financial Summary (ڕاپۆرتی کڕین:) — indivisible block
      if (pagePlan.showSummary) {
        y += 14;
        doc.fillColor('#333333').font(kuFont).fontSize(10).text(toPdfKitRtl('ڕاپۆرتی کڕین:'), marginX, y, {
          width: contentW,
          align: 'right',
        });
        y += 20;

        const summaryCells = [
          { x: marginX + halfW + 8, y, label: 'کۆی گشتی بە دۆلار:', value: fmtUsdClean(subtotalUsd) },
          { x: marginX, y, label: 'داشکاندن', value: fmtUsdClean(discountUsd) },
          { x: marginX + halfW + 8, y: y + cellH + 8, label: 'بڕی پێشەکی:', value: fmtUsdClean(advanceUsd) },
          { x: marginX, y: y + cellH + 8, label: 'بڕی ماوە:', value: fmtUsdClean(remainingUsd) },
        ];

        summaryCells.forEach((cell) => {
          doc.save();
          doc.rect(cell.x, cell.y, halfW, cellH).fill('#f2f2f2');
          doc.restore();
          doc.fillColor('#2c2c2c').font(enBold).fontSize(9.5);
          doc.text(cell.value, cell.x + 10, centeredTextY(cell.y, cellH, false), {
            width: halfW * 0.45,
            align: 'left',
            lineBreak: false,
          });
          doc.fillColor('#2c2c2c').font(kuFont).fontSize(9.5);
          doc.text(toPdfKitRtl(cell.label), cell.x + halfW * 0.42, centeredTextY(cell.y, cellH, true), {
            width: halfW * 0.58 - 10,
            align: 'right',
            lineBreak: false,
          });
        });
        y += cellH * 2 + 16;
      }

      // 3. Payment Trail Card (USD only; Admin notes & IQD exchange rates NEVER included)
      if (pagePlan.showPaymentTrail) {
        y += 10;
        const pageEntries = pagePlan.paymentEntryIndices;
        const trailRowsH = pageEntries.reduce((sum, idx) => sum + (displayTrail[idx]?.kind === 'refund' ? 48 : 38), 0);
        const trailH = 58 + trailRowsH + refundSummaryStripH;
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
        doc.fillColor('#ffffff').font(enBold).fontSize(9);
        doc.text(String(displayTrail.length), marginX + 13, centeredTextY(cardTop + 13, 22, false), {
          width: 22,
          align: 'center',
          lineBreak: false,
        });

        doc
          .fillColor('#222222')
          .font(enBold)
          .fontSize(9.8)
          .text(
            pagePlan.isContinuedPaymentTrail
              ? `Payment trail (continued) · ${displayTrail.length} ${displayTrail.length === 1 ? 'entry' : 'entries'}`
              : `Payment trail · ${displayTrail.length} ${displayTrail.length === 1 ? 'entry' : 'entries'}`,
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

        if (hasRefunds) {
          const sumBoxY = py - 2;
          const sumBoxH = 34;
          const sumInnerW = contentW - 28;
          const colW = sumInnerW / 4;
          doc.save();
          doc.rect(marginX + 14, sumBoxY, sumInnerW, sumBoxH).fillAndStroke('#fafafa', '#ececec');
          doc.restore();

          const summaryMetrics = [
            { label: 'Payments Received', value: `$${totalPaymentsReceivedUsd.toFixed(2)}`, color: '#166534' },
            { label: 'Customer Refunds', value: `-$${totalRefundedUsd.toFixed(2)}`, color: '#b91c1c' },
            { label: 'Net Retained', value: `$${netPaymentsRetainedUsd.toFixed(2)}`, color: '#222222' },
            { label: 'Remaining Due', value: `$${remainingUsd.toFixed(2)}`, color: remainingUsd > 0 ? '#7a1c24' : '#166534' },
          ];
          summaryMetrics.forEach((m, mIdx) => {
            const cx = marginX + 14 + mIdx * colW;
            if (mIdx > 0) {
              doc.save();
              doc.rect(cx, sumBoxY + 5, 0.6, sumBoxH - 10).fill('#e5e5e5');
              doc.restore();
            }
            doc.fillColor('#777777').font(enReg).fontSize(6.8).text(m.label, cx + 6, sumBoxY + 6, {
              width: colW - 12,
              align: 'left',
              lineBreak: false,
            });
            doc.fillColor(m.color).font(enBold).fontSize(8.5).text(m.value, cx + 6, sumBoxY + 17, {
              width: colW - 12,
              align: 'left',
              lineBreak: false,
            });
          });

          py += refundSummaryStripH;
        }

        pageEntries.forEach((globalIdx, localIdx) => {
          const entry = displayTrail[globalIdx];
          if (!entry) return;
          if (localIdx > 0) {
            doc.save();
            doc.rect(marginX + 14, py - 4, contentW - 28, 0.6).fill('#f0f0f0');
            doc.restore();
          }

          if (entry.kind === 'refund') {
            doc.save();
            doc.circle(marginX + 24, py + 14, 8.5).fillAndStroke('#fef2f2', '#fca5a5');
            doc.restore();
            doc.fillColor('#b91c1c').font(enBold).fontSize(8);
            doc.text(String(globalIdx + 1), marginX + 15.5, centeredTextY(py + 5.5, 17, false), {
              width: 17,
              align: 'center',
              lineBreak: false,
            });

            doc.fillColor('#222222').font(enBold).fontSize(9).text(entry.dateLabel, marginX + 44, py + 1, { lineBreak: false });
            doc
              .fillColor('#b91c1c')
              .font(enBold)
              .fontSize(9)
              .text(`-$${entry.amountUsd.toFixed(2)}`, marginX + 44, py + 13, { lineBreak: false });

            const reasonUseKu = hasRtlChars(entry.reason);
            doc
              .fillColor('#666666')
              .font(reasonUseKu ? kuFont : enReg)
              .fontSize(7.8)
              .text(
                reasonUseKu ? `Reason: ${toPdfKitRtl(entry.reason)}` : `Reason: ${entry.reason}`,
                marginX + 44,
                py + 25,
                { width: contentW - 220, ellipsis: true, lineBreak: false }
              );

            const badgeW = 50;
            const badgeX = marginX + contentW - badgeW - 14;
            doc.save();
            doc.rect(badgeX, py + 1, badgeW, 14).fillAndStroke('#fef2f2', '#fca5a5');
            doc.restore();
            doc.fillColor('#b91c1c').font(enBold).fontSize(7.5);
            doc.text('REFUND', badgeX, centeredTextY(py + 1, 14, false), {
              width: badgeW,
              align: 'center',
              lineBreak: false,
            });

            doc
              .fillColor('#888888')
              .font(enReg)
              .fontSize(8)
              .text(entry.refundRef, marginX + contentW - 160 - 14, py + 18, { width: 160, align: 'right', lineBreak: false });

            py += 48;
          } else {
            doc.save();
            doc.circle(marginX + 24, py + 11, 8.5).fillAndStroke('#ffffff', '#d4d4d4');
            doc.restore();
            doc.fillColor('#555555').font(enReg).fontSize(8);
            doc.text(String(globalIdx + 1), marginX + 15.5, centeredTextY(py + 2.5, 17, false), {
              width: 17,
              align: 'center',
              lineBreak: false,
            });

            doc.fillColor('#222222').font(enBold).fontSize(9).text(entry.dateLabel, marginX + 44, py + 2, { lineBreak: false });
            doc
              .fillColor('#222222')
              .font(enBold)
              .fontSize(9)
              .text(`$${fmtUsdClean(entry.amountUsd)}`, marginX + 44, py + 14, { lineBreak: false });

            const entryPaid = isPaid && (entry.payNum === paymentCountTotal || entry.isFull);
            const badgeLabel = entryPaid ? 'PAID' : 'PARTIAL';
            const badgeW = entryPaid ? 42 : 52;
            const badgeX = marginX + contentW - badgeW - 14;
            doc.save();
            doc
              .rect(badgeX, py + 1, badgeW, 14)
              .fillAndStroke(entryPaid ? '#f0fdf4' : '#fdf9f0', entryPaid ? '#86efac' : '#d4b072');
            doc.restore();
            doc.fillColor(entryPaid ? '#166534' : '#9a6b24').font(enBold).fontSize(7.5);
            doc.text(badgeLabel, badgeX, centeredTextY(py + 1, 14, false), {
              width: badgeW,
              align: 'center',
              lineBreak: false,
            });

            const refStr = `Cash · PAY-${invoiceYear}-${invoice.invoiceId}${paymentCountTotal > 1 ? `-${entry.payNum}` : ''}`;
            doc
              .fillColor('#888888')
              .font(enReg)
              .fontSize(8)
              .text(refStr, marginX + contentW - 160 - 14, py + 18, { width: 160, align: 'right', lineBreak: false });

            py += 38;
          }
        });

        y = cardTop + trailH + 12;
      }

      // 4. Customer-facing Notes (complete keep-together block unless physically > 1 A4 page)
      if (pagePlan.noteLines.length > 0) {
        const chunkText = pagePlan.noteLines.join('\n');
        const noteUseKu = hasRtlChars(chunkText);
        doc.font(noteUseKu ? kuFont : enReg).fontSize(9);
        const measuredNoteH = pagePlan.noteLines.reduce((sum, line) => {
          return sum + (line.trim() ? Math.max(13, doc.heightOfString(line, { width: contentW - 24, lineGap: 3 }) + 3) : 10);
        }, 0);
        const finalNotesH = Math.max(44, measuredNoteH + 34);

        doc.save();
        doc.rect(marginX, y, contentW, finalNotesH).fillAndStroke('#f7f7f7', '#e5e5e5');
        doc.restore();

        doc.fillColor('#333333').font(kuFont).fontSize(9.5).text(
          toPdfKitRtl(pagePlan.isContinuedNotes ? 'تێبینی (بەردەوامی):' : 'تێبینی:'),
          marginX + 12,
          y + 8,
          { width: contentW - 24, align: 'right' }
        );
        let ny = y + 25;
        pagePlan.noteLines.forEach((line) => {
          const lineUseKu = hasRtlChars(line);
          doc.font(lineUseKu ? kuFont : enReg).fontSize(9);
          if (!line.trim()) {
            ny += 10;
            return;
          }
          const lh = Math.max(13, doc.heightOfString(line, { width: contentW - 24, lineGap: 3 }) + 3);
          doc
            .fillColor('#4b5563')
            .text(lineUseKu ? toPdfKitRtl(line) : line, marginX + 12, ny, {
              width: contentW - 24,
              align: noteUseKu ? 'right' : 'left',
              lineGap: 3,
            });
          ny += lh;
        });
      }

      // 5. Footer (Signature, Stamp, Name, Address & Logo) ONLY once on the final page
      if (pageIdx === plan.length - 1) {
        drawPageFooter();
      }
    });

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
  let livePlacement: { stamp?: any; signature?: any } | undefined;
  if (invoice.approval?.stampApplied || invoice.approval?.signatureApplied) {
    try {
      const cfg = await resolveInvoiceApprovalImages({
        stampApplied: false,
        signatureApplied: false,
      });
      livePlacement = {
        stamp: cfg.stampPlacement,
        signature: cfg.signaturePlacement,
      };
    } catch {}
  }
  const revHash = computeInvoiceRevisionHash(invoice, livePlacement);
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
