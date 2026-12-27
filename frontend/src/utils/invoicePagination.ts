/**
 * Shared Smart A4 Invoice Pagination Engine (Portrait A4: 210mm x 297mm = 794px x 1122px @ 96 DPI)
 *
 * Keep-Together Guarantees:
 * 1. Customer Information is indivisible (Page 1 header chrome).
 * 2. Every individual product row stays complete on one page; table header repeats on continuation pages.
 * 3. Financial Summary stays complete on one page.
 * 4. Unified Final Content Group (Payment History + Notes + Stamp + Signature + Footer) stays together
 *    on the final page whenever physically possible.
 * 5. Notes are NEVER split between pages when the complete Notes section fits on one A4 page.
 * 6. Payment History is NEVER split between pages when the complete card fits on one A4 page.
 * 7. Oversized fallback ONLY activates when a single section physically exceeds a full usable A4 page,
 *    splitting strictly at safe line/entry boundaries with zero clipping, blank pages, or infinite loops.
 */

export interface SmartPaginationLimits {
  /** Usable body height on Page 1 when the final footer renders on Page 1. */
  page1WithFooter: number;
  /** Usable body height on Page 1 when there is no footer on Page 1. */
  page1NoFooter: number;
  /** Usable body height on Page 2+ when there is no footer on that page. */
  pageNextNoFooter: number;
  /** Usable body height on Page 2+ when the final footer renders on that page. */
  pageNextWithFooter: number;
}

export interface SmartPaginationInput {
  limits: SmartPaginationLimits;
  /** Height of the table top margin (margin above the table container). */
  tableTopMargin: number;
  /** Height of the repeated table header row. */
  tableHeaderHeight: number;
  /** Empty-state height if there are 0 product rows. */
  emptyTableBodyHeight: number;
  /** Rendered height of each product row (in original order). */
  itemHeights: number[];
  /** Complete rendered height of the Financial Summary section (including its top margin). */
  summaryHeight: number;
  /** Payment Trail card measurements. */
  paymentTrail: {
    /** Whether the Payment Trail card should be rendered at all. */
    visible: boolean;
    /** Top margin above the Payment Trail card. */
    topMargin: number;
    /** Header + padding + optional refund summary strip height (everything except entry rows). */
    chromeHeight: number;
    /** Height of each individual payment/refund entry row (in display order). */
    entryHeights: number[];
  };
  /** Customer-visible Notes card measurements. */
  notes: {
    /** Top margin above the Notes card. */
    topMargin: number;
    /** Heading + vertical padding + border height (everything except note lines). */
    chromeHeight: number;
    /** Original note lines/paragraphs and their rendered heights. */
    lines: { text: string; height: number }[];
  };
}

export interface SmartPagePlan {
  showItemsTable: boolean;
  itemIndices: number[];
  showSummary: boolean;
  showPaymentTrail: boolean;
  /** Indices of payment/refund trail entries rendered on this page (all indices when not split). */
  paymentEntryIndices: number[];
  isContinuedPaymentTrail: boolean;
  /** Note lines rendered on this page (all lines when not split). */
  noteLines: string[];
  isContinuedNotes: boolean;
  /** Estimated/measured used body height (excluding chrome & footer). */
  usedHeight: number;
}

export const A4_WIDTH_PX = 794; // 210mm @ 96 DPI
export const A4_HEIGHT_PX = 1122; // 297mm @ 96 DPI

/** Default A4 usable body heights matching InvoiceDocument.tsx (794 x 1122px). */
export const DEFAULT_A4_LIMITS: SmartPaginationLimits = {
  page1WithFooter: 670,
  page1NoFooter: 805,
  pageNextNoFooter: 950,
  pageNextWithFooter: 815,
};

const createEmptyPage = (): SmartPagePlan => ({
  showItemsTable: false,
  itemIndices: [],
  showSummary: false,
  showPaymentTrail: false,
  paymentEntryIndices: [],
  isContinuedPaymentTrail: false,
  noteLines: [],
  isContinuedNotes: false,
  usedHeight: 0,
});

