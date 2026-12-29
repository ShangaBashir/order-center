import { useEffect, useRef } from 'react';

export interface MemberRealtimeEvent {
  type:
    | 'CHAT_MESSAGE'
    | 'CHAT_READ'
    | 'MEMBER_ORDER_CREATED'
    | 'MEMBER_ORDER_ACCEPTED'
    | 'MEMBER_ORDER_SUBMITTED'
    | 'MEMBER_ORDER_COMPLETED'
    | 'MEMBER_ORDER_CANCELLED'
    | 'MEMBER_ORDER_UPDATED'
    | 'MEMBER_ORDER_REQUEST_UPDATED'
    | 'MEMBER_ORDER_SUBMISSION_UPDATED'
    | 'MEMBER_ORDER_REVIEWED'
    | 'MEMBER_SETTINGS_UPDATED'
    | 'MEMBER_FINANCE_UPDATED';
  conversationId?: string;
  orderId?: string;
  memberId?: string;
  message?: any;
  order?: any;
  timestamp: number;
}

const API_BASE = import.meta.env.VITE_API_URL || '/api';

type Listener = (event: MemberRealtimeEvent) => void;
const listeners = new Set<Listener>();

let source: EventSource | null = null;
let currentToken: string | null = null;
let reconnectTimer: any = null;

function connect(token: string) {
  if (typeof window === 'undefined' || !token) return;
  if (source && source.readyState !== EventSource.CLOSED && currentToken === token) return;

  if (source) {
    source.close();
    source = null;
  }

  currentToken = token;
  try {
    const url = `${API_BASE}/member-chat/events?token=${encodeURIComponent(token)}`;
    source = new EventSource(url);

    source.onmessage = (e) => {
      try {
        const data: MemberRealtimeEvent = JSON.parse(e.data);
        if (data && data.type) {
          listeners.forEach((fn) => {
            try {
              fn(data);
            } catch (err) {
              console.error('Member realtime listener error:', err);
            }
          });
        }
      } catch {
        // Ignore heartbeat/non-JSON
      }
    };

    source.onerror = () => {
      if (source) {
        source.close();
        source = null;
      }
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        const latestToken = localStorage.getItem('ordercenter_admin_token');
        if (latestToken && listeners.size > 0) {
          connect(latestToken);
        }
      }, 3000);
    };
  } catch {
    // Ignore connection initialization error
  }
}

// enabled=false (e.g. the Members portal switch is off): no stream is opened
export function useMemberRealtime(onEvent: (event: MemberRealtimeEvent) => void, enabled = true) {
  const callbackRef = useRef(onEvent);
  callbackRef.current = onEvent;

  useEffect(() => {
    if (!enabled) return;
    const token = localStorage.getItem('ordercenter_admin_token');
    if (!token) return;

    const handler: Listener = (ev) => callbackRef.current(ev);
    listeners.add(handler);
    connect(token);

    return () => {
      listeners.delete(handler);
      if (listeners.size === 0 && source) {
        source.close();
        source = null;
        currentToken = null;
      }
    };
  }, [enabled]);
}
