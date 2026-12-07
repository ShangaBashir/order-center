import { Router, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import ChatConversation from '../models/ChatConversation';
import ChatMessage from '../models/ChatMessage';
import User from '../models/User';
import { memoryStore } from '../memoryStore';
import { memberStore } from '../memberStore';
import { memberRealtimeHub } from '../memberRealtime';
import { AuthRequest, requireDashboardRoles, getEffectiveRole, isMemberPortalToken, resolvePortalUser } from '../middleware/auth';
import { isFeatureOn, sendFeatureDisabled, FLAGS, FEATURE_FLAG_DEFAULTS } from '../utils/featureFlags';
import { findDashboardAccountById, listDashboardAccounts } from './members';

const router = Router();

// Owner switch: Admin -> Settings -> Website sections -> "Members chat". Requests without a sign-in
// still get 401 first; the realtime stream (/events) also carries member-order updates, so only
// the "Members portal" switch closes it.
router.use(async (req: Request, res: Response, next) => {
  if (req.path === '/events') return next();
  if (!req.header('Authorization')) return res.status(401).json({ message: 'No token, authorization denied' });
  try {
    if (!(await isFeatureOn(FLAGS.membersChat, FEATURE_FLAG_DEFAULTS.membersChat))) {
      return sendFeatureDisabled(res, FLAGS.membersChat);
    }
  } catch (e) {}
  next();
});

const isDbConnected = () => mongoose.connection.readyState === 1;
// Read at use time (index.ts refuses to start in production without a real JWT_SECRET)
const jwtSecret = () => process.env.JWT_SECRET || 'supersecretjwtkey';

async function ensureRoomByKey(
  conversationKey: string,
  roomType: 'general' | 'private_member' | 'direct',
  participants: Array<{ userId: string; name: string; email: string; role: string }>,
  ownerMemberId = ''
) {
  const participantIds = participants.map(p => String(p.userId));
  if (isDbConnected()) {
    let conv: any = await ChatConversation.findOne({ conversationKey }).lean();
    if (!conv) {
      const unreadCounts: Record<string, number> = {};
      participantIds.forEach(id => { unreadCounts[id] = 0; });
      const doc = new ChatConversation({
        conversationKey,
        roomType,
        ownerMemberId,
        participants,
        participantIds,
        lastMessageText: '',
        lastMessageAt: new Date(),
        lastSenderId: '',
        unreadCounts,
      });
      conv = (await doc.save()).toObject();
    } else {
      await ChatConversation.updateOne(
        { _id: conv._id },
        { $set: { participants, participantIds, roomType, ownerMemberId } }
      );
      conv.participants = participants;
      conv.participantIds = participantIds;
      conv.roomType = roomType;
      conv.ownerMemberId = ownerMemberId;
    }
    return conv;
  }
  return memberStore.findOrCreateRoomByKey(conversationKey, roomType, participants, ownerMemberId);
}

async function getMessagesForConv(convId: string) {
  if (isDbConnected()) {
    return await ChatMessage.find({ conversationId: String(convId) }).sort({ createdAt: 1 }).lean();
  }
  return memberStore.getMessagesForConversation(String(convId));
}

// Authenticated SSE stream for real-time Chat & Member Orders updates
router.get('/events', async (req: Request, res: Response) => {
  try {
    const token = String(req.query.token || '').trim() || req.header('Authorization')?.split(' ')[1] || '';
    if (!token) {
      return res.status(401).json({ message: 'Authentication token required for realtime stream.' });
    }

    // Owner switches: Admin -> Settings -> Website sections -> "Members portal" / "Members chat"
    if (!(await isFeatureOn(FLAGS.membersPortal, FEATURE_FLAG_DEFAULTS.membersPortal))) {
      return sendFeatureDisabled(res, FLAGS.membersPortal);
    }

    let userId = '';
    let role = '';

    if (token === 'demo_admin_jwt_token' && process.env.NODE_ENV !== 'production' && !process.env.ADMIN_PASSWORD) {
      userId = 'admin_1';
      role = 'admin';
    } else {
      let decoded: any;
      try {
        decoded = jwt.verify(token, jwtSecret());
      } catch (e) {
        return res.status(401).json({ message: 'Invalid or expired token.' });
      }
      if (decoded?.id === 'admin_1') {
        userId = 'admin_1';
        role = 'admin';
      } else if (isMemberPortalToken(decoded)) {
        // Members-portal account: live role; removed or deactivated accounts are refused
        const live = await resolvePortalUser(decoded);
        if (!live) return res.status(401).json({ message: 'Invalid or expired token.' });
        userId = String(live.id);
        role = String(live.role || '').toLowerCase();
      } else {
        // Website account: only an admin account, read live by id (never by email)
        const id = String(decoded?.id || '');
        let liveUser: any = null;
        if (isDbConnected()) {
          if (mongoose.Types.ObjectId.isValid(id)) liveUser = await User.findById(id).select('-password').lean();
        } else {
          liveUser = memoryStore.findUserById(id);
        }
        if (!liveUser || liveUser.isActive === false) {
          return res.status(403).json({ message: 'Dashboard role required.' });
        }
        userId = String(liveUser._id || id);
        role = getEffectiveRole({ id: userId, role: liveUser.role, email: liveUser.email });
        if (role !== 'admin') return res.status(403).json({ message: 'Dashboard role required.' });
      }
    }

    if (!['admin', 'staff', 'member'].includes(role)) {
      return res.status(403).json({ message: 'Dashboard role required.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const clientId = memberRealtimeHub.addClient(userId, role, res);
    req.on('close', () => {
      memberRealtimeHub.removeClient(clientId);
    });
  } catch (err) {
    return res.status(401).json({ message: 'Invalid or expired token.' });
  }
});

// GET /api/member-chat/general - General "All Chat" room shared across Admin, Staff & Members
router.get('/general', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const allAccounts = await listDashboardAccounts(['admin', 'staff', 'member']);
    const participants = allAccounts
      .filter(u => u.isActive !== false)
      .map(u => ({ userId: u.id, name: u.name, email: u.email, role: u.role }));

    const conversation = await ensureRoomByKey('GENERAL_ALL_ROLES', 'general', participants, '');
    const messages = await getMessagesForConv(String(conversation._id));
    return res.json({ conversation, messages });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load general chat: ' + err.message });
  }
});

// GET /api/member-chat/my-chats - Private Staff & Admin chats
// For a Member: returns their private conversation with Staff & Admin (plus its messages)
// For Admin/Staff: returns all member private conversations with Staff & Admin
router.get('/my-chats', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const role = getEffectiveRole(req.user);

    const allAccounts = await listDashboardAccounts(['admin', 'staff', 'member']);
    const activeAccounts = allAccounts.filter(u => u.isActive !== false);
    const staffAndAdmin = activeAccounts.filter(u => u.role === 'admin' || u.role === 'staff');

    if (role === 'member') {
      const me = activeAccounts.find(u => u.id === userId) || {
        id: userId,
        name: String(req.user?.name || req.user?.email || 'Member'),
        email: String(req.user?.email || ''),
        role: 'member',
      };
      const participants = [
        { userId: me.id, name: me.name, email: me.email, role: me.role },
        ...staffAndAdmin.map(u => ({ userId: u.id, name: u.name, email: u.email, role: u.role })),
      ];
      const conversation = await ensureRoomByKey(`MEMBER_PRIVATE__${me.id}`, 'private_member', participants, me.id);
      const messages = await getMessagesForConv(String(conversation._id));
      return res.json({ conversations: [conversation], activeConversation: conversation, messages });
    }

    // Admin & Staff: ensure a private Staff & Admin channel exists for every active member
    const members = activeAccounts.filter(u => u.role === 'member');
    const conversations: any[] = [];
    for (const m of members) {
      const participants = [
        { userId: m.id, name: m.name, email: m.email, role: m.role },
        ...staffAndAdmin.map(u => ({ userId: u.id, name: u.name, email: u.email, role: u.role })),
      ];
      const conv = await ensureRoomByKey(`MEMBER_PRIVATE__${m.id}`, 'private_member', participants, m.id);
      conversations.push(conv);
    }

    conversations.sort(
      (a, b) => new Date(b.lastMessageAt || b.createdAt).getTime() - new Date(a.lastMessageAt || a.createdAt).getTime()
    );

    const firstConv = conversations[0] || null;
    const messages = firstConv ? await getMessagesForConv(String(firstConv._id)) : [];
    return res.json({ conversations, activeConversation: firstConv, messages });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load my chats: ' + err.message });
  }
});

