import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  ArrowUp, Mic, Square, X, AlertCircle, RefreshCw, MessageSquare, Users
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { membersApi } from '../api/membersApi';
import { useMemberRealtime } from '../utils/memberRealtime';
import { ChatConversation, ChatMessage } from '../types';

const formatMessageTime = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

const formatMessageDate = (iso?: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
};

const formatSeconds = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
};

const getRoleBadgeStyle = (role: string) => {
  const r = (role || '').toLowerCase();
  if (r === 'admin') return 'bg-[#711612]/10 text-[#711612] border-[#711612]/20';
  if (r === 'staff') return 'bg-blue-100 text-blue-800 border-blue-200';
  return 'bg-emerald-100 text-emerald-800 border-emerald-200';
};

export const MembersChatView: React.FC = () => {
  const { user } = useAuth();
  const myId = String(user?.id || '');

  const [activeConv, setActiveConv] = useState<ChatConversation | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [messageText, setMessageText] = useState('');

  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<any>(null);
  const recordDurationRef = useRef<number>(0);
  const cancelRecordingFlagRef = useRef<boolean>(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    setTimeout(() => {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 50);
  };

  const loadGeneralChat = useCallback(async () => {
    setError('');
    try {
      const res = await membersApi.getGeneralChat();
      setActiveConv(res.conversation);
      setMessages(res.messages);
      if (res.conversation?._id) {
        membersApi.markConversationRead(res.conversation._id);
      }
      scrollToBottom();
    } catch (err: any) {
      setError(err.message || 'Failed to load chat.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadGeneralChat();
  }, [loadGeneralChat]);

  useMemberRealtime((ev) => {
    if (ev.type === 'CHAT_MESSAGE' && ev.message) {
      const incoming = ev.message as ChatMessage;
      if (activeConv && incoming.conversationId === activeConv._id) {
        setMessages(prev => {
          if (prev.some(m => m._id === incoming._id)) return prev;
          return [...prev, incoming];
        });
        if (incoming.senderId !== myId) {
          membersApi.markConversationRead(activeConv._id);
        }
        scrollToBottom();
      }
    }
  });

  useEffect(() => {
    return () => {
      clearInterval(recordTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        cancelRecordingFlagRef.current = true;
        mediaRecorderRef.current.stop();
      }
    };
  }, []);

  const handleSendText = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConv || !messageText.trim() || sending) return;

    const textToSend = messageText.trim();
    setSending(true);
    setError('');
    try {
      const created = await membersApi.sendMessage(activeConv._id, { text: textToSend });
      setMessageText('');
      setMessages(prev => (prev.some(m => m._id === created._id) ? prev : [...prev, created]));
      scrollToBottom();
    } catch (err: any) {
      setError(err.message || 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const startVoiceRecording = async () => {
    if (!activeConv || isRecording) return;
    setError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      cancelRecordingFlagRef.current = false;
      recordDurationRef.current = 0;
      setRecordSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        clearInterval(recordTimerRef.current);
        stream.getTracks().forEach(t => t.stop());
        setIsRecording(false);

        if (cancelRecordingFlagRef.current) {
          audioChunksRef.current = [];
          return;
        }

        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size === 0) return;

        const reader = new FileReader();
        reader.onloadend = async () => {
          const base64 = typeof reader.result === 'string' ? reader.result : '';
          if (!base64 || !activeConv) return;
          setSending(true);
          try {
            const created = await membersApi.sendMessage(activeConv._id, {
              audioData: base64,
              audioDuration: Math.max(1, recordDurationRef.current),
            });
            setMessages(prev => (prev.some(m => m._id === created._id) ? prev : [...prev, created]));
            scrollToBottom();
          } catch (err: any) {
            setError(err.message || 'Failed to send voice message.');
          } finally {
            setSending(false);
          }
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
      recordTimerRef.current = setInterval(() => {
        recordDurationRef.current += 1;
        setRecordSeconds(s => s + 1);
      }, 1000);
    } catch {
      setError('Microphone access denied or unavailable. Please allow microphone permission in your browser.');
    }
  };

  const stopAndSendVoice = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      cancelRecordingFlagRef.current = false;
      mediaRecorderRef.current.stop();
    }
  };

  const cancelVoiceRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      cancelRecordingFlagRef.current = true;
      mediaRecorderRef.current.stop();
    }
  };

  return (
    <div className="w-full space-y-4">
      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Full-Screen / Full-Width Chat Container */}
      <div className="w-full bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-[calc(100dvh-13.5rem)] sm:h-[calc(100dvh-14.5rem)] min-h-[460px] sm:min-h-[560px]">
        {/* Top Chat Header */}
        <div className="px-3.5 sm:px-6 py-3 sm:py-3.5 bg-white border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#711612]/10 text-[#711612] flex items-center justify-center flex-shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-900">All Chat</h3>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  Live
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Shared general chat across Admin, Staff, and all Members
              </p>
            </div>
          </div>
        </div>

        {/* Messages Feed */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-6 space-y-3 bg-[#F6F5F3]">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center text-xs text-slate-400 gap-2">
              <RefreshCw className="w-6 h-6 animate-spin text-[#711612]" />
              <span>Loading chat...</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-400">
              <MessageSquare className="w-10 h-10 text-slate-300 mb-2" />
              <p>No messages yet. Write a message or send a voice note below.</p>
            </div>
          ) : (
            messages.map((msg, idx) => {
              const isMine = String(msg.senderId) === myId;
              const prevDate = idx > 0 ? formatMessageDate(messages[idx - 1].createdAt) : '';
              const curDate = formatMessageDate(msg.createdAt);
              const showDateDivider = curDate && curDate !== prevDate;

              return (
                <React.Fragment key={msg._id}>
                  {showDateDivider && (
                    <div className="flex justify-center my-2">
                      <span className="px-3 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-bold text-slate-500">
                        {curDate}
                      </span>
                    </div>
                  )}
                  <div className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                    <div
                      className={`max-w-[88%] sm:max-w-[75%] lg:max-w-[60%] rounded-2xl px-3.5 sm:px-4 py-2.5 shadow-sm ${
                        isMine
                          ? 'bg-[#711612] text-white rounded-br-sm border border-[#D4AF37]/30'
                          : 'bg-white text-slate-800 rounded-bl-sm border border-slate-200'
                      }`}
                    >
                      {!isMine && (
                        <div className="flex items-center gap-1.5 mb-1">
                          <span className="text-[11px] font-bold text-[#711612]">{msg.senderName}</span>
                          <span className={`px-1.5 py-0.2 rounded border text-[9px] font-bold uppercase ${getRoleBadgeStyle(msg.senderRole)}`}>
                            {msg.senderRole}
                          </span>
                        </div>
                      )}

                      {msg.messageType === 'audio' && msg.audioData ? (
                        <div className="space-y-1">
                          <audio controls src={msg.audioData} className="max-w-full h-9" />
                          {typeof msg.audioDuration === 'number' && msg.audioDuration > 0 && (
                            <div className={`text-[10px] ${isMine ? 'text-white/80' : 'text-slate-500'}`}>
                              Voice note &bull; {formatSeconds(msg.audioDuration)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-xs sm:text-sm whitespace-pre-wrap leading-relaxed break-words">{msg.text}</p>
                      )}

                      <div className={`text-[10px] mt-1 text-right ${isMine ? 'text-white/70' : 'text-slate-400'}`}>
                        {formatMessageTime(msg.createdAt)}
                      </div>
                    </div>
                  </div>
                </React.Fragment>
              );
            })
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Bottom Pill Composer with Text Input, Mic Voice Icon, and Green Up-Arrow Send Button */}
        <div className="p-2.5 sm:p-4 bg-[#EBEAE8]/60 border-t border-slate-200">
          <form
            onSubmit={handleSendText}
            className="w-full bg-white rounded-full border border-slate-200 shadow-sm px-3 sm:px-4 py-1.5 sm:py-2 flex items-center gap-1.5 sm:gap-2.5"
          >
            {isRecording ? (
              <div className="flex-1 flex items-center justify-between px-2">
                <div className="flex items-center gap-2.5 text-xs font-bold text-red-600">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
                  <span>Recording voice... {formatSeconds(recordSeconds)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={cancelVoiceRecording}
                    className="p-2 rounded-full text-slate-500 hover:bg-slate-100 transition"
                    title="Cancel recording"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={stopAndSendVoice}
                    disabled={sending}
                    className="w-10 h-10 rounded-full bg-[#4A8B1A] hover:bg-[#3d7415] text-white flex items-center justify-center shadow-sm transition disabled:opacity-45"
                    title="Send voice message"
                  >
                    <Square className="w-4 h-4 fill-current" />
                  </button>
                </div>
              </div>
            ) : (
              <>
                <input
                  type="text"
                  value={messageText}
                  disabled={!activeConv || sending}
                  onChange={(e) => setMessageText(e.target.value)}
                  placeholder="Write whatever you want..."
                  className="flex-1 bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none px-2 py-1"
                />

                <button
                  type="button"
                  disabled={!activeConv || sending}
                  onClick={startVoiceRecording}
                  className="w-10 h-10 rounded-full text-slate-600 hover:text-[#711612] hover:bg-slate-100 flex items-center justify-center transition disabled:opacity-40"
                  title="Record voice message"
                >
                  <Mic className="w-5 h-5" />
                </button>

                <button
                  type="submit"
                  disabled={!activeConv || sending || !messageText.trim()}
                  className="w-10 h-10 rounded-full bg-[#4A8B1A] hover:bg-[#3d7415] text-white flex items-center justify-center shadow-sm transition disabled:opacity-45 disabled:cursor-not-allowed flex-shrink-0"
                  title="Send message"
                >
                  <ArrowUp className="w-5 h-5" />
                </button>
              </>
            )}
          </form>
        </div>
      </div>
    </div>
  );
};