export function paginateInvoiceSmart(input: SmartPaginationInput): SmartPagePlan[] {
  const { limits, tableTopMargin, tableHeaderHeight, emptyTableBodyHeight, itemHeights, summaryHeight, paymentTrail, notes } = input;

  const hasItems = itemHeights.length > 0;
  const itemsBlockTotal = hasItems
    ? tableTopMargin + tableHeaderHeight + itemHeights.reduce((s, h) => s + h, 0)
    : tableTopMargin + tableHeaderHeight + emptyTableBodyHeight;

  const trailEntriesTotal = paymentTrail.entryHeights.reduce((s, h) => s + h, 0);
  const trailFullHeight = paymentTrail.visible
    ? paymentTrail.topMargin + paymentTrail.chromeHeight + trailEntriesTotal
    : 0;

  const hasNotes = notes.lines.length > 0;
  const notesLinesTotal = notes.lines.reduce((s, l) => s + l.height, 0);
  const notesFullHeight = hasNotes ? notes.topMargin + notes.chromeHeight + notesLinesTotal : 0;

  const finalGroupFullHeight = trailFullHeight + notesFullHeight;

  // ── Scenario A: Everything fits on 1 single A4 page WITH the footer ───────────────────
  if (itemsBlockTotal + summaryHeight + finalGroupFullHeight <= limits.page1WithFooter) {
    return [
      {
        showItemsTable: true,
        itemIndices: itemHeights.map((_, i) => i),
        showSummary: true,
        showPaymentTrail: paymentTrail.visible,
        paymentEntryIndices: paymentTrail.visible ? paymentTrail.entryHeights.map((_, i) => i) : [],
        isContinuedPaymentTrail: false,
        noteLines: notes.lines.map((l) => l.text),
        isContinuedNotes: false,
        usedHeight: itemsBlockTotal + summaryHeight + finalGroupFullHeight,
      },
    ];
  }

  // ── Multi-page Smart Layout ────────────────────────────────────────────────────────────
  const pages: SmartPagePlan[] = [];
  let pageIndex = 0;
  let current = createEmptyPage();

  const noFooterLimit = () => (pageIndex === 0 ? limits.page1NoFooter : limits.pageNextNoFooter);
  const withFooterLimit = () => (pageIndex === 0 ? limits.page1WithFooter : limits.pageNextWithFooter);

  const pushPage = () => {
    pages.push(current);
    pageIndex += 1;
    current = createEmptyPage();
  };

  // 1. Product Rows (indivisible rows; repeat table header on continuation pages)
  if (!hasItems) {
    current.showItemsTable = true;
    current.usedHeight += tableTopMargin + tableHeaderHeight + emptyTableBodyHeight;
  } else {
    for (let i = 0; i < itemHeights.length; i++) {
      const rowH = Math.max(1, itemHeights[i]);
      const headerCost = current.showItemsTable ? 0 : tableTopMargin + tableHeaderHeight;
      if (current.usedHeight + headerCost + rowH > noFooterLimit() && current.usedHeight > 0) {
        pushPage();
      }
      if (!current.showItemsTable) {
        current.showItemsTable = true;
        current.usedHeight += tableTopMargin + tableHeaderHeight;
      }
      current.itemIndices.push(i);
      current.usedHeight += rowH;
    }
  }

  // 2. Financial Summary (strictly indivisible)
  if (current.usedHeight + summaryHeight > noFooterLimit() && current.usedHeight > 0) {
    pushPage();
  }
  current.showSummary = true;
  current.usedHeight += summaryHeight;

  // 3. Unified Final Invoice Content Group: Payment History + Notes + Stamp + Signature + Footer
  if (finalGroupFullHeight <= 0) {
    // No payment trail and no notes — just ensure footer has room on current page
    if (current.usedHeight > withFooterLimit() && (current.showItemsTable || current.showSummary)) {
      pushPage();
    }
    pages.push(current);
    return pages;
  }

  // Case B1: Entire final group fits in remaining space of current page WITH footer
  if (current.usedHeight + finalGroupFullHeight <= withFooterLimit()) {
    if (paymentTrail.visible) {
      current.showPaymentTrail = true;
      current.paymentEntryIndices = paymentTrail.entryHeights.map((_, i) => i);
    }
    if (hasNotes) {
      current.noteLines = notes.lines.map((l) => l.text);
    }
    current.usedHeight += finalGroupFullHeight;
    pages.push(current);
    return pages;
  }

  // Case B2: Entire final group fits together on ONE fresh final A4 page WITH footer
  if (finalGroupFullHeight <= limits.pageNextWithFooter) {
    if (current.usedHeight > 0) {
      pushPage();
    }
    if (paymentTrail.visible) {
      current.showPaymentTrail = true;
      current.paymentEntryIndices = paymentTrail.entryHeights.map((_, i) => i);
    }
    if (hasNotes) {
      current.noteLines = notes.lines.map((l) => l.text);
    }
    current.usedHeight += finalGroupFullHeight;
    pages.push(current);
    return pages;
  }

  // Case B3: OVERSIZED EXCEPTION FALLBACK (combined final group > 1 full usable A4 page)
  // Step 3a: Place Payment History (keep complete card together whenever it fits on one A4 page)
  if (paymentTrail.visible) {
    if (trailFullHeight <= limits.pageNextNoFooter) {
      if (current.usedHeight + trailFullHeight > noFooterLimit() && current.usedHeight > 0) {
        pushPage();
      }
      current.showPaymentTrail = true;
      current.paymentEntryIndices = paymentTrail.entryHeights.map((_, i) => i);
      current.usedHeight += trailFullHeight;
    } else {
      // Payment History itself exceeds 1 full A4 page — split ONLY between complete entries
      let eIdx = 0;
      let isCont = false;
      while (eIdx < paymentTrail.entryHeights.length) {
        const entryH = Math.max(1, paymentTrail.entryHeights[eIdx]);
        const overhead = paymentTrail.topMargin + paymentTrail.chromeHeight;
        if (current.usedHeight + overhead + entryH > noFooterLimit() && current.usedHeight > 0) {
          pushPage();
        }
        current.showPaymentTrail = true;
        current.isContinuedPaymentTrail = isCont;
        current.usedHeight += overhead;

        while (eIdx < paymentTrail.entryHeights.length) {
          const h = Math.max(1, paymentTrail.entryHeights[eIdx]);
          if (current.paymentEntryIndices.length > 0 && current.usedHeight + h > noFooterLimit()) {
            break;
          }
          current.paymentEntryIndices.push(eIdx);
          current.usedHeight += h;
          eIdx += 1;
        }
        isCont = true;
        if (eIdx < paymentTrail.entryHeights.length) {
          pushPage();
        }
      }
    }
  }

  // Step 3b: Place Notes (keep COMPLETE Notes together whenever it fits on one A4 page with footer)
  if (hasNotes) {
    if (notesFullHeight <= limits.pageNextWithFooter) {
      if (current.usedHeight + notesFullHeight > withFooterLimit() && current.usedHeight > 0) {
        pushPage();
      }
      current.noteLines = notes.lines.map((l) => l.text);
      current.usedHeight += notesFullHeight;
    } else {
      // Notes section itself exceeds 1 full A4 page — split strictly between complete lines/paragraphs
      let lIdx = 0;
      let isCont = false;
      while (lIdx < notes.lines.length) {
        // Check if ALL remaining lines fit on the current page WITH the footer
        const remainingLinesH = notes.lines.slice(lIdx).reduce((s, l) => s + Math.max(1, l.height), 0);
        const overhead = notes.topMargin + notes.chromeHeight;
        const canFinishHereWithFooter = current.usedHeight + overhead + remainingLinesH <= withFooterLimit();

        if (canFinishHereWithFooter) {
          current.isContinuedNotes = isCont;
          current.noteLines = notes.lines.slice(lIdx).map((l) => l.text);
          current.usedHeight += overhead + remainingLinesH;
          lIdx = notes.lines.length;
          break;
        }

        // Otherwise fill up to noFooterLimit on this page, ensuring at least 1 line fits
        const firstLineH = Math.max(1, notes.lines[lIdx].height);
        if (current.usedHeight + overhead + firstLineH > noFooterLimit() && current.usedHeight > 0) {
          pushPage();
        }

        current.isContinuedNotes = isCont;
        current.usedHeight += overhead;
        const chunk: string[] = [];
        while (lIdx < notes.lines.length) {
          const h = Math.max(1, notes.lines[lIdx].height);
          // Reserve room for remaining lines on a final page with footer instead of overflowing
          const isLastLine = lIdx === notes.lines.length - 1;
          const limit = isLastLine ? withFooterLimit() : noFooterLimit();
          if (chunk.length > 0 && current.usedHeight + h > limit) {
            break;
          }
          chunk.push(notes.lines[lIdx].text);
          current.usedHeight += h;
          lIdx += 1;
        }
        current.noteLines = chunk;
        isCont = true;

        if (lIdx < notes.lines.length) {
          pushPage();
        }
      }
    }
  }

  // Final guard: ensure footer fits on the last page without overlapping content
  if (current.usedHeight > withFooterLimit() && (current.showItemsTable || current.showSummary || current.showPaymentTrail || current.noteLines.length > 0)) {
    // Only move complete Notes if it's small enough to fit cleanly with the footer
    if (hasNotes && !current.isContinuedNotes && notesFullHeight <= limits.pageNextWithFooter && (current.showItemsTable || current.showSummary || current.showPaymentTrail)) {
      const movedNotes = [...current.noteLines];
      current.noteLines = [];
      current.usedHeight -= notesFullHeight;
      pages.push(current);
      pageIndex += 1;
      current = createEmptyPage();
      current.noteLines = movedNotes;
      current.usedHeight = notesFullHeight;
    } else {
      pages.push(current);
      pageIndex += 1;
      current = createEmptyPage();
    }
  }

  pages.push(current);
  return pages;
}