// GET /api/member-chat/contacts - Contact list scoped by role
router.get('/contacts', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const role = getEffectiveRole(req.user);
    const search = String(req.query.search || '').trim().toLowerCase();

    const allAccounts = await listDashboardAccounts(['admin', 'staff', 'member']);
    let contacts = allAccounts.filter(u => u.id !== userId && u.isActive !== false);

    if (role === 'member') {
      contacts = contacts.filter(u => u.role === 'admin' || u.role === 'staff');
    }

    if (search) {
      contacts = contacts.filter(
        u => u.name.toLowerCase().includes(search) || u.email.toLowerCase().includes(search)
      );
    }

    // Members do not get the phone numbers of Admin / Staff accounts
    if (role === 'member') {
      return res.json(contacts.map(({ phone, ...rest }) => rest));
    }
    return res.json(contacts);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load contacts: ' + err.message });
  }
});

// GET /api/member-chat/conversations - List conversations
router.get('/conversations', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const role = getEffectiveRole(req.user);
    const scope = String(req.query.scope || 'mine').trim().toLowerCase();

    let conversations: any[] = [];
    if (isDbConnected()) {
      const query = role === 'admin' && scope === 'all' ? {} : { participantIds: userId };
      conversations = await ChatConversation.find(query).sort({ lastMessageAt: -1, updatedAt: -1 }).lean();
    } else {
      if (role === 'admin' && scope === 'all') {
        conversations = memberStore.getAllConversations();
      } else {
        conversations = memberStore.getConversationsForUser(userId);
      }
    }

    return res.json(conversations);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load conversations: ' + err.message });
  }
});

