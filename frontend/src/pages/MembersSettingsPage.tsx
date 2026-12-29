import React, { useState, useEffect, useCallback } from 'react';
import {
  Mail, ShieldCheck, KeyRound, Coins, CheckCircle2,
  AlertCircle, RefreshCw, Send, Lock, MessageCircle
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import { DashboardRole, MemberSettingsResponse } from '../types';

export const MembersSettingsView: React.FC = () => {
  const { user } = useAuth();
  const role = (user?.role || '').toLowerCase() as DashboardRole;
  const isAdmin = role === 'admin';
  const isAdminOrStaff = role === 'admin' || role === 'staff';

  const [settings, setSettings] = useState<MemberSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState('');

  // Sender email & verification code workflow
  const [emailInput, setEmailInput] = useState('');
  const [pendingEmail, setPendingEmail] = useState('');
  const [verificationCodeInput, setVerificationCodeInput] = useState('');
  const [requestingCode, setRequestingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [emailError, setEmailError] = useState('');
  const [emailInfo, setEmailInfo] = useState('');
  const [emailSuccess, setEmailSuccess] = useState('');

  // Dynamic member reward amount workflow (Admin & Staff editable)
  const [rewardInput, setRewardInput] = useState('5000');
  const [savingReward, setSavingReward] = useState(false);
  const [rewardError, setRewardError] = useState('');
  const [rewardSuccess, setRewardSuccess] = useState('');

  // Gmail SMTP App Password workflow (to deliver real emails)
  const [smtpPassInput, setSmtpPassInput] = useState('');
  const [savingSmtp, setSavingSmtp] = useState(false);
  const [smtpError, setSmtpError] = useState('');
  const [smtpSuccess, setSmtpSuccess] = useState('');

  // Member Activity WhatsApp Notification toggles (Main Admin only)
  const [savingActivityNotif, setSavingActivityNotif] = useState(false);
  const [activityNotifError, setActivityNotifError] = useState('');
  const [activityNotifSuccess, setActivityNotifSuccess] = useState('');
  const [activityLogs, setActivityLogs] = useState<any[]>([]);
  const [cooldownInput, setCooldownInput] = useState('30');
  const [savingCooldown, setSavingCooldown] = useState(false);

  const loadSettings = useCallback(async () => {
    if (!isAdminOrStaff) {
      setLoading(false);
      return;
    }
    try {
      setPageError('');
      const data = await membersApi.getSettings();
      setSettings(data);
      setEmailInput(prev => prev || data.pendingVerificationEmail || data.senderEmail || '');
      if (data.pendingVerificationEmail) {
        setPendingEmail(data.pendingVerificationEmail);
      }
      setRewardInput(String(data.rewardPerOrder ?? 5000));
      setCooldownInput(String(data.reminderCooldownMinutes ?? 30));
      if (isAdmin) {
        membersApi.getActivityNotificationLogs(10)
          .then((r) => setActivityLogs(Array.isArray(r.logs) ? r.logs : []))
          .catch(() => {});
      }
    } catch (err: any) {
      setPageError(err.message || 'Failed to load settings.');
    } finally {
      setLoading(false);
    }
  }, [isAdminOrStaff]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  useMemberRealtime((ev) => {
    if (ev.type === 'MEMBER_SETTINGS_UPDATED') {
      loadSettings();
    }
  });

  if (!isAdminOrStaff) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
        <Lock className="w-8 h-8 text-slate-400 mx-auto" />
        <h3 className="text-base font-bold text-slate-800">Access Restricted</h3>
        <p className="text-xs text-slate-500">Only Admin and Staff can access Members Settings.</p>
      </div>
    );
  }

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError('');
    setEmailInfo('');
    setEmailSuccess('');

    const clean = emailInput.trim().toLowerCase();
    if (!clean || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setEmailError('Please enter a valid email address.');
      return;
    }

    setRequestingCode(true);
    try {
      const res = await membersApi.requestEmailVerificationCode(clean);
      setPendingEmail(res.email);
      setVerificationCodeInput('');
      setEmailInfo(res.message);
    } catch (err: any) {
      setEmailError(err.message || 'Failed to send verification code.');
    } finally {
      setRequestingCode(false);
    }
  };

  const handleVerifyCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setEmailError('');
    setEmailSuccess('');

    const targetEmail = (pendingEmail || emailInput).trim().toLowerCase();
    const code = verificationCodeInput.trim();
    if (!targetEmail || !code) {
      setEmailError('Please enter the verification code sent to your email.');
      return;
    }

    setVerifyingCode(true);
    try {
      const res = await membersApi.verifyEmailCode(targetEmail, code);
      setPendingEmail('');
      setVerificationCodeInput('');
      setEmailInfo('');
      setEmailSuccess(res.message);
      await loadSettings();
    } catch (err: any) {
      setEmailError(err.message || 'Invalid verification code.');
    } finally {
      setVerifyingCode(false);
    }
  };

  const handleToggleActivityNotif = async (
    key: 'notifyOnTaskAccepted' | 'notifyOnTaskResponseSubmitted' | 'notifyOnTaskResponseUpdated',
    nextVal: boolean
  ) => {
    if (!isAdmin || savingActivityNotif) return;
    setActivityNotifError('');
    setActivityNotifSuccess('');
    setSavingActivityNotif(true);
    try {
      const updated = await membersApi.updateActivityNotificationSettings({ [key]: nextVal });
      setSettings((prev) =>
        prev
          ? {
              ...prev,
              notifyOnTaskAccepted: updated.notifyOnTaskAccepted,
              notifyOnTaskResponseSubmitted: updated.notifyOnTaskResponseSubmitted,
              notifyOnTaskResponseUpdated: updated.notifyOnTaskResponseUpdated,
            }
          : prev
      );
      setActivityNotifSuccess('Notification settings updated.');
      setTimeout(() => setActivityNotifSuccess(''), 3000);
    } catch (err: any) {
      setActivityNotifError(err?.message || 'Failed to update notification settings.');
    } finally {
      setSavingActivityNotif(false);
    }
  };

  const handleSaveCooldown = async () => {
    if (!isAdmin || savingCooldown) return;
    setActivityNotifError('');
    setActivityNotifSuccess('');
    const num = Number(cooldownInput);
    if (!Number.isFinite(num) || num < 1 || num > 1440) {
      setActivityNotifError('Reminder cooldown must be between 1 and 1440 minutes.');
      return;
    }
    setSavingCooldown(true);
    try {
      const res = await membersApi.updateReminderCooldown(Math.round(num));
      setCooldownInput(String(res.reminderCooldownMinutes));
      setSettings((prev) => (prev ? { ...prev, reminderCooldownMinutes: res.reminderCooldownMinutes } : prev));
      setActivityNotifSuccess(res.message);
      setTimeout(() => setActivityNotifSuccess(''), 3000);
    } catch (err: any) {
      setActivityNotifError(err?.message || 'Failed to update reminder cooldown.');
    } finally {
      setSavingCooldown(false);
    }
  };

  const handleSaveReward = async (e: React.FormEvent) => {
    e.preventDefault();
    setRewardError('');
    setRewardSuccess('');

    const num = Number(rewardInput);
    if (!Number.isFinite(num) || num < 0) {
      setRewardError('Please enter a valid non-negative IQD amount.');
      return;
    }

    setSavingReward(true);
    try {
      const res = await membersApi.updateRewardPerOrder(num);
      setRewardSuccess(res.message);
      await loadSettings();
    } catch (err: any) {
      setRewardError(err.message || 'Failed to update reward amount.');
    } finally {
      setSavingReward(false);
    }
  };

  const handleSaveSmtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setSmtpError('');
    setSmtpSuccess('');
    if (!smtpPassInput.trim()) {
      setSmtpError('Please paste your 16-character Gmail App Password.');
      return;
    }
    setSavingSmtp(true);
    try {
      const res = await membersApi.saveSmtpSettings({
        smtpUser: (emailInput || settings?.senderEmail || 'Wazhamyassin98@gmail.com').trim(),
        smtpPass: smtpPassInput.trim(),
      });
      setSmtpPassInput('');
      setSmtpSuccess(res.message);
      await loadSettings();
    } catch (err: any) {
      setSmtpError(err.message || 'Failed to connect Gmail SMTP.');
    } finally {
      setSavingSmtp(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-3">
        <RefreshCw className="w-7 h-7 text-[#711612] animate-spin" />
        <p className="text-sm font-medium text-slate-500">Loading settings...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {pageError && (
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{pageError}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Verified Notification Sender Email */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 bg-gradient-to-r from-[#711612] to-[#57100D] text-white flex items-center justify-between border-b border-[#D4AF37]/40">
            <div className="flex items-center gap-2.5">
              <Mail className="w-5 h-5 text-[#D4AF37]" />
              <div>
                <h2 className="text-base font-display font-bold">Order Notification Email</h2>
                <p className="text-[11px] text-white/80">
                  Sends an email to all active members when a new order is added
                </p>
              </div>
            </div>
          </div>

          <div className="p-6 space-y-5 text-xs">
            {/* Active Sender Status */}
            <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
                  Active Sender Email
                </div>
                <div className="text-sm font-bold text-slate-900 truncate mt-0.5">
                  {settings?.senderEmail || 'Wazhamyassin98@gmail.com'}
                </div>
              </div>
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[10px] font-bold uppercase flex-shrink-0">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{settings?.senderEmailVerified ? 'Verified' : 'Active'}</span>
              </span>
            </div>

            {emailError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-start gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>{emailError}</span>
              </div>
            )}

            {emailInfo && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-medium flex items-start gap-2">
                <KeyRound className="w-4 h-4 text-amber-700 flex-shrink-0 mt-0.5" />
                <span>{emailInfo}</span>
              </div>
            )}

            {emailSuccess && (
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                <span>{emailSuccess}</span>
              </div>
            )}

            {/* Step 1: Enter Email & Send Code */}
            <form onSubmit={handleRequestCode} className="space-y-3">
              <label className="block font-bold text-slate-700">
                Sender Email Address
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="Enter your email address (e.g. Wazhamyassin98@gmail.com)"
                  className="flex-1 px-3.5 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612] focus:ring-1 focus:ring-[#711612]"
                />
                <button
                  type="submit"
                  disabled={requestingCode}
                  className="px-4 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white font-bold rounded-lg shadow flex items-center justify-center gap-2 border border-[#D4AF37]/30 disabled:opacity-50 whitespace-nowrap"
                >
                  <Send className="w-3.5 h-3.5 text-[#D4AF37]" />
                  <span>{requestingCode ? 'Sending...' : pendingEmail ? 'Resend Code' : 'Send Code'}</span>
                </button>
              </div>
            </form>

            {/* Step 2: Enter Verification Code sent to Email */}
            {pendingEmail && (
              <form
                onSubmit={handleVerifyCode}
                className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-[#711612]" />
                    <span>Verify {pendingEmail}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingEmail('');
                      setVerificationCodeInput('');
                      setEmailInfo('');
                      setEmailError('');
                    }}
                    className="text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                  >
                    Cancel
                  </button>
                </div>
                <p className="text-[11px] text-slate-600">
                  Enter the 6-digit verification code sent to <strong>{pendingEmail}</strong> to confirm this email belongs to you.
                </p>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={verificationCodeInput}
                    onChange={(e) => setVerificationCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit code"
                    className="flex-1 px-3.5 py-2.5 border border-slate-300 rounded-lg font-mono text-sm tracking-[0.35em] text-center font-bold bg-white focus:border-[#711612]"
                  />
                  <button
                    type="submit"
                    disabled={verifyingCode || verificationCodeInput.length < 6}
                    className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg shadow transition disabled:opacity-50 whitespace-nowrap"
                  >
                    {verifyingCode ? 'Verifying...' : 'Verify & Use Email'}
                  </button>
                </div>
              </form>
            )}

            {/* Gmail SMTP Delivery Connection (required so real emails leave the server) */}
            <form onSubmit={handleSaveSmtp} className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-slate-800">Gmail Delivery Connection (SMTP)</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                    settings?.smtpConfigured
                      ? 'bg-emerald-100 text-emerald-800'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {settings?.smtpConfigured ? 'SMTP Connected' : 'Not Connected'}
                </span>
              </div>

              {smtpError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{smtpError}</span>
                </div>
              )}

              {smtpSuccess && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span>{smtpSuccess}</span>
                </div>
              )}

              <p className="text-[11px] text-slate-500 leading-relaxed">
                To deliver real emails from Gmail (<strong>{settings?.senderEmail || 'Wazhamyassin98@gmail.com'}</strong>) into members&apos; inboxes, paste your 16-character <strong>Google App Password</strong> from Google Account &rarr; Security &rarr; 2-Step Verification &rarr; App passwords (regular Gmail passwords are rejected by Google).
              </p>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="password"
                  value={smtpPassInput}
                  onChange={(e) => setSmtpPassInput(e.target.value)}
                  placeholder="16-character Google App Password"
                  className="flex-1 px-3.5 py-2.5 border border-slate-300 rounded-lg focus:border-[#711612] focus:ring-1 focus:ring-[#711612]"
                />
                <button
                  type="submit"
                  disabled={savingSmtp}
                  className="px-4 py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg shadow disabled:opacity-50 whitespace-nowrap"
                >
                  {savingSmtp ? 'Verifying...' : 'Connect Gmail SMTP'}
                </button>
              </div>
            </form>
          </div>
        </div>

        {/* Card 2: Dynamic Member Reward Per Completed Order */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col justify-between">
          <div>
            <div className="px-6 py-4 bg-gradient-to-r from-[#711612] to-[#57100D] text-white flex items-center justify-between border-b border-[#D4AF37]/40">
              <div className="flex items-center gap-2.5">
                <Coins className="w-5 h-5 text-[#D4AF37]" />
                <div>
                  <h2 className="text-base font-display font-bold">Member Reward Rate</h2>
                  <p className="text-[11px] text-white/80">
                    Amount earned per completed &amp; approved order
                  </p>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-5 text-xs">
              <div className="p-4 rounded-xl bg-[#EBEAE8]/60 border border-slate-200 flex items-center justify-between gap-4">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Current Reward Per Order
                  </div>
                  <div className="text-2xl font-extrabold text-[#711612] mt-1">
                    {(settings?.rewardPerOrder ?? 5000).toLocaleString()} <span className="text-sm font-bold">IQD</span>
                  </div>
                </div>
                <Coins className="w-8 h-8 text-[#D4AF37]" />
              </div>

              {rewardError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{rewardError}</span>
                </div>
              )}

              {rewardSuccess && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
                  <span>{rewardSuccess}</span>
                </div>
              )}

              {isAdmin ? (
                <form onSubmit={handleSaveReward} className="space-y-3">
                  <label className="block font-bold text-slate-700">
                    Reward Amount (IQD)
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <div className="relative flex-1">
                      <input
                        type="number"
                        min={0}
                        step={100}
                        required
                        value={rewardInput}
                        onChange={(e) => setRewardInput(e.target.value)}
                        className="w-full pl-3.5 pr-12 py-2.5 border border-slate-300 rounded-lg font-bold text-slate-900 focus:border-[#711612] focus:ring-1 focus:ring-[#711612]"
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-[11px] font-bold text-slate-400">
                        IQD
                      </span>
                    </div>
                    <button
                      type="submit"
                      disabled={savingReward}
                      className="px-5 py-2.5 bg-[#711612] hover:bg-[#57100d] text-white font-bold rounded-lg shadow border border-[#D4AF37]/30 disabled:opacity-50 whitespace-nowrap"
                    >
                      {savingReward ? 'Saving...' : 'Save Amount'}
                    </button>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Applies to all future sale confirmations and completed orders. Previously credited historical rewards stay unchanged.
                  </p>
                </form>
              ) : (
                <p className="text-[11px] text-slate-500 italic">
                  Only Admin can modify the member commission reward rate.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Card 3: Member Activity Notifications (Main Admin WhatsApp Alerts) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden" data-testid="member-activity-notifications-card">
        <div className="px-6 py-4 bg-gradient-to-r from-[#711612] to-[#57100D] text-white flex items-center justify-between border-b border-[#D4AF37]/40">
          <div className="flex items-center gap-2.5">
            <MessageCircle className="w-5 h-5 text-[#D4AF37]" />
            <div>
              <h2 className="text-base font-display font-bold">Member Activity Notifications</h2>
              <p className="text-[11px] text-white/80">
                Automatic WhatsApp notifications sent to the Main Admin for task activities
              </p>
            </div>
          </div>
        </div>

        <div className="p-6 space-y-4 text-xs">
          {activityNotifError && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-700 font-semibold flex items-start gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <span>{activityNotifError}</span>
            </div>
          )}
          {activityNotifSuccess && (
            <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
              <span>{activityNotifSuccess}</span>
            </div>
          )}

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 overflow-hidden">
            {([
              {
                key: 'notifyOnTaskAccepted' as const,
                title: 'Notify when a task is accepted',
                desc: 'Sends employee name, phone, role, Task ID, and acceptance timestamp.',
                enabled: settings?.notifyOnTaskAccepted !== false,
              },
              {
                key: 'notifyOnTaskResponseSubmitted' as const,
                title: 'Notify when a task response is submitted',
                desc: 'Sends all submitted non-empty product, pricing, supplier, link, and note fields.',
                enabled: settings?.notifyOnTaskResponseSubmitted !== false,
              },
              {
                key: 'notifyOnTaskResponseUpdated' as const,
                title: 'Notify when a task response is updated',
                desc: 'Sends only the changed fields and update timestamp when edits are saved.',
                enabled: settings?.notifyOnTaskResponseUpdated !== false,
              },
            ]).map((item) => (
              <label
                key={item.key}
                className="flex items-center justify-between gap-4 px-4 py-3.5 bg-white hover:bg-slate-50/70 transition cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="font-bold text-slate-900">{item.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{item.desc}</div>
                </div>
                <input
                  type="checkbox"
                  checked={item.enabled}
                  disabled={!isAdmin || savingActivityNotif}
                  onChange={(e) => handleToggleActivityNotif(item.key, e.target.checked)}
                  data-testid={`toggle-${item.key}`}
                  className="w-4 h-4 accent-[#711612] rounded border-slate-300 flex-shrink-0 disabled:opacity-50"
                />
              </label>
            ))}
          </div>

          {/* Configurable Manual Task Reminder Cooldown (Main Admin only) */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3.5 rounded-xl border border-amber-200 bg-amber-50/50">
            <div className="min-w-0">
              <div className="font-bold text-slate-900">Manual Task Reminder Cooldown</div>
              <div className="text-[11px] text-slate-600 mt-0.5">
                Minimum wait time between reminders for the same unfinished task (default: 30 minutes).
              </div>
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <input
                type="number"
                min={1}
                max={1440}
                step={1}
                disabled={!isAdmin || savingCooldown}
                value={cooldownInput}
                onChange={(e) => setCooldownInput(e.target.value)}
                data-testid="reminder-cooldown-input"
                aria-label="Reminder cooldown in minutes"
                className="w-20 px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-bold font-mono text-center disabled:opacity-50"
              />
              <span className="text-[11px] font-semibold text-slate-600">min</span>
              <button
                type="button"
                disabled={!isAdmin || savingCooldown}
                onClick={handleSaveCooldown}
                data-testid="save-reminder-cooldown-btn"
                className="px-3.5 py-1.5 rounded-lg bg-[#711612] hover:bg-[#57100d] text-white text-[11px] font-bold disabled:opacity-50 transition"
              >
                {savingCooldown ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>

          {!isAdmin && (
            <p className="text-[11px] text-slate-500 italic">
              Only Main Admin can modify Member Activity Notification settings.
            </p>
          )}

          {isAdmin && activityLogs.length > 0 && (
            <div className="pt-2 space-y-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Recent Delivery Status ({activityLogs.length})
              </div>
              <div className="space-y-1.5 max-h-44 overflow-y-auto">
                {activityLogs.map((log) => (
                  <div
                    key={log.eventKey || log._id}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70 text-[11px]"
                  >
                    <div className="min-w-0">
                      <span className="font-mono font-bold text-slate-800">{log.orderCode}</span>
                      {log.errorMessage && (
                        <span className="ml-2 text-red-600 truncate">{log.errorMessage}</span>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full font-bold uppercase text-[10px] ${
                        log.status === 'sent'
                          ? 'bg-emerald-100 text-emerald-800'
                          : log.status === 'pending'
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-red-100 text-red-700'
                      }`}
                    >
                      {log.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
