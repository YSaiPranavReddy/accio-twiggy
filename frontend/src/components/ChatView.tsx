import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  Sparkles,
  User as UserIcon,
  Volume2,
  VolumeX,
  Wrench,
} from "lucide-react";
import {
  api,
  getStoredSessionId,
  setStoredSessionId,
  streamChat,
  streamConfirm,
  subscribeOrderStream,
} from "../api";
import type {
  CartData,
  ChatMessage,
  ConstraintTrackerState,
  OrderData,
  RecommendationCard,
  ToolTraceEntry,
  User,
} from "../types";
import { RecommendationCards } from "./RecommendationCards";

interface Props {
  user: User;
  llmConfigured: boolean;
  onCartUpdate: (cart: CartData) => void;
  onOrderUpdate: (order: OrderData) => void;
  onConstraintsUpdate: (constraints: ConstraintTrackerState) => void;
}

const STARTER_PROMPTS = [
  "Order something spicy under ₹300 in 30 min",
  "Get me a light lunch under ₹350",
  "I want prawn curry",
  "Something nice",
  "Order from Spice House 7",
  "Koi spicy veg biryani batao under 400",
];

function findLastPendingIndex(trace: ToolTraceEntry[], name: string): number {
  for (let i = trace.length - 1; i >= 0; i--) {
    if (trace[i].name === name && trace[i].pending) return i;
  }
  return -1;
}

