import type { MemberOrder, MemberResponseReviewState } from '../types';

/**
 * Computes the authoritative member response & admin review state for an order,
 * strictly independent of the order lifecycle status (Pending/Accepted/Submitted/Completed/Cancelled).
 * Works seamlessly for both newly created records and historical records without responseReviewState.
 */
export function getResponseReviewState(order: MemberOrder): MemberResponseReviewState {
  const hasResponse = Boolean(order.submittedForm);
  if (!hasResponse) return 'none';

  const explicit = order.responseReviewState;
  const updatedMs = new Date(order.responseUpdatedAt || order.submissionUpdatedAt || 0).getTime();
  const reviewedMs = new Date(order.responseReviewedAt || 0).getTime();

  // If member updated/resubmitted after the last review (or flagged updated without newer review)
  if (
    explicit === 'updated' ||
    (order.submissionUpdatedFlag === true && (!reviewedMs || updatedMs > reviewedMs))
  ) {
    return 'updated';
  }

  if (explicit === 'reviewed' && reviewedMs > 0) {
    return 'reviewed';
  }

  return 'submitted';
}

export function isUnreviewedResponse(order: MemberOrder): boolean {
  const state = getResponseReviewState(order);
  return state === 'submitted' || state === 'updated';
}

export function getResponseActivityTimestamp(order: MemberOrder): number {
  const raw =
    order.responseUpdatedAt ||
    order.submissionUpdatedAt ||
    order.responseSubmittedAt ||
    order.submittedAt ||
    order.createdAt ||
    0;
  return new Date(raw).getTime() || 0;
}

export interface ResponseButtonMeta {
  state: MemberResponseReviewState;
  label: string;
  badgeLabel: string;
  buttonClass: string;
  badgeClass: string;
}

export function getResponseButtonMeta(state: MemberResponseReviewState): ResponseButtonMeta {
  switch (state) {
    case 'submitted':
      return {
        state,
        label: 'Submitted',
        badgeLabel: 'Submitted — Unreviewed',
        buttonClass: 'bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-700/20',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-300',
      };
    case 'updated':
      return {
        state,
        label: 'Updated',
        badgeLabel: 'Updated — Needs Re-review',
        buttonClass: 'bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-400 ring-2 ring-emerald-300/60',
        badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-400',
      };
    case 'reviewed':
      return {
        state,
        label: 'Reviewed',
        badgeLabel: 'Reviewed',
        buttonClass: 'bg-slate-600 hover:bg-slate-700 text-white border border-slate-700/20',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
      };
    case 'none':
    default:
      return {
        state: 'none',
        label: 'View Details',
        badgeLabel: 'Awaiting Response',
        buttonClass: 'bg-[#711612] hover:bg-[#57100d] text-white border border-[#D4AF37]/30',
        badgeClass: 'bg-amber-50 text-[#711612] border-[#D4AF37]/40',
      };
  }
}

/**
 * Dynamic compact Member Order card footer button metadata.
 * - Pending (no acceptance & no submission): "View Details" (burgundy/maroon)
 * - Accepted (no submission yet): "Accepted By ([Member Name])" (burgundy/maroon)
 * - Submitted (unreviewed or updated): "Submitted By ([Member Name])" (green)
 * - Reviewed: "Reviewed" (slate blue)
 */
export function getOrderCardButtonMeta(
  order: MemberOrder,
  rState: MemberResponseReviewState
): {
  label: string;
  buttonClass: string;
  iconType: 'eye' | 'accepted' | 'submitted' | 'reviewed';
} {
  if (rState === 'reviewed') {
    return {
      label: 'Reviewed',
      buttonClass: 'bg-slate-600 hover:bg-slate-700 text-white border border-slate-700/20',
      iconType: 'reviewed',
    };
  }

  if (rState === 'submitted' || rState === 'updated') {
    const memberName = String(order.acceptedByName || order.assignedMemberName || '').trim();
    return {
      label: memberName ? `Submitted By (${memberName})` : 'Submitted',
      buttonClass:
        rState === 'updated'
          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-400 ring-2 ring-emerald-300/60'
          : 'bg-emerald-600 hover:bg-emerald-700 text-white border border-emerald-700/20',
      iconType: 'submitted',
    };
  }

  if (order.status === 'Accepted' && Boolean(order.acceptedById || order.acceptedByName || order.assignedMemberName)) {
    const memberName = String(order.acceptedByName || order.assignedMemberName || '').trim();
    return {
      label: memberName ? `Accepted By (${memberName})` : 'Accepted',
      buttonClass: 'bg-[#711612] hover:bg-[#57100d] text-white border border-[#D4AF37]/30',
      iconType: 'accepted',
    };
  }

  return {
    label: 'View Details',
    buttonClass: 'bg-[#711612] hover:bg-[#57100d] text-white border border-[#D4AF37]/30',
    iconType: 'eye',
  };
}

export type MemberOrdersSortOption = 'default' | 'newest' | 'oldest' | 'code';

export interface MemberOrdersListState {
  searchQuery: string;
  statusFilter: string;
  responseFilter: 'ALL' | 'UNREVIEWED';
  memberFilter: string;
  sortBy: MemberOrdersSortOption;
  currentPage: number;
  scrollY: number;
  savedAt: number;
}

const LIST_STATE_KEY = 'ordercenter_member_orders_list_state';

export function saveMemberOrdersListState(state: Omit<MemberOrdersListState, 'savedAt'>): void {
  try {
    sessionStorage.setItem(LIST_STATE_KEY, JSON.stringify({ ...state, savedAt: Date.now() }));
  } catch {
    // Ignore storage quota/privacy errors
  }
}

export function loadMemberOrdersListState(): MemberOrdersListState | null {
  try {
    const raw = sessionStorage.getItem(LIST_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as MemberOrdersListState;
    if (!parsed || typeof parsed !== 'object') return null;
    // Expire stale saved state after 30 minutes
    if (parsed.savedAt && Date.now() - parsed.savedAt > 30 * 60 * 1000) {
      sessionStorage.removeItem(LIST_STATE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearMemberOrdersListState(): void {
  try {
    sessionStorage.removeItem(LIST_STATE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Shared eligibility check for manual "Send Reminder" action.
 * Available ONLY when:
 * - A member has accepted or been assigned the order
 * - Required response has NOT yet been submitted
 * - Order is still active (Pending / Accepted, not sold/rewarded/completed/cancelled/submitted)
 */
export function isOrderEligibleForReminder(order: MemberOrder | null | undefined): boolean {
  if (!order) return false;
  const hasOwner = Boolean(order.acceptedById || order.assignedMemberId);
  if (!hasOwner) return false;
  if (order.submittedForm) return false;
  if (order.isSold || order.rewardGranted) return false;
  return order.status === 'Pending' || order.status === 'Accepted';
}
