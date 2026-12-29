import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  PlusCircle, Search, CheckCircle2, CheckCheck, Eye, Clock,
  Upload, X, AlertCircle, RefreshCw, Bell, Mic, UserCheck,
  ChevronLeft, ChevronRight, Trash2, BadgeCheck, Pencil, History
} from 'lucide-react';
import { ConfirmModal } from '../components/ConfirmModal';
import { MemberOrderImagePreview } from '../components/MemberOrderImagePreview';
import { MemberOrderReminderModal } from '../components/MemberOrderReminderModal';
import { VoiceRecorderSection } from '../components/VoiceRecorderSection';
import { useAuth } from '../context/AuthContext';
import { hasUserPermission } from '../constants/adminStaffPermissions';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import { formatDateTime } from '../utils/formatters';
import {
  clearMemberOrdersListState,
  getOrderCardButtonMeta,
  getResponseActivityTimestamp,
  getResponseReviewState,
  isOrderEligibleForReminder,
  isUnreviewedResponse,
  loadMemberOrdersListState,
  MemberOrdersSortOption,
  saveMemberOrdersListState,
} from '../utils/memberResponseReview';
import {
  DashboardAccount,
  DashboardRole,
  MemberOrder,
  MemberOrderEditHistoryEntry,
  MemberOrderStatus,
  MemberOrderSubmittedForm,
  PendingVoiceNote,
} from '../types';

const ITEMS_PER_PAGE = 9;

const getStatusBadgeClass = (status: MemberOrderStatus) => {
  switch (status) {
    case 'Completed':
      return 'bg-emerald-100 text-emerald-800 border-emerald-300';
    case 'Submitted':
      return 'bg-purple-100 text-purple-800 border-purple-300';
    case 'Accepted':
      return 'bg-blue-100 text-blue-800 border-blue-300';
    case 'Cancelled':
      return 'bg-red-100 text-red-800 border-red-300';
    case 'Pending':
    default:
      return 'bg-amber-100 text-amber-800 border-amber-300';
  }
};

const emptyCompletionForm: MemberOrderSubmittedForm = {
  price: '',
  weight: '',
  cbm: '',
  note: '',
  supplierName: '',
  supplierLink: '',
  shippingInfo: '',
  specifications: '',
  proofImage: '',
};