// POST /api/member-chat/conversations - Start or open a 1-to-1 conversation
router.post('/conversations', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const actorRole = getEffectiveRole(req.user);
    const targetUserId = String(req.body?.participantId || '').trim();

    if (!targetUserId || targetUserId === userId) {
      return res.status(400).json({ message: 'Please select a valid contact to message.' });
    }

    const me = (await findDashboardAccountById(userId)) || {
      id: userId,
      name: String(req.user?.name || req.user?.email || 'User'),
      email: String(req.user?.email || ''),
      role: actorRole as 'admin' | 'staff' | 'member',
    };

    const target = await findDashboardAccountById(targetUserId);
    if (!target) {
      return res.status(404).json({ message: 'Contact not found.' });
    }

    if (actorRole === 'member' && target.role === 'member') {
      return res.status(403).json({ message: 'Members can only chat with Admin and Staff.' });
    }

    const participants = [
      { userId: me.id, name: me.name, email: me.email, role: me.role },
      { userId: target.id, name: target.name, email: target.email, role: target.role },
    ];
    const sortedIds = participants.map(p => String(p.userId)).sort();
    const conversationKey = sortedIds.join('__');

    const conversation = await ensureRoomByKey(conversationKey, 'direct', participants, '');
    return res.json(conversation);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to open conversation: ' + err.message });
  }
});

