import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  MessageSquare,
  Send,
  Plus,
  ArrowLeft,
  Loader2,
  AlertCircle,
  User as UserIcon,
  CheckCheck,
  Check,
} from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { messagingService } from '../../services/messagingService';
import type { ConversationItem, MessageItem } from '../../types/messaging';
import './MessagesPage.css';

function getInitials(name?: string): string {
  if (!name) return 'GL';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function formatTime(isoDate?: string): string {
  if (!isoDate) return '';
  try {
    const d = new Date(isoDate);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    if (isToday) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
  } catch {
    return '';
  }
}

function mergeMessages(existing: MessageItem[], incoming: MessageItem[]): MessageItem[] {
  const messagesById = new Map(existing.map(message => [message.id, message]));
  incoming.forEach(message => messagesById.set(message.id, message));
  return Array.from(messagesById.values()).sort(
    (left, right) =>
      new Date(left.created_at).getTime() - new Date(right.created_at).getTime()
      || left.id - right.id,
  );
}

const PAGE_SIZE = 50;

export const MessagesPage: React.FC = () => {
  const { token, user } = useAuth();
  const [searchParams] = useSearchParams();
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [activeConvId, setActiveConvId] = useState<number | null>(null);
  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [composerText, setComposerText] = useState<string>('');

  const [loadingConvs, setLoadingConvs] = useState<boolean>(true);
  const [loadingMoreConvs, setLoadingMoreConvs] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState<boolean>(false);
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [hasMoreConversations, setHasMoreConversations] = useState(false);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [sending, setSending] = useState<boolean>(false);
  const [conversationError, setConversationError] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);

  // New Chat Modal state
  const [showNewModal, setShowNewModal] = useState<boolean>(false);
  const [recipientIdInput, setRecipientIdInput] = useState<string>('');
  const [initialMsgInput, setInitialMsgInput] = useState<string>('');
  const [creatingChat, setCreatingChat] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const conversationRequestRef = useRef(0);
  const messageRequestRef = useRef(0);
  const activeConversationRef = useRef<number | null>(null);
  const messageBusyRef = useRef(false);
  const messagesRef = useRef<MessageItem[]>([]);
  const preserveScrollRef = useRef(false);

  const updateMessages = useCallback((nextMessages: MessageItem[]) => {
    messagesRef.current = nextMessages;
    setMessages(nextMessages);
  }, []);

  const scrollToBottom = () => {
    if (messagesEndRef.current && typeof messagesEndRef.current.scrollIntoView === 'function') {
      messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const loadConversations = useCallback(async (skip = 0, append = false) => {
    const requestId = ++conversationRequestRef.current;
    if (!token) {
      setConversations([]);
      setLoadingConvs(false);
      setHasMoreConversations(false);
      return;
    }

    if (append) setLoadingMoreConvs(true);
    else setLoadingConvs(true);
    setConversationError(null);

    try {
      const res = await messagingService.fetchConversations(token, skip, PAGE_SIZE);
      if (requestId === conversationRequestRef.current) {
        setConversations(current => {
          if (!append) return res.items;
          const currentIds = new Set(current.map(conversation => conversation.id));
          return [...current, ...res.items.filter(conversation => !currentIds.has(conversation.id))];
        });
        setHasMoreConversations(skip + res.items.length < res.total);
      }
    } catch (err: any) {
      if (requestId === conversationRequestRef.current) {
        setConversationError(err?.message || 'Failed to load conversations.');
      }
    } finally {
      if (requestId === conversationRequestRef.current) {
        if (append) setLoadingMoreConvs(false);
        else setLoadingConvs(false);
      }
    }
  }, [token]);

  const loadMessages = useCallback(async (
    convId: number,
    skip = 0,
    append = false,
    background = false,
  ) => {
    if (!token) return;
    if (messageBusyRef.current) return;
    messageBusyRef.current = true;
    const requestId = ++messageRequestRef.current;
    if (!background) {
      if (append) setLoadingOlderMessages(true);
      else {
        setLoadingMessages(true);
        updateMessages([]);
      }
      setMessageError(null);
    }

    try {
      const res = await messagingService.fetchMessages(token, convId, skip, PAGE_SIZE, true);
      if (requestId === messageRequestRef.current && activeConversationRef.current === convId) {
        const nextMessages = append || background
          ? mergeMessages(messagesRef.current, res.items)
          : res.items;
        if (append) preserveScrollRef.current = true;
        updateMessages(nextMessages);
        setHasMoreMessages(nextMessages.length < res.total);
        setMessageError(null);
        setConversations(prev => prev.map(conversation => (
          conversation.id === convId
            ? {
                ...conversation,
                unread_count: res.unread_count,
                ...(res.items.length > 0
                  ? { last_message: res.items[res.items.length - 1], updated_at: res.items[res.items.length - 1].created_at }
                  : {}),
              }
            : conversation
        )));
      }
    } catch (err: any) {
      if (requestId === messageRequestRef.current && activeConversationRef.current === convId) {
        setMessageError(err?.message || 'Failed to load messages.');
      }
    } finally {
      if (requestId === messageRequestRef.current) {
        messageBusyRef.current = false;
        if (!background) {
          if (append) setLoadingOlderMessages(false);
          else setLoadingMessages(false);
        }
      }
    }
  }, [token, updateMessages]);

  // Initial load
  useEffect(() => {
    void loadConversations();
    return () => {
      conversationRequestRef.current += 1;
    };
  }, [loadConversations]);

  // REST polling refreshes the latest page; no WebSocket connection is used.
  useEffect(() => {
    if (!activeConvId || !token) return;
    void loadMessages(activeConvId);

    const interval = setInterval(() => {
      void loadMessages(activeConvId, 0, false, true);
    }, 8000);

    return () => {
      clearInterval(interval);
      messageRequestRef.current += 1;
      messageBusyRef.current = false;
    };
  }, [activeConvId, token, loadMessages]);

  useEffect(() => {
    if (preserveScrollRef.current) {
      preserveScrollRef.current = false;
      return;
    }
    scrollToBottom();
  }, [messages]);

  const handleSelectConv = useCallback((convId: number) => {
    activeConversationRef.current = convId;
    messageRequestRef.current += 1;
    messageBusyRef.current = false;
    updateMessages([]);
    setHasMoreMessages(false);
    setMessageError(null);
    setSendError(null);
    setActiveConvId(convId);
  }, [updateMessages]);

  useEffect(() => {
    const conversationId = Number(searchParams.get('conversationId'));
    if (
      !loadingConvs
      && Number.isSafeInteger(conversationId)
      && conversationId > 0
      && conversations.some(conversation => conversation.id === conversationId)
      && activeConvId !== conversationId
    ) {
      handleSelectConv(conversationId);
    }
  }, [activeConvId, conversations, handleSelectConv, loadingConvs, searchParams]);

  const handleBackToConversations = () => {
    activeConversationRef.current = null;
    messageRequestRef.current += 1;
    messageBusyRef.current = false;
    setActiveConvId(null);
    updateMessages([]);
  };

  const handleLoadOlderMessages = () => {
    if (activeConvId) {
      void loadMessages(activeConvId, messagesRef.current.length, true);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = composerText.trim();
    const conversationId = activeConvId;
    if (!token || !conversationId || !body || sending) return;

    setSending(true);
    setSendError(null);
    try {
      const newMsg = await messagingService.sendMessage(token, conversationId, body);
      if (activeConversationRef.current !== conversationId) return;
      updateMessages(mergeMessages(messagesRef.current, [newMsg]));
      setComposerText('');
      // Update snippet in conversation list
      setConversations(prev =>
        prev.map(c =>
          c.id === conversationId
            ? { ...c, last_message: newMsg, updated_at: newMsg.created_at }
            : c,
        ),
      );
    } catch (err: any) {
      setSendError(err?.message || 'Failed to send message.');
    } finally {
      setSending(false);
    }
  };

  const handleCreateChat = async (e: React.FormEvent) => {
    e.preventDefault();
    const rId = Number(recipientIdInput);
    if (!token || !Number.isSafeInteger(rId) || rId <= 0 || creatingChat) return;

    setCreatingChat(true);
    setModalError(null);
    try {
      const conv = await messagingService.createConversation(token, {
        recipient_id: rId,
        initial_message: initialMsgInput.trim() || undefined,
      });
      setShowNewModal(false);
      setRecipientIdInput('');
      setInitialMsgInput('');
      setConversations(current => [conv, ...current.filter(item => item.id !== conv.id)]);
      await loadConversations();
      handleSelectConv(conv.id);
    } catch (err: any) {
      setModalError(err?.message || 'Failed to initiate conversation.');
    } finally {
      setCreatingChat(false);
    }
  };

  const activeConv = conversations.find(c => c.id === activeConvId);
  const partner = activeConv?.participants.find(p => p.user_id !== user?.id);

  return (
    <div className={`messages-page-wrapper`}>
      <div className="messages-header-top" style={{ marginBottom: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0, color: 'var(--color-text-primary)' }}>
              Direct Messages
            </h1>
            <p style={{ fontSize: '0.875rem', color: 'var(--color-text-secondary)', margin: '2px 0 0 0' }}>
              Secure messaging with platform collectors, citizens, and administrators.
            </p>
          </div>
          <button
            className="btn btn-primary btn-sm"
            onClick={() => setShowNewModal(true)}
            aria-label="Start new conversation"
          >
            <Plus size={16} style={{ marginRight: '4px' }} />
            New Chat
          </button>
        </div>
      </div>

      {conversationError && (
        <div className="alert alert-danger" style={{ marginBottom: '1rem' }} role="alert">
          <AlertCircle size={16} style={{ marginRight: '6px' }} />
          <span>{conversationError}</span>
          <button className="btn btn-ghost btn-sm" onClick={() => void loadConversations()} style={{ marginLeft: 'auto' }}>
            Retry
          </button>
        </div>
      )}

      <div className={`messages-container ${activeConvId ? 'has-active-chat' : ''}`}>
        {/* Sidebar Conversations List */}
        <div className="messages-sidebar">
          <div className="messages-sidebar-header">
            <div className="messages-sidebar-title">
              <MessageSquare size={18} />
              <span>Conversations ({conversations.length})</span>
            </div>
          </div>

          <div className="messages-conv-list" role="list">
            {loadingConvs ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8' }}>
                Loading conversations...
              </div>
            ) : conversationError && conversations.length === 0 ? null : conversations.length === 0 ? (
              <div style={{ padding: '2rem', textAlign: 'center', color: '#94a3b8', fontSize: '0.875rem' }}>
                No active conversations yet. Click "New Chat" to start messaging.
              </div>
            ) : (
              conversations.map(conv => {
                const pUser = conv.participants.find(p => p.user_id !== user?.id);
                const isActive = conv.id === activeConvId;

                return (
                  <div
                    key={conv.id}
                    className={`conv-item ${isActive ? 'active' : ''}`}
                    onClick={() => handleSelectConv(conv.id)}
                    role="listitem"
                    tabIndex={0}
                    onKeyDown={e => {
                      if (e.key === 'Enter' || e.key === ' ') handleSelectConv(conv.id);
                    }}
                    data-testid="conversation-item"
                  >
                    <div className="conv-avatar">{getInitials(pUser?.name || conv.title || 'Chat')}</div>
                    <div className="conv-info">
                      <div className="conv-header-line">
                        <span className="conv-name">{pUser?.name || conv.title || 'Direct Chat'}</span>
                        <span className="conv-time">{formatTime(conv.updated_at)}</span>
                      </div>
                      <div className="conv-snippet">
                        {conv.last_message?.body || 'No messages yet.'}
                      </div>
                    </div>
                    {conv.unread_count > 0 && (
                      <span className="conv-unread-badge">{conv.unread_count}</span>
                    )}
                  </div>
                );
              })
            )}
            {!loadingConvs && hasMoreConversations && (
              <button
                type="button"
                className="messages-load-more"
                onClick={() => void loadConversations(conversations.length, true)}
                disabled={loadingMoreConvs}
              >
                {loadingMoreConvs ? 'Loading...' : 'Load more conversations'}
              </button>
            )}
          </div>
        </div>

        {/* Main Conversation Stream */}
        <div className="messages-main">
          {activeConv ? (
            <>
              {/* Chat Header */}
              <div className="messages-chat-header">
                <div className="chat-header-info">
                  <button
                    className="btn btn-ghost btn-sm mobile-back-btn"
                    onClick={handleBackToConversations}
                    aria-label="Back to conversations"
                  >
                    <ArrowLeft size={18} />
                  </button>
                  <div className="conv-avatar" style={{ width: 36, height: 36, fontSize: '0.8125rem' }}>
                    {getInitials(partner?.name || activeConv.title || 'Chat')}
                  </div>
                  <div>
                    <div className="chat-partner-name">{partner?.name || activeConv.title || 'Direct Conversation'}</div>
                    {partner?.role && (
                      <span className="chat-partner-role">{partner.role}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Message Stream */}
              <div className="messages-stream" role="log" aria-label="Message stream">
                {messageError && (
                  <div className="alert alert-danger messages-inline-error" role="alert">
                    <span>{messageError}</span>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => activeConvId && void loadMessages(activeConvId)}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {loadingMessages ? (
                  <div style={{ textAlign: 'center', padding: '2rem', color: '#94a3b8' }}>
                    Loading message history...
                  </div>
                ) : messages.length === 0 && messageError ? null : messages.length === 0 ? (
                  <div className="messages-empty-pane">
                    <MessageSquare size={36} />
                    <p>No messages in this conversation yet. Send a message to start chatting.</p>
                  </div>
                ) : (
                  <>
                    {hasMoreMessages && (
                      <button
                        type="button"
                        className="messages-load-older"
                        onClick={handleLoadOlderMessages}
                        disabled={loadingOlderMessages}
                      >
                        {loadingOlderMessages ? 'Loading earlier messages...' : 'Load older messages'}
                      </button>
                    )}
                    {messages.map(msg => {
                      const isMine = msg.sender_id === user?.id;
                      return (
                        <div
                          key={msg.id}
                          className={`message-bubble-wrap ${isMine ? 'sent' : 'received'}`}
                          data-testid="message-bubble"
                        >
                          {!isMine && <span className="message-sender-tag">{msg.sender_name}</span>}
                          <div className="message-bubble">
                            <div>{msg.body}</div>
                            <div className="message-meta">
                              <span>{formatTime(msg.created_at)}</span>
                              {isMine && (
                                <span>
                                  {msg.is_read ? <CheckCheck size={12} /> : <Check size={12} />}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Message Composer */}
              {sendError && (
                <div className="alert alert-danger messages-inline-error" role="alert">
                  <span>{sendError}</span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setSendError(null)}
                  >
                    Dismiss
                  </button>
                </div>
              )}
              <form className="messages-composer" onSubmit={handleSendMessage}>
                <input
                  type="text"
                  className="composer-input"
                  placeholder="Type a message..."
                  value={composerText}
                  onChange={e => setComposerText(e.target.value)}
                  disabled={sending}
                  aria-label="Type your message"
                />
                <button
                  type="submit"
                  className="composer-send-btn"
                  disabled={sending || !composerText.trim()}
                  aria-label="Send message"
                >
                  {sending ? <Loader2 size={18} className="spin" /> : <Send size={18} />}
                </button>
              </form>
            </>
          ) : (
            <div className="messages-empty-pane">
              <MessageSquare size={48} style={{ marginBottom: '1rem', color: '#94a3b8' }} />
              <h3>Select a Conversation</h3>
              <p>Choose an existing thread from the left or click "New Chat" to initiate messaging.</p>
            </div>
          )}
        </div>
      </div>

      {/* New Conversation Modal */}
      {showNewModal && (
        <div className="profile-modal-overlay" role="dialog" aria-modal="true" aria-labelledby="new-chat-modal-title">
          <div className="profile-modal" style={{ maxWidth: 450 }}>
            <div className="profile-modal__header">
              <h3 id="new-chat-modal-title">
                <UserIcon size={18} style={{ marginRight: '6px' }} />
                Initiate Direct Conversation
              </h3>
              <button
                type="button"
                className="profile-modal__close"
                onClick={() => setShowNewModal(false)}
                aria-label="Close modal"
              >
                &times;
              </button>
            </div>

            <form onSubmit={handleCreateChat} className="profile-modal__body">
              {modalError && (
                <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>
                  {modalError}
                </div>
              )}

              <div className="profile-form-field">
                <label className="profile-form-label" htmlFor="recipient-id">Recipient User ID</label>
                <input
                  id="recipient-id"
                  type="number"
                  className="profile-form-input"
                  placeholder="Enter User ID (e.g. 2 for Collector)"
                  value={recipientIdInput}
                  onChange={e => setRecipientIdInput(e.target.value)}
                  required
                />
                <span className="profile-form-hint">
                  {user?.role === 'CITIZEN'
                    ? 'Citizens can message active Collectors or Admins.'
                    : user?.role === 'COLLECTOR'
                    ? 'Collectors can message Citizens or Admins.'
                    : 'Administrators can message any user.'}
                </span>
              </div>

              <div className="profile-form-field">
                <label className="profile-form-label" htmlFor="initial-msg">Initial Message (Optional)</label>
                <textarea
                  id="initial-msg"
                  className="profile-form-input"
                  rows={3}
                  placeholder="Type an optional initial message..."
                  value={initialMsgInput}
                  onChange={e => setInitialMsgInput(e.target.value)}
                  maxLength={2000}
                />
              </div>

              <div className="profile-modal__actions">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowNewModal(false)}
                  disabled={creatingChat}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={creatingChat || !recipientIdInput}>
                  {creatingChat ? 'Starting...' : 'Start Chat'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
