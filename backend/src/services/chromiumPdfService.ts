/**
 * Unified Headless Chromium (HarfBuzz + ICU BiDi + Skia) Vector PDF Renderer
 *
 * Solves Kurdish Sorani & Arabic PDF corruption at the engine level:
 * - Embeds Noto Sans Arabic (Regular 400, SemiBold 600, Bold 700) and Inter (400, 600, 700)
 *   TrueType fonts directly into the generated vector PDF.
 * - Uses full OpenType GSUB/GPOS shaping (HarfBuzz) and the Unicode Bidirectional Algorithm (UBA)
 *   for Kurdish Sorani characters (ڕ، ڵ، ۆ، ێ، ە، ژ، ڤ، گ، چ، پ، ک، ی), Arabic, English,
 *   numbers, currencies, and punctuation.
 * - Keeps a warm singleton headless browser so each A4 PDF renders in ~150-350ms with zero
 *   html2canvas bitmap artifacts or PDFKit RTL word-reversing bugs.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Browser } from 'puppeteer-core';

// Dynamic ESM loader compatible with CommonJS ts-node and tsc builds on Node 20+
const importEsm = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<any>;
import { IInvoice } from '../models/Invoice';
import { resolveInvoiceApprovalImages } from './stampSignatureService';
import { DEFAULT_A4_LIMITS, paginateInvoiceSmart } from '../utils/invoicePagination';

const ASSETS_DIR = path.join(__dirname, '../../assets');
const FONTS_DIR = path.join(ASSETS_DIR, 'fonts');
const BG_IMG_PATH = path.join(ASSETS_DIR, 'invoice-bg.png');
const LOGO_IMG_PATH = path.join(ASSETS_DIR, 'invoice-logo.png');

export interface PdfBusinessInfo {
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

// Cached base64 assets & embedded @font-face CSS (loaded once per process)
let cachedFontCss: string | null = null;
let cachedBgDataUri: string | null = null;
let cachedLogoDataUri: string | null = null;

function readDataUri(filePath: string, mime: string): string {
  try {
    if (fs.existsSync(filePath)) {
      return `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
    }
  } catch {}
  return '';
}

function getBgDataUri(): string {
  if (cachedBgDataUri === null) {
    cachedBgDataUri = readDataUri(BG_IMG_PATH, 'image/png');
  }
  return cachedBgDataUri;
}

function getLogoDataUri(): string {
  if (cachedLogoDataUri === null) {
    cachedLogoDataUri = readDataUri(LOGO_IMG_PATH, 'image/png');
  }
  return cachedLogoDataUri;
}

function getEmbeddedFontCss(): string {
  if (cachedFontCss !== null) return cachedFontCss;

  // Mandatory primary font for ALL Kurdish & Arabic text: NRT-Reg.ttf
  const nrtPathPrimary = path.join(FONTS_DIR, 'NRT-Reg.ttf');
  const nrtPathFallback = path.join(ASSETS_DIR, 'NRT-Reg.ttf');
  const nrtDataUri =
    readDataUri(nrtPathPrimary, 'font/ttf') || readDataUri(nrtPathFallback, 'font/ttf');

  if (!nrtDataUri) {
    throw new Error(
      `Mandatory Kurdish/Arabic font NRT-Reg.ttf is missing (checked ${nrtPathPrimary} and ${nrtPathFallback}). Refusing to generate PDF with fallback font.`
    );
  }

  const notoReg = readDataUri(path.join(FONTS_DIR, 'NotoSansArabic-Regular.ttf'), 'font/ttf');
  const notoSemi = readDataUri(path.join(FONTS_DIR, 'NotoSansArabic-SemiBold.ttf'), 'font/ttf');
  const notoBold = readDataUri(path.join(FONTS_DIR, 'NotoSansArabic-Bold.ttf'), 'font/ttf');
  const interReg = readDataUri(path.join(FONTS_DIR, 'Inter-Regular.ttf'), 'font/ttf');
  const interSemi = readDataUri(path.join(FONTS_DIR, 'Inter-SemiBold.ttf'), 'font/ttf');
  const interBold = readDataUri(path.join(FONTS_DIR, 'Inter-Bold.ttf'), 'font/ttf');

  const rules: string[] = [];

  // Register NRT-Reg.ttf (Regular weight 400; covers 100-900 so no missing bold fallback occurs)
  rules.push(`
      @font-face {
        font-family: 'NRT Kurdish';
        src: url('${nrtDataUri}') format('truetype');
        font-weight: 100 900;
        font-style: normal;
        font-display: block;
        unicode-range: U+0600-06FF, U+0750-077F, U+08A0-08FF, U+FB50-FDFF, U+FE70-FEFF;
      }
      @font-face {
        font-family: 'NRT';
        src: url('${nrtDataUri}') format('truetype');
        font-weight: 100 900;
        font-style: normal;
        font-display: block;
      }
  `);

  // Secondary glyph-only fallback for the 7 extended Persian digits (U+06F0-06F3, U+06F7-06F9) not in NRT-Reg.ttf
  if (notoReg) {
    rules.push(`
      @font-face {
        font-family: 'Noto Sans Arabic';
        src: url('${notoReg}') format('truetype');
        font-weight: 400;
        font-style: normal;
        font-display: block;
      }
    `);
  }
  if (notoSemi) {
    rules.push(`
      @font-face {
        font-family: 'Noto Sans Arabic';
        src: url('${notoSemi}') format('truetype');
        font-weight: 600;
        font-style: normal;
        font-display: block;
      }
    `);
  }
  if (notoBold) {
    rules.push(`
      @font-face {
        font-family: 'Noto Sans Arabic';
        src: url('${notoBold}') format('truetype');
        font-weight: 700 900;
        font-style: normal;
        font-display: block;
      }
    `);
  }
  if (interReg) {
    rules.push(`
      @font-face {
        font-family: 'Inter';
        src: url('${interReg}') format('truetype');
        font-weight: 400 500;
        font-style: normal;
        font-display: block;
      }
    `);
  }
  if (interSemi) {
    rules.push(`
      @font-face {
        font-family: 'Inter';
        src: url('${interSemi}') format('truetype');
        font-weight: 600;
        font-style: normal;
        font-display: block;
      }
    `);
  }
  if (interBold) {
    rules.push(`
      @font-face {
        font-family: 'Inter';
        src: url('${interBold}') format('truetype');
        font-weight: 700 900;
        font-style: normal;
        font-display: block;
      }
    `);
  }

  cachedFontCss = rules.join('\n');
  return cachedFontCss;
}

function findPuppeteerCachedBrowser(): string | null {
  const cacheRoots = [
    process.env.PUPPETEER_CACHE_DIR,
    path.join(os.homedir(), '.cache', 'puppeteer'),
  ].filter(Boolean) as string[];

  const exeNames = new Set([
    'chrome-headless-shell',
    'chrome-headless-shell.exe',
    'Google Chrome for Testing',
    'chrome',
    'chrome.exe',
  ]);

  const walk = (dir: string, depth: number): string[] => {
    if (depth > 6) return [];
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
    const found: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        found.push(...walk(full, depth + 1));
      } else if (entry.isFile() && exeNames.has(entry.name)) {
        try {
          fs.accessSync(full, fs.constants.X_OK);
          found.push(full);
        } catch {}
      }
    }
    return found;
  };

  for (const root of cacheRoots) {
    for (const sub of ['chrome', 'chrome-headless-shell']) {
      const base = path.join(root, sub);
      if (!fs.existsSync(base)) continue;
      const matches = walk(base, 0);
      if (matches.length > 0) {
        // Prefer newest version directory alphabetically descending
        matches.sort((a, b) => b.localeCompare(a));
        return matches[0];
      }
    }
  }
  return null;
}

export function findChromiumExecutable(): string | null {
  const home = os.homedir();
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    process.env.CHROME_PATH,
    process.env.CHROMIUM_PATH,
    // Windows
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    // macOS (system & per-user Applications)
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    path.join(home, 'Applications', 'Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome'),
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    path.join(home, 'Applications', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'),
    // Linux / Docker
    '/usr/bin/chromium-browser',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
  ].filter(Boolean) as string[];

  for (const exe of candidates) {
    try {
      if (fs.existsSync(exe)) return exe;
    } catch {}
  }

  return findPuppeteerCachedBrowser();
}

let browserPromise: Promise<Browser> | null = null;

async function getBrowser(): Promise<Browser> {
  if (browserPromise) {
    try {
      const existing = await browserPromise;
      if (existing.connected) return existing;
    } catch {}
    browserPromise = null;
  }

  const executablePath = findChromiumExecutable();
  if (!executablePath) {
    throw new Error(
      'No Chromium/Chrome/Edge executable found. Set PUPPETEER_EXECUTABLE_PATH or install Chromium.'
    );
  }

  const puppeteerMod = await importEsm('puppeteer-core');
  const puppeteer = puppeteerMod.default || puppeteerMod;

  const launchPromise = puppeteer.launch({
    executablePath,
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--disable-extensions',
      '--font-render-hinting=none',
    ],
  }) as Promise<Browser>;
  browserPromise = launchPromise;

  const browser = await launchPromise;
  browser.on('disconnected', () => {
    browserPromise = null;
  });
  return browser;
}

function inlineKnownAssetUrls(html: string): string {
  const bgUri = getBgDataUri();
  const logoUri = getLogoDataUri();
  let out = html;
  if (bgUri) {
    out = out.replace(/(?:https?:\/\/[^"'()\s]+)?\/invoice-bg\.png(?:\?[^"'()\s]*)?/gi, bgUri);
  }
  if (logoUri) {
    out = out.replace(/(?:https?:\/\/[^"'()\s]+)?\/invoice-logo\.png(?:\?[^"'()\s]*)?/gi, logoUri);
  }
  return out;
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Renders any A4 invoice or financial report HTML container (with `[data-invoice-page="true"]` sheets)
 * into a true vector PDF with embedded Noto Sans Arabic + Inter fonts and full HarfBuzz/ICU BiDi shaping.
 */