function canAccessConversation(conv: any, userId: string, role: string): boolean {
  if (!conv) return false;
  if (conv.roomType === 'general') {
    return role === 'admin' || role === 'staff' || role === 'member';
  }
  if (conv.roomType === 'private_member') {
    if (role === 'admin' || role === 'staff') return true;
    return String(conv.ownerMemberId) === userId;
  }
  if (role === 'admin') return true;
  return Array.isArray(conv.participantIds) && conv.participantIds.includes(userId);
}

// GET /api/member-chat/conversations/:id/messages - Get messages in a conversation
router.get('/conversations/:id/messages', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const role = getEffectiveRole(req.user);
    const convId = String(req.params.id || '').trim();

    let conv: any = null;
    if (isDbConnected()) {
      if (!mongoose.Types.ObjectId.isValid(convId)) return res.status(404).json({ message: 'Conversation not found.' });
      conv = await ChatConversation.findById(convId).lean();
    } else {
      conv = memberStore.getConversationById(convId);
    }

    if (!conv) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    if (!canAccessConversation(conv, userId, role)) {
      return res.status(403).json({ message: 'You are not authorized to view this conversation.' });
    }

    const messages = await getMessagesForConv(String(conv._id));
    return res.json(messages);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to load messages: ' + err.message });
  }
});

// POST /api/member-chat/conversations/:id/messages - Send a text or voice message in real time
router.post('/conversations/:id/messages', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const role = getEffectiveRole(req.user);
    const convId = String(req.params.id || '').trim();
    const text = String(req.body?.text || '').trim();
    const audioData = String(req.body?.audioData || '').trim();
    const audioDuration = Math.max(0, Number(req.body?.audioDuration) || 0);

    if (!text && !audioData) {
      return res.status(400).json({ message: 'Message text or voice recording is required.' });
    }
    if (audioData && !audioData.startsWith('data:audio/')) {
      return res.status(400).json({ message: 'Invalid audio recording format.' });
    }
    // Keeps every message far below MongoDB's 16 MB document limit (about 5 MB of audio)
    if (audioData.length > 7 * 1024 * 1024 || text.length > 5000) {
      return res.status(413).json({ message: 'This message is too large.' });
    }

    const messageType: 'text' | 'audio' = audioData ? 'audio' : 'text';

    let conv: any = null;
    if (isDbConnected()) {
      if (!mongoose.Types.ObjectId.isValid(convId)) return res.status(404).json({ message: 'Conversation not found.' });
      conv = await ChatConversation.findById(convId).lean();
    } else {
      conv = memberStore.getConversationById(convId);
    }

    if (!conv) {
      return res.status(404).json({ message: 'Conversation not found.' });
    }

    const canPost =
      conv.roomType === 'general' ||
      (conv.roomType === 'private_member' && (role === 'admin' || role === 'staff' || String(conv.ownerMemberId) === userId)) ||
      (Array.isArray(conv.participantIds) && conv.participantIds.includes(userId));

    if (!canPost) {
      return res.status(403).json({ message: 'Only participants in this conversation can send messages here.' });
    }

    const sender = (await findDashboardAccountById(userId)) || {
      id: userId,
      name: String(req.user?.name || req.user?.email || 'User'),
      email: String(req.user?.email || ''),
      role,
    };

    const recipientId =
      conv.roomType === 'general'
        ? 'GENERAL'
        : conv.roomType === 'private_member'
        ? String(conv.ownerMemberId || '')
        : (conv.participantIds.find((id: string) => id !== userId) || userId);

    let createdMessage: any;
    if (isDbConnected()) {
      const msgDoc = new ChatMessage({
        conversationId: String(conv._id),
        senderId: sender.id,
        senderName: sender.name,
        senderEmail: sender.email,
        senderRole: sender.role,
        recipientId,
        messageType,
        text,
        audioData,
        audioDuration,
        readBy: [sender.id],
      });
      createdMessage = (await msgDoc.save()).toObject();

      const nextUnread = { ...(conv.unreadCounts || {}) };
      if (conv.roomType === 'general' || conv.roomType === 'private_member') {
        (conv.participantIds || []).forEach((pid: string) => {
          if (pid !== sender.id) nextUnread[pid] = Number(nextUnread[pid] || 0) + 1;
        });
      } else {
        nextUnread[recipientId] = Number(nextUnread[recipientId] || 0) + 1;
      }
      nextUnread[sender.id] = 0;

      await ChatConversation.findByIdAndUpdate(conv._id, {
        $set: {
          lastMessageText: messageType === 'audio' ? 'Voice message' : text,
          lastMessageAt: new Date(),
          lastSenderId: sender.id,
          unreadCounts: nextUnread,
        },
      });
    } else {
      const result = memberStore.addMessage({
        conversationId: conv._id,
        senderId: sender.id,
        senderName: sender.name,
        senderEmail: sender.email,
        senderRole: sender.role,
        recipientId,
        messageType,
        text,
        audioData,
        audioDuration,
        readBy: [sender.id],
      });
      createdMessage = result.message;
    }

    // Real-time delivery scoped strictly by room type
    if (conv.roomType === 'general') {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff', 'member'], [], {
        type: 'CHAT_MESSAGE',
        conversationId: String(conv._id),
        message: createdMessage,
      });
    } else if (conv.roomType === 'private_member') {
      memberRealtimeHub.sendToRolesAndUsers(['admin', 'staff'], [String(conv.ownerMemberId || '')], {
        type: 'CHAT_MESSAGE',
        conversationId: String(conv._id),
        message: createdMessage,
      });
    } else {
      memberRealtimeHub.sendToUsers([sender.id, recipientId], {
        type: 'CHAT_MESSAGE',
        conversationId: String(conv._id),
        message: createdMessage,
      });
    }

    return res.status(201).json(createdMessage);
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to send message: ' + err.message });
  }
});

