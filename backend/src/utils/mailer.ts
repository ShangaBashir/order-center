import nodemailer from 'nodemailer';

// Every user-supplied value put into email HTML goes through this
export const escapeHtml = (value: string) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

interface SendResetEmailResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendPasswordResetEmail(
  toEmail: string,
  userName: string,
  code: string
): Promise<SendResetEmailResult> {
  const cleanEmail = toEmail.trim().toLowerCase();
  const displayName = userName?.trim() || 'Valued Customer';
  const safeName = escapeHtml(displayName);
  const safeCode = escapeHtml(code);
  const isProduction = process.env.NODE_ENV === 'production';

  const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
  const smtpPort = Number(process.env.SMTP_PORT) || 465;
  const smtpUser = process.env.SMTP_USER || process.env.EMAIL_USER || 'Wazhamyassin98@gmail.com';
  const smtpPass = process.env.SMTP_PASS || process.env.EMAIL_PASS || '';
  const smtpFrom = process.env.SMTP_FROM || process.env.EMAIL_FROM || '"Order Center" <Wazhamyassin98@gmail.com>';

  const emailHtml = `
  <!DOCTYPE html>
  <html>
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Password Reset Code - Order Center</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #f7f6f4; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #2C2C2C;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f7f6f4; padding: 40px 10px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" max-width="560px" cellspacing="0" cellpadding="0" style="max-width: 560px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.08); border: 1px solid #e5e5e5;">
            
            <!-- Header Brand Banner -->
            <tr>
              <td style="background: linear-gradient(135deg, #711612 0%, #8B1E1A 50%, #57100D 100%); padding: 36px 30px; text-align: center; border-bottom: 3px solid #D4AF37;">
                <h1 style="margin: 0; color: #ffffff; font-size: 24px; font-weight: 700; letter-spacing: 0.5px;">Order Center</h1>
                <p style="margin: 6px 0 0 0; color: #D4AF37; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; font-weight: 600;">Global Shopping & Shipping</p>
              </td>
            </tr>

            <!-- Body Content -->
            <tr>
              <td style="padding: 36px 32px 28px 32px;">
                <h2 style="margin: 0 0 12px 0; color: #1a1a1a; font-size: 20px; font-weight: 700;">Password Reset Request</h2>
                <p style="margin: 0 0 20px 0; color: #555555; font-size: 14px; line-height: 1.6;">
                  Hello <strong>${safeName}</strong>,
                </p>
                <p style="margin: 0 0 24px 0; color: #555555; font-size: 14px; line-height: 1.6;">
                  We received a request to reset the password for your Order Center account. Please use the verification code below to verify your identity and set a new password:
                </p>

                <!-- Verification Code Box -->
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin: 28px 0;">
                  <tr>
                    <td align="center">
                      <div style="display: inline-block; background: #fff8eb; border: 2px dashed #D4AF37; border-radius: 12px; padding: 18px 36px; text-align: center;">
                        <span style="display: block; font-size: 11px; font-weight: 700; color: #855b00; text-transform: uppercase; letter-spacing: 1.5px; margin-bottom: 6px;">Your Verification Code</span>
                        <span style="font-family: 'Courier New', Courier, monospace; font-size: 34px; font-weight: 800; color: #711612; letter-spacing: 8px;">${safeCode}</span>
                      </div>
                    </td>
                  </tr>
                </table>

                <p style="margin: 0 0 16px 0; color: #777777; font-size: 12px; line-height: 1.6; text-align: center;">
                  ⏳ This code is valid for <strong>10 minutes</strong>. Please enter this code promptly on the website.
                </p>

                <div style="border-top: 1px solid #eeeeee; margin: 24px 0; padding-top: 20px;">
                  <p style="margin: 0; color: #888888; font-size: 12px; line-height: 1.5;">
                    If you did not request a password reset, you can safely ignore this email. Your current password will remain unchanged.
                  </p>
                </div>
              </td>
            </tr>

            <!-- Footer -->
            <tr>
              <td style="background-color: #fbfbfb; padding: 20px 32px; text-align: center; border-top: 1px solid #eeeeee;">
                <p style="margin: 0; color: #999999; font-size: 11px; line-height: 1.5;">
                  Order Center Logistics Platform • Sulaimanyiah, Kurdistan Region, Iraq<br>
                  Official Contact: Wazhamyassin98@gmail.com
                </p>
              </td>
            </tr>

          </table>
        </td>
      </tr>
    </table>
  </body>
  </html>
  `;

  // Send via SMTP if credentials are configured
  if (smtpUser && smtpPass) {
    try {
      const auth = { user: smtpUser, pass: smtpPass };
      // SMTP_HOST / SMTP_PORT pick a custom server; without them Gmail is used
      const transporter = process.env.SMTP_HOST
        ? nodemailer.createTransport({ host: smtpHost, port: smtpPort, secure: smtpPort === 465, auth })
        : nodemailer.createTransport({ service: 'gmail', auth });

      const info = await transporter.sendMail({
        from: smtpFrom,
        replyTo: 'Wazhamyassin98@gmail.com',
        to: cleanEmail,
        subject: `Order Center: ${code} is your password reset code`,
        html: emailHtml,
        text: `Hello ${displayName},\n\nYour Order Center password reset code is: ${code}\n\nThis verification code expires in 10 minutes.\n\nSent by Order Center (Wazhamyassin98@gmail.com).`,
      });

      console.log(`[EMAIL DISPATCH] Password reset email sent from Wazhamyassin98@gmail.com to ${cleanEmail}. Message ID: ${info.messageId}`);
      return { success: true, messageId: info.messageId };
    } catch (err: any) {
      console.error('[EMAIL DISPATCH ERROR]', err?.message || err);
      if (isProduction) {
        return { success: false, error: 'send_failed' };
      }
    }
  }

  // In production the code is never written to the logs: without working email the reset fails
  if (isProduction) {
    console.error(`[EMAIL DISPATCH] Password reset email to ${cleanEmail} not sent: SMTP is not configured.`);
    return { success: false, error: 'smtp_not_configured' };
  }

  // Local development only: print the code so the flow can be tested without SMTP
  console.log('================================================================');
  console.log(`[DEV ONLY - EMAIL NOT SENT] Password reset code`);
  console.log(`To Customer: ${cleanEmail}`);
  console.log(`6-DIGIT CODE: >>> ${code} <<<`);
  console.log(`Validity: 10 MINUTES`);
  console.log('================================================================');

  return {
    success: true
  };
}

