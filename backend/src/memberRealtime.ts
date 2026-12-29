import { Response } from 'express';

export interface MemberRealtimeEvent {
  type:
    | 'CHAT_MESSAGE'
    | 'CHAT_READ'
    | 'MEMBER_ORDER_CREATED'
    | 'MEMBER_ORDER_ACCEPTED'
    | 'MEMBER_ORDER_SUBMITTED'
    | 'MEMBER_ORDER_REVIEWED'
    | 'MEMBER_ORDER_COMPLETED'
    | 'MEMBER_ORDER_CANCELLED'
    | 'MEMBER_ORDER_UPDATED'
    | 'MEMBER_ORDER_REQUEST_UPDATED'
    | 'MEMBER_ORDER_SUBMISSION_UPDATED'
    | 'MEMBER_SETTINGS_UPDATED'
    | 'MEMBER_FINANCE_UPDATED';
  conversationId?: string;
  orderId?: string;
  memberId?: string;
  message?: any;
  order?: any;
  timestamp: number;
}

interface ClientConnection {
  clientId: string;
  userId: string;
  role: string;
  res: Response;
}

class MemberRealtimeHub {
  private clients: Map<string, ClientConnection> = new Map();

  constructor() {
    setInterval(() => {
      this.sendHeartbeat();
    }, 20000);
  }

  public addClient(userId: string, role: string, res: Response): string {
    const clientId = `mclient_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.clients.set(clientId, { clientId, userId: String(userId), role: String(role).toLowerCase(), res });

    try {
      res.write(`event: connected\ndata: ${JSON.stringify({ clientId, userId, timestamp: Date.now() })}\n\n`);
    } catch (err) {
      this.clients.delete(clientId);
    }

    return clientId;
  }

  public removeClient(clientId: string) {
    this.clients.delete(clientId);
  }

  private sendHeartbeat() {
    const dead: string[] = [];
    this.clients.forEach((client, id) => {
      try {
        client.res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch (err) {
        dead.push(id);
      }
    });
    dead.forEach(id => this.clients.delete(id));
  }

  public sendToUsers(userIds: string[], event: Omit<MemberRealtimeEvent, 'timestamp'>) {
    const targetSet = new Set(userIds.filter(Boolean).map(String));
    const payload = JSON.stringify({ ...event, timestamp: Date.now() });
    const dead: string[] = [];

    this.clients.forEach((client, id) => {
      if (!targetSet.has(client.userId)) return;
      try {
        client.res.write(`data: ${payload}\n\n`);
      } catch (err) {
        dead.push(id);
      }
    });
    dead.forEach(id => this.clients.delete(id));
  }

  public sendToRolesAndUsers(roles: string[], userIds: string[], event: Omit<MemberRealtimeEvent, 'timestamp'>) {
    const roleSet = new Set(roles.map(r => r.toLowerCase()));
    const userSet = new Set(userIds.filter(Boolean).map(String));
    const payload = JSON.stringify({ ...event, timestamp: Date.now() });
    const dead: string[] = [];

    this.clients.forEach((client, id) => {
      if (!roleSet.has(client.role) && !userSet.has(client.userId)) return;
      try {
        client.res.write(`data: ${payload}\n\n`);
      } catch (err) {
        dead.push(id);
      }
    });
    dead.forEach(id => this.clients.delete(id));
  }
}

export const memberRealtimeHub = new MemberRealtimeHub();