function renderRichText(text: string): React.ReactNode {
  const lines = text.split("\n");
  return lines.map((line, li) => {
    const parts = line.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return (
      <span key={li} className="block min-h-[1em]">
        {parts.map((part, pi) => {
          if (part.startsWith("**") && part.endsWith("**")) {
            return (
              <strong key={pi} className="font-semibold">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith("`") && part.endsWith("`")) {
            return (
              <code key={pi} className="bg-stone-100 text-brand-700 px-1.5 py-0.5 rounded text-xs font-mono">
                {part.slice(1, -1)}
              </code>
            );
          }
          return <React.Fragment key={pi}>{part}</React.Fragment>;
        })}
      </span>
    );
  });
}

const ToolTraceBlock: React.FC<{ trace: ToolTraceEntry[] }> = ({ trace }) => {
  const [open, setOpen] = useState(false);
  if (!trace.length) return null;
  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-ink-500 hover:text-brand-600 bg-stone-100 hover:bg-brand-50 px-2.5 py-1 rounded-full transition"
      >
        <Wrench className="w-3 h-3" />
        {trace.length} MCP tool call{trace.length > 1 ? "s" : ""}
        {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
      </button>
      {open && (
        <div className="mt-2 space-y-1.5 bg-stone-950 text-stone-100 rounded-xl p-3 text-[11px] font-mono overflow-x-auto">
          {trace.map((t, idx) => (
            <div key={idx} className="border-b border-stone-800 last:border-0 pb-2 last:pb-0">
              <div className="flex items-center justify-between gap-2 text-amber-300 font-semibold">
                <span>
                  {t.pending ? "⏳ " : "✓ "}
                  {t.name}({JSON.stringify(t.args)})
                </span>
                {t.latency_ms !== undefined && <span className="text-stone-400">{t.latency_ms}ms</span>}
              </div>
              {t.result && (
                <pre className="text-stone-300/90 mt-1 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
                  {JSON.stringify(t.result, null, 2)}
                </pre>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export const OrderCardInline: React.FC<{ order: OrderData; onCancel?: (id: string) => void }> = ({ order, onCancel }) => {
  const stages = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];
  const isCancelled = order.status === "CANCELLED";
  return (
    <div className="mt-3 rounded-2xl border border-stone-200 bg-white p-4 shadow-sm space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-xs font-semibold text-ink-500 uppercase tracking-wide">Live Order Status</p>
          <p className="text-sm font-bold text-ink-900">{order.restaurant_name}</p>
        </div>
        <span
          className={`text-[11px] font-bold px-2.5 py-1 rounded-full ${
            isCancelled
              ? "bg-red-50 text-red-700"
              : order.status === "DELIVERED"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-brand-50 text-brand-600"
          }`}
        >
          {order.status.replace(/_/g, " ")}
        </span>
      </div>

      {!isCancelled && (
        <div>
          <div className="h-2 bg-stone-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-brand-400 to-brand-600 transition-all duration-500"
              style={{ width: `${Math.max(8, order.progress_pct)}%` }}
            />
          </div>
          <div className="flex justify-between mt-1.5 text-[9px] font-semibold text-ink-500">
            {stages.map((s) => (
              <span key={s} className={order.status === s ? "text-brand-600 font-bold" : ""}>
                {s.replace(/_/g, " ").slice(0, 9)}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between text-xs text-ink-500 pt-1 border-t border-stone-100">
        <span>
          ₹{order.total} · {isCancelled ? "Cancelled" : `ETA ~${order.remaining_eta_minutes} min`}
        </span>
        {order.can_cancel && onCancel && (
          <button
            onClick={() => onCancel(order.order_id)}
            className="text-red-600 hover:underline font-semibold"
          >
            Cancel Order
          </button>
        )}
      </div>
    </div>
  );
};

export const ChatView: React.FC<Props> = ({
  user,
  llmConfigured,
  onCartUpdate,
  onOrderUpdate,
  onConstraintsUpdate,
}) => {
  const [sessionId, setSessionId] = useState<string | null>(() => getStoredSessionId());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [todSuggestion, setTodSuggestion] = useState<{
    slot: string;
    label: string;
    suggested_prompt: string;
    recommendations: RecommendationCard[];
  } | null>(null);
  const [input, setInput] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [listening, setListening] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const abortRefs = useRef<AbortController[]>([]);
  const hydratedRef = useRef(false);

  // Persist & hydrate active chat session across page reloads
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    const savedId = getStoredSessionId();
    if (!savedId) return;
    api
      .getChatSession(savedId)
      .then((res) => {
        setSessionId(res.session.id);
        const restored: ChatMessage[] = res.messages.map((m, idx) => {
          const isLastAssistant =
            m.role === "assistant" && idx === res.messages.length - 1;
          return {
            id: m.id,
            role: m.role,
            content: m.content,
            tool_trace: m.tool_trace || [],
            meta: m.meta || {},
            recommendations: Array.isArray(m.meta?.recommendations)
              ? (m.meta.recommendations as RecommendationCard[])
              : undefined,
            pendingConfirmation:
              isLastAssistant && res.session.has_pending_confirmation
                ? {
                    confirmation_id: null,
                    requires_high_value_ack: res.session.requires_high_value_ack,
                    summary: res.session.pending_summary,
                  }
                : null,
          };
        });
        setMessages(restored);
        api.getConstraints(res.session.id).then(onConstraintsUpdate).catch(() => {});
      })
      .catch(() => {
        setStoredSessionId(null);
        setSessionId(null);
      });
  }, [onConstraintsUpdate]);

  // Bonus: fetch live weather-aware suggestions (Open-Meteo, falls back gracefully to IST time-of-day)
  useEffect(() => {
    api
      .getWeatherSuggestions()
      .then((res) =>
        setTodSuggestion({
          slot: res.mood,
          label: res.label,
          suggested_prompt: res.suggested_prompt,
          recommendations: res.recommendations,
        }),
      )
      .catch(() => {
        api.getTimeOfDaySuggestions().then(setTodSuggestion).catch(() => {});
      });
  }, [user.city, user.diet]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  useEffect(() => {
    return () => {
      abortRefs.current.forEach((c) => c.abort());
    };
  }, []);

  const attachOrderStream = (msgId: string, orderId: string) => {
    const ctrl = new AbortController();
    abortRefs.current.push(ctrl);
    subscribeOrderStream(
      orderId,
      (updated) => {
        onOrderUpdate(updated);
        setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, order: updated } : m)));
      },
      ctrl.signal,
    );
  };

  const maybeSpeak = (text: string) => {
    if (!speakReplies || typeof window === "undefined" || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const plain = text.replace(/[*`#]/g, "");
      const utter = new SpeechSynthesisUtterance(plain);
      utter.rate = 1.05;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore TTS failures
    }
  };

  const sendMessage = async (textOverride?: string) => {
    const msg = (textOverride ?? input).trim();
    if (!msg || streaming) return;
    if (!textOverride) setInput("");

    const userMsgId = `u-${Date.now()}`;
    const aiMsgId = `a-${Date.now()}`;

    setMessages((prev) => [
      ...prev.map((m) => ({ ...m, pendingConfirmation: null })),
      { id: userMsgId, role: "user", content: msg, tool_trace: [] },
      { id: aiMsgId, role: "assistant", content: "", tool_trace: [] },
    ]);
    setStreaming(true);

    let fullText = "";
    try {
      await streamChat(
        { session_id: sessionId, message: msg },
        {
          onEvent: (event, data) => {
            if (event === "session") {
              setSessionId(data.session_id);
              setStoredSessionId(data.session_id);
            } else if (event === "tool_call") {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === aiMsgId
                    ? { ...m, tool_trace: [...m.tool_trace, { name: data.name, args: data.args, pending: true }] }
                    : m,
                ),
              );
            } else if (event === "tool_result") {
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.id !== aiMsgId) return m;
                  const trace = [...m.tool_trace];
                  const lastIdx = findLastPendingIndex(trace, data.name);
                  if (lastIdx >= 0) {
                    trace[lastIdx] = {
                      ...trace[lastIdx],
                      result: data.result,
                      latency_ms: data.latency_ms,
                      pending: false,
                    };
                  }
                  return { ...m, tool_trace: trace };
                }),
              );
            } else if (event === "cart") {
              onCartUpdate(data as CartData);
            } else if (event === "constraints") {
              onConstraintsUpdate(data as ConstraintTrackerState);
            } else if (event === "recommendations") {
              const items = (data?.items || []) as RecommendationCard[];
              setMessages((prev) =>
                prev.map((m) => (m.id === aiMsgId ? { ...m, recommendations: items } : m)),
              );
            } else if (event === "token") {
              fullText += data.text || "";
              setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, content: fullText } : m)));
            } else if (event === "confirmation_required") {
              setMessages((prev) =>
                prev.map((m) => (m.id === aiMsgId ? { ...m, pendingConfirmation: data } : m)),
              );
            } else if (event === "order_status") {
              const order = data as OrderData;
              onOrderUpdate(order);
              setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, order } : m)));
              attachOrderStream(aiMsgId, order.order_id);
            }
          },
        },
      );
      if (fullText) maybeSpeak(fullText);
    } catch (err: any) {
      setMessages((prev) =>
        prev.map((m) => (m.id === aiMsgId ? { ...m, content: `Error: ${err.message}` } : m)),
      );
    } finally {
      setStreaming(false);
    }
  };

  const handleConfirmButton = async () => {
    if (!sessionId || streaming) return;
    const aiMsgId = `a-${Date.now()}`;
    setMessages((prev) => [
      ...prev.map((m) => ({ ...m, pendingConfirmation: null })),
      { id: aiMsgId, role: "assistant", content: "", tool_trace: [] },
    ]);
    setStreaming(true);
    let fullText = "";
    try {
      await streamConfirm(sessionId, {
        onEvent: (event, data) => {
          if (event === "tool_call") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === aiMsgId
                  ? { ...m, tool_trace: [...m.tool_trace, { name: data.name, args: data.args, pending: true }] }
                  : m,
              ),
            );
          } else if (event === "tool_result") {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== aiMsgId) return m;
                const trace = [...m.tool_trace];
                const lastIdx = findLastPendingIndex(trace, data.name);
                if (lastIdx >= 0) {
                  trace[lastIdx] = { ...trace[lastIdx], result: data.result, latency_ms: data.latency_ms, pending: false };
                }
                return { ...m, tool_trace: trace };
              }),
            );
          } else if (event === "token") {
            fullText += data.text || "";
            setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, content: fullText } : m)));
          } else if (event === "cart") {
            onCartUpdate(data as CartData);
          } else if (event === "confirmation_required") {
            setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, pendingConfirmation: data } : m)));
          } else if (event === "order_status") {
            const order = data as OrderData;
            onOrderUpdate(order);
            setMessages((prev) => prev.map((m) => (m.id === aiMsgId ? { ...m, order } : m)));
            attachOrderStream(aiMsgId, order.order_id);
          }
        },
      });
      if (fullText) maybeSpeak(fullText);
    } finally {
      setStreaming(false);
    }
  };

  const handleCancelConfirmation = async () => {
    if (!sessionId) return;
    await api.cancelPendingConfirmation(sessionId);
    setMessages((prev) => [
      ...prev.map((m) => ({ ...m, pendingConfirmation: null })),
      {
        id: `a-${Date.now()}`,
        role: "assistant",
        content: "Confirmation cancelled — your cart is still intact. What would you like to tweak?",
        tool_trace: [],
      },
    ]);
  };

  const handleCancelOrder = async (orderId: string) => {
    try {
      const updated = await api.cancelOrder(orderId);
      onOrderUpdate(updated);
      setMessages((prev) => prev.map((m) => (m.order?.order_id === orderId ? { ...m, order: updated } : m)));
    } catch (err: any) {
      alert(err.message);
    }
  };

  const toggleVoice = () => {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) {
      alert("Voice input requires Chrome or Edge (Web Speech API).");
      return;
    }
    if (listening) {
      setListening(false);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    setListening(true);
    rec.onresult = (e: any) => {
      const transcript = e.results?.[0]?.[0]?.transcript;
      if (transcript) setInput(transcript);
      setListening(false);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    rec.start();
  };

  return (
    <div className="flex flex-col h-full">
      {!llmConfigured && (
        <div className="mx-5 mt-4 bg-amber-50 border border-amber-200 rounded-xl px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-amber-600" />
          <span>
            LLM key not configured in <code className="bg-amber-100 px-1 rounded">backend/.env</code> — add{" "}
            <code className="bg-amber-100 px-1 rounded">GEMINI_API_KEY</code> or{" "}
            <code className="bg-amber-100 px-1 rounded">GROQ_API_KEY</code> to enable AI chat. Browse &amp; Cart work live!
          </span>
        </div>
      )}

      <div className="flex-1 overflow-y-auto scrollbar-thin px-4 md:px-6 py-5 space-y-5">
        {messages.length === 0 ? (
          <div className="max-w-3xl mx-auto py-8 text-center">
            <div className="w-16 h-16 rounded-3xl bg-gradient-to-br from-brand-500 via-orange-500 to-amber-500 text-white flex items-center justify-center mx-auto mb-5 shadow-glow">
              <Sparkles className="w-8 h-8" />
            </div>
            <h2 className="text-2xl md:text-3xl font-extrabold tracking-tight text-ink-900">
              What are you craving in {user.city}?
            </h2>
            <p className="text-sm text-ink-500 mt-2.5 max-w-lg mx-auto leading-relaxed">
              Every recommendation is filtered by your{" "}
              <span className="font-bold text-emerald-700 capitalize">{user.diet}</span> diet
              {user.allergens.length > 0 ? (
                <>
                  {" "}
                  and blocks{" "}
                  <span className="font-bold text-red-600">{user.allergens.map((a) => a.replace("_", " ")).join(", ")}</span>
                </>
              ) : null}
              . Orders always wait for your confirmation.
            </p>
            <div className="grid sm:grid-cols-2 gap-2.5 mt-7 text-left max-w-2xl mx-auto">
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  onClick={() => sendMessage(p)}
                  className="group px-4 py-3 rounded-2xl bg-white border border-stone-200/90 hover:border-brand-300 hover:bg-brand-50/40 hover:-translate-y-0.5 text-xs font-semibold text-ink-700 transition-all text-left shadow-soft hover:shadow-card flex items-center justify-between gap-2"
                >
                  <span>“{p}”</span>
                  <span className="text-brand-400 opacity-0 group-hover:opacity-100 transition text-sm shrink-0">→</span>
                </button>
              ))}
            </div>

            {todSuggestion && todSuggestion.recommendations.length > 0 && (
              <div className="mt-8 text-left bg-gradient-to-br from-orange-50/80 to-amber-50/40 border border-orange-100 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <p className="text-xs font-extrabold text-brand-700">
                    {todSuggestion.label}
                  </p>
                  <button
                    type="button"
                    onClick={() => sendMessage(todSuggestion.suggested_prompt)}
                    className="text-[11px] font-bold text-brand-600 hover:underline"
                  >
                    Ask Genie →
                  </button>
                </div>
                <RecommendationCards
                  cards={todSuggestion.recommendations}
                  onAddToCart={async (card) => {
                    const updated = await api.setCartItem(card.dish_id, card.quantity || 1);
                    onCartUpdate(updated);
                  }}
                  onShowAlternatives={(card) => {
                    sendMessage(`Show me safe alternatives to ${card.dish_name}`);
                  }}
                />
              </div>
            )}
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              {m.role === "assistant" && (
                <div className="w-8 h-8 rounded-xl bg-brand-500 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
                  <Bot className="w-4 h-4" />
                </div>
              )}
              <div className={`max-w-[82%] ${m.role === "user" ? "order-first" : ""}`}>
                {m.role === "assistant" && <ToolTraceBlock trace={m.tool_trace} />}
                <div
                  className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === "user"
                      ? "bg-ink-900 text-white rounded-tr-sm"
                      : "bg-white border border-stone-200/80 text-ink-900 rounded-tl-sm shadow-sm"
                  }`}
                >
                  {m.content ? (
                    renderRichText(m.content)
                  ) : streaming && m.role === "assistant" ? (
                    <span className="inline-flex items-center gap-1.5 text-ink-500 text-xs">
                      <span className="w-2 h-2 rounded-full bg-brand-500 animate-pulse" /> Thinking...
                    </span>
                  ) : null}

                  {m.pendingConfirmation && (
                    <div className="mt-3 pt-3 border-t border-stone-100 space-y-2.5">
                      <p className="text-xs font-bold text-ink-700">
                        {m.pendingConfirmation.requires_high_value_ack
                          ? "⚠️ Order exceeds ₹2,000 — please explicitly acknowledge first"
                          : "Ready to confirm and place this order?"}
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={handleConfirmButton}
                          disabled={streaming}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          {m.pendingConfirmation.requires_high_value_ack ? "Acknowledge (>₹2,000)" : "Confirm Order"}
                        </button>
                        <button
                          onClick={handleCancelConfirmation}
                          disabled={streaming}
                          className="py-2 px-3 rounded-xl bg-stone-100 hover:bg-stone-200 text-ink-700 text-xs font-semibold transition"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {m.order && <OrderCardInline order={m.order} onCancel={handleCancelOrder} />}
                {m.recommendations && m.recommendations.length > 0 && (
                  <RecommendationCards
                    cards={m.recommendations}
                    onAddToCart={async (card) => {
                      const updated = await api.setCartItem(card.dish_id, card.quantity || 1);
                      onCartUpdate(updated);
                    }}
                    onShowAlternatives={(card) => {
                      sendMessage(`Show me safe alternatives to ${card.dish_name} from another dish or restaurant`);
                    }}
                  />
                )}
              </div>
              {m.role === "user" && (
                <div className="w-8 h-8 rounded-xl bg-stone-200 text-ink-700 flex items-center justify-center shrink-0 mt-0.5">
                  <UserIcon className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Composer */}
      <div className="px-4 md:px-6 py-4 border-t border-stone-200/70 glass-bar">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendMessage();
          }}
          className="max-w-4xl mx-auto flex items-center gap-2 bg-white border border-stone-200 shadow-soft focus-within:border-brand-500 focus-within:ring-4 focus-within:ring-brand-100/80 rounded-2xl px-3 py-2 transition"
        >
          <button
            type="button"
            onClick={toggleVoice}
            className={`p-2 rounded-xl transition ${
              listening ? "bg-red-500 text-white animate-pulse" : "text-ink-500 hover:bg-stone-200/70"
            }`}
            title="Voice ordering (Speech-to-Text)"
          >
            {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Try: 'spicy veg under ₹300 in 30 min' or 'make it two'..."
            className="flex-1 bg-transparent outline-none text-sm text-ink-900 placeholder:text-ink-300"
          />
          <button
            type="button"
            onClick={() => setSpeakReplies((s) => !s)}
            className={`p-2 rounded-xl transition ${
              speakReplies ? "text-brand-600 bg-brand-50" : "text-ink-500 hover:bg-stone-200/70"
            }`}
            title="Toggle spoken replies"
          >
            {speakReplies ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="submit"
            disabled={streaming || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-50 text-white text-sm font-bold transition"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