// SMTP settings come from the server environment (.env -> docker compose). They are never written
// to disk by the app: an admin can test new Gmail credentials from Members -> Settings, and they
// apply to the running server only; to keep them after a restart put them in the server .env.
export interface SmtpConfig {
  smtpHost: string;
  smtpPort: number;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
  configured: boolean;
}

export function getSmtpConfig(): SmtpConfig {
  const smtpHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const smtpPort = Number(process.env.SMTP_PORT) || 465;
  const smtpUser = (process.env.SMTP_USER || process.env.EMAIL_USER || 'Wazhamyassin98@gmail.com').trim();
  // Gmail App Passwords are 16 chars often copied with spaces; strip whitespace
  const rawPass = (process.env.SMTP_PASS || process.env.EMAIL_PASS || '').replace(/\s+/g, '');
  const smtpPass = rawPass.toLowerCase() === 'abcdefghijklmnop' ? '' : rawPass;
  const rawFrom = (process.env.SMTP_FROM || process.env.EMAIL_FROM || `"Order Center" <${smtpUser}>`).trim();
  const smtpFrom = rawFrom.replace(/\\"/g, '"');
  return { smtpHost, smtpPort, smtpUser, smtpPass, smtpFrom, configured: Boolean(smtpUser && smtpPass) };
}

function createSmtpTransporter(cfg: SmtpConfig) {
  return nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpPort === 465,
    auth: { user: cfg.smtpUser, pass: cfg.smtpPass },
  });
}