// POST /api/member-chat/conversations/:id/read - Mark messages as read
router.post('/conversations/:id/read', requireDashboardRoles('admin', 'staff', 'member'), async (req: AuthRequest, res: Response) => {
  try {
    const userId = String(req.user?.id || '');
    const role = getEffectiveRole(req.user);
    const convId = String(req.params.id || '').trim();

    if (isDbConnected()) {
      if (!mongoose.Types.ObjectId.isValid(convId)) return res.status(404).json({ message: 'Conversation not found.' });
      const conv: any = await ChatConversation.findById(convId).lean();
      if (!conv) return res.status(404).json({ message: 'Conversation not found.' });
      if (!canAccessConversation(conv, userId, role)) return res.json({ ok: true });

      const nextUnread = { ...(conv.unreadCounts || {}), [userId]: 0 };
      await ChatConversation.findByIdAndUpdate(conv._id, { $set: { unreadCounts: nextUnread } });
      await ChatMessage.updateMany(
        { conversationId: String(conv._id), readBy: { $ne: userId } },
        { $addToSet: { readBy: userId } }
      );
      memberRealtimeHub.sendToUsers(conv.participantIds || [userId], {
        type: 'CHAT_READ',
        conversationId: String(conv._id),
      });
    } else {
      const conv = memberStore.getConversationById(convId);
      if (!conv) return res.status(404).json({ message: 'Conversation not found.' });
      if (!canAccessConversation(conv, userId, role)) return res.json({ ok: true });
      memberStore.markConversationRead(convId, userId);
      memberRealtimeHub.sendToUsers(conv.participantIds || [userId], {
        type: 'CHAT_READ',
        conversationId: convId,
      });
    }

    return res.json({ ok: true });
  } catch (err: any) {
    return res.status(500).json({ message: 'Failed to mark conversation read: ' + err.message });
  }
});

export default router;
