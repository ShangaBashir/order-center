import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  Award,
  BadgeCheck,
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck,
  Globe,
  History,
  Lock,
  MessageCircle,
  Mic,
  Pencil,
  RefreshCw,
  RotateCw,
  Trash2,
  Unlock,
  Upload,
  User,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import { AdminLayout } from '../components/AdminLayout';
import { ConfirmModal } from '../components/ConfirmModal';
import { MemberOrderImagePreview } from '../components/MemberOrderImagePreview';
import { MemberOrderReminderModal } from '../components/MemberOrderReminderModal';
import { VoiceRecorderSection } from '../components/VoiceRecorderSection';
import { VoiceInstructionPlayer } from '../components/VoiceInstructionPlayer';
import { useAuth } from '../context/AuthContext';
import { useFeature } from '../context/FeatureFlagsContext';
import { hasUserPermission } from '../constants/adminStaffPermissions';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import {
  DashboardAccount,
  MemberOrder,
  MemberOrderEditHistoryEntry,
  MemberOrderReminderInfo,
  MemberOrderSubmittedForm,
  MemberOrderVoiceInstruction,
  PendingVoiceNote,
} from '../types';
import { formatDateTime } from '../utils/formatters';
import {
  getResponseButtonMeta,
  getResponseReviewState,
  isOrderEligibleForReminder,
} from '../utils/memberResponseReview';

const statusBadgeClass = (status: string) => {
  if (status === 'Completed') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'Submitted') return 'bg-purple-50 text-purple-800 border-purple-200';
  if (status === 'Accepted') return 'bg-blue-50 text-blue-700 border-blue-200';
  if (status === 'Cancelled') return 'bg-red-50 text-red-700 border-red-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
};

const buildWhatsAppUrl = (rawPhone: string): string => {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('96407')) {
    digits = '964' + digits.slice(4);
  } else if (digits.startsWith('07') && digits.length === 11) {
    digits = '964' + digits.slice(1);
  } else if (digits.startsWith('7') && digits.length === 10) {
    digits = '964' + digits;
  }
  return `https://wa.me/${digits}`;
};