export async function renderHtmlToA4PdfBuffer(
  bodyHtml: string,
  options: { title?: string; extraCss?: string } = {}
): Promise<Buffer> {
  const safeHtml = inlineKnownAssetUrls(bodyHtml);
  const title = escapeHtml(options.title || 'Order Center Document');
  const fontCss = getEmbeddedFontCss();

  const fullDoc = `<!DOCTYPE html>
<html lang="ckb" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>${title}</title>
  <style>
    ${fontCss}
    @page {
      size: A4 portrait;
      margin: 0;
    }
    *, *::before, *::after {
      box-sizing: border-box !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      margin: 0 !important;
      padding: 0 !important;
      width: 794px !important;
      background: #ffffff !important;
      font-family: 'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif;
      font-feature-settings: "kern" 1, "liga" 1, "calt" 1;
      text-rendering: optimizeLegibility;
      -webkit-font-smoothing: antialiased;
    }
    [data-invoice-document="true"] {
      display: block !important;
      width: 794px !important;
      margin: 0 !important;
      padding: 0 !important;
      gap: 0 !important;
    }
    [data-invoice-page="true"] {
      position: relative !important;
      width: 794px !important;
      min-width: 794px !important;
      max-width: 794px !important;
      height: 1122px !important;
      min-height: 1122px !important;
      max-height: 1122px !important;
      margin: 0 !important;
      box-shadow: none !important;
      border: none !important;
      overflow: hidden !important;
      page-break-after: always !important;
      break-after: page !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      font-family: 'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif !important;
    }
    [data-invoice-page="true"]:last-child {
      page-break-after: auto !important;
      break-after: auto !important;
    }
    [data-invoice-bg="true"] {
      position: absolute !important;
      top: 0 !important;
      left: 0 !important;
      width: 100% !important;
      height: 100% !important;
      max-width: none !important;
      max-height: none !important;
      object-fit: fill !important;
    }
    /* Never break cursive Kurdish/Arabic joining with letter-spacing */
    [dir="rtl"], [data-kurdish-notes="true"] {
      letter-spacing: 0 !important;
      font-feature-settings: "kern" 1, "liga" 1, "calt" 1;
    }
    [data-kurdish-notes="true"] {
      font-family: 'NRT Kurdish', 'Inter', 'Noto Sans Arabic', sans-serif !important;
      line-height: 1.85 !important;
      unicode-bidi: plaintext !important;
      white-space: pre-wrap !important;
      word-break: break-word !important;
      overflow-wrap: break-word !important;
    }
    ${options.extraCss || ''}
  </style>
</head>
<body>${safeHtml}</body>
</html>`;

  const browser = await getBrowser();
  const page = await browser.newPage();
  try {
    await page.setViewport({ width: 794, height: 1122, deviceScaleFactor: 1 });
    // Block external network requests so PDF generation is 100% deterministic & fast offline
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      const url = req.url();
      if (url.startsWith('data:') || url.startsWith('about:') || url.startsWith('file:')) {
        req.continue();
      } else {
        req.abort();
      }
    });

    await page.setContent(fullDoc, { waitUntil: 'load', timeout: 15000 });
    const fontCheck = await page.evaluate(async () => {
      if (document.fonts) {
        await Promise.all([
          document.fonts.load('400 16px "NRT Kurdish"', 'کۆمپانیای ئۆردەر سەنتەر'),
          document.fonts.load('400 16px "NRT"', 'شركة أوردر سنتر'),
          document.fonts.load('400 14px "Inter"', 'OrderCenter 123'),
        ]).catch(() => {});
        if (document.fonts.ready) {
          await document.fonts.ready;
        }
      }
      const imgs = Array.from(document.querySelectorAll('img'));
      await Promise.all(
        imgs.map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.addEventListener('load', () => resolve(), { once: true });
                img.addEventListener('error', () => resolve(), { once: true });
                setTimeout(resolve, 2000);
              })
        )
      );
      return {
        nrtKurdishReady: Boolean(document.fonts && document.fonts.check('400 16px "NRT Kurdish"', 'کۆمپانیا')),
        nrtReady: Boolean(document.fonts && document.fonts.check('400 16px "NRT"', 'کۆمپانیا')),
      };
    });
    if (!fontCheck.nrtKurdishReady && !fontCheck.nrtReady) {
      throw new Error('Mandatory NRT-Reg.ttf font failed to load in Chromium PDF engine.');
    }

    const pdfUint8 = await page.pdf({
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
      margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' },
    });

    return Buffer.from(pdfUint8);
  } finally {
    await page.close().catch(() => {});
  }
}