// Tests the given Gmail credentials and, when they work, uses them in the running server.
// Nothing is written to disk (the server .env stays untouched).
export async function saveAndVerifySmtpPass(smtpUserInput: string, smtpPassInput: string): Promise<{
  ok: boolean;
  smtpUser: string;
  error?: string;
}> {
  const smtpHost = (process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const smtpUser = (smtpUserInput || process.env.SMTP_USER || 'Wazhamyassin98@gmail.com').trim();
  const smtpPass = smtpPassInput.replace(/\s+/g, '');
  const smtpFrom = `Order Center <${smtpUser}>`;

  if (!smtpPass || smtpPass.toLowerCase() === 'abcdefghijklmnop') {
    return { ok: false, smtpUser, error: 'Please paste your real 16-character Gmail App Password from Google Security -> App passwords.' };
  }
  try {
    const transporter = createSmtpTransporter({ smtpHost, smtpPort, smtpUser, smtpPass, smtpFrom: `"${smtpFrom}"`, configured: true });
    await transporter.verify();
  } catch (err: any) {
    return { ok: false, smtpUser, error: err?.message || 'Gmail SMTP authentication failed' };
  }
  process.env.SMTP_HOST = smtpHost;
  process.env.SMTP_PORT = String(smtpPort);
  process.env.SMTP_USER = smtpUser;
  process.env.SMTP_PASS = smtpPass;
  process.env.SMTP_FROM = smtpFrom;
  return { ok: true, smtpUser };
}


export interface NewMemberOrderEmailPayload {
  orderCode: string;
  assignedMemberName?: string;
  link?: string;
  note?: string;
  photo?: string;
  createdByName?: string;
  ordersUrl?: string;
  senderEmail?: string;
  rewardAmount?: number;
}

export interface MemberOrderEmailNotificationResult {
  mode: 'smtp' | 'unconfigured' | 'failed' | 'no_recipients';
  senderEmail: string;
  sentCount: number;
  failedCount: number;
  recipients: string[];
  failedRecipients: Array<{ email: string; error: string }>;
  error?: string;
}

function parseInlinePhotoAttachment(photo?: string): {
  cidAttachment?: { filename: string; content: Buffer; contentType: string; cid: string };
  imageSrc?: string;
} {
  const clean = String(photo || '').trim();
  if (!clean) return {};

  const dataUrlMatch = clean.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i);
  if (dataUrlMatch) {
    const contentType = dataUrlMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataUrlMatch[1].toLowerCase();
    const ext = contentType.split('/')[1] || 'png';
    return {
      cidAttachment: {
        filename: `order-photo.${ext}`,
        content: Buffer.from(dataUrlMatch[2], 'base64'),
        contentType,
        cid: 'member-order-photo@ordercenter',
      },
      imageSrc: 'cid:member-order-photo@ordercenter',
    };
  }

  if (/^https?:\/\//i.test(clean)) {
    return { imageSrc: escapeHtml(clean) };
  }

  return {};
}