const formatExternalUrl = (rawUrl: string): string => {
  const clean = String(rawUrl || '').trim();
  if (!clean) return '';
  return /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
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

export const MemberOrderDetailsPage: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const financialsOn = useFeature('membersFinancials');
  const role = (user?.role || '').toLowerCase();
  const isAdmin = role === 'admin';
  const isAdminStaff = role === 'admin_staff';
  const isStaff = role === 'staff';
  const isAdminOrStaff = isAdmin || isStaff;
  const isMember = role === 'member';
  const canSendReminders =
    isAdmin || (isAdminStaff && hasUserPermission(user, ['members.sendReminders']));

  const [order, setOrder] = useState<MemberOrder | null>(null);
  const [members, setMembers] = useState<DashboardAccount[]>([]);
  const [rewardPerOrder, setRewardPerOrder] = useState<number>(5000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [markingReviewed, setMarkingReviewed] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Edit Request modal state
  const [showEditRequestModal, setShowEditRequestModal] = useState(false);
  const [reqPhoto, setReqPhoto] = useState('');
  const [reqAdditionalPhotos, setReqAdditionalPhotos] = useState<string[]>([]);
  const [reqProductName, setReqProductName] = useState('');
  const [reqSpecifications, setReqSpecifications] = useState('');
  const [reqQuantity, setReqQuantity] = useState('1');
  const [reqLink, setReqLink] = useState('');
  const [reqNote, setReqNote] = useState('');
  const [reqContactName, setReqContactName] = useState('');
  const [reqContactPhone, setReqContactPhone] = useState('');
  const [reqSocialMediaLink, setReqSocialMediaLink] = useState('');
  const [controlledReqCorrection, setControlledReqCorrection] = useState(false);
  const [savingReq, setSavingReq] = useState(false);
  const [reqFormError, setReqFormError] = useState('');
  const photoInputRef = useRef<HTMLInputElement>(null);
  const extraPhotoInputRef = useRef<HTMLInputElement>(null);

  // Complete / Edit Submission modal state
  const [showSubmissionModal, setShowSubmissionModal] = useState(false);
  const [isEditingSubmission, setIsEditingSubmission] = useState(false);
  const [controlledSubCorrection, setControlledSubCorrection] = useState(false);
  const [completionForm, setCompletionForm] = useState<MemberOrderSubmittedForm>(emptyCompletionForm);
  const [submittingForm, setSubmittingForm] = useState(false);
  const [subFormError, setSubFormError] = useState('');
  const submissionProofInputRef = useRef<HTMLInputElement>(null);

  // Edit History modal state
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyEntries, setHistoryEntries] = useState<MemberOrderEditHistoryEntry[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState('');

  // Management action modals
  const [accepting, setAccepting] = useState(false);
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [showReleaseConfirm, setShowReleaseConfirm] = useState(false);
  const [showAdminReleaseModal, setShowAdminReleaseModal] = useState(false);
  const [adminReleaseNote, setAdminReleaseNote] = useState('');
  const [adminReleaseError, setAdminReleaseError] = useState('');
  const [showReclaimModal, setShowReclaimModal] = useState(false);
  const [reclaimTargetMemberId, setReclaimTargetMemberId] = useState('');
  const [reclaimNote, setReclaimNote] = useState('');
  const [reclaimError, setReclaimError] = useState('');
  const [showMarkSoldModal, setShowMarkSoldModal] = useState(false);
  const [markingSold, setMarkingSold] = useState(false);
  const [markSoldError, setMarkSoldError] = useState('');
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [actionLoading, setActionLoading] = useState(false);
  const [reminderInfo, setReminderInfo] = useState<MemberOrderReminderInfo | null>(null);
  const [showReminderModal, setShowReminderModal] = useState(false);
  const [retryingEventKey, setRetryingEventKey] = useState<string | null>(null);
  // Voice instructions state (Admin/Staff only for adding/replacing/removing)
  const [showAddVoicePanel, setShowAddVoicePanel] = useState(false);
  const [newVoiceNotes, setNewVoiceNotes] = useState<PendingVoiceNote[]>([]);
  const [savingVoiceNotes, setSavingVoiceNotes] = useState(false);
  const [replaceVoiceTarget, setReplaceVoiceTarget] = useState<MemberOrderVoiceInstruction | null>(null);
  const [replaceVoicePending, setReplaceVoicePending] = useState<PendingVoiceNote[]>([]);
  const [deleteVoiceTarget, setDeleteVoiceTarget] = useState<MemberOrderVoiceInstruction | null>(null);
  const [voiceActionLoading, setVoiceActionLoading] = useState(false);

  const showSuccess = (msg: string) => {
    setSuccess(msg);
    setTimeout(() => setSuccess((prev) => (prev === msg ? '' : prev)), 4500);
  };

  const loadOrder = useCallback(async (silent = false) => {
    if (!orderId) return;
    if (!silent) setLoading(true);
    try {
      const [data, membersData, rewardData] = await Promise.all([
        membersApi.getOrder(orderId),
        isAdminOrStaff ? membersApi.listUsers().catch(() => []) : Promise.resolve([]),
        membersApi.getRewardRate().catch(() => ({ rewardPerOrder: 5000 })),
      ]);
      setOrder(data);
      setRewardPerOrder(rewardData.rewardPerOrder ?? 5000);
      if (isAdminOrStaff) {
        setMembers(membersData.filter(u => u.role === 'member' || (isAdmin && u.role === 'staff')));
      }
      if (canSendReminders) {
        membersApi
          .getOrderReminderInfo(orderId)
          .then((ri) => setReminderInfo(ri))
          .catch(() => setReminderInfo(null));
      }
      if (!silent) setError('');
    } catch (err: any) {
      if (!silent) setError(err?.message || 'Failed to load member order details.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [orderId, isAdminOrStaff, isAdmin, canSendReminders]);

  // Note: simply opening this details page NEVER marks the response as reviewed!
  useEffect(() => {
    loadOrder(false);
  }, [loadOrder]);

  useMemberRealtime((ev) => {
    if (!orderId || !order) return;
    if (
      ev.orderId === order._id ||
      ev.order?.orderCode === order.orderCode ||
      ev.type === 'MEMBER_ORDER_REVIEWED' ||
      ev.type === 'MEMBER_ORDER_SUBMITTED' ||
      ev.type === 'MEMBER_ORDER_SUBMISSION_UPDATED' ||
      ev.type === 'MEMBER_ORDER_REQUEST_UPDATED' ||
      ev.type === 'MEMBER_ORDER_UPDATED'
    ) {
      loadOrder(true);
    }
  });

  const handleImageFileUpload = (files: FileList | null, onResult: (dataUrl: string) => void) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    if (!file.type.startsWith('image/')) {
      alert('Please upload a valid image file (PNG, JPG, WEBP, or SVG).');
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      if (typeof e.target?.result === 'string') onResult(e.target.result);
    };
    reader.readAsDataURL(file);
  };

  const handleMarkAsReviewed = async () => {
    if (!order || markingReviewed) return;
    setError('');
    setMarkingReviewed(true);
    try {
      const res = await membersApi.markOrderReviewed(order._id || order.orderCode);
      setOrder(res.order);
      showSuccess(res.message);
    } catch (err: any) {
      setError(err?.message || 'Could not mark response as reviewed.');
    } finally {
      setMarkingReviewed(false);
    }
  };

  const openEditRequestModal = () => {
    if (!order) return;
    setReqPhoto(order.photo || '');
    setReqAdditionalPhotos(Array.isArray(order.additionalPhotos) ? [...order.additionalPhotos] : []);
    setReqProductName(order.productName || '');
    setReqSpecifications(order.specifications || '');
    setReqQuantity(String(order.quantity ?? 1));
    setReqLink(order.link || '');
    setReqNote(order.note || '');
    setReqContactName(order.contactName || '');
    setReqContactPhone(order.contactPhone || '');
    setReqSocialMediaLink(order.socialMediaLink || '');
    setControlledReqCorrection(false);
    setReqFormError('');
    setShowEditRequestModal(true);
  };

  const handleSaveRequestEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setReqFormError('');
    const qtyNum = Number(reqQuantity || '1');
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setReqFormError('Quantity must be a positive number.');
      return;
    }
    const isFinalized = Boolean(
      order.isSold || order.rewardGranted || order.status === 'Completed' || order.status === 'Cancelled'
    );
    if (isFinalized && !controlledReqCorrection) {
      setReqFormError('Please confirm controlled Super Admin correction before modifying a finalized or sold order.');
      return;
    }
    setSavingReq(true);
    try {
      const res = await membersApi.editOrderRequest(order._id, {
        photo: reqPhoto,
        additionalPhotos: reqAdditionalPhotos,
        productName: reqProductName.trim(),
        specifications: reqSpecifications.trim(),
        quantity: qtyNum,
        link: reqLink.trim(),
        note: reqNote,
        contactName: reqContactName.trim(),
        contactPhone: reqContactPhone.trim(),
        socialMediaLink: reqSocialMediaLink.trim(),
        expectedVersion: order.editVersion ?? 1,
        controlledCorrection: isFinalized ? controlledReqCorrection : undefined,
      });
      setShowEditRequestModal(false);
      setOrder(res.order);
      showSuccess(res.message || `Order ${order.orderCode} updated successfully.`);
      await loadOrder(true);
    } catch (err: any) {
      setReqFormError(err.message || 'Failed to update order request.');
      if (err?.code === 'CONCURRENT_EDIT_CONFLICT') await loadOrder(true);
    } finally {
      setSavingReq(false);
    }
  };

  const handleOpenEditHistory = async () => {
    if (!isAdmin || !order) return;
    setShowHistoryModal(true);
    setHistoryEntries(Array.isArray(order.editHistory) ? order.editHistory : []);
    setHistoryError('');
    setLoadingHistory(true);
    try {
      const res = await membersApi.getOrderEditHistory(order._id);
      setHistoryEntries(Array.isArray(res.editHistory) ? res.editHistory : []);
    } catch (err: any) {
      setHistoryError(err?.message || 'Could not load edit history.');
    } finally {
      setLoadingHistory(false);
    }
  };

  const openSubmissionModal = (editExisting = false) => {
    if (!order) return;
    setIsEditingSubmission(editExisting);
    setControlledSubCorrection(false);
    setSubFormError('');
    setCompletionForm(
      order.submittedForm && order.submittedForm.price !== undefined
        ? {
            price: String(order.submittedForm.price),
            weight: String(order.submittedForm.weight ?? ''),
            cbm: String(order.submittedForm.cbm ?? ''),
            note: order.submittedForm.note || '',
            supplierName: order.submittedForm.supplierName || '',
            supplierLink: order.submittedForm.supplierLink || '',
            shippingInfo: order.submittedForm.shippingInfo || '',
            specifications: order.submittedForm.specifications || '',
            proofImage: order.submittedForm.proofImage || '',
          }
        : { ...emptyCompletionForm }
    );
    setShowSubmissionModal(true);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    setSubFormError('');
    const p = String(completionForm.price).trim();
    const w = String(completionForm.weight).trim();
    const c = String(completionForm.cbm).trim();
    if (!p || !w || !c) {
      setSubFormError('Please fill in Price, Weight, and CBM.');
      return;
    }
    const isFinalized = Boolean(
      order.isSold || order.rewardGranted || order.status === 'Completed' || order.status === 'Cancelled'
    );
    if (isEditingSubmission && isFinalized && !controlledSubCorrection) {
      setSubFormError('Please confirm controlled Super Admin correction before updating a finalized or sold submission.');
      return;
    }
    setSubmittingForm(true);
    try {
      if (isEditingSubmission) {
        const res = await membersApi.editMemberSubmission(order._id, {
          price: Number(p),
          weight: Number(w),
          cbm: Number(c),
          note: String(completionForm.note || '').trim(),
          supplierName: String(completionForm.supplierName || '').trim(),
          supplierLink: String(completionForm.supplierLink || '').trim(),
          shippingInfo: String(completionForm.shippingInfo || '').trim(),
          specifications: String(completionForm.specifications || '').trim(),
          proofImage: String(completionForm.proofImage || '').trim(),
          expectedVersion: order.editVersion ?? 1,
          controlledCorrection: isFinalized ? controlledSubCorrection : undefined,
        });
        setShowSubmissionModal(false);
        setOrder(res.order);
        showSuccess(res.message || `Submission for ${order.orderCode} updated.`);
      } else {
        const updated = await membersApi.submitOrderForm(order._id, {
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
        setShowSubmissionModal(false);
        setOrder(updated);
        showSuccess(`Order ${updated.orderCode} form submitted for Admin review.`);
      }
      await loadOrder(true);
    } catch (err: any) {
      setSubFormError(err.message || 'Failed to save submission.');
      if (err?.code === 'CONCURRENT_EDIT_CONFLICT') await loadOrder(true);
    } finally {
      setSubmittingForm(false);
    }
  };

  const handleAcceptOrder = async () => {
    if (!order) return;
    setAccepting(true);
    setError('');
    try {
      const updated = await membersApi.acceptOrder(order._id);
      setOrder(updated);
      showSuccess(`Order ${updated.orderCode} accepted! Complete the order form below.`);
      await loadOrder(true);
      setIsEditingSubmission(false);
      setControlledSubCorrection(false);
      setSubFormError('');
      setCompletionForm({ ...emptyCompletionForm });
      setShowSubmissionModal(true);
    } catch (err: any) {
      setError(err.message || 'Could not accept order.');
    } finally {
      setAccepting(false);
    }
  };

  const handleAllowResubmit = async (allow: boolean) => {
    if (!order) return;
    try {
      const updated = await membersApi.allowResubmit(order._id, allow);
      setOrder(updated);
      showSuccess(allow ? `Unlocked form editing for ${order.orderCode}.` : `Locked form editing for ${order.orderCode}.`);
    } catch (err: any) {
      setError(err.message || 'Failed to update edit permission.');
    }
  };

  const confirmCompleteOrder = async () => {
    if (!order) return;
    setActionLoading(true);
    try {
      const updated = await membersApi.completeOrder(order._id);
      setShowCompleteConfirm(false);
      setOrder(updated);
      const earned = updated.rewardAmount ?? rewardPerOrder;
      showSuccess(`Order ${updated.orderCode} marked Done! +${earned.toLocaleString()} IQD added.`);
    } catch (err: any) {
      setError(err.message || 'Failed to complete order.');
      setShowCompleteConfirm(false);
    } finally {
      setActionLoading(false);
    }
  };

  const confirmMarkAsSold = async () => {
    if (!order || markingSold) return;
    setMarkingSold(true);
    setMarkSoldError('');
    try {
      const updated = await membersApi.markOrderAsSold(order._id);
      setShowMarkSoldModal(false);
      setOrder(updated);
      const earned = updated.soldRewardAmount ?? updated.rewardAmount ?? rewardPerOrder;
      showSuccess(`Order ${updated.orderCode} marked as Sold! +${earned.toLocaleString()} IQD credited.`);
    } catch (err: any) {
      setMarkSoldError(err.message || 'Failed to mark order as Sold.');
    } finally {
      setMarkingSold(false);
    }
  };

  const confirmCancelOrder = async () => {
    if (!order) return;
    setActionLoading(true);
    try {
      const updated = await membersApi.cancelOrder(order._id, cancelReason);
      setShowCancelConfirm(false);
      setCancelReason('');
      setOrder(updated);
      showSuccess(`Order ${updated.orderCode} marked Cancelled (0 IQD added).`);
    } catch (err: any) {
      setError(err.message || 'Failed to cancel order.');
      setShowCancelConfirm(false);
    } finally {
      setActionLoading(false);
    }
  };

  const confirmReleaseOrder = async () => {
    if (!order) return;
    setActionLoading(true);
    try {
      const updated = await membersApi.releaseOrder(order._id);
      setShowReleaseConfirm(false);
      setOrder(updated);
      showSuccess(`Acceptance cancelled for ${updated.orderCode}. All members can now accept it.`);
    } catch (err: any) {
      setError(err.message || 'Failed to cancel acceptance.');
      setShowReleaseConfirm(false);
    } finally {
      setActionLoading(false);
    }
  };

  const confirmAdminRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    const trimmed = adminReleaseNote.trim();
    if (!trimmed) {
      setAdminReleaseError('Please write a note explaining why you are cancelling this order from the member.');
      return;
    }
    setAdminReleaseError('');
    setActionLoading(true);
    try {
      const memberName = order.acceptedByName || order.assignedMemberName || 'member';
      const updated = await membersApi.releaseOrder(order._id, trimmed);
      setShowAdminReleaseModal(false);
      setAdminReleaseNote('');
      setOrder(updated);
      showSuccess(`Order ${updated.orderCode} cancelled from ${memberName} and reopened.`);
    } catch (err: any) {
      setAdminReleaseError(err.message || 'Failed to cancel order from member.');
    } finally {
      setActionLoading(false);
    }
  };

  const confirmReclaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!order) return;
    const trimmed = reclaimNote.trim();
    if (!trimmed) {
      setReclaimError('Please provide a reason/note for reclaiming this order.');
      return;
    }
    setReclaimError('');
    setActionLoading(true);
    try {
      const updated = await membersApi.reclaimOrder(order._id, {
        note: trimmed,
        targetMemberId: reclaimTargetMemberId || undefined,
      });
      setShowReclaimModal(false);
      setReclaimTargetMemberId('');
      setReclaimNote('');
      setOrder(updated);
      showSuccess(
        updated.assignedMemberName
          ? `Order ${updated.orderCode} reclaimed and reassigned to ${updated.assignedMemberName}.`
          : `Order ${updated.orderCode} reclaimed and reopened to all eligible members.`
      );
    } catch (err: any) {
      setReclaimError(err.message || 'Failed to reclaim order.');
    } finally {
      setActionLoading(false);
    }
  };

  const confirmDeleteOrder = async () => {
    if (!order) return;
    setActionLoading(true);
    try {
      await membersApi.deleteOrder(order._id);
      navigate('/admin/members/orders');
    } catch (err: any) {
      setError(err.message || 'Failed to delete order.');
      setShowDeleteConfirm(false);
    } finally {
      setActionLoading(false);
    }
  };

  const handleSaveNewVoiceNotes = async () => {
    if (!order || newVoiceNotes.length === 0 || savingVoiceNotes) return;
    setSavingVoiceNotes(true);
    setError('');
    try {
      let latestOrder = order;
      for (const vn of newVoiceNotes) {
        const res = await membersApi.uploadVoiceNote(order._id || order.orderCode, vn.blob, {
          durationSeconds: vn.durationSeconds,
          filename: vn.filename,
        });
        latestOrder = res.order;
        URL.revokeObjectURL(vn.previewUrl);
      }
      setOrder(latestOrder);
      setNewVoiceNotes([]);
      setShowAddVoicePanel(false);
      showSuccess('Voice instruction(s) added successfully.');
      await loadOrder(true);
    } catch (err: any) {
      setError(err?.message || 'Failed to save voice instructions.');
    } finally {
      setSavingVoiceNotes(false);
    }
  };

  const handleConfirmReplaceVoice = async () => {
    if (!order || !replaceVoiceTarget || replaceVoicePending.length === 0 || voiceActionLoading) return;
    setVoiceActionLoading(true);
    setError('');
    try {
      const vn = replaceVoicePending[0];
      const res = await membersApi.replaceVoiceNote(order._id || order.orderCode, replaceVoiceTarget.id, vn.blob, {
        durationSeconds: vn.durationSeconds,
        filename: vn.filename,
      });
      URL.revokeObjectURL(vn.previewUrl);
      setOrder(res.order);
      setReplaceVoiceTarget(null);
      setReplaceVoicePending([]);
      showSuccess('Voice instruction replaced.');
      await loadOrder(true);
    } catch (err: any) {
      setError(err?.message || 'Failed to replace voice instruction.');
    } finally {
      setVoiceActionLoading(false);
    }
  };

  const handleConfirmDeleteVoice = async () => {
    if (!order || !deleteVoiceTarget || voiceActionLoading) return;
    setVoiceActionLoading(true);
    setError('');
    try {
      const res = await membersApi.deleteVoiceNote(order._id || order.orderCode, deleteVoiceTarget.id);
      setOrder(res.order);
      setDeleteVoiceTarget(null);
      showSuccess('Voice instruction removed.');
      await loadOrder(true);
    } catch (err: any) {
      setError(err?.message || 'Failed to remove voice instruction.');
    } finally {
      setVoiceActionLoading(false);
    }
  };

  const handleRetryNotification = async (eventKey: string) => {
    if (!order || retryingEventKey) return;
    setRetryingEventKey(eventKey);
    setError('');
    try {
      const res = await membersApi.retryOrderNotification(order._id || order.orderCode, eventKey);
      showSuccess(res.message);
      await loadOrder(true);
    } catch (err: any) {
      setError(err?.message || 'Retry failed.');
      await loadOrder(true);
    } finally {
      setRetryingEventKey(null);
    }
  };

  const handleBack = () => {
    navigate('/admin/members/orders');
  };

  const reviewState = order ? getResponseReviewState(order) : 'none';
  const reviewMeta = getResponseButtonMeta(reviewState);
  const sf = order?.submittedForm;
  const canMarkReviewed = isAdmin && (reviewState === 'submitted' || reviewState === 'updated');

  const isAcceptedByMe = !!order?.acceptedById && order.acceptedById === user?.id;
  const isAcceptedByOther = !!order?.acceptedById && order.acceptedById !== user?.id;
  const isOrderFinalized = Boolean(
    order?.isSold || order?.rewardGranted || order?.status === 'Completed' || order?.status === 'Cancelled'
  );
  const isOriginalCreator = Boolean(
    order?.createdById && user?.id && String(order.createdById) === String(user.id)
  );
  const canEditRequest = Boolean(order) && (isAdmin || (isStaff && isOriginalCreator && !isOrderFinalized));
  const canEditSubmission =
    Boolean(order?.submittedForm) &&
    (isAdmin || ((isMember || isStaff) && isAcceptedByMe && !isOrderFinalized));
  const myAdminCancelCount = Number(order?.adminCancelCountsByMember?.[String(user?.id || '')] || 0);
  const reacceptsRemaining = myAdminCancelCount > 0 ? Math.max(0, 3 - myAdminCancelCount) : null;
  const isBlockedByAdminCancel = myAdminCancelCount > 2;
  const canAccept =
    Boolean(order) &&
    (isMember || isStaff) &&
    order?.status === 'Pending' &&
    !order?.acceptedById &&
    !isBlockedByAdminCancel;
  const canCompleteForm =
    Boolean(order) &&
    isAcceptedByMe &&
    (order?.status === 'Accepted' || (order?.status === 'Submitted' && order?.allowResubmit));
  const canDeleteOrder =
    Boolean(order) &&
    (isAdmin || (isStaff && order?.status !== 'Completed' && !order?.rewardGranted));
  const assignedUserRecord = members.find(
    m => m.id === (order?.acceptedById || order?.assignedMemberId)
  );
  const canReclaimOrder =
    Boolean(order) &&
    !order?.rewardGranted &&
    !order?.isSold &&
    (order?.status === 'Accepted' || order?.status === 'Submitted') &&
    Boolean(order?.acceptedById || order?.assignedMemberId) &&
    (isAdmin || (isStaff && (isAcceptedByMe || !assignedUserRecord || assignedUserRecord.role === 'member')));
  const canMarkAsSold =
    Boolean(order) &&
    isAdmin &&
    financialsOn &&
    (order?.status === 'Accepted' || order?.status === 'Submitted') &&
    !order?.isSold &&
    !order?.rewardGranted &&
    Boolean(order?.acceptedById);
  const hasEditHistory = Boolean(
    isAdmin && order && (order.lastEditedAt || (Array.isArray(order.editHistory) && order.editHistory.length > 0))
  );

  return (
    <AdminLayout
      title={order ? `Member Order ${order.orderCode}` : 'Member Order Details'}
      allowedRoles={canSendReminders ? ['admin', 'admin_staff', 'staff', 'member'] : ['admin', 'staff', 'member']}
    >
      <div className="max-w-5xl mx-auto space-y-5" data-testid="member-order-details-page">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={handleBack}
            data-testid="details-back-btn"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 shadow-xs transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Member Orders</span>
          </button>

          <button
            type="button"
            onClick={() => loadOrder(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-xs font-bold text-slate-700 shadow-xs transition disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>

        {error && (
          <div role="alert" className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {success && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span>{success}</span>
          </div>
        )}

        {loading && !order ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500 flex flex-col items-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin text-[#711612]" />
            <span>Loading order details...</span>
          </div>
        ) : !order ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center text-sm font-bold text-slate-700">
            Member order not found.
          </div>
        ) : (
          <>
            {/* Summary Header Card */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-lg font-extrabold text-[#711612] tracking-wide font-mono">
                    {order.orderCode}
                  </span>
                  <span className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${statusBadgeClass(order.status)}`}>
                    Order: {order.status}
                  </span>
                  {order.isSold && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border border-emerald-300 bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                      <BadgeCheck className="w-3.5 h-3.5" />
                      <span>Sold</span>
                    </span>
                  )}
                  <span
                    data-testid="details-response-review-badge"
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${reviewMeta.badgeClass}`}
                  >
                    {reviewState === 'reviewed' ? (
                      <CheckCheck className="w-3.5 h-3.5" />
                    ) : reviewState === 'submitted' || reviewState === 'updated' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    <span>{reviewMeta.badgeLabel}</span>
                  </span>
                </div>
                <div className="text-xs text-slate-500 space-y-0.5">
                  <div>
                    Created {formatDateTime(order.createdAt)}
                    {order.createdByName ? ` by ${order.createdByName} (${order.createdByRole})` : ''}
                  </div>
                  {order.lastEditedAt && (
                    <div className="text-[11px] text-amber-700 font-semibold" data-testid={`details-last-edited-${order.orderCode}`}>
                      Last Edited: {formatDateTime(order.lastEditedAt)}
                      {order.lastEditedByName ? ` · ${order.lastEditedByName}` : ''}
                    </div>
                  )}
                </div>
              </div>

              {canMarkReviewed && (
                <div className="flex flex-col items-start md:items-end gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    disabled={markingReviewed}
                    onClick={handleMarkAsReviewed}
                    data-testid="mark-as-reviewed-btn"
                    className="px-5 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold shadow flex items-center gap-2 transition disabled:opacity-60"
                  >
                    {markingReviewed ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCheck className="w-4 h-4" />
                    )}
                    <span>{markingReviewed ? 'Saving...' : 'Mark as Reviewed'}</span>
                  </button>
                  <span className="text-[10px] text-slate-400">
                    Does not mark order Completed/Sold or trigger commission.
                  </span>
                </div>
              )}
            </div>

            {/* Two-column Content: Original Request | Member Response */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Original Request */}
              <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="font-bold text-xs uppercase tracking-wider text-slate-600">
                    Original Order Request
                  </span>
                  {canEditRequest && (
                    <button
                      type="button"
                      onClick={openEditRequestModal}
                      data-testid="details-edit-request-btn"
                      className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-[#711612] text-[#711612] hover:text-white text-[11px] font-bold inline-flex items-center gap-1 transition"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit Request</span>
                    </button>
                  )}
                </div>
                <MemberOrderImagePreview
                  src={order.photo}
                  alt={order.productName || order.orderCode}
                  onClick={order.photo ? () => setPreviewImage(order.photo) : undefined}
                />
                {Array.isArray(order.additionalPhotos) && order.additionalPhotos.length > 0 && (
                  <div className="px-4 py-2.5 bg-[#F5F6F8] border-b border-slate-200 flex items-center gap-2 overflow-x-auto">
                    {order.additionalPhotos.map((src, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setPreviewImage(src)}
                        className="w-14 h-14 rounded-lg border border-slate-200 bg-white overflow-hidden flex-shrink-0 hover:border-[#711612] transition"
                      >
                        <img src={src} alt={`Extra ${i + 2}`} className="w-full h-full object-contain" />
                      </button>
                    ))}
                  </div>
                )}
                <div className="p-5 space-y-3 text-xs">
                  {order.requestUpdatedFlag && (
                    <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 text-[11px] font-semibold flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-700 flex-shrink-0" />
                      <span>Request updated — please review the latest request details.</span>
                    </div>
                  )}
                  {order.productName && (
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">Product Name</div>
                      <div dir="auto" className="font-bold text-slate-900 mt-0.5">{order.productName}</div>
                    </div>
                  )}
                  {order.quantity && (
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">Quantity</div>
                      <div className="font-semibold text-slate-800 mt-0.5">{order.quantity}</div>
                    </div>
                  )}
                  {order.specifications && (
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">Specifications</div>
                      <div dir="auto" className="text-slate-700 whitespace-pre-wrap mt-0.5">{order.specifications}</div>
                    </div>
                  )}
                  {order.link && (
                    <div>
                      <div className="text-[10px] uppercase font-bold text-slate-400">Website Link</div>
                      <a
                        href={formatExternalUrl(order.link)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#711612] hover:underline font-semibold inline-flex items-center gap-1 mt-0.5 break-all"
                      >
                        <ExternalLink className="w-3.5 h-3.5 flex-shrink-0" />
                        <span>{order.link}</span>
                      </a>
                    </div>
                  )}
                  {order.note && (
                    <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                      <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">Instructions / Note</div>
                      <div dir="auto" className="text-slate-700 whitespace-pre-wrap">{order.note}</div>
                    </div>
                  )}

                  {/* Voice Instructions (Optional) — Read-only playback for authorized members; Admin/Staff can manage */}
                  <div className="pt-2 space-y-2.5 border-t border-slate-100" data-testid="details-voice-instructions-section">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                        <Mic className="w-3.5 h-3.5 text-[#711612]" />
                        <span>
                          Voice Instructions (Optional)
                          {Array.isArray(order.voiceInstructions) && order.voiceInstructions.length > 0
                            ? ` (${order.voiceInstructions.length})`
                            : ''}
                        </span>
                      </div>
                      {isAdminOrStaff && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowAddVoicePanel((v) => !v);
                            setNewVoiceNotes([]);
                          }}
                          data-testid="details-add-voice-toggle-btn"
                          className="px-2.5 py-1 rounded-lg border border-amber-300 bg-amber-50 hover:bg-[#711612] text-[#711612] hover:text-white text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          <Mic className="w-3 h-3" />
                          <span>{showAddVoicePanel ? 'Close' : 'Add Voice Note'}</span>
                        </button>
                      )}
                    </div>

                    {isAdminOrStaff && showAddVoicePanel && (
                      <div className="space-y-2">
                        <VoiceRecorderSection
                          pendingNotes={newVoiceNotes}
                          onChangePending={setNewVoiceNotes}
                          label="Record or Upload Voice Instruction"
                        />
                        {newVoiceNotes.length > 0 && (
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                newVoiceNotes.forEach((n) => URL.revokeObjectURL(n.previewUrl));
                                setNewVoiceNotes([]);
                                setShowAddVoicePanel(false);
                              }}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-600 font-bold text-[11px]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={savingVoiceNotes}
                              onClick={handleSaveNewVoiceNotes}
                              data-testid="details-save-voice-notes-btn"
                              className="px-4 py-1.5 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold text-[11px] disabled:opacity-50"
                            >
                              {savingVoiceNotes ? 'Saving...' : `Save ${newVoiceNotes.length} Voice Note${newVoiceNotes.length === 1 ? '' : 's'}`}
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {Array.isArray(order.voiceInstructions) && order.voiceInstructions.length > 0 ? (
                      <div className="space-y-2">
                        {order.voiceInstructions.map((vn, idx) => (
                          <VoiceInstructionPlayer
                            key={vn.id}
                            orderId={order._id || order.orderCode}
                            note={vn}
                            index={idx}
                            canManage={isAdminOrStaff}
                            onReplace={(target) => {
                              setReplaceVoiceTarget(target);
                              setReplaceVoicePending([]);
                            }}
                            onDelete={(target) => setDeleteVoiceTarget(target)}
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400 italic">
                        No voice instructions attached to this order.
                      </div>
                    )}
                  </div>

                  {/* Assignment Info */}
                  {isAdminOrStaff && (
                    <div className="p-3 rounded-lg bg-[#EBEAE8]/60 border border-slate-200 space-y-1">
                      <div>
                        <span className="font-bold text-slate-700">Assigned Member:</span>{' '}
                        {order.assignedMemberName ? (
                          <>
                            <span className="text-slate-900 font-semibold">{order.assignedMemberName}</span>{' '}
                            <span className="text-slate-500">({order.assignedMemberEmail})</span>
                          </>
                        ) : (
                          <span className="text-amber-700 font-semibold">Open to all members</span>
                        )}
                      </div>
                      {order.createdByName && (
                        <div className="text-[11px] text-slate-500">
                          Created by {order.createdByName} ({order.createdByRole})
                        </div>
                      )}
                    </div>
                  )}

                  {order.acceptedByName && (
                    <div className="flex items-center gap-2 text-blue-800 bg-blue-50 border border-blue-200 px-3 py-2 rounded-lg font-semibold">
                      <UserCheck className="w-4 h-4 text-blue-600 flex-shrink-0" />
                      <span>Accepted by {order.acceptedByName}</span>
                    </div>
                  )}

                  {/* Customer Contact (Admin / Staff only) */}
                  {isAdminOrStaff && (order.contactName || order.contactPhone || order.socialMediaLink) && (
                    <div className="p-3 rounded-lg bg-emerald-50/60 border border-emerald-200 space-y-1.5">
                      <div className="text-[10px] uppercase font-bold text-emerald-800 tracking-wide">
                        Customer Contact Details
                      </div>
                      {order.contactName && (
                        <div className="flex items-center gap-1.5 text-slate-800 font-semibold">
                          <User className="w-3.5 h-3.5 text-slate-500 flex-shrink-0" />
                          <span>{order.contactName}</span>
                        </div>
                      )}
                      {order.contactPhone && (
                        <div>
                          <a
                            href={buildWhatsAppUrl(order.contactPhone)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-emerald-700 hover:text-emerald-900 hover:underline font-bold"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-emerald-600 flex-shrink-0" />
                            <span dir="ltr">{order.contactPhone}</span>
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold">
                              WhatsApp
                            </span>
                          </a>
                        </div>
                      )}
                      {order.socialMediaLink && (
                        <a
                          href={formatExternalUrl(order.socialMediaLink)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-[#711612] hover:underline font-semibold break-all"
                        >
                          <Globe className="w-3.5 h-3.5 flex-shrink-0" />
                          <span>{order.socialMediaLink}</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Member Response, Status Notes & Review Audit */}
              <div className="space-y-5">
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                  <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-bold text-xs uppercase tracking-wider text-slate-600">
                      Member Response
                    </span>
                    <div className="flex items-center gap-2">
                      {canEditSubmission && (
                        <button
                          type="button"
                          onClick={() => openSubmissionModal(true)}
                          data-testid="details-edit-submission-btn"
                          className="px-2.5 py-1 rounded-lg bg-white hover:bg-purple-700 text-purple-800 hover:text-white border border-purple-300 text-[11px] font-bold inline-flex items-center gap-1 transition"
                        >
                          <Pencil className="w-3 h-3" />
                          <span>Edit Submission</span>
                        </button>
                      )}
                      <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold ${reviewMeta.badgeClass}`}>
                        {reviewMeta.badgeLabel}
                      </span>
                    </div>
                  </div>

                  {!sf ? (
                    <div className="p-8 text-center text-xs text-slate-500 space-y-1.5">
                      <Clock className="w-8 h-8 text-slate-300 mx-auto" />
                      <div className="font-bold text-slate-700">No member response submitted yet</div>
                      <p className="text-[11px] text-slate-400">
                        Pricing, weight, CBM, and supplier details will appear here once submitted.
                      </p>
                    </div>
                  ) : (
                    <div className="p-5 space-y-4 text-xs">
                      {order.submissionUpdatedFlag && isAdmin && (
                        <div className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                          Member submission updated — please review the revised information.
                        </div>
                      )}

                      {sf.price !== undefined ? (
                        <>
                          <div className="grid grid-cols-3 gap-2.5">
                            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                              <div className="text-[10px] uppercase font-bold text-emerald-700">Price</div>
                              <div className="text-sm font-extrabold text-slate-900 font-mono mt-0.5">
                                {sf.price} {sf.currency || ''}
                              </div>
                            </div>
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                              <div className="text-[10px] uppercase font-bold text-slate-500">Weight</div>
                              <div className="text-sm font-extrabold text-slate-900 font-mono mt-0.5">{sf.weight}</div>
                            </div>
                            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                              <div className="text-[10px] uppercase font-bold text-slate-500">CBM</div>
                              <div className="text-sm font-extrabold text-slate-900 font-mono mt-0.5">{sf.cbm}</div>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            {sf.productTitle && (
                              <div>
                                <div className="text-[10px] uppercase font-bold text-slate-400">Product Title</div>
                                <div dir="auto" className="font-semibold text-slate-800 mt-0.5">{sf.productTitle}</div>
                              </div>
                            )}
                            {sf.quantity !== undefined && (
                              <div>
                                <div className="text-[10px] uppercase font-bold text-slate-400">Quantity</div>
                                <div className="font-semibold text-slate-800 mt-0.5">{sf.quantity}</div>
                              </div>
                            )}
                            {sf.supplierName && (
                              <div>
                                <div className="text-[10px] uppercase font-bold text-slate-400">Supplier</div>
                                <div dir="auto" className="font-semibold text-slate-800 mt-0.5">{sf.supplierName}</div>
                              </div>
                            )}
                            {sf.supplierLink && (
                              <div>
                                <div className="text-[10px] uppercase font-bold text-slate-400">Supplier Link</div>
                                <a
                                  href={formatExternalUrl(sf.supplierLink)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#711612] hover:underline break-all font-semibold mt-0.5 inline-block"
                                >
                                  {sf.supplierLink}
                                </a>
                              </div>
                            )}
                            {sf.shippingInfo && (
                              <div>
                                <div className="text-[10px] uppercase font-bold text-slate-400">Shipping Info</div>
                                <div dir="auto" className="text-slate-700 mt-0.5">{sf.shippingInfo}</div>
                              </div>
                            )}
                            {sf.trackingCode && (
                              <div>
                                <div className="text-[10px] uppercase font-bold text-slate-400">Tracking Code</div>
                                <div className="font-mono text-slate-800 mt-0.5">{sf.trackingCode}</div>
                              </div>
                            )}
                          </div>

                          {sf.specifications && (
                            <div>
                              <div className="text-[10px] uppercase font-bold text-slate-400">Specifications</div>
                              <div dir="auto" className="text-slate-700 whitespace-pre-wrap mt-0.5">{sf.specifications}</div>
                            </div>
                          )}
                          {(sf.note || sf.completionNotes) && (
                            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                              <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">Member Notes</div>
                              <div dir="auto" className="text-slate-700 whitespace-pre-wrap">{sf.note || sf.completionNotes}</div>
                            </div>
                          )}
                        </>
                      ) : (
                        <div className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs text-slate-700">
                          <div><span className="font-bold">Customer:</span> {sf.customerName}</div>
                          <div><span className="font-bold">Phone:</span> {sf.customerPhone}</div>
                          <div className="col-span-2"><span className="font-bold">Product:</span> {sf.productTitle}</div>
                          <div><span className="font-bold">Qty:</span> {sf.quantity}</div>
                          <div><span className="font-bold">Amount:</span> {sf.amount} {sf.currency}</div>
                          {sf.trackingCode && <div className="col-span-2"><span className="font-bold">Tracking:</span> {sf.trackingCode}</div>}
                          {sf.deliveryAddress && <div className="col-span-2"><span className="font-bold">Address:</span> {sf.deliveryAddress}</div>}
                          <div className="col-span-2"><span className="font-bold">Details:</span> {sf.completionNotes}</div>
                        </div>
                      )}

                      {sf.proofImage && (
                        <div>
                          <div className="text-[10px] uppercase font-bold text-slate-400 mb-1">Proof / Attachment</div>
                          <button
                            type="button"
                            onClick={() => setPreviewImage(sf.proofImage!)}
                            className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50 p-1"
                          >
                            <img src={sf.proofImage} alt="Submission proof" className="max-h-48 object-contain" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Commission / Completion / Cancellation / Release / Reclaim Status Cards */}
                {order.isSold && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs space-y-1">
                    <div className="flex items-center justify-between font-bold">
                      <span className="flex items-center gap-1.5">
                        <BadgeCheck className="w-4 h-4 text-emerald-600" />
                        <span>Sold &amp; Reward Credited</span>
                      </span>
                      <span className="text-emerald-700">
                        +{(order.soldRewardAmount ?? order.rewardAmount ?? 0).toLocaleString()} IQD
                      </span>
                    </div>
                    {order.soldAt && <div className="text-[11px] text-emerald-800">Sale Confirmed: {formatDateTime(order.soldAt)}</div>}
                    {isAdminOrStaff && order.soldByName && <div className="text-[11px] text-emerald-700">Confirmed by {order.soldByName}</div>}
                  </div>
                )}

                {order.status === 'Completed' && (
                  <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs space-y-1">
                    <div className="flex items-center justify-between font-bold">
                      <span className="flex items-center gap-1.5">
                        <Award className="w-4 h-4 text-emerald-600" />
                        <span>Completed &amp; Rewarded</span>
                      </span>
                      <span>+{(order.rewardAmount ?? rewardPerOrder).toLocaleString()} IQD</span>
                    </div>
                    {order.completedAt && <div className="text-[11px]">Completed: {formatDateTime(order.completedAt)}</div>}
                    {isAdminOrStaff && order.reviewedByName && <div className="text-[11px]">Approved by {order.reviewedByName}</div>}
                  </div>
                )}

                {order.status === 'Cancelled' && (
                  <div className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-800 text-xs space-y-1">
                    <div className="font-bold">Order Cancelled (0 IQD)</div>
                    {order.cancelledAt && <div className="text-[11px]">Cancelled: {formatDateTime(order.cancelledAt)}</div>}
                    {order.cancellationReason && <div className="text-[11px]">Reason: {order.cancellationReason}</div>}
                  </div>
                )}

                {order.adminReleaseNote && (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
                    <div className="font-bold">
                      Cancelled from {order.adminReleasedFromMemberName || 'Member'}
                      {order.adminReleasedByName ? ` by ${order.adminReleasedByName}` : ''}
                    </div>
                    {order.adminReleasedAt && <div className="text-[10px] text-amber-700">{formatDateTime(order.adminReleasedAt)}</div>}
                    <div dir="auto" className="text-[11px] whitespace-pre-wrap"><span className="font-semibold">Note:</span> {order.adminReleaseNote}</div>
                  </div>
                )}

                {order.reclaimNote && (
                  <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs space-y-1">
                    <div className="font-bold">
                      Reclaimed from {order.reclaimedFromMemberName || 'Assignee'}
                      {order.reclaimedByName ? ` by ${order.reclaimedByName}` : ''}
                    </div>
                    {order.reclaimedAt && <div className="text-[10px] text-indigo-700">{formatDateTime(order.reclaimedAt)}</div>}
                    <div dir="auto" className="text-[11px] whitespace-pre-wrap"><span className="font-semibold">Reason:</span> {order.reclaimNote}</div>
                  </div>
                )}

                {/* Management Actions Card */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
                  <div className="font-bold text-xs uppercase tracking-wider text-slate-600 pb-2 border-b border-slate-100">
                    Order Management Actions
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {canSendReminders &&
                      isOrderEligibleForReminder(order) &&
                      String(order.acceptedById || order.assignedMemberId || '') !== String(user?.id || '') && (
                      <button
                        type="button"
                        onClick={() => setShowReminderModal(true)}
                        data-testid="details-send-reminder-btn"
                        className="py-2 px-3.5 rounded-lg border border-amber-300 bg-amber-100 hover:bg-amber-500 text-amber-800 hover:text-white text-xs font-bold inline-flex items-center gap-1.5 transition"
                      >
                        <Bell className="w-3.5 h-3.5" />
                        <span>Send Reminder</span>
                      </button>
                    )}

                    {/* Accept Order (Member / Staff only) */}
                    {(isMember || isStaff) && order.status === 'Pending' && (
                      <div className="w-full space-y-1.5">
                        <button
                          type="button"
                          disabled={!canAccept || accepting || isAcceptedByOther || isBlockedByAdminCancel}
                          onClick={handleAcceptOrder}
                          className="w-full py-2.5 px-4 bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold rounded-lg shadow transition disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                        >
                          <CheckCircle2 className="w-4 h-4 text-[#D4AF37]" />
                          <span>
                            {accepting
                              ? 'Accepting...'
                              : isBlockedByAdminCancel
                                ? 'Re-Accept Limit Reached'
                                : isAcceptedByOther
                                  ? 'Already Accepted'
                                  : reacceptsRemaining !== null
                                    ? `Accept (${reacceptsRemaining} ${reacceptsRemaining === 1 ? 'try' : 'tries'} left)`
                                    : 'Accept Order'}
                          </span>
                        </button>
                      </div>
                    )}

                    {/* Assigned Owner Actions */}
                    {canCompleteForm && order.status === 'Accepted' && (
                      <>
                        <button
                          type="button"
                          onClick={() => openSubmissionModal(false)}
                          className="flex-1 min-w-[140px] py-2.5 px-3 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow flex items-center justify-center gap-1.5 transition"
                        >
                          <FileCheck className="w-4 h-4" />
                          <span>Complete Order Form</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowReleaseConfirm(true)}
                          className="py-2.5 px-4 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg shadow flex items-center justify-center gap-1.5 transition"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Release Order</span>
                        </button>
                      </>
                    )}

                    {canCompleteForm && order.status === 'Submitted' && (
                      <button
                        type="button"
                        onClick={() => openSubmissionModal(true)}
                        className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow flex items-center justify-center gap-2 transition"
                      >
                        <FileCheck className="w-4 h-4" />
                        <span>Edit &amp; Resubmit Form</span>
                      </button>
                    )}

                    {!isAdmin && order.status === 'Submitted' && !order.allowResubmit && (
                      <div className="w-full text-center text-[11px] font-semibold text-slate-500 flex items-center justify-center gap-1.5 py-1">
                        <Lock className="w-3.5 h-3.5" />
                        <span>Submitted — awaiting Admin sale approval</span>
                      </div>
                    )}

                    {/* Admin Review Controls on Submitted orders */}
                    {isAdmin && order.status === 'Submitted' && !order.isSold && (
                      <>
                        <button
                          type="button"
                          onClick={() => setShowCompleteConfirm(true)}
                          className="flex-1 min-w-[120px] py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow flex items-center justify-center gap-1.5 transition"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Done (Reward)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCancelReason('');
                            setShowCancelConfirm(true);
                          }}
                          className="flex-1 min-w-[120px] py-2 px-3 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg shadow flex items-center justify-center gap-1.5 transition"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Cancel Order</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleAllowResubmit(!order.allowResubmit)}
                          className="w-full py-2 px-3 border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg flex items-center justify-center gap-1.5 transition"
                        >
                          {order.allowResubmit ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          <span>{order.allowResubmit ? 'Lock Member Editing' : 'Allow Member to Edit Form'}</span>
                        </button>
                      </>
                    )}

                    {/* Staff Controls on Submitted orders */}
                    {isStaff && order.status === 'Submitted' && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleAllowResubmit(!order.allowResubmit)}
                          className="py-2 px-3 border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition"
                        >
                          {order.allowResubmit ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          <span>{order.allowResubmit ? 'Lock Editing' : 'Allow Edit'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCancelReason('');
                            setShowCancelConfirm(true);
                          }}
                          className="py-2 px-3 border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold rounded-lg flex items-center gap-1.5 transition"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Cancel Order</span>
                        </button>
                      </>
                    )}

                    {canMarkAsSold && (
                      <button
                        type="button"
                        onClick={() => {
                          setMarkSoldError('');
                          setShowMarkSoldModal(true);
                        }}
                        className="py-2 px-3 border border-emerald-300 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg shadow-sm inline-flex items-center gap-1.5 transition"
                      >
                        <BadgeCheck className="w-3.5 h-3.5" />
                        <span>Mark as Sold</span>
                      </button>
                    )}

                    {canReclaimOrder && (
                      <button
                        type="button"
                        onClick={() => {
                          setReclaimNote('');
                          setReclaimTargetMemberId('');
                          setReclaimError('');
                          setShowReclaimModal(true);
                        }}
                        className="py-2 px-3 border border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-indigo-700" />
                        <span>Reclaim Order</span>
                      </button>
                    )}

                    {isAdminOrStaff && order.status === 'Accepted' && !isAcceptedByMe && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdminReleaseNote('');
                          setAdminReleaseError('');
                          setShowAdminReleaseModal(true);
                        }}
                        className="py-2 px-3 border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        <XCircle className="w-3.5 h-3.5 text-amber-700" />
                        <span>Cancel from Member</span>
                      </button>
                    )}

                    {isAdminOrStaff && (order.status === 'Pending' || order.status === 'Accepted') && (
                      <button
                        type="button"
                        onClick={() => {
                          setCancelReason('');
                          setShowCancelConfirm(true);
                        }}
                        className="py-2 px-3 border border-red-200 bg-white text-red-600 hover:bg-red-50 text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        <span>Cancel Order</span>
                      </button>
                    )}

                    {hasEditHistory && (
                      <button
                        type="button"
                        onClick={handleOpenEditHistory}
                        className="py-2 px-3 border border-slate-300 bg-white hover:bg-slate-800 text-slate-700 hover:text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        <History className="w-3.5 h-3.5" />
                        <span>Edit History</span>
                      </button>
                    )}

                    {canDeleteOrder && (
                      <button
                        type="button"
                        onClick={() => setShowDeleteConfirm(true)}
                        className="py-2 px-3 border border-red-200 bg-red-50 hover:bg-red-600 text-red-600 hover:text-white text-xs font-bold rounded-lg inline-flex items-center gap-1.5 transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Order</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Review & Timestamps Card */}
                <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2.5 text-xs">
                  <div className="font-bold text-xs uppercase tracking-wider text-slate-600 pb-2 border-b border-slate-100 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#711612]" />
                    <span>Submission &amp; Review Timestamps</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Submitted At</span>
                    <span className="font-mono font-semibold text-slate-800" data-testid="details-submitted-at">
                      {(order.responseSubmittedAt || order.submittedAt)
                        ? formatDateTime(order.responseSubmittedAt || order.submittedAt!)
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Last Updated At</span>
                    <span className="font-mono font-semibold text-slate-800" data-testid="details-updated-at">
                      {(order.responseUpdatedAt || order.submissionUpdatedAt)
                        ? formatDateTime(order.responseUpdatedAt || order.submissionUpdatedAt!)
                        : '—'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500">Reviewed At</span>
                    <span className="font-mono font-semibold text-slate-800" data-testid="details-reviewed-at">
                      {order.responseReviewedAt ? formatDateTime(order.responseReviewedAt) : 'Not reviewed yet'}
                    </span>
                  </div>
                  {isAdminOrStaff && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Reviewed By</span>
                      <span className="font-semibold text-slate-900" data-testid="details-reviewed-by">
                        {order.responseReviewedByName || '—'}
                      </span>
                    </div>
                  )}
                </div>

                {/* Reminders & WhatsApp Notification History (Main Admin & Authorized Admin Staff ONLY) */}
                {canSendReminders && (
                  <div
                    className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3 text-xs"
                    data-testid="details-notification-history-card"
                  >
                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100">
                      <div className="font-bold text-xs uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                        <Bell className="w-3.5 h-3.5 text-amber-600" />
                        <span>Reminders &amp; Notifications</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 font-bold text-[10px]">
                        Reminders Sent: {reminderInfo?.totalRemindersSent ?? 0}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                      <div>
                        <span className="text-slate-500">Last Reminder:</span>{' '}
                        <span className="font-semibold text-slate-800 font-mono">
                          {reminderInfo?.lastReminderAt ? formatDateTime(reminderInfo.lastReminderAt) : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-500">Sent By:</span>{' '}
                        <span className="font-semibold text-slate-800">
                          {reminderInfo?.lastReminderByName || '—'}
                        </span>
                      </div>
                    </div>

                    {!reminderInfo || reminderInfo.history.length === 0 ? (
                      <div className="text-[11px] text-slate-400 italic">
                        No reminders or automatic update notifications recorded for this order yet.
                      </div>
                    ) : (
                      <div className="space-y-2 max-h-64 overflow-y-auto">
                        {reminderInfo.history.map((log) => {
                          const statusCls =
                            log.status === 'delivered' || log.status === 'sent'
                              ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                              : log.status === 'queued' || log.status === 'pending'
                                ? 'bg-amber-100 text-amber-800 border-amber-200'
                                : 'bg-red-100 text-red-700 border-red-200';
                          const typeLabel = String(log.notificationType || 'notification').replace(/_/g, ' ');
                          return (
                            <div key={log.eventKey} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-bold text-slate-800 capitalize">{typeLabel}</span>
                                <div className="flex items-center gap-1.5">
                                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${statusCls}`}>
                                    {log.status}
                                  </span>
                                  {log.status === 'failed' && (
                                    <button
                                      type="button"
                                      disabled={retryingEventKey === log.eventKey}
                                      onClick={() => handleRetryNotification(log.eventKey)}
                                      className="px-2 py-0.5 rounded-md bg-white hover:bg-slate-800 text-slate-700 hover:text-white border border-slate-300 text-[10px] font-bold inline-flex items-center gap-1 disabled:opacity-50 transition"
                                    >
                                      <RotateCw className={`w-2.5 h-2.5 ${retryingEventKey === log.eventKey ? 'animate-spin' : ''}`} />
                                      <span>Retry</span>
                                    </button>
                                  )}
                                </div>
                              </div>
                              <div className="text-[10.5px] text-slate-500 space-y-0.5">
                                <div>
                                  To <span className="font-semibold text-slate-700">{log.memberName}</span>
                                  {log.memberId ? ` (${log.memberId})` : ''}
                                  {log.recipientPhone ? ` · +${log.recipientPhone.replace(/^\+/, '')}` : ''}
                                </div>
                                <div>
                                  Sender: <span className="font-semibold text-slate-700">{log.adminName || '—'}</span>
                                  {log.senderRole ? ` (${log.senderRole})` : ''}
                                  {' · '}
                                  <span className="font-mono">{log.createdAt ? formatDateTime(log.createdAt) : ''}</span>
                                </div>
                                <div className="font-mono text-[9.5px] text-slate-400">ID: {log.eventKey}</div>
                              </div>
                              {(log.failureReason || log.errorMessage) && log.status === 'failed' && (
                                <div className="text-[10.5px] text-red-700 font-semibold">
                                  Failure: {log.failureReason || log.errorMessage}
                                </div>
                              )}
                              {log.messageContent && (
                                <pre dir="auto" className="text-[10px] text-slate-600 bg-white border border-slate-100 rounded p-2 whitespace-pre-wrap font-sans max-h-24 overflow-y-auto">
                                  {log.messageContent}
                                </pre>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Activity Log (Admin / Staff only) */}
                {isAdminOrStaff && Array.isArray(order.activityLog) && order.activityLog.length > 0 && (
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-2.5 text-xs">
                    <div className="font-bold text-xs uppercase tracking-wider text-slate-600 pb-2 border-b border-slate-100 flex items-center gap-1.5">
                      <History className="w-3.5 h-3.5 text-[#711612]" />
                      <span>Activity History ({order.activityLog.length})</span>
                    </div>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {[...order.activityLog].reverse().map((act, idx) => (
                        <div key={idx} className="p-2.5 rounded-lg bg-slate-50 border border-slate-100">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-800">{act.action.replace(/_/g, ' ')}</span>
                            <span className="text-[10px] font-mono text-slate-400">
                              {act.timestamp ? formatDateTime(act.timestamp) : ''}
                            </span>
                          </div>
                          {act.note && <div className="text-[11px] text-slate-600 mt-0.5">{act.note}</div>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>

      {/* Edit Request Modal */}
      {showEditRequestModal && order && isAdminOrStaff && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-xl overflow-hidden my-8 border border-slate-200">
            <div className="bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
              <h3 className="text-base font-bold">Edit Order Request ({order.orderCode})</h3>
              <button type="button" onClick={() => setShowEditRequestModal(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveRequestEdit} className="p-5 space-y-3 text-xs max-h-[80vh] overflow-y-auto">
              {reqFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{reqFormError}</div>
              )}
              <div>
                <label className="block font-bold text-slate-700 mb-1">Primary Photo</label>
                <div className="flex items-center gap-3">
                  {reqPhoto && <img src={reqPhoto} alt="Preview" className="w-16 h-16 rounded-lg object-contain bg-slate-100 border" />}
                  <button
                    type="button"
                    onClick={() => photoInputRef.current?.click()}
                    className="px-3 py-2 rounded-lg border border-slate-300 font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Replace Photo</span>
                  </button>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleImageFileUpload(e.target.files, setReqPhoto)}
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Additional Photos</label>
                <div className="flex items-center gap-2 flex-wrap">
                  {reqAdditionalPhotos.map((src, i) => (
                    <div key={i} className="relative w-12 h-12 rounded-lg border bg-slate-50 overflow-hidden">
                      <img src={src} alt="" className="w-full h-full object-contain" />
                      <button
                        type="button"
                        onClick={() => setReqAdditionalPhotos(prev => prev.filter((_, idx) => idx !== i))}
                        className="absolute top-0 right-0 bg-red-600 text-white p-0.5 rounded-bl"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => extraPhotoInputRef.current?.click()}
                    className="px-2.5 py-1.5 rounded-lg border border-dashed border-slate-300 text-slate-600 font-semibold hover:bg-slate-50"
                  >
                    + Add Image
                  </button>
                  <input
                    ref={extraPhotoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) =>
                      handleImageFileUpload(e.target.files, (url) => setReqAdditionalPhotos(prev => [...prev, url]))
                    }
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">Product Name</label>
                  <input
                    value={reqProductName}
                    onChange={(e) => setReqProductName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Quantity</label>
                  <input
                    type="number"
                    min="1"
                    value={reqQuantity}
                    onChange={(e) => setReqQuantity(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Specifications</label>
                <textarea
                  rows={2}
                  value={reqSpecifications}
                  onChange={(e) => setReqSpecifications(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Website Link</label>
                <input
                  value={reqLink}
                  onChange={(e) => setReqLink(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Note / Instructions</label>
                <textarea
                  rows={3}
                  value={reqNote}
                  onChange={(e) => setReqNote(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Customer Name</label>
                  <input
                    value={reqContactName}
                    onChange={(e) => setReqContactName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">WhatsApp Phone</label>
                  <input
                    value={reqContactPhone}
                    onChange={(e) => setReqContactPhone(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Social Media Link</label>
                <input
                  value={reqSocialMediaLink}
                  onChange={(e) => setReqSocialMediaLink(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              {isOrderFinalized && (
                <label className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={controlledReqCorrection}
                    onChange={(e) => setControlledReqCorrection(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>I confirm this controlled Super Admin correction on a finalized/sold order.</span>
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowEditRequestModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={savingReq} className="px-5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold disabled:opacity-60">
                  {savingReq ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Complete / Edit Submission Modal */}
      {showSubmissionModal && order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden my-8 border border-slate-200">
            <div className="bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
              <h3 className="text-base font-bold">
                {isEditingSubmission ? `Edit Submission (${order.orderCode})` : `Complete Order Form (${order.orderCode})`}
              </h3>
              <button type="button" onClick={() => setShowSubmissionModal(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSubmitForm} className="p-5 space-y-3 text-xs max-h-[80vh] overflow-y-auto">
              {subFormError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{subFormError}</div>
              )}
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Price *</label>
                  <input
                    required
                    type="number"
                    step="any"
                    value={completionForm.price ?? ''}
                    onChange={(e) => setCompletionForm(f => ({ ...f, price: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Weight *</label>
                  <input
                    required
                    type="number"
                    step="any"
                    value={completionForm.weight ?? ''}
                    onChange={(e) => setCompletionForm(f => ({ ...f, weight: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">CBM *</label>
                  <input
                    required
                    type="number"
                    step="any"
                    value={completionForm.cbm ?? ''}
                    onChange={(e) => setCompletionForm(f => ({ ...f, cbm: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Supplier Name</label>
                  <input
                    value={completionForm.supplierName || ''}
                    onChange={(e) => setCompletionForm(f => ({ ...f, supplierName: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">Supplier Link</label>
                  <input
                    value={completionForm.supplierLink || ''}
                    onChange={(e) => setCompletionForm(f => ({ ...f, supplierLink: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Shipping Info</label>
                <input
                  value={completionForm.shippingInfo || ''}
                  onChange={(e) => setCompletionForm(f => ({ ...f, shippingInfo: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Specifications</label>
                <textarea
                  rows={2}
                  value={completionForm.specifications || ''}
                  onChange={(e) => setCompletionForm(f => ({ ...f, specifications: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={3}
                  value={completionForm.note || ''}
                  onChange={(e) => setCompletionForm(f => ({ ...f, note: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">Proof Image</label>
                <div className="flex items-center gap-3">
                  {completionForm.proofImage && (
                    <img src={completionForm.proofImage} alt="Proof" className="w-14 h-14 object-contain border rounded" />
                  )}
                  <button
                    type="button"
                    onClick={() => submissionProofInputRef.current?.click()}
                    className="px-3 py-2 rounded-lg border border-slate-300 font-semibold hover:bg-slate-50 inline-flex items-center gap-1.5"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Proof</span>
                  </button>
                  <input
                    ref={submissionProofInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) =>
                      handleImageFileUpload(e.target.files, (url) => setCompletionForm(f => ({ ...f, proofImage: url })))
                    }
                  />
                </div>
              </div>
              {isEditingSubmission && isOrderFinalized && (
                <label className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={controlledSubCorrection}
                    onChange={(e) => setControlledSubCorrection(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>I confirm this controlled Super Admin correction on a finalized/sold submission.</span>
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setShowSubmissionModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">
                  Cancel
                </button>
                <button type="submit" disabled={submittingForm} className="px-5 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white font-bold disabled:opacity-60">
                  {submittingForm ? 'Saving...' : isEditingSubmission ? 'Save Changes' : 'Submit Order Form'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit History Modal */}
      {showHistoryModal && order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg overflow-hidden border border-slate-200">
            <div className="bg-slate-800 text-white px-5 py-4 flex items-center justify-between">
              <h3 className="text-sm font-bold">Edit History — {order.orderCode}</h3>
              <button type="button" onClick={() => setShowHistoryModal(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 max-h-[70vh] overflow-y-auto space-y-3 text-xs">
              {loadingHistory ? (
                <div className="text-center py-6 text-slate-500">Loading history...</div>
              ) : historyError ? (
                <div className="p-3 rounded-lg bg-red-50 text-red-700 font-semibold">{historyError}</div>
              ) : historyEntries.length === 0 ? (
                <div className="text-center py-6 text-slate-500">No edit history recorded yet.</div>
              ) : (
                historyEntries.map((entry, idx) => (
                  <div key={idx} className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                    <div className="flex items-center justify-between font-bold text-slate-800">
                      <span>{entry.target === 'submission' ? 'Submission Edit' : 'Request Edit'}</span>
                      <span className="text-[10px] font-mono text-slate-400">{formatDateTime(entry.editedAt)}</span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      Edited by <span className="font-semibold">{entry.editedByName}</span> ({entry.editedByRole})
                    </div>
                    {Array.isArray(entry.modifiedFields) && entry.modifiedFields.length > 0 && (
                      <div className="text-[11px] text-slate-500">Fields: {entry.modifiedFields.join(', ')}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Confirmations */}
      <ConfirmModal
        isOpen={showCompleteConfirm}
        title="Approve & Mark Order Done"
        message={`Mark ${order?.orderCode} as Done and credit ${(order?.rewardAmount ?? rewardPerOrder).toLocaleString()} IQD to ${order?.acceptedByName || order?.assignedMemberName || 'the member'}?`}
        confirmText="Mark Done"
        type="info"
        onConfirm={confirmCompleteOrder}
        onCancel={() => setShowCompleteConfirm(false)}
        isLoading={actionLoading}
      />

      <ConfirmModal
        isOpen={showReleaseConfirm}
        title="Cancel Acceptance"
        message={`Release ${order?.orderCode} back to the open pool so other members can accept it?`}
        confirmText="Release Order"
        type="warning"
        onConfirm={confirmReleaseOrder}
        onCancel={() => setShowReleaseConfirm(false)}
        isLoading={actionLoading}
      />

      <ConfirmModal
        isOpen={showDeleteConfirm}
        title="Delete Member Order"
        message={`Permanently delete ${order?.orderCode}? This action cannot be undone.`}
        confirmText="Delete Order"
        type="danger"
        onConfirm={confirmDeleteOrder}
        onCancel={() => setShowDeleteConfirm(false)}
        isLoading={actionLoading}
      />

      {showCancelConfirm && order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 text-xs">
            <h3 className="text-base font-bold text-slate-900">Cancel Order {order.orderCode}</h3>
            <p className="text-slate-600">Marking this order Cancelled awards 0 IQD.</p>
            <textarea
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Optional cancellation reason..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCancelConfirm(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">
                Keep Order
              </button>
              <button type="button" disabled={actionLoading} onClick={confirmCancelOrder} className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-bold disabled:opacity-60">
                {actionLoading ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAdminReleaseModal && order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <form onSubmit={confirmAdminRelease} className="bg-white rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl border border-slate-200 text-xs">
            <h3 className="text-base font-bold text-slate-900">Cancel from Member — {order.orderCode}</h3>
            {adminReleaseError && <div className="p-2.5 rounded-lg bg-red-50 text-red-700 font-semibold">{adminReleaseError}</div>}
            <textarea
              rows={3}
              required
              value={adminReleaseNote}
              onChange={(e) => setAdminReleaseNote(e.target.value)}
              placeholder="Explain why you are cancelling this order from the member..."
              className="w-full px-3 py-2 border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAdminReleaseModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">
                Close
              </button>
              <button type="submit" disabled={actionLoading} className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold disabled:opacity-60">
                {actionLoading ? 'Saving...' : 'Confirm Release'}
              </button>
            </div>
          </form>
        </div>
      )}

      {showReclaimModal && order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <form onSubmit={confirmReclaim} className="bg-[#1C1C20] border border-white/15 rounded-2xl max-w-md w-full p-5 space-y-4 text-white shadow-2xl text-xs">
            <h3 className="text-base font-bold">Reclaim Order — {order.orderCode}</h3>
            {reclaimError && <div className="p-2.5 rounded-lg bg-red-500/20 border border-red-400/40 text-red-200 font-semibold">{reclaimError}</div>}
            <div>
              <label className="block font-bold text-slate-300 mb-1">Reassign To</label>
              <select
                value={reclaimTargetMemberId}
                onChange={(e) => setReclaimTargetMemberId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#2A2A2F] border border-white/15 text-white"
              >
                <option value="">Return to Open Pool (Pending)</option>
                {isStaff && user?.id && <option value={user.id}>Reclaim to Myself ({user.name})</option>}
                {members.filter(m => m.isActive && m.id !== user?.id).map(m => (
                  <option key={m.id} value={m.id}>{m.name} ({m.role})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-300 mb-1">Reason / Note *</label>
              <textarea
                rows={3}
                required
                value={reclaimNote}
                onChange={(e) => setReclaimNote(e.target.value)}
                placeholder="Write why this order is being reclaimed..."
                className="w-full px-3 py-2 rounded-lg bg-white/10 border border-white/15 text-white"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowReclaimModal(false)} className="px-4 py-2 rounded-lg bg-white/10 font-semibold">Cancel</button>
              <button type="submit" disabled={actionLoading || !reclaimNote.trim()} className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 font-bold disabled:opacity-50">
                {actionLoading ? 'Reclaiming...' : 'Confirm Reclaim'}
              </button>
            </div>
          </form>
        </div>
      )}

      {isAdmin && showMarkSoldModal && order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full overflow-hidden shadow-2xl text-xs">
            <div className="bg-[#711612] text-white px-5 py-4 flex items-center justify-between border-b border-[#D4AF37]/40">
              <div className="flex items-center gap-2">
                <BadgeCheck className="w-5 h-5 text-[#D4AF37]" />
                <h3 className="text-base font-bold">Confirm Order Sale</h3>
              </div>
              <button type="button" disabled={markingSold} onClick={() => setShowMarkSoldModal(false)} className="p-1 rounded hover:bg-white/10">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <p className="text-sm font-semibold text-slate-800">Mark order {order.orderCode} as successfully sold?</p>
              {markSoldError && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold">{markSoldError}</div>}
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex justify-between"><span className="text-slate-500">Order</span><span className="font-mono font-bold text-[#711612]">{order.orderCode}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Member</span><span className="font-bold">{order.acceptedByName || order.assignedMemberName || '—'}</span></div>
                <div className="flex justify-between pt-2 border-t"><span className="font-bold">Reward</span><span className="font-extrabold text-emerald-700">+{rewardPerOrder.toLocaleString()} IQD</span></div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" disabled={markingSold} onClick={() => setShowMarkSoldModal(false)} className="px-4 py-2 rounded-lg border border-slate-300 font-bold text-slate-600">Cancel</button>
                <button type="button" disabled={markingSold} onClick={confirmMarkAsSold} className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold disabled:opacity-50">
                  {markingSold ? 'Confirming...' : 'Confirm Sale'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Replace Voice Instruction Modal (Admin & Staff only) */}
      {replaceVoiceTarget && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm"
          onClick={() => { if (!voiceActionLoading) setReplaceVoiceTarget(null); }}
        >
          <div
            className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-5 space-y-4 border border-slate-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900">Replace Voice Instruction</h3>
              <button
                type="button"
                disabled={voiceActionLoading}
                onClick={() => setReplaceVoiceTarget(null)}
                className="p-1 rounded hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <VoiceRecorderSection
              pendingNotes={replaceVoicePending}
              onChangePending={setReplaceVoicePending}
              singleMode
              label="New Recording or Audio File"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={voiceActionLoading}
                onClick={() => setReplaceVoiceTarget(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-bold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={voiceActionLoading || replaceVoicePending.length === 0}
                onClick={handleConfirmReplaceVoice}
                className="px-4 py-2 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-xs font-bold disabled:opacity-50"
              >
                {voiceActionLoading ? 'Replacing...' : 'Replace Voice Note'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Voice Instruction */}
      <ConfirmModal
        isOpen={Boolean(deleteVoiceTarget)}
        title="Remove Voice Instruction"
        message="Permanently delete this voice instruction recording from the order?"
        confirmText="Remove"
        type="danger"
        isLoading={voiceActionLoading}
        onConfirm={handleConfirmDeleteVoice}
        onCancel={() => setDeleteVoiceTarget(null)}
      />

      {/* Manual Task Reminder Confirmation Modal (Main Admin & Authorized Admin Staff ONLY) */}
      {canSendReminders && (
        <MemberOrderReminderModal
          order={showReminderModal ? order : null}
          onClose={() => setShowReminderModal(false)}
          onSent={() => {
            loadOrder(true);
          }}
        />
      )}

      {/* Image Enlarge Modal */}
      {previewImage && (
        <div
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-4"
          onClick={() => setPreviewImage(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImage(null)}
            aria-label="Close preview"
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 hover:bg-white/20 text-white"
          >
            <X className="w-6 h-6" />
          </button>
          <img
            src={previewImage}
            alt="Preview"
            className="max-w-full max-h-[90vh] object-contain rounded-lg"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </AdminLayout>
  );
};