// ─── Standalone Backend A4 Invoice HTML Builder (matches InvoiceDocument.tsx 1:1) ───

const fmtUsdClean = (n: number): string => {
  const num = Number(n) || 0;
  const rounded = Math.round(num * 1000) / 1000;
  if (Number.isInteger(rounded)) return rounded.toLocaleString('en-US');
  return rounded.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
};

const fmtUsdFixed = (n: number): string => {
  const num = Math.round((Number(n) || 0) * 100) / 100;
  return num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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

interface StandalonePageSlice {
  items: any[];
  itemStartIndex: number;
  showItemsTable: boolean;
  showSummary: boolean;
  showPaymentTrail: boolean;
  noteParagraphs: string[];
  isContinuedNotes: boolean;
}

const estimateParagraphHeight = (para: string, maxCharsPerLine = 68, lineHeightPx = 22.5): number => {
  const trimmed = para.trim();
  if (!trimmed) return 10;
  const lines = Math.max(1, Math.ceil(trimmed.length / maxCharsPerLine));
  return lines * lineHeightPx + 6;
};

function paginateStandaloneInvoice(invoice: IInvoice): StandalonePageSlice[] {
  const items = Array.isArray(invoice.items) ? invoice.items : [];
  const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
  const refunds = Array.isArray(invoice.refunds) ? invoice.refunds : [];
  const hasTrail = payments.length + refunds.length > 0 || invoice.paymentMode !== undefined;
  const rawNotes = String(invoice.notes || '').replace(/\r\n/g, '\n').trim();
  const noteParagraphs = rawNotes ? rawNotes.split('\n') : [];

  const entryHeights: number[] = [
    ...payments.map(() => 48),
    ...refunds.map(() => 64),
  ];

  const plan = paginateInvoiceSmart({
    limits: DEFAULT_A4_LIMITS,
    tableTopMargin: 22,
    tableHeaderHeight: 44,
    emptyTableBodyHeight: 54,
    itemHeights: items.map((it) => {
      const nameLen = String(it?.productName || '').trim().length;
      return 22 + Math.max(1, Math.ceil(nameLen / 28)) * 21;
    }),
    summaryHeight: 154,
    paymentTrail: {
      visible: hasTrail,
      topMargin: 18,
      chromeHeight: 62 + (refunds.length > 0 ? 58 : 0),
      entryHeights,
    },
    notes: {
      topMargin: 14,
      chromeHeight: 52,
      lines: noteParagraphs.map((text) => ({
        text,
        height: estimateParagraphHeight(text, 68, 23) - 6,
      })),
    },
  });

  return plan.map((p) => ({
    items: p.itemIndices.map((idx) => items[idx]),
    itemStartIndex: p.itemIndices.length > 0 ? p.itemIndices[0] : 0,
    showItemsTable: p.showItemsTable,
    showSummary: p.showSummary,
    showPaymentTrail: p.showPaymentTrail,
    noteParagraphs: p.noteLines,
    isContinuedNotes: p.isContinuedNotes,
  }));
}

/**
 * Generates an exact Kurdish A4 invoice PDF purely on the backend using Chromium + Noto Sans Arabic.
 * Matches InvoiceDocument.tsx layout, colors, USD-only Payment Trail (including refunds), and Notes.
 */
export async function generateInvoicePdfWithChromium(
  invoice: IInvoice,
  biz: PdfBusinessInfo = DEFAULT_BIZ
): Promise<Buffer> {
  const bgUri = getBgDataUri();
  const logoUri = getLogoDataUri();
  const approvalAssets = await resolveInvoiceApprovalImages(invoice.approval || null);
  const pages = paginateStandaloneInvoice(invoice);

  const subtotalUsd = Math.round((Number(invoice.subtotalUsd) || 0) * 100) / 100;
  const discountUsd = Math.round((Number(invoice.discountUsd) || 0) * 100) / 100;
  const netTotalUsd = Math.max(0, Math.round((subtotalUsd - discountUsd) * 100) / 100);
  const payments = Array.isArray(invoice.payments) ? invoice.payments : [];
  const refunds = Array.isArray(invoice.refunds) ? invoice.refunds : [];
  const paidUsd =
    payments.length > 0
      ? Math.round(payments.reduce((s, p) => s + (Number(p.amountUsd) || 0), 0) * 100) / 100
      : Math.round((Number(invoice.advancePaymentUsd) || 0) * 100) / 100;
  const totalRefundedUsd =
    refunds.length > 0
      ? Math.round(refunds.reduce((s, r) => s + (Number(r.amountUsd) || 0), 0) * 100) / 100
      : Math.round((Number(invoice.totalRefundedUsd) || 0) * 100) / 100;
  const netRetainedUsd = Math.max(0, Math.round((paidUsd - totalRefundedUsd) * 100) / 100);
  const remainingUsd = Math.max(0, Math.round((netTotalUsd - paidUsd) * 100) / 100);
  const collectionPct = netTotalUsd > 0 ? Math.min(100, Math.round((paidUsd / netTotalUsd) * 100)) : 0;

  type TrailEntry = {
    kind: 'payment' | 'refund';
    at: string;
    amountUsd: number;
    label: string;
    ref?: string;
    reason?: string;
  };
  const trailEntries: TrailEntry[] = [
    ...payments.map((p: any) => ({
      kind: 'payment' as const,
      at: String(p.paidAt || invoice.invoiceDate || ''),
      amountUsd: Number(p.amountUsd) || 0,
      label: p.paymentType === 'full' ? 'FULL PAYMENT' : 'PARTIAL PAYMENT',
    })),
    ...refunds.map((r: any) => ({
      kind: 'refund' as const,
      at: String(r.refundedAt || invoice.invoiceDate || ''),
      amountUsd: Number(r.amountUsd) || 0,
      label: 'REFUND',
      ref: r.refundRef || '',
      reason: r.reason || '',
    })),
  ].sort((a, b) => new Date(a.at || 0).getTime() - new Date(b.at || 0).getTime());

  const pageHtmlList = pages.map((slice, idx) => {
    const isFirstPage = idx === 0;
    const isLastPage = idx === pages.length - 1;

    const itemsRowsHtml = slice.items
      .map((item, rIdx) => {
        const num = slice.itemStartIndex + rIdx + 1;
        const pName = String(item.productName || '—');
        const pRtl = hasRtlChars(pName);
        const bg = rIdx % 2 === 1 ? '#fafafa' : '#ffffff';
        return `
          <tr style="background:${bg}; border-bottom:1px solid #e5e7eb;">
            <td style="padding:10px 8px; text-align:center; font-size:12px; color:#64748b; font-weight:600; direction:ltr;">${num}</td>
            <td style="padding:10px 12px; text-align:${pRtl ? 'right' : 'left'}; font-size:12.5px; color:#111827; font-weight:600; direction:${pRtl ? 'rtl' : 'ltr'}; unicode-bidi:plaintext; line-height:1.6;">${escapeHtml(pName)}</td>
            <td style="padding:10px 8px; text-align:center; font-size:12.5px; color:#111827; font-weight:600; direction:ltr;">${Number(item.quantity) || 0}</td>
            <td style="padding:10px 8px; text-align:center; font-size:12.5px; color:#111827; font-weight:600; direction:ltr;">$${fmtUsdClean(Number(item.unitPriceUsd) || 0)}</td>
            <td style="padding:10px 8px; text-align:center; font-size:12.5px; color:#711612; font-weight:700; direction:ltr;">$${fmtUsdClean(Number(item.totalUsd) || 0)}</td>
          </tr>
        `;
      })
      .join('');

    const paymentTrailHtml = slice.showPaymentTrail
      ? `
        <div dir="ltr" style="margin-top:14px; border:1px solid #e5e7eb; border-radius:6px; overflow:hidden; background:#ffffff;">
          <div style="display:flex; align-items:center; justify-content:space-between; padding:10px 14px; background:#f8fafc; border-bottom:1px solid #e5e7eb;">
            <div style="display:flex; align-items:center; gap:10px;">
              <div style="width:24px; height:24px; border-radius:50%; background:#711612; color:#ffffff; font-size:11px; font-weight:800; display:flex; align-items:center; justify-content:center;">${trailEntries.length}</div>
              <div>
                <div style="font-size:11.5px; font-weight:700; color:#1e293b;">Payment trail · ${trailEntries.length} ${trailEntries.length === 1 ? 'entry' : 'entries'}</div>
                <div style="font-size:10.5px; color:#64748b;">${remainingUsd > 0 ? `$${fmtUsdFixed(remainingUsd)} still open` : 'Fully settled'}</div>
              </div>
            </div>
            <div style="font-size:11px; font-weight:700; color:#475569;">${collectionPct}% collected</div>
          </div>
          ${
            refunds.length > 0
              ? `
            <div style="display:grid; grid-template-columns:repeat(4,1fr); gap:8px; padding:10px 14px; background:#fefce8; border-bottom:1px solid #e5e7eb; font-size:10.5px;">
              <div><div style="color:#64748b; font-weight:600;">Total Payments Received</div><div style="color:#065f46; font-weight:800;">$${fmtUsdFixed(paidUsd)}</div></div>
              <div><div style="color:#64748b; font-weight:600;">Total Customer Refunds</div><div style="color:#b91c1c; font-weight:800;">−$${fmtUsdFixed(totalRefundedUsd)}</div></div>
              <div><div style="color:#64748b; font-weight:600;">Net Payments Retained</div><div style="color:#1e293b; font-weight:800;">$${fmtUsdFixed(netRetainedUsd)}</div></div>
              <div><div style="color:#64748b; font-weight:600;">Remaining Amount Due</div><div style="color:#711612; font-weight:800;">$${fmtUsdFixed(remainingUsd)}</div></div>
            </div>
          `
              : ''
          }
          ${
            trailEntries.length > 0
              ? `
            <div style="padding:6px 14px;">
              ${trailEntries
                .map((e) => {
                  const isRef = e.kind === 'refund';
                  return `
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; padding:7px 0; border-bottom:1px solid #f1f5f9; font-size:11px;">
                      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                        <span style="color:#64748b; font-weight:600;">${escapeHtml(formatDateDDMMYYYY(e.at))}</span>
                        <span style="padding:2px 7px; border-radius:999px; font-size:9.5px; font-weight:800; ${
                          isRef
                            ? 'background:#fee2e2; color:#b91c1c; border:1px solid #fca5a5;'
                            : 'background:#dcfce7; color:#166534; border:1px solid #86efac;'
                        }">${escapeHtml(e.label)}</span>
                        ${e.reason ? `<span style="color:#475569; unicode-bidi:plaintext;">Reason: ${escapeHtml(e.reason)}</span>` : ''}
                        ${e.ref ? `<span style="color:#94a3b8; font-weight:700;">${escapeHtml(e.ref)}</span>` : ''}
                      </div>
                      <span style="font-weight:800; ${isRef ? 'color:#b91c1c;' : 'color:#065f46;'}">${isRef ? '−' : ''}$${fmtUsdFixed(e.amountUsd)}</span>
                    </div>
                  `;
                })
                .join('')}
            </div>
          `
              : ''
          }
        </div>
      `
      : '';

    const notesHtml =
      slice.noteParagraphs.length > 0
        ? (() => {
            const joined = slice.noteParagraphs.join('\n');
            const isRtl = hasRtlChars(joined);
            return `
              <div dir="rtl" style="margin-top:14px; background:#f7f7f7; border:1px solid #e5e5e5; border-radius:4px; padding:12px 16px;">
                <div style="font-size:13px; font-weight:700; line-height:1.5; color:#222222; margin-bottom:6px; text-align:right; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">
                  ${slice.isContinuedNotes ? 'تێبینی (بەردەوامی):' : 'تێبینی:'}
                </div>
                <div data-kurdish-notes="true" dir="${isRtl ? 'rtl' : 'ltr'}" style="font-size:12.5px; color:#374151; line-height:1.85; text-align:${isRtl ? 'right' : 'left'}; white-space:pre-wrap; word-break:break-word; unicode-bidi:plaintext; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">${escapeHtml(joined)}</div>
              </div>
            `;
          })()
        : '';

    return `
      <div data-invoice-page="true" style="position:relative; width:794px; height:1122px; background:#ffffff; display:flex; flex-direction:column; justify-content:space-between; overflow:hidden; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">
        ${bgUri ? `<img data-invoice-bg="true" src="${bgUri}" alt="" style="position:absolute; inset:0; width:100%; height:100%; object-fit:fill; z-index:0; pointer-events:none;" />` : ''}

        <div style="position:relative; z-index:1; flex:1; padding:${isFirstPage ? '128px 46px 12px 46px' : '116px 46px 12px 46px'};">
          <!-- Brand Header -->
          <div style="text-align:right; margin-bottom:14px;">
            <div style="font-size:28px; font-weight:800; color:#2b2b2b; line-height:1.15; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif; direction:ltr; text-align:left;">
              ${escapeHtml(biz.companyNameEn)}
            </div>
            <div dir="rtl" style="font-size:13px; font-weight:600; color:#555555; margin-top:4px; text-align:left; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">
              ${escapeHtml(biz.descriptionKu)}
            </div>
            <div style="height:2px; background:#8B1A1A; margin-top:8px;"></div>
          </div>

          ${
            isFirstPage
              ? `
            <!-- Metadata Block -->
            <div dir="ltr" style="display:flex; justify-content:space-between; gap:20px; background:#f8f9fa; border:1px solid #e5e7eb; border-radius:6px; padding:12px 16px; margin-bottom:16px; font-size:12px;">
              <div style="display:flex; flex-direction:column; gap:6px; flex:1;">
                <div><span style="color:#6b7280; font-weight:700; display:inline-block; width:74px;">Name:</span> <span style="color:#111827; font-weight:700; unicode-bidi:plaintext;">${escapeHtml(invoice.customerName || '—')}</span></div>
                <div><span style="color:#6b7280; font-weight:700; display:inline-block; width:74px;">Phone:</span> <span style="color:#111827; font-weight:700;">${escapeHtml(invoice.customerPhone || '—')}</span></div>
                <div><span style="color:#6b7280; font-weight:700; display:inline-block; width:74px;">Address:</span> <span style="color:#111827; font-weight:600; unicode-bidi:plaintext;">${escapeHtml(invoice.customerAddress || '—')}</span></div>
              </div>
              <div style="display:flex; flex-direction:column; gap:6px; min-width:190px; text-align:right;">
                <div><span style="color:#6b7280; font-weight:700;">Invoice ID:</span> <span style="color:#711612; font-weight:800;">#${escapeHtml(invoice.invoiceId)}</span></div>
                <div><span style="color:#6b7280; font-weight:700;">Date:</span> <span style="color:#111827; font-weight:700;">${escapeHtml(formatDateDDMMYYYY(invoice.invoiceDate))}</span></div>
                ${invoice.customerId ? `<div><span style="color:#6b7280; font-weight:700;">Customer ID:</span> <span style="color:#111827; font-weight:700;">${escapeHtml(invoice.customerId)}</span></div>` : ''}
              </div>
            </div>
          `
              : ''
          }

          ${
            slice.showItemsTable && slice.items.length > 0
              ? `
            <table dir="rtl" style="width:100%; border-collapse:collapse; margin-bottom:12px; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">
              <thead>
                <tr style="background:#8B1A1A; color:#ffffff;">
                  <th style="padding:9px 8px; font-size:12px; font-weight:700; text-align:center; width:44px;">#</th>
                  <th style="padding:9px 12px; font-size:12px; font-weight:700; text-align:right;">کاڵا</th>
                  <th style="padding:9px 8px; font-size:12px; font-weight:700; text-align:center; width:74px;">ژمارە</th>
                  <th style="padding:9px 8px; font-size:12px; font-weight:700; text-align:center; width:104px;">نرخ</th>
                  <th style="padding:9px 8px; font-size:12px; font-weight:700; text-align:center; width:112px;">کۆی گشتی</th>
                </tr>
              </thead>
              <tbody>
                ${itemsRowsHtml}
              </tbody>
            </table>
          `
              : ''
          }

          ${
            slice.showSummary
              ? `
            <div dir="rtl" style="display:flex; justify-content:flex-end; margin-top:10px;">
              <div style="width:310px; border:1px solid #e5e7eb; border-radius:6px; overflow:hidden; background:#ffffff; font-size:12.5px;">
                <div style="display:flex; justify-content:space-between; padding:8px 14px; border-bottom:1px solid #f1f5f9;">
                  <span style="color:#4b5563; font-weight:600;">کۆی گشتی:</span>
                  <span style="font-weight:700; color:#111827; direction:ltr;">$${fmtUsdClean(subtotalUsd)}</span>
                </div>
                ${
                  discountUsd > 0
                    ? `
                  <div style="display:flex; justify-content:space-between; padding:8px 14px; border-bottom:1px solid #f1f5f9;">
                    <span style="color:#4b5563; font-weight:600;">داشکاندن:</span>
                    <span style="font-weight:700; color:#b91c1c; direction:ltr;">-$${fmtUsdClean(discountUsd)}</span>
                  </div>
                `
                    : ''
                }
                <div style="display:flex; justify-content:space-between; padding:8px 14px; border-bottom:1px solid #f1f5f9;">
                  <span style="color:#4b5563; font-weight:600;">بڕی پارەی دراو:</span>
                  <span style="font-weight:700; color:#065f46; direction:ltr;">$${fmtUsdClean(paidUsd)}</span>
                </div>
                <div style="display:flex; justify-content:space-between; padding:10px 14px; background:#8B1A1A; color:#ffffff;">
                  <span style="font-weight:700;">بڕی ماوە:</span>
                  <span style="font-weight:800; direction:ltr;">$${fmtUsdClean(remainingUsd)}</span>
                </div>
              </div>
            </div>
          `
              : ''
          }

          ${paymentTrailHtml}
          ${notesHtml}
        </div>

        ${
          isLastPage
            ? (() => {
                const sigW = approvalAssets.signaturePlacement.widthPx;
                const sigX = approvalAssets.signaturePlacement.offsetX;
                const sigY = approvalAssets.signaturePlacement.offsetY;
                const stW = approvalAssets.stampPlacement.widthPx;
                const stX = approvalAssets.stampPlacement.offsetX;
                const stY = approvalAssets.stampPlacement.offsetY;

                const sigMaxH = Math.min(220, Math.round(sigW * 0.79));
                const stMaxH = Math.min(260, Math.round(stW * 1.17));

                const sigImgHtml = approvalAssets.signatureDataUri
                  ? `<img src="${approvalAssets.signatureDataUri}" alt="Authorized Signature" style="position:absolute; left:${sigX}px; bottom:${38 - sigY}px; width:${sigW}px; max-width:none; max-height:${sigMaxH}px; height:auto; object-fit:contain; pointer-events:none; z-index:2;" />`
                  : '';
                const stampImgHtml = approvalAssets.stampDataUri
                  ? `<img src="${approvalAssets.stampDataUri}" alt="Company Stamp" style="position:absolute; left:${stX}px; bottom:${16 - stY}px; width:${stW}px; max-width:none; max-height:${stMaxH}px; height:auto; object-fit:contain; pointer-events:none; z-index:2;" />`
                  : '';

                return `
          <div style="position:relative; z-index:1; height:156px; flex-shrink:0; display:flex; flex-direction:column; justify-content:flex-end;">
            <div dir="ltr" style="position:relative; padding-left:78px; padding-bottom:16px;">
              <div style="position:relative; width:150px; text-align:center;">
                ${sigImgHtml}
                ${stampImgHtml}
                <div style="height:32px;"></div>
                <div style="width:100%; height:1px; background:#777777;"></div>
                <div dir="rtl" style="margin-top:8px; font-size:15px; font-weight:700; color:#2b2b2b; line-height:1.4; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">
                  واژام یاسین قادر
                </div>
              </div>
            </div>
            <div dir="rtl" style="position:relative; z-index:1; padding:0 28px 20px 28px; display:flex; align-items:center; justify-content:flex-start; gap:14px;">
              ${logoUri ? `<img src="${logoUri}" alt="Order Center Logo" style="width:56px; height:56px; border-radius:50%; object-fit:contain; flex-shrink:0;" />` : ''}
              <div style="font-size:11.5px; font-weight:500; color:#444444; line-height:1.5; font-family:'NRT Kurdish','Inter','Noto Sans Arabic',sans-serif;">
                ${escapeHtml(biz.addressKu)}
              </div>
            </div>
          </div>
        `;
              })()
            : `<div style="height:24px;"></div>`
        }
      </div>
    `;
  });

  return renderHtmlToA4PdfBuffer(
    `<div data-invoice-document="true">${pageHtmlList.join('')}</div>`,
    { title: `Invoice #${invoice.invoiceId}` }
  );
}