export const MembersOrdersView: React.FC = () => {
  const { user } = useAuth();
  const role = (user?.role || '').toLowerCase() as DashboardRole | 'admin_staff';
  const isAdmin = role === 'admin';
  const isAdminStaff = role === 'admin_staff';
  const isStaff = role === 'staff';
  const isAdminOrStaff = isAdmin || isStaff;
  // STRICT: Only Main Admin OR Administrative Staff ('admin_staff') with explicit 'members.sendReminders' may send reminders.
  // Procurement Staff ('staff') and Members ('member') NEVER see or trigger the Send Reminder button.
  const canSendReminders =
    isAdmin || (isAdminStaff && hasUserPermission(user, ['members.sendReminders']));

  const [orders, setOrders] = useState<MemberOrder[]>([]);
  const [members, setMembers] = useState<DashboardAccount[]>([]);
  const [rewardPerOrder, setRewardPerOrder] = useState<number>(5000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Filters, Sorting & Pagination (restored when returning from Details page)
  const initialSavedState = useRef(loadMemberOrdersListState());
  const pendingScrollYRef = useRef<number | null>(
    initialSavedState.current ? initialSavedState.current.scrollY : null
  );
  const skipPageResetRef = useRef<boolean>(Boolean(initialSavedState.current));

  const [searchQuery, setSearchQuery] = useState(
    () => initialSavedState.current?.searchQuery || ''
  );
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState<string>(
    () => initialSavedState.current?.statusFilter || 'ALL'
  );
  const [responseFilter, setResponseFilter] = useState<'ALL' | 'UNREVIEWED'>(() => {
    if (searchParams.get('review') === 'unreviewed') return 'UNREVIEWED';
    if (initialSavedState.current?.responseFilter) return initialSavedState.current.responseFilter;
    return 'ALL';
  });
  const [sortBy, setSortBy] = useState<MemberOrdersSortOption>(
    () => initialSavedState.current?.sortBy || 'default'
  );

  useEffect(() => {
    const param = searchParams.get('review');
    if (param === 'unreviewed') {
      setResponseFilter('UNREVIEWED');
    } else if (param === 'all') {
      setResponseFilter('ALL');
    }
  }, [searchParams]);
  const [memberFilter, setMemberFilter] = useState<string>(
    () => initialSavedState.current?.memberFilter || 'ALL'
  );
  const [currentPage, setCurrentPage] = useState(
    () => initialSavedState.current?.currentPage || 1
  );

  // Restore scroll position after orders finish loading when returning from Details
  useEffect(() => {
    if (!loading && pendingScrollYRef.current !== null) {
      const y = pendingScrollYRef.current;
      pendingScrollYRef.current = null;
      clearMemberOrdersListState();
      requestAnimationFrame(() => {
        window.scrollTo({ top: y, left: 0, behavior: 'auto' });
      });
    }
  }, [loading]);

  const openOrderDetails = (order: MemberOrder) => {
    saveMemberOrdersListState({
      searchQuery,
      statusFilter,
      responseFilter,
      memberFilter,
      sortBy,
      currentPage,
      scrollY: window.scrollY,
    });
    navigate(`/admin/members/orders/${encodeURIComponent(order._id || order.orderCode)}`);
  };

  // Admin/Staff Add or Edit Order Request Modal (reused for both Create and Edit modes)
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingRequestOrder, setEditingRequestOrder] = useState<MemberOrder | null>(null);
  const [newPhoto, setNewPhoto] = useState('');
  const [newAdditionalPhotos, setNewAdditionalPhotos] = useState<string[]>([]);
  const [newProductName, setNewProductName] = useState('');
  const [newSpecifications, setNewSpecifications] = useState('');
  const [newQuantity, setNewQuantity] = useState('1');
  const [newLink, setNewLink] = useState('');
  const [newNote, setNewNote] = useState('');
  const [newContactName, setNewContactName] = useState('');
  const [newContactPhone, setNewContactPhone] = useState('');
  const [newSocialMediaLink, setNewSocialMediaLink] = useState('');
  const [controlledRequestCorrection, setControlledRequestCorrection] = useState(false);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [addFormError, setAddFormError] = useState('');
  const [pendingVoiceNotes, setPendingVoiceNotes] = useState<PendingVoiceNote[]>([]);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const extraPhotoInputRef = useRef<HTMLInputElement>(null);

  // Member Completion / Edit Submission Form Modal
  const [formOrder, setFormOrder] = useState<MemberOrder | null>(null);
  const [isEditingSubmission, setIsEditingSubmission] = useState(false);
  const [controlledSubmissionCorrection, setControlledSubmissionCorrection] = useState(false);
  const [completionForm, setCompletionForm] = useState<MemberOrderSubmittedForm>(emptyCompletionForm);
  const [submittingForm, setSubmittingForm] = useState(false);
  const [submitFormError, setSubmitFormError] = useState('');
  const submissionProofInputRef = useRef<HTMLInputElement>(null);

  // Super Admin Edit History Modal (read-only placeholder state; editing history lives on Details page)
  const [historyOrder, setHistoryOrder] = useState<MemberOrder | null>(null);
  const [historyEntries] = useState<MemberOrderEditHistoryEntry[]>([]);
  const [loadingHistory] = useState(false);
  const [historyError] = useState('');

  // Admin/Staff Review Confirmations (Done / Cancelled / Delete) & Member Release
  const [completeTarget, setCompleteTarget] = useState<MemberOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MemberOrder | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<MemberOrder | null>(null);
  const [adminReleaseTarget, setAdminReleaseTarget] = useState<MemberOrder | null>(null);
  const [adminReleaseNote, setAdminReleaseNote] = useState('');
  const [adminReleaseError, setAdminReleaseError] = useState('');
  const [reclaimTarget, setReclaimTarget] = useState<MemberOrder | null>(null);
  const [reclaimTargetMemberId, setReclaimTargetMemberId] = useState('');
  const [reclaimNote, setReclaimNote] = useState('');
  const [reclaimError, setReclaimError] = useState('');
  const [markSoldTarget, setMarkSoldTarget] = useState<MemberOrder | null>(null);
  const [markingSold, setMarkingSold] = useState(false);
  const [markSoldError, setMarkSoldError] = useState('');
  const [deleteOrderTarget, setDeleteOrderTarget] = useState<MemberOrder | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [reviewLoading, setReviewLoading] = useState(false);

  // Lightbox preview for photo & Manual Task Reminder modal
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [reminderTarget, setReminderTarget] = useState<MemberOrder | null>(null);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(''), 4500);
  };

  const loadData = useCallback(async () => {
    try {
      setError('');
      const [ordersData, membersData, rewardData] = await Promise.all([
        membersApi.listOrders(),
        isAdminOrStaff ? membersApi.listUsers() : Promise.resolve([]),
        membersApi.getRewardRate().catch(() => ({ rewardPerOrder: 5000 })),
      ]);
      setOrders(ordersData);
      setRewardPerOrder(rewardData.rewardPerOrder ?? 5000);
      if (isAdminOrStaff) {
        setMembers(membersData.filter(u => u.role === 'member' || (isAdmin && u.role === 'staff')));
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load orders.');
    } finally {
      setLoading(false);
    }
  }, [isAdminOrStaff, isAdmin]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useMemberRealtime((ev: any) => {
    if (ev.type.startsWith('MEMBER_ORDER_') || ev.type === 'MEMBER_SETTINGS_UPDATED') {
      loadData();
      if (
        (ev.type === 'MEMBER_ORDER_REQUEST_UPDATED' || ev.type === 'MEMBER_ORDER_SUBMISSION_UPDATED') &&
        typeof ev.message === 'string' &&
        ev.message.trim()
      ) {
        showSuccess(ev.message);
      }
    }
  });

  useEffect(() => {
    if (skipPageResetRef.current) {
      skipPageResetRef.current = false;
      return;
    }
    setCurrentPage(1);
  }, [searchQuery, statusFilter, memberFilter, sortBy]);

  const handleImageFileUpload = (
    files: FileList | null,
    onResult: (dataUrl: string) => void
  ) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file.type.startsWith('image/')) {
      alert('Please upload a valid image file (PNG, JPG, WEBP, or SVG).');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      if (typeof e.target?.result === 'string') {
        onResult(e.target.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const openAddModal = () => {
    setEditingRequestOrder(null);
    setNewPhoto('');
    setNewAdditionalPhotos([]);
    setNewProductName('');
    setNewSpecifications('');
    setNewQuantity('1');
    setNewLink('');
    setNewNote('');
    setNewContactName('');
    setNewContactPhone('');
    setNewSocialMediaLink('');
    setControlledRequestCorrection(false);
    setAddFormError('');
    setPendingVoiceNotes([]);
    setShowAddModal(true);
  };

  const openEditRequestModal = (order: MemberOrder) => {
    setEditingRequestOrder(order);
    setNewPhoto(order.photo || '');
    setNewAdditionalPhotos(Array.isArray(order.additionalPhotos) ? [...order.additionalPhotos] : []);
    setNewProductName(order.productName || '');
    setNewSpecifications(order.specifications || '');
    setNewQuantity(String(order.quantity ?? 1));
    setNewLink(order.link || '');
    setNewNote(order.note || '');
    setNewContactName(order.contactName || '');
    setNewContactPhone(order.contactPhone || '');
    setNewSocialMediaLink(order.socialMediaLink || '');
    setControlledRequestCorrection(false);
    setAddFormError('');
    setPendingVoiceNotes([]);
    setShowAddModal(true);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddFormError('');
    const qtyNum = Number(newQuantity || '1');
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setAddFormError('Quantity must be a positive number.');
      return;
    }

    if (editingRequestOrder) {
      const isFinalized = Boolean(
        editingRequestOrder.isSold ||
          editingRequestOrder.rewardGranted ||
          editingRequestOrder.status === 'Completed' ||
          editingRequestOrder.status === 'Cancelled'
      );
      if (isFinalized && !controlledRequestCorrection) {
        setAddFormError('Please confirm controlled Super Admin correction before modifying a finalized or sold order.');
        return;
      }
      setCreatingOrder(true);
      try {
        const res = await membersApi.editOrderRequest(editingRequestOrder._id, {
          photo: newPhoto,
          additionalPhotos: newAdditionalPhotos,
          productName: newProductName.trim(),
          specifications: newSpecifications.trim(),
          quantity: qtyNum,
          link: newLink.trim(),
          note: newNote,
          contactName: newContactName.trim(),
          contactPhone: newContactPhone.trim(),
          socialMediaLink: newSocialMediaLink.trim(),
          expectedVersion: editingRequestOrder.editVersion ?? 1,
          controlledCorrection: isFinalized ? controlledRequestCorrection : undefined,
        });
        // Upload any newly recorded/attached voice notes on edit
        if (pendingVoiceNotes.length > 0) {
          for (const vn of pendingVoiceNotes) {
            await membersApi.uploadVoiceNote(editingRequestOrder._id, vn.blob, {
              durationSeconds: vn.durationSeconds,
              filename: vn.filename,
            });
            URL.revokeObjectURL(vn.previewUrl);
          }
          setPendingVoiceNotes([]);
        }
        setShowAddModal(false);
        setEditingRequestOrder(null);
        showSuccess(res.message || `Order ${editingRequestOrder.orderCode} updated successfully.`);
        await loadData();
      } catch (err: any) {
        setAddFormError(err.message || 'Failed to update order request.');
        if (err?.code === 'CONCURRENT_EDIT_CONFLICT') {
          await loadData();
        }
      } finally {
        setCreatingOrder(false);
      }
      return;
    }

    if (!newPhoto) {
      setAddFormError('Please upload a photo for the order.');
      return;
    }
    setCreatingOrder(true);
    try {
      const created = await membersApi.createOrder({
        photo: newPhoto,
        additionalPhotos: newAdditionalPhotos,
        productName: newProductName.trim() || undefined,
        specifications: newSpecifications.trim() || undefined,
        quantity: qtyNum,
        link: newLink.trim(),
        note: newNote,
        contactName: newContactName.trim() || undefined,
        contactPhone: newContactPhone.trim() || undefined,
        socialMediaLink: newSocialMediaLink.trim() || undefined,
      });
      // Attach any optional voice notes right after creating the order (silent: no redundant update alert)
      if (pendingVoiceNotes.length > 0) {
        for (const vn of pendingVoiceNotes) {
          try {
            await membersApi.uploadVoiceNote(created._id || created.orderCode, vn.blob, {
              durationSeconds: vn.durationSeconds,
              filename: vn.filename,
              silent: true,
            });
          } catch (uploadErr: any) {
            setError(uploadErr?.message || 'Order created, but a voice note failed to upload.');
          } finally {
            URL.revokeObjectURL(vn.previewUrl);
          }
        }
        setPendingVoiceNotes([]);
      }
      setShowAddModal(false);
      const notify = created.emailNotification;
      if (notify?.mode === 'smtp' && notify.sentCount > 0) {
        showSuccess(
          `Order ${created.orderCode} published and email sent from ${notify.senderEmail} to ${notify.recipients.join(', ')}.`
        );
      } else if (notify?.mode === 'unconfigured' || notify?.mode === 'failed') {
        showSuccess(`Order ${created.orderCode} published to Members Orders.`);
        setError(
          `Order saved, but email from ${notify.senderEmail} was NOT delivered (${notify.error || 'Gmail SMTP not connected'}). Open the Settings icon (top right of tab bar) to connect a Gmail App Password.`
        );
      } else {
        showSuccess(`Order ${created.orderCode} published (no active member emails found).`);
      }
      await loadData();
    } catch (err: any) {
      setAddFormError(err.message || 'Failed to create order.');
    } finally {
      setCreatingOrder(false);
    }
  };

  const handleSubmitOrderForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formOrder) return;
    setSubmitFormError('');

    const p = String(completionForm.price).trim();
    const w = String(completionForm.weight).trim();
    const c = String(completionForm.cbm).trim();
    if (!p || !w || !c) {
      setSubmitFormError('Please fill in Price, Weight, and CBM.');
      return;
    }

    const isFinalized = Boolean(
      formOrder.isSold ||
        formOrder.rewardGranted ||
        formOrder.status === 'Completed' ||
        formOrder.status === 'Cancelled'
    );
    if (isEditingSubmission && isFinalized && !controlledSubmissionCorrection) {
      setSubmitFormError('Please confirm controlled Super Admin correction before updating a finalized or sold submission.');
      return;
    }

    setSubmittingForm(true);
    try {
      if (isEditingSubmission) {
        const res = await membersApi.editMemberSubmission(formOrder._id, {
          price: Number(p),
          weight: Number(w),
          cbm: Number(c),
          note: String(completionForm.note || '').trim(),
          supplierName: String(completionForm.supplierName || '').trim(),
          supplierLink: String(completionForm.supplierLink || '').trim(),
          shippingInfo: String(completionForm.shippingInfo || '').trim(),
          specifications: String(completionForm.specifications || '').trim(),
          proofImage: String(completionForm.proofImage || '').trim(),
          expectedVersion: formOrder.editVersion ?? 1,
          controlledCorrection: isFinalized ? controlledSubmissionCorrection : undefined,
        });
        setFormOrder(null);
        setIsEditingSubmission(false);
        showSuccess(res.message || `Submission for ${formOrder.orderCode} updated successfully.`);
        await loadData();
      } else {
        const updated = await membersApi.submitOrderForm(formOrder._id, {
          price: Number(p),
          weight: Number(w),
          cbm: Number(c),
          note: String(completionForm.note || '').trim() || undefined,
          supplierName: String(completionForm.supplierName || '').trim() || undefined,
          supplierLink: String(completionForm.supplierLink || '').trim() || undefined,
          shippingInfo: String(completionForm.shippingInfo || '').trim() || undefined,
          specifications: String(completionForm.specifications || '').trim() || undefined,
          proofImage: String(completionForm.proofImage || '').trim() || undefined,
        });
        setFormOrder(null);
        showSuccess(`Order ${updated.orderCode} form submitted for Admin/Staff review.`);
        await loadData();
      }
    } catch (err: any) {
      setSubmitFormError(err.message || (isEditingSubmission ? 'Failed to update submission.' : 'Failed to submit order form.'));
      if (err?.code === 'CONCURRENT_EDIT_CONFLICT') {
        await loadData();
      }
    } finally {
      setSubmittingForm(false);
    }
  };

  const confirmCompleteOrder = async () => {
    if (!completeTarget) return;
    setReviewLoading(true);
    try {
      const updated = await membersApi.completeOrder(completeTarget._id);
      setCompleteTarget(null);
      const earned = updated.rewardAmount ?? rewardPerOrder;
      showSuccess(`Order ${updated.orderCode} marked Done! ${earned.toLocaleString()} IQD added to ${updated.acceptedByName || updated.assignedMemberName}.`);
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to complete order.');
      setCompleteTarget(null);
    } finally {
      setReviewLoading(false);
    }
  };

  const confirmMarkAsSold = async () => {
    if (!markSoldTarget || markingSold) return;
    setMarkingSold(true);
    setMarkSoldError('');
    try {
      const updated = await membersApi.markOrderAsSold(markSoldTarget._id);
      setMarkSoldTarget(null);
      const earned = updated.soldRewardAmount ?? updated.rewardAmount ?? rewardPerOrder;
      showSuccess(
        `Order ${updated.orderCode} marked as Sold! +${earned.toLocaleString()} IQD credited to ${updated.acceptedByName || updated.assignedMemberName}.`
      );
      await loadData();
    } catch (err: any) {
      setMarkSoldError(err.message || 'Failed to mark order as Sold.');
    } finally {
      setMarkingSold(false);
    }
  };

  const confirmCancelOrder = async () => {
    if (!cancelTarget) return;
    setReviewLoading(true);
    try {
      const updated = await membersApi.cancelOrder(cancelTarget._id, cancelReason);
      setCancelTarget(null);
      setCancelReason('');
      showSuccess(`Order ${updated.orderCode} marked Cancelled (0 IQD added).`);
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to cancel order.');
      setCancelTarget(null);
    } finally {
      setReviewLoading(false);
    }
  };

  const confirmReleaseOrder = async () => {
    if (!releaseTarget) return;
    setReviewLoading(true);
    try {
      const updated = await membersApi.releaseOrder(releaseTarget._id);
      setReleaseTarget(null);
      if (formOrder?._id === updated._id) {
        setFormOrder(null);
      }
      showSuccess(`Acceptance cancelled for ${updated.orderCode}. All members can now accept it.`);
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to cancel acceptance.');
      setReleaseTarget(null);
    } finally {
      setReviewLoading(false);
    }
  };

  const confirmAdminReleaseFromMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminReleaseTarget) return;
    const trimmed = adminReleaseNote.trim();
    if (!trimmed) {
      setAdminReleaseError('Please write a note explaining why you are cancelling this order from the member.');
      return;
    }
    setAdminReleaseError('');
    setReviewLoading(true);
    try {
      const memberName = adminReleaseTarget.acceptedByName || adminReleaseTarget.assignedMemberName || 'member';
      const updated = await membersApi.releaseOrder(adminReleaseTarget._id, trimmed);
      setAdminReleaseTarget(null);
      setAdminReleaseNote('');
      showSuccess(`Order ${updated.orderCode} cancelled from ${memberName} and reopened to all members.`);
      await loadData();
    } catch (err: any) {
      setAdminReleaseError(err.message || 'Failed to cancel order from member.');
    } finally {
      setReviewLoading(false);
    }
  };

  const confirmReclaimOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reclaimTarget) return;
    const trimmed = reclaimNote.trim();
    if (!trimmed) {
      setReclaimError('Please provide a reason/note for reclaiming this order.');
      return;
    }
    setReclaimError('');
    setReviewLoading(true);
    try {
      const updated = await membersApi.reclaimOrder(reclaimTarget._id, {
        note: trimmed,
        targetMemberId: reclaimTargetMemberId || undefined,
      });
      setReclaimTarget(null);
      setReclaimTargetMemberId('');
      setReclaimNote('');
      showSuccess(
        updated.assignedMemberName
          ? `Order ${updated.orderCode} reclaimed and reassigned to ${updated.assignedMemberName}.`
          : `Order ${updated.orderCode} reclaimed and reopened to all eligible members and staff.`
      );
      await loadData();
    } catch (err: any) {
      setReclaimError(err.message || 'Failed to reclaim order.');
    } finally {
      setReviewLoading(false);
    }
  };

  const confirmDeleteOrder = async () => {
    if (!deleteOrderTarget) return;
    setReviewLoading(true);
    try {
      await membersApi.deleteOrder(deleteOrderTarget._id);
      const code = deleteOrderTarget.orderCode;
      setDeleteOrderTarget(null);
      showSuccess(`Order ${code} deleted successfully.`);
      await loadData();
    } catch (err: any) {
      setError(err.message || 'Failed to delete order.');
      setDeleteOrderTarget(null);
    } finally {
      setReviewLoading(false);
    }
  };

  const unreviewedCount = orders.filter(isUnreviewedResponse).length;

  const filteredOrders = orders
    .filter(o => {
      if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
      if (responseFilter === 'UNREVIEWED' && !isUnreviewedResponse(o)) return false;
      if (isAdminOrStaff && memberFilter !== 'ALL' && o.assignedMemberId !== memberFilter) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const hay = [
          o.orderCode,
          o.note,
          o.link,
          isAdminOrStaff ? o.contactName : '',
          isAdminOrStaff ? o.contactPhone : '',
          isAdminOrStaff ? o.socialMediaLink : '',
          o.assignedMemberName,
          o.assignedMemberEmail,
          o.acceptedByName,
          o.submittedForm?.customerName,
          o.submittedForm?.productTitle,
          o.submittedForm?.trackingCode,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (sortBy === 'newest') {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      if (sortBy === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (sortBy === 'code') {
        return String(b.orderCode || '').localeCompare(String(a.orderCode || ''));
      }
      // Default for Members: strictly Newest to Oldest by original creation timestamp (before pagination)
      if (!isAdminOrStaff && !isAdminStaff) {
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
      // Default for Admin/Staff: Prioritize unreviewed member responses (Updated & Submitted) at the top
      if (isAdminOrStaff) {
        const stateA = getResponseReviewState(a);
        const stateB = getResponseReviewState(b);
        const prioA = stateA === 'updated' || stateA === 'submitted' ? 0 : 1;
        const prioB = stateB === 'updated' || stateB === 'submitted' ? 0 : 1;
        if (prioA !== prioB) return prioA - prioB;
        if (prioA === 0 && prioB === 0) {
          return getResponseActivityTimestamp(b) - getResponseActivityTimestamp(a);
        }
      }
      const groupA = a.status === 'Completed' || a.status === 'Cancelled' ? 1 : 0;
      const groupB = b.status === 'Completed' || b.status === 'Cancelled' ? 1 : 0;
      if (groupA !== groupB) return groupA - groupB;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

  const totalPages = Math.max(1, Math.ceil(filteredOrders.length / ITEMS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const startIndex = (safePage - 1) * ITEMS_PER_PAGE;
  const endIndex = Math.min(startIndex + ITEMS_PER_PAGE, filteredOrders.length);
  const paginatedOrders = filteredOrders.slice(startIndex, endIndex);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  return (
      <div className="space-y-6">
        {/* Top Action & Filter Bar */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 flex-1">
            <div className="relative w-full sm:flex-1 sm:min-w-[200px] sm:max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search order code, note, link, product..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-300 rounded-lg focus:border-[#711612] focus:ring-1 focus:ring-[#711612]"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full sm:w-auto px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="Pending">Pending</option>
              <option value="Accepted">Accepted</option>
              <option value="Submitted">Submitted</option>
              <option value="Completed">Completed</option>
              <option value="Cancelled">Cancelled</option>
            </select>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as MemberOrdersSortOption)}
              aria-label="Sort orders"
              className="w-full sm:w-auto px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
            >
              <option value="default">
                {isAdminOrStaff ? 'Sort: Priority (Unreviewed First)' : 'Sort: Newest First'}
              </option>
              {isAdminOrStaff && <option value="newest">Sort: Newest First</option>}
              <option value="oldest">Sort: Oldest First</option>
              <option value="code">Sort: Order ID</option>
            </select>

            {isAdminOrStaff && (
              <>
                <select
                  value={memberFilter}
                  onChange={(e) => setMemberFilter(e.target.value)}
                  className="w-full sm:w-auto px-3 py-2 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
                >
                  <option value="ALL">All Members</option>
                  {members.map(m => (
                    <option key={m.id} value={m.id}>{m.name} ({m.email})</option>
                  ))}
                </select>
                <button
                  type="button"
                  data-testid="filter-unreviewed-responses-btn"
                  onClick={() => {
                    const next = responseFilter === 'UNREVIEWED' ? 'ALL' : 'UNREVIEWED';
                    setResponseFilter(next);
                    setCurrentPage(1);
                    const params = new URLSearchParams(searchParams);
                    if (next === 'UNREVIEWED') params.set('review', 'unreviewed');
                    else params.delete('review');
                    setSearchParams(params, { replace: true });
                  }}
                  className={`w-full sm:w-auto px-3 py-2 text-xs font-bold rounded-lg border inline-flex items-center justify-center gap-1.5 transition ${
                    responseFilter === 'UNREVIEWED'
                      ? 'bg-emerald-600 text-white border-emerald-700 shadow-sm'
                      : unreviewedCount > 0
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Unreviewed Responses ({unreviewedCount})</span>
                </button>
              </>
            )}
          </div>

          {isAdminOrStaff && (
            <button
              onClick={openAddModal}
              className="px-5 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-lg shadow flex items-center justify-center gap-2 border border-[#D4AF37]/30 transition flex-shrink-0"
            >
              <PlusCircle className="w-4 h-4 text-[#D4AF37]" />
              <span>Add New Order</span>
            </button>
          )}
        </div>

        {error && (
          <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        {/* Orders Grid */}
        {loading ? (
          <div className="bg-white rounded-xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-7 h-7 text-[#711612] animate-spin" />
            <p className="text-sm font-medium text-slate-500">Loading member orders...</p>
          </div>
        ) : paginatedOrders.length === 0 ? (
          <div className="bg-white rounded-xl border border-slate-200 p-12 text-center space-y-2">
            <Clock className="w-10 h-10 text-slate-300 mx-auto" />
            <h3 className="text-base font-bold text-slate-800">No orders found</h3>
            <p className="text-xs text-slate-500">
              {isAdminOrStaff
                ? 'Click "Add New Order" to create and assign a task to a member.'
                : 'Assigned orders from Admin or Staff will appear here.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-stretch" data-testid="member-orders-compact-grid">
            {paginatedOrders.map(order => {
              const isOrderFinalized = Boolean(
                order.isSold || order.rewardGranted || order.status === 'Completed' || order.status === 'Cancelled'
              );
              const isOriginalCreator = Boolean(order.createdById && user?.id && String(order.createdById) === String(user.id));
              const canEditRequest = isAdmin || (isStaff && isOriginalCreator && !isOrderFinalized);
              const canDeleteOrder =
                isAdmin || (isStaff && order.status !== 'Completed' && !order.rewardGranted);
              const rState = getResponseReviewState(order);
              const cardBtnMeta = getOrderCardButtonMeta(order, rState);

              return (
                <article
                  key={order._id}
                  data-testid={`member-order-card-${order.orderCode}`}
                  className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col hover:shadow-md transition-shadow"
                >
                  {/* 1. Fixed-Height Header: Order ID, Creation Date/Time, Status Badge, Edit & Delete icons ONLY */}
                  <div
                    data-testid={`member-order-card-header-${order.orderCode}`}
                    className="h-[60px] shrink-0 px-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-extrabold text-[#711612] tracking-wide font-mono truncate">
                          {order.orderCode}
                        </span>
                        {Array.isArray(order.voiceInstructions) && order.voiceInstructions.length > 0 && (
                          <span
                            data-testid={`voice-badge-${order.orderCode}`}
                            title={`${order.voiceInstructions.length} voice instruction${order.voiceInstructions.length === 1 ? '' : 's'}`}
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-amber-50 border border-[#D4AF37]/50 text-[#711612] text-[10px] font-bold flex-shrink-0"
                          >
                            <Mic className="w-2.5 h-2.5" />
                            <span>{order.voiceInstructions.length}</span>
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {formatDateTime(order.createdAt)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[10.5px] font-bold whitespace-nowrap ${getStatusBadgeClass(order.status)}`}
                      >
                        {order.status}
                      </span>
                      {canSendReminders &&
                        isOrderEligibleForReminder(order) &&
                        String(order.acceptedById || order.assignedMemberId || '') !== String(user?.id || '') && (
                        <button
                          type="button"
                          onClick={() => setReminderTarget(order)}
                          data-testid={`send-reminder-btn-${order.orderCode}`}
                          className="p-1.5 rounded-lg border border-amber-300 bg-amber-100 hover:bg-amber-500 text-amber-700 hover:text-white transition"
                          title="Send Reminder"
                          aria-label="Send Reminder"
                        >
                          <Bell className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canEditRequest && (
                        <button
                          type="button"
                          onClick={() => openEditRequestModal(order)}
                          data-testid={`edit-request-btn-${order.orderCode}`}
                          className="p-1.5 rounded-lg border border-amber-300 bg-amber-50 hover:bg-[#711612] text-[#711612] hover:text-white transition"
                          title="Edit Request"
                          aria-label="Edit Request"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {canDeleteOrder && (
                        <button
                          type="button"
                          onClick={() => setDeleteOrderTarget(order)}
                          data-testid={`delete-order-btn-${order.orderCode}`}
                          className="p-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white transition"
                          title="Delete Order"
                          aria-label="Delete Order"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* 2. Square 1:1 Image Preview (original aspect ratio preserved, click to enlarge) */}
                  <MemberOrderImagePreview
                    src={order.photo}
                    alt={order.productName || order.orderCode}
                    onClick={order.photo ? () => setPreviewImage(order.photo) : undefined}
                  />

                  {/* 3. Fixed-Height Footer: Single Full-Width Dynamic Action Button */}
                  <div
                    data-testid={`member-order-card-footer-${order.orderCode}`}
                    className="h-[60px] shrink-0 px-3.5 bg-slate-50 border-t border-slate-200 flex items-center"
                  >
                    <button
                      type="button"
                      onClick={() => openOrderDetails(order)}
                      data-testid={`member-order-details-btn-${order.orderCode}`}
                      data-review-state={rState}
                      title={cardBtnMeta.label}
                      className={`w-full h-[40px] px-3 text-xs font-bold rounded-lg shadow-sm flex items-center justify-center gap-2 min-w-0 transition ${cardBtnMeta.buttonClass}`}
                    >
                      {cardBtnMeta.iconType === 'reviewed' ? (
                        <CheckCheck className="w-4 h-4 flex-shrink-0" />
                      ) : cardBtnMeta.iconType === 'submitted' ? (
                        <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                      ) : cardBtnMeta.iconType === 'accepted' ? (
                        <UserCheck className="w-4 h-4 text-[#D4AF37] flex-shrink-0" />
                      ) : (
                        <Eye className="w-4 h-4 text-[#D4AF37] flex-shrink-0" />
                      )}
                      <span className="truncate">{cardBtnMeta.label}</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination (9 orders per page) */}
        {filteredOrders.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 px-4 sm:px-5 py-3 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-600 shadow-sm">
            <div>
              Showing <span className="font-bold text-slate-900">{startIndex + 1}</span> to{' '}
              <span className="font-bold text-slate-900">{endIndex}</span> of{' '}
              <span className="font-bold text-[#711612]">{filteredOrders.length}</span> Orders
              <span className="ml-2 text-slate-400">(Page {safePage} of {totalPages})</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={safePage === 1}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>

              <div className="flex items-center gap-1">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                  <button
                    key={page}
                    type="button"
                    onClick={() => setCurrentPage(page)}
                    className={`w-7 h-7 rounded-lg text-xs font-bold transition ${
                      safePage === page
                        ? 'bg-[#711612] text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-100 border border-slate-300'
                    }`}
                  >
                    {page}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={safePage === totalPages}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 hover:bg-slate-50 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed transition flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* ===================== ADD / EDIT ORDER REQUEST MODAL (ADMIN & STAFF CREATOR) ===================== */}
        {showAddModal && isAdminOrStaff && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-sm" onClick={() => { setShowAddModal(false); setEditingRequestOrder(null); }}>
            <div
              className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sticky top-0 z-10 bg-[#711612] text-white px-6 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
                <div>
                  <h3 className="text-lg font-display font-bold">
                    {editingRequestOrder ? `Edit Order Request — ${editingRequestOrder.orderCode}` : 'Add New Order'}
                  </h3>
                  {editingRequestOrder && (
                    <p className="text-[11px] text-white/80">
                      Original ID &amp; creation date preserved · Updates synchronize immediately
                    </p>
                  )}
                </div>
                <button onClick={() => { setShowAddModal(false); setEditingRequestOrder(null); }} className="p-1.5 rounded-lg hover:bg-white/10">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleCreateOrder} className="p-6 space-y-4 text-xs">
                {addFormError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{addFormError}</span>
                  </div>
                )}

                {editingRequestOrder &&
                  (editingRequestOrder.isSold ||
                    editingRequestOrder.rewardGranted ||
                    editingRequestOrder.status === 'Completed' ||
                    editingRequestOrder.status === 'Cancelled') && (
                    <label className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={controlledRequestCorrection}
                        onChange={(e) => setControlledRequestCorrection(e.target.checked)}
                        className="mt-0.5 rounded border-amber-400 text-[#711612]"
                      />
                      <span>
                        Controlled Super Admin correction on finalized/sold order (commissions, rewards, and member
                        balances remain untouched).
                      </span>
                    </label>
                  )}

                {/* Primary Photo Upload (Standardized 1:1 square preview) */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Photo {!editingRequestOrder && <span className="text-red-500">*</span>}
                  </label>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImageFileUpload(e.target.files, setNewPhoto)}
                  />
                  {newPhoto ? (
                    <div className="relative rounded-xl overflow-hidden border border-slate-200 max-w-[300px] mx-auto">
                      <MemberOrderImagePreview src={newPhoto} alt="Uploaded task" showEnlargeHint={false} />
                      <div className="absolute top-2 right-2 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => photoInputRef.current?.click()}
                          className="px-2.5 py-1 bg-[#711612] text-white rounded-lg text-[11px] font-bold shadow"
                        >
                          Replace
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setNewPhoto('');
                            if (photoInputRef.current) photoInputRef.current.value = '';
                          }}
                          className="px-2.5 py-1 bg-red-600 text-white rounded-lg text-[11px] font-bold shadow"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div
                      onClick={() => photoInputRef.current?.click()}
                      className="border-2 border-dashed border-slate-300 hover:border-[#711612] rounded-xl p-6 text-center cursor-pointer bg-slate-50 transition"
                    >
                      <Upload className="w-6 h-6 text-[#711612] mx-auto mb-2" />
                      <div className="font-bold text-slate-700">Click to upload an image</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">PNG, JPG, WEBP, or SVG</div>
                    </div>
                  )}
                </div>

                {/* Additional Product Photos (Optional — Add / Remove) */}
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="font-bold text-slate-700">
                      Additional Photos <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => extraPhotoInputRef.current?.click()}
                      className="text-[11px] font-bold text-[#711612] hover:underline"
                    >
                      + Add Photo
                    </button>
                  </div>
                  <input
                    ref={extraPhotoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      handleImageFileUpload(e.target.files, (dataUrl) => {
                        setNewAdditionalPhotos((prev) => [...prev, dataUrl].slice(0, 10));
                      });
                      if (extraPhotoInputRef.current) extraPhotoInputRef.current.value = '';
                    }}
                  />
                  {newAdditionalPhotos.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap">
                      {newAdditionalPhotos.map((src, idx) => (
                        <div key={idx} className="relative w-16 h-16 rounded-lg border border-slate-200 bg-[#F5F6F8] overflow-hidden flex items-center justify-center">
                          <img src={src} alt={`Extra ${idx + 1}`} className="w-full h-full object-contain" />
                          <button
                            type="button"
                            onClick={() => setNewAdditionalPhotos((prev) => prev.filter((_, i) => i !== idx))}
                            className="absolute top-0.5 right-0.5 p-0.5 bg-red-600 text-white rounded-full shadow"
                            title="Remove photo"
                          >
                            <X className="w-2.5 h-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Product Name & Quantity (Optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Product Name <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={newProductName}
                      onChange={(e) => setNewProductName(e.target.value)}
                      placeholder="Product title (optional)"
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">Quantity</label>
                    <input
                      type="number"
                      min={1}
                      step="any"
                      value={newQuantity}
                      onChange={(e) => setNewQuantity(e.target.value)}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                </div>

                {/* Product Specifications (Optional) */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Product Specifications <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={2}
                    value={newSpecifications}
                    onChange={(e) => setNewSpecifications(e.target.value)}
                    placeholder="Size, color, model, or variant details (optional)..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                {/* Link */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Link (Website URL) <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={newLink}
                    onChange={(e) => setNewLink(e.target.value)}
                    placeholder="https://example.com/product (optional)"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                {/* Note */}
                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Note <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={3}
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="Additional instructions for the member (optional)..."
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                {/* Optional Contact Details: Name, Phone (WhatsApp), Social Media Link */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Name <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={newContactName}
                      onChange={(e) => setNewContactName(e.target.value)}
                      placeholder="Customer name (optional)"
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Phone Number <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="tel"
                      value={newContactPhone}
                      onChange={(e) => setNewContactPhone(e.target.value)}
                      placeholder="+964 07xx xxx xxxx (WhatsApp)"
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Social Media Link <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={newSocialMediaLink}
                    onChange={(e) => setNewSocialMediaLink(e.target.value)}
                    placeholder="https://instagram.com/... or Facebook/TikTok link (optional)"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                <VoiceRecorderSection
                  pendingNotes={pendingVoiceNotes}
                  onChangePending={setPendingVoiceNotes}
                />

                <div className="pt-2 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => { setShowAddModal(false); setEditingRequestOrder(null); }}
                    className="px-4 py-2.5 rounded-lg border border-slate-300 font-bold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={creatingOrder}
                    className="px-6 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white font-bold rounded-lg shadow border border-[#D4AF37]/30 disabled:opacity-50"
                  >
                    {creatingOrder
                      ? editingRequestOrder
                        ? 'Saving...'
                        : 'Publishing...'
                      : editingRequestOrder
                        ? 'Save Changes'
                        : 'Submit'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ===================== ORDER COMPLETION / EDIT SUBMISSION MODAL ===================== */}
        {formOrder && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/70 backdrop-blur-sm" onClick={() => { setFormOrder(null); setIsEditingSubmission(false); }}>
            <div
              className="bg-white rounded-2xl max-w-lg w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sticky top-0 z-10 bg-[#711612] text-white px-5 sm:px-6 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
                <div>
                  <h3 className="text-lg font-display font-bold">
                    {isEditingSubmission ? 'Edit Member Submission' : 'Complete Order Form'}
                  </h3>
                  <p className="text-xs text-white/80">
                    Order {formOrder.orderCode}
                    {isEditingSubmission ? ' · Updates existing submission in place' : ''}
                  </p>
                </div>
                <button onClick={() => { setFormOrder(null); setIsEditingSubmission(false); }} className="p-1.5 rounded-lg hover:bg-white/10">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSubmitOrderForm} className="p-5 sm:p-6 space-y-4 text-xs">
                {submitFormError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{submitFormError}</span>
                  </div>
                )}

                {isEditingSubmission &&
                  (formOrder.isSold ||
                    formOrder.rewardGranted ||
                    formOrder.status === 'Completed' ||
                    formOrder.status === 'Cancelled') && (
                    <label className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-semibold cursor-pointer">
                      <input
                        type="checkbox"
                        checked={controlledSubmissionCorrection}
                        onChange={(e) => setControlledSubmissionCorrection(e.target.checked)}
                        className="mt-0.5 rounded border-amber-400 text-[#711612]"
                      />
                      <span>
                        Controlled Super Admin correction on finalized/sold order (commissions, rewards, and balances
                        will not be duplicated or reset).
                      </span>
                    </label>
                  )}

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">Price *</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={completionForm.price}
                      onChange={(e) => setCompletionForm({ ...completionForm, price: e.target.value })}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">Weight *</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={completionForm.weight}
                      onChange={(e) => setCompletionForm({ ...completionForm, weight: e.target.value })}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">CBM *</label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      required
                      value={completionForm.cbm}
                      onChange={(e) => setCompletionForm({ ...completionForm, cbm: e.target.value })}
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                </div>

                {/* Supplier & Shipping Details (Optional) */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Supplier Info <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={completionForm.supplierName || ''}
                      onChange={(e) => setCompletionForm({ ...completionForm, supplierName: e.target.value })}
                      placeholder="Supplier name / contact"
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1.5">
                      Supplier Link <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      value={completionForm.supplierLink || ''}
                      onChange={(e) => setCompletionForm({ ...completionForm, supplierLink: e.target.value })}
                      placeholder="https://supplier-link..."
                      className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Shipping Information <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    value={completionForm.shippingInfo || ''}
                    onChange={(e) => setCompletionForm({ ...completionForm, shippingInfo: e.target.value })}
                    placeholder="Shipping method, cost, or delivery timeframe..."
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Product Specifications <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={2}
                    value={completionForm.specifications || ''}
                    onChange={(e) => setCompletionForm({ ...completionForm, specifications: e.target.value })}
                    placeholder="Color, size, material, or product specifications..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Product / Proof Image <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    ref={submissionProofInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) =>
                      handleImageFileUpload(e.target.files, (dataUrl) =>
                        setCompletionForm((prev) => ({ ...prev, proofImage: dataUrl }))
                      )
                    }
                  />
                  {completionForm.proofImage ? (
                    <div className="relative rounded-xl overflow-hidden border border-slate-200 max-w-[220px]">
                      <MemberOrderImagePreview src={completionForm.proofImage} alt="Proof image" showEnlargeHint={false} />
                      <button
                        type="button"
                        onClick={() => {
                          setCompletionForm((prev) => ({ ...prev, proofImage: '' }));
                          if (submissionProofInputRef.current) submissionProofInputRef.current.value = '';
                        }}
                        className="absolute top-2 right-2 px-2 py-0.5 bg-red-600 text-white rounded text-[10px] font-bold shadow"
                      >
                        Remove
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => submissionProofInputRef.current?.click()}
                      className="px-3 py-2 rounded-lg border border-dashed border-slate-300 hover:border-[#711612] text-slate-600 font-semibold flex items-center gap-1.5 bg-slate-50"
                    >
                      <Upload className="w-3.5 h-3.5 text-[#711612]" />
                      <span>Upload Product / Proof Image</span>
                    </button>
                  )}
                </div>

                <div>
                  <label className="block font-bold text-slate-700 mb-1.5">
                    Note <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <textarea
                    rows={3}
                    value={completionForm.note || ''}
                    onChange={(e) => setCompletionForm({ ...completionForm, note: e.target.value })}
                    placeholder="Add any extra note (optional)..."
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612]"
                  />
                </div>

                <div className="pt-3 border-t border-slate-200 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => { setFormOrder(null); setIsEditingSubmission(false); }}
                    className="px-4 py-2.5 rounded-lg border border-slate-300 font-bold text-slate-600 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submittingForm}
                    className="px-6 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white font-bold rounded-lg shadow border border-[#D4AF37]/30 disabled:opacity-50"
                  >
                    {submittingForm
                      ? 'Saving...'
                      : isEditingSubmission
                        ? 'Save Changes'
                        : 'Save & Submit'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ===================== SUPER ADMIN EDIT HISTORY MODAL ===================== */}
        {historyOrder && isAdmin && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={() => setHistoryOrder(null)}>
            <div
              className="bg-white rounded-2xl max-w-2xl w-full max-h-[88vh] overflow-y-auto shadow-2xl border border-slate-200"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="sticky top-0 z-10 bg-[#711612] text-white px-6 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
                <div>
                  <h3 className="text-base font-display font-bold flex items-center gap-2">
                    <History className="w-4 h-4 text-[#D4AF37]" />
                    <span>Edit History — {historyOrder.orderCode}</span>
                  </h3>
                  <p className="text-[11px] text-white/80">Complete audit trail of request and submission modifications</p>
                </div>
                <button onClick={() => setHistoryOrder(null)} className="p-1.5 rounded-lg hover:bg-white/10">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-3 text-xs">
                {historyError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{historyError}</div>
                )}
                {loadingHistory ? (
                  <div className="py-8 text-center text-slate-500">Loading edit history...</div>
                ) : historyEntries.length === 0 ? (
                  <div className="py-8 text-center text-slate-400">No modifications recorded for this order yet.</div>
                ) : (
                  historyEntries.map((entry) => (
                    <div key={entry.id} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                              entry.target === 'request'
                                ? 'bg-amber-100 text-amber-900 border border-amber-300'
                                : 'bg-purple-100 text-purple-900 border border-purple-300'
                            }`}
                          >
                            {entry.target === 'request' ? 'Order Request' : 'Member Submission'}
                          </span>
                          <span className="font-bold text-slate-800">
                            {entry.editedByName} <span className="text-slate-500 font-normal">({entry.editedByRole})</span>
                          </span>
                        </div>
                        <span className="text-[10.5px] text-slate-500">{formatDateTime(entry.editedAt)}</span>
                      </div>
                      {entry.note && <div className="text-[11px] text-amber-800 font-semibold">{entry.note}</div>}
                      <div className="space-y-1.5">
                        {(entry.modifiedFields || []).map((field) => (
                          <div key={field} className="bg-white rounded-lg border border-slate-200 p-2 text-[11px]">
                            <div className="font-bold text-slate-700 uppercase text-[10px]">{field}</div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
                              <div dir="auto" className="text-red-700 bg-red-50/70 rounded px-2 py-1 break-words">
                                <span className="font-bold">Before:</span> {String(entry.previousValues?.[field] ?? '—') || '—'}
                              </div>
                              <div dir="auto" className="text-emerald-800 bg-emerald-50/70 rounded px-2 py-1 break-words">
                                <span className="font-bold">After:</span> {String(entry.updatedValues?.[field] ?? '—') || '—'}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* Confirm Delete Order Modal (Admin & Staff only) */}
        <ConfirmModal
          isOpen={!!deleteOrderTarget}
          title="Delete Order"
          message={`Are you sure you want to delete order ${deleteOrderTarget?.orderCode}? This action cannot be undone.`}
          confirmText="Yes, Delete Order"
          type="danger"
          isLoading={reviewLoading}
          onConfirm={confirmDeleteOrder}
          onCancel={() => setDeleteOrderTarget(null)}
        />

        {/* Confirm Member Release / Cancel Acceptance Modal */}
        <ConfirmModal
          isOpen={!!releaseTarget}
          title="Cancel Order Acceptance"
          message={`Cancel accepting order ${releaseTarget?.orderCode}? It will return to Pending and the Accept button will be visible to all members again.`}
          confirmText="Yes, Cancel"
          type="danger"
          isLoading={reviewLoading}
          onConfirm={confirmReleaseOrder}
          onCancel={() => setReleaseTarget(null)}
        />

        {/* Confirm Done Modal */}
        <ConfirmModal
          isOpen={!!completeTarget}
          title="Approve & Mark Order Done"
          message={`Mark order ${completeTarget?.orderCode} as Completed? This will add ${rewardPerOrder.toLocaleString()} IQD to ${
            completeTarget?.acceptedByName || completeTarget?.assignedMemberName
          }'s monthly earnings for the current calendar month.`}
          confirmText={`Yes, Mark Done (+${rewardPerOrder.toLocaleString()} IQD)`}
          type="info"
          isLoading={reviewLoading}
          onConfirm={confirmCompleteOrder}
          onCancel={() => setCompleteTarget(null)}
        />

        {/* Admin Cancel Order from Member Modal (Required Note) */}
        {adminReleaseTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => !reviewLoading && setAdminReleaseTarget(null)}
          >
            <form
              onSubmit={confirmAdminReleaseFromMember}
              className="bg-[#1C1C1F] border border-white/10 rounded-2xl max-w-md w-full p-6 shadow-2xl text-white space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold">Cancel Order from Member</h3>
                <button
                  type="button"
                  disabled={reviewLoading}
                  onClick={() => setAdminReleaseTarget(null)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                Remove order <span className="font-bold text-[#D4AF37]">{adminReleaseTarget.orderCode}</span> from{' '}
                <span className="font-bold text-white">
                  {adminReleaseTarget.acceptedByName || adminReleaseTarget.assignedMemberName || 'this member'}
                </span>
                ? The order will return to <span className="font-bold text-amber-300">Pending</span> so other members can accept it.
              </p>
              {adminReleaseError && (
                <div className="p-2.5 rounded-lg bg-red-500/15 border border-red-400/40 text-red-200 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{adminReleaseError}</span>
                </div>
              )}
              <div>
                <label className="block text-xs font-bold text-slate-200 mb-1.5">
                  Note / Reason <span className="text-red-400">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={adminReleaseNote}
                  onChange={(e) => {
                    setAdminReleaseNote(e.target.value);
                    if (adminReleaseError) setAdminReleaseError('');
                  }}
                  placeholder={`Write why you are cancelling this order from ${
                    adminReleaseTarget.acceptedByName || adminReleaseTarget.assignedMemberName || 'the member'
                  }...`}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:border-[#D4AF37] focus:outline-none"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdminReleaseTarget(null)}
                  disabled={reviewLoading}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20"
                >
                  Keep with Member
                </button>
                <button
                  type="submit"
                  disabled={reviewLoading || !adminReleaseNote.trim()}
                  className="px-5 py-2 rounded-lg text-xs font-bold bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white"
                >
                  {reviewLoading ? 'Cancelling...' : 'Confirm Cancel from Member'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Cancel Order Modal (with optional reason) */}
        {cancelTarget && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm" onClick={() => setCancelTarget(null)}>
            <div
              className="bg-[#1C1C1F] border border-white/10 rounded-2xl max-w-md w-full p-6 shadow-2xl text-white space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold">Cancel Order {cancelTarget.orderCode}</h3>
                <button onClick={() => setCancelTarget(null)} className="text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-slate-300">
                Cancelling this order sets its status to <span className="font-bold text-red-400">Cancelled</span> and awards <span className="font-bold">0 IQD</span>.
              </p>
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Cancellation Reason (Optional)</label>
                <textarea
                  rows={2}
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  placeholder="Optional reason..."
                  className="w-full px-3 py-2 text-xs rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCancelTarget(null)}
                  disabled={reviewLoading}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20"
                >
                  Keep Order
                </button>
                <button
                  type="button"
                  onClick={confirmCancelOrder}
                  disabled={reviewLoading}
                  className="px-5 py-2 rounded-lg text-xs font-bold bg-red-600 hover:bg-red-700 text-white"
                >
                  {reviewLoading ? 'Cancelling...' : 'Confirm Cancel'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Reclaim / Reassign Order Modal (Admin & Authorized Staff) */}
        {reclaimTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => { if (!reviewLoading) setReclaimTarget(null); }}
          >
            <form
              onSubmit={confirmReclaimOrder}
              className="bg-[#1C1C1F] border border-white/10 rounded-2xl max-w-md w-full p-6 shadow-2xl text-white space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold">Reclaim Order {reclaimTarget.orderCode}</h3>
                <button
                  type="button"
                  disabled={reviewLoading}
                  onClick={() => setReclaimTarget(null)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="text-xs text-slate-300">
                Currently assigned to <span className="font-bold text-indigo-300">{reclaimTarget.acceptedByName || reclaimTarget.assignedMemberName || 'Member'}</span>.
                Original Order ID (<span className="font-mono font-bold">{reclaimTarget.orderCode}</span>) and existing order details will be preserved without creating duplicates.
              </p>

              {reclaimError && (
                <div className="p-2.5 rounded-lg bg-red-500/20 border border-red-400/40 text-red-200 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0" />
                  <span>{reclaimError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">Reassign To</label>
                <select
                  value={reclaimTargetMemberId}
                  onChange={(e) => setReclaimTargetMemberId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-[#2A2A2F] border border-white/15 text-white focus:outline-none"
                >
                  <option value="">Return to Open Pool (Pending — Any Member/Staff can accept)</option>
                  {isStaff && user?.id && (
                    <option value={user.id}>Reclaim to Myself ({user.name})</option>
                  )}
                  {members
                    .filter(m => m.isActive && m.id !== user?.id)
                    .map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.role})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">
                  Reason / Note <span className="text-red-400">*</span>
                </label>
                <textarea
                  rows={3}
                  required
                  value={reclaimNote}
                  onChange={(e) => {
                    setReclaimNote(e.target.value);
                    setReclaimError('');
                  }}
                  placeholder="Write why this order is being reclaimed..."
                  className="w-full px-3 py-2 text-xs rounded-lg bg-white/10 border border-white/15 text-white placeholder:text-slate-400 focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReclaimTarget(null)}
                  disabled={reviewLoading}
                  className="px-4 py-2 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reviewLoading || !reclaimNote.trim()}
                  className="px-5 py-2 rounded-lg text-xs font-bold bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white"
                >
                  {reviewLoading ? 'Reclaiming...' : 'Confirm Reclaim'}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* Confirm Order Sale Modal (Admin ONLY) */}
        {isAdmin && markSoldTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm"
            onClick={() => { if (!markingSold) setMarkSoldTarget(null); }}
          >
            <div
              className="bg-white border border-slate-200 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
                <div className="flex items-center gap-2">
                  <BadgeCheck className="w-5 h-5 text-[#D4AF37]" />
                  <h3 className="text-base font-display font-bold">Confirm Order Sale</h3>
                </div>
                <button
                  type="button"
                  disabled={markingSold}
                  onClick={() => setMarkSoldTarget(null)}
                  className="p-1 rounded-lg hover:bg-white/10 disabled:opacity-50"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-4 text-xs">
                <p className="text-sm font-semibold text-slate-800">
                  Are you sure this order has been successfully sold?
                </p>

                {markSoldError && (
                  <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{markSoldError}</span>
                  </div>
                )}

                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">Order Number</span>
                    <span className="font-mono font-extrabold text-[#711612]">{markSoldTarget.orderCode}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 font-semibold">Assigned Member or Staff</span>
                    <span className="font-bold text-slate-900">
                      {markSoldTarget.acceptedByName || markSoldTarget.assignedMemberName || '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <span className="text-slate-500 font-semibold">Current Member Reward Rate</span>
                    <span className="font-bold text-slate-800">{rewardPerOrder.toLocaleString()} IQD</span>
                  </div>
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-200">
                    <span className="text-slate-700 font-bold">Reward Amount to Be Credited</span>
                    <span className="text-sm font-extrabold text-emerald-700">
                      +{rewardPerOrder.toLocaleString()} IQD
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={markingSold}
                    onClick={() => setMarkSoldTarget(null)}
                    className="px-4 py-2.5 rounded-lg border border-slate-300 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={markingSold}
                    onClick={confirmMarkAsSold}
                    className="px-5 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold shadow flex items-center gap-2 disabled:opacity-50"
                  >
                    {markingSold ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <BadgeCheck className="w-4 h-4" />
                    )}
                    <span>{markingSold ? 'Confirming...' : 'Confirm Sale'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Manual Task Reminder Confirmation Modal (Main Admin & Authorized Admin Staff ONLY) */}
        {canSendReminders && (
          <MemberOrderReminderModal
            order={reminderTarget}
            onClose={() => setReminderTarget(null)}
            onSent={() => {
              loadData();
            }}
          />
        )}

        {/* Image Preview Lightbox */}
        {previewImage && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/85" onClick={() => setPreviewImage(null)}>
            <div className="relative max-w-[92vw] max-h-[90vh] flex items-center justify-center" onClick={(e) => e.stopPropagation()}>
              <button
                onClick={() => setPreviewImage(null)}
                className="absolute -top-3 -right-3 p-2 bg-white rounded-full text-slate-900 shadow-lg z-10"
              >
                <X className="w-4 h-4" />
              </button>
              <img
                src={previewImage}
                alt="Order Preview"
                className="max-w-[90vw] max-h-[85vh] w-auto h-auto rounded-xl shadow-2xl object-contain"
              />
            </div>
          </div>
        )}
      </div>
  );
};