export async function sendSenderVerificationCodeEmail(
  targetEmail: string,
  code: string
): Promise<{ sentViaSmtp: boolean; messageId?: string; error?: string }> {
  const cfg = getSmtpConfig();
  const cleanTarget = targetEmail.trim().toLowerCase();

  const html = `
    <!DOCTYPE html>
    <html>
    <head><meta charset="utf-8"><title>Verify Sender Email - Order Center</title></head>
    <body style="margin:0;padding:0;background:#f7f6f4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#2c2c2c;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 10px;">
        <tr>
          <td align="center">
            <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e5e5e5;">
              <tr>
                <td style="background:linear-gradient(135deg,#711612 0%,#8B1E1A 50%,#57100D 100%);padding:26px 24px;text-align:center;border-bottom:3px solid #D4AF37;">
                  <h1 style="margin:0;color:#ffffff;font-size:20px;font-weight:700;">Order Center</h1>
                  <p style="margin:6px 0 0 0;color:#D4AF37;font-size:11px;text-transform:uppercase;letter-spacing:2px;font-weight:600;">Sender Email Verification</p>
                </td>
              </tr>
              <tr>
                <td style="padding:28px 24px;text-align:center;">
                  <p style="margin:0 0 14px 0;font-size:14px;color:#444;">
                    Enter this verification code in <strong>Members Settings</strong> to confirm <strong>${escapeHtml(cleanTarget)}</strong> as the active notification email:
                  </p>
                  <div style="display:inline-block;background:#fff8eb;border:2px dashed #D4AF37;border-radius:12px;padding:16px 32px;margin:14px 0;">
                    <span style="font-family:'Courier New',monospace;font-size:32px;font-weight:800;color:#711612;letter-spacing:8px;">${escapeHtml(code)}</span>
                  </div>
                  <p style="margin:12px 0 0 0;font-size:12px;color:#777;">This code expires in 10 minutes.</p>
                </td>
              </tr>
            </table>
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  if (cfg.configured) {
    try {
      const transporter = createSmtpTransporter(cfg);
      const info = await transporter.sendMail({
        from: cfg.smtpFrom,
        replyTo: cleanTarget,
        to: cleanTarget,
        subject: `Order Center: ${code} is your email verification code`,
        html,
        text: `Your Order Center sender email verification code is: ${code}\n\nEnter this code in Members Settings to confirm ${cleanTarget}. Expires in 10 minutes.`,
      });
      console.log(`[SENDER VERIFY EMAIL] Sent code to ${cleanTarget} (ID: ${info.messageId})`);
      return { sentViaSmtp: true, messageId: info.messageId };
    } catch (err: any) {
      console.error(`[SENDER VERIFY EMAIL ERROR] Failed sending to ${cleanTarget}:`, err?.message);
      return { sentViaSmtp: false, error: err?.message || 'SMTP delivery failed' };
    }
  }

  // In production the code is never written to the logs
  if (process.env.NODE_ENV === 'production') {
    console.error(`[SENDER VERIFY EMAIL] Code for ${cleanTarget} not sent: SMTP is not configured.`);
    return { sentViaSmtp: false, error: 'smtp_not_configured' };
  }
  console.log('================================================================');
  console.log('[SENDER EMAIL VERIFICATION CODE - SMTP NOT CONFIGURED]');
  console.log(`Target Email: ${cleanTarget}`);
  console.log(`6-DIGIT VERIFICATION CODE: >>> ${code} <<<`);
  console.log('Valid for 10 minutes.');
  console.log('================================================================');
  return { sentViaSmtp: false, error: 'SMTP_PASS not set in backend/.env' };
}

export async function sendNewMemberOrderNotifications(
  recipients: Array<{ email: string; name: string }>,
  order: NewMemberOrderEmailPayload
): Promise<MemberOrderEmailNotificationResult> {
  const cfg = getSmtpConfig();
  const activeSenderEmail = (order.senderEmail || cfg.smtpUser || 'Wazhamyassin98@gmail.com').trim();
  const effectiveReward = Number.isFinite(Number(order.rewardAmount)) ? Number(order.rewardAmount) : 5000;
  const formattedReward = effectiveReward.toLocaleString();

  const uniqueEmails = Array.from(
    new Map(
      recipients
        .filter(r => r.email && r.email.trim())
        .map(r => [r.email.trim().toLowerCase(), { email: r.email.trim().toLowerCase(), name: r.name || 'Member' }])
    ).values()
  );

  if (uniqueEmails.length === 0) {
    return {
      mode: 'no_recipients',
      senderEmail: activeSenderEmail,
      sentCount: 0,
      failedCount: 0,
      recipients: [],
      failedRecipients: [],
      error: 'No active member accounts with an email address were found.',
    };
  }

  const recipientAddresses = uniqueEmails.map(r => r.email);

  if (!cfg.configured) {
    for (const recipient of uniqueEmails) {
      console.log('================================================================');
      console.log(`[NEW MEMBER ORDER EMAIL SKIPPED - SMTP_PASS NOT CONFIGURED]`);
      console.log(`From: ${activeSenderEmail}`);
      console.log(`To Member: ${recipient.email} (${recipient.name})`);
      console.log(`Order Code: ${order.orderCode} | Reward: ${formattedReward} IQD | Status: Pending (Ready to Accept)`);
      if (order.link) console.log(`Link: ${order.link}`);
      if (order.note) console.log(`Note: ${order.note}`);
      console.log('================================================================');
    }

    return {
      mode: 'unconfigured',
      senderEmail: activeSenderEmail,
      sentCount: 0,
      failedCount: uniqueEmails.length,
      recipients: recipientAddresses,
      failedRecipients: recipientAddresses.map(email => ({
        email,
        error: `SMTP_PASS is not configured in backend/.env for ${activeSenderEmail}.`,
      })),
      error: `SMTP_PASS is not configured in backend/.env for ${activeSenderEmail}.`,
    };
  }

  const transporter = createSmtpTransporter(cfg);
  const { cidAttachment, imageSrc } = parseInlinePhotoAttachment(order.photo);
  const safeOrdersUrl = escapeHtml(order.ordersUrl || 'http://localhost:5173/admin/members/orders');
  const fromHeader = `"Order Center" <${activeSenderEmail}>`;

  let sentCount = 0;
  const sentTo: string[] = [];
  const failedRecipients: Array<{ email: string; error: string }> = [];

  await Promise.allSettled(
    uniqueEmails.map(async (recipient) => {
      const safeName = escapeHtml(recipient.name);
      const safeOrderCode = escapeHtml(order.orderCode);
      const safeAssigned = order.assignedMemberName ? escapeHtml(order.assignedMemberName) : 'All Members (Open Order)';
      const safeCreatedBy = order.createdByName ? escapeHtml(order.createdByName) : 'Admin / Staff';
      const safeLink = order.link ? escapeHtml(order.link) : '';
      const safeNote = order.note ? escapeHtml(order.note) : '';

      const html = `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>New Order Ready to Accept - Order Center</title>
      </head>
      <body style="margin: 0; padding: 0; background-color: #f7f6f4; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #2C2C2C;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color: #f7f6f4; padding: 32px 10px;">
          <tr>
            <td align="center">
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width: 580px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px rgba(0,0,0,0.08); border: 1px solid #e5e5e5;">
                <tr>
                  <td style="background: linear-gradient(135deg, #711612 0%, #8B1E1A 50%, #57100D 100%); padding: 28px 24px; text-align: center; border-bottom: 3px solid #D4AF37;">
                    <h1 style="margin: 0; color: #ffffff; font-size: 22px; font-weight: 700;">Order Center</h1>
                    <p style="margin: 6px 0 0 0; color: #D4AF37; font-size: 11px; text-transform: uppercase; letter-spacing: 2px; font-weight: 600;">New Order Available To Accept</p>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 28px 24px;">
                    <p style="margin: 0 0 12px 0; font-size: 15px;">Hello <strong>${safeName}</strong>,</p>
                    <p style="margin: 0 0 18px 0; font-size: 14px; color: #444444; line-height: 1.6;">
                      There is a <strong>new order (${safeOrderCode})</strong> added by <strong>${safeCreatedBy}</strong> and ready for you to accept in Order Center. Complete and get approval to earn <strong>${formattedReward} IQD</strong>.
                    </p>
                    ${imageSrc ? `
                    <div style="margin-bottom: 18px; text-align: center; background: #f9f8f6; border: 1px solid #e5e2dc; border-radius: 12px; padding: 10px;">
                      <img src="${imageSrc}" alt="${safeOrderCode}" style="max-width: 100%; max-height: 240px; border-radius: 8px; object-fit: contain;" />
                    </div>
                    ` : ''}
                    <div style="background: #f9f8f6; border: 1px solid #e5e2dc; border-radius: 10px; padding: 16px; margin-bottom: 20px; font-size: 13px; line-height: 1.65;">
                      <div><strong>Order Code:</strong> ${safeOrderCode}</div>
                      <div><strong>Status:</strong> Pending &mdash; Ready to Accept</div>
                      <div><strong>Availability:</strong> ${safeAssigned}</div>
                      <div><strong>Reward:</strong> ${formattedReward} IQD (upon Admin/Staff approval)</div>
                      ${safeLink ? `<div><strong>Product Link:</strong> <a href="${safeLink}" style="color: #711612; word-break: break-all;">${safeLink}</a></div>` : ''}
                      ${safeNote ? `<div><strong>Note / Instructions:</strong> ${safeNote}</div>` : ''}
                    </div>
                    <div style="text-align: center; margin: 22px 0 16px 0;">
                      <a href="${safeOrdersUrl}" style="display: inline-block; background: #711612; color: #ffffff; text-decoration: none; font-weight: 700; font-size: 13px; padding: 12px 28px; border-radius: 10px; border: 1px solid #D4AF37;">
                        Open Members Orders &amp; Accept
                      </a>
                    </div>
                    <p style="margin: 0; font-size: 12px; color: #777777; text-align: center;">
                      Log in to your Members Dashboard &rarr; Orders tab to click <strong>Accept</strong> and submit Price, Weight &amp; CBM.
                    </p>
                  </td>
                </tr>
                <tr>
                  <td style="background-color: #fbfbfb; padding: 16px 24px; text-align: center; border-top: 1px solid #eeeeee;">
                    <p style="margin: 0; color: #999999; font-size: 11px;">
                      Sent from ${escapeHtml(activeSenderEmail)} &bull; Order Center Platform
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
      </html>
      `;

      const textBody = [
        `Hello ${recipient.name},`,
        '',
        `There is a new order (${order.orderCode}) ready for you to accept in Order Center!`,
        `Added By: ${order.createdByName || 'Admin / Staff'}`,
        `Availability: ${order.assignedMemberName || 'All Members'}`,
        `Reward: ${formattedReward} IQD upon completion and approval`,
        order.link ? `Product Link: ${order.link}` : '',
        order.note ? `Note / Instructions: ${order.note}` : '',
        '',
        `Open Orders to Accept: ${order.ordersUrl || 'http://localhost:5173/admin/members/orders'}`,
        '',
        `Sent from ${activeSenderEmail}`,
      ]
        .filter(Boolean)
        .join('\n');

      try {
        const info = await transporter.sendMail({
          from: fromHeader,
          replyTo: activeSenderEmail,
          to: recipient.email,
          subject: `Order Center: New Order ${order.orderCode} Available to Accept`,
          html,
          text: textBody,
          attachments: cidAttachment ? [cidAttachment] : undefined,
        });
        sentCount += 1;
        sentTo.push(recipient.email);
        console.log(`[MEMBER ORDER EMAIL] Sent from ${activeSenderEmail} to ${recipient.email} (ID: ${info.messageId})`);
      } catch (err: any) {
        const errMsg = err?.message || 'SMTP send failed';
        failedRecipients.push({ email: recipient.email, error: errMsg });
        console.error(`[MEMBER ORDER EMAIL ERROR] Failed sending from ${activeSenderEmail} to ${recipient.email}:`, errMsg);
      }
    })
  );

  return {
    mode: sentCount > 0 ? 'smtp' : 'failed',
    senderEmail: activeSenderEmail,
    sentCount,
    failedCount: failedRecipients.length,
    recipients: sentTo,
    failedRecipients,
    error: failedRecipients[0]?.error,
  };
}
