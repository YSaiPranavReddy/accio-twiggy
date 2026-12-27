import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Mic,
  MicOff,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  User as UserIcon,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from "lucide-react";
import {
  api,
  getStoredSessionId,
  setStoredSessionId,
  streamChat,
  streamConfirm,
  subscribeOrderStream,
} from "../api";
import {
  appendTranscript,
  formatReplyForSpeech,
  getStoredVoiceLanguage,
  pickSynthesisVoice,
  setStoredVoiceLanguage,
  splitSpeechChunks,
  useVoiceInput,
  type VoiceLanguage,
} from "../hooks/useVoiceInput";
import type {
  CartData,
  ChatMessage,
  ConstraintTrackerState,
  ExecutionTimelineStep,
  OrderData,
  RecommendationCard,
  ToolTraceEntry,
  User,
} from "../types";
import { RecommendationCards } from "./RecommendationCards";

interface Props {
  user: User;
  llmConfigured: boolean;
  active?: boolean;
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

const ToolTraceBlock: React.FC<{ trace: ToolTraceEntry[]; meta?: Record<string, unknown> }> = ({ trace, meta }) => {
  const [open, setOpen] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const timeline = (Array.isArray(meta?.execution_timeline) ? meta?.execution_timeline : []) as ExecutionTimelineStep[];
  if (!trace.length && !timeline.length) return null;

  const provider = typeof meta?.provider === "string" ? meta.provider : null;
  const latencyMs = typeof meta?.latency_ms === "number" ? meta.latency_ms : null;
  const ttftMs = typeof meta?.ttft_ms === "number" ? meta.ttft_ms : null;
  const costUsd = typeof meta?.llm_cost_usd === "number" ? meta.llm_cost_usd : typeof meta?.cost_usd === "number" ? meta.cost_usd : null;
  const cacheHits = typeof meta?.cache_hits === "number" ? meta.cache_hits : 0;
  const fallbackUsed = Boolean(meta?.fallback_used);
  const fallbackReason = typeof meta?.fallback_reason === "string" ? meta.fallback_reason : null;
  const toolCount = typeof meta?.tool_calls === "number" ? meta.tool_calls : trace.length;

  return (
    <div className="mb-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold text-forest-900 hover:text-forest-950 bg-white border border-gold-300/80 hover:border-gold-500 px-2.5 py-1 rounded-full shadow-soft transition"
      >
        <Wrench className="w-3 h-3 text-gold-600" />
        <span>
          {timeline.length > 0
            ? `Execution timeline · ${timeline.length} steps`
            : `${trace.length} MCP tool call${trace.length > 1 ? "s" : ""}`}
        </span>
        {latencyMs !== null && (
          <span className="text-[10px] font-mono text-silver-500 tabular-nums">
            · {latencyMs >= 1000 ? `${(latencyMs / 1000).toFixed(1)}s` : `${latencyMs}ms`}
          </span>
        )}
        {open ? <ChevronDown className="w-3 h-3 text-gold-700" /> : <ChevronRight className="w-3 h-3 text-gold-700" />}
      </button>

      {open && (
        <div className="mt-2 rounded-2xl bg-[#fdfcf9] border border-gold-300/80 p-3.5 shadow-soft space-y-3 animate-fade-up">
          {/* Expandable numbered execution timeline */}
          {timeline.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-[9.5px] font-bold tracking-[0.16em] uppercase text-gold-700">
                Live Agent Execution Timeline
              </p>
              <div className="divide-y divide-silver-100 rounded-xl border border-silver-200 bg-white overflow-hidden">
                {timeline.map((s) => (
                  <div key={s.step} className="px-3 py-2 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10px] font-bold text-silver-400 w-4 shrink-0 tabular-nums">
                        {s.step}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold text-forest-950 leading-tight">{s.label}</p>
                        {s.detail && <p className="text-[10px] text-silver-500 truncate mt-0.5">{s.detail}</p>}
                      </div>
                    </div>
                    <span className="text-xs shrink-0" title={s.status}>
                      {s.status === "done" ? "✅" : s.status === "pending" ? "⏳" : "⛔"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Actual execution metrics */}
          {meta && (provider || latencyMs !== null || costUsd !== null) && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2 border-t border-gold-200/60 text-[10px] tabular-nums">
              <div className="rounded-lg bg-forest-50/70 border border-forest-200/60 px-2.5 py-1.5">
                <p className="text-silver-500 uppercase tracking-wider font-bold text-[8.5px]">Model Used</p>
                <p className="font-mono font-semibold text-forest-950 truncate mt-0.5">
                  {provider === "local:rules" ? "Essential Mode" : (provider || "—").split(":").pop()}
                </p>
              </div>
              <div className="rounded-lg bg-forest-50/70 border border-forest-200/60 px-2.5 py-1.5">
                <p className="text-silver-500 uppercase tracking-wider font-bold text-[8.5px]">Tool Calls</p>
                <p className="font-mono font-semibold text-forest-950 mt-0.5">{toolCount}</p>
              </div>
              <div className="rounded-lg bg-forest-50/70 border border-forest-200/60 px-2.5 py-1.5">
                <p className="text-silver-500 uppercase tracking-wider font-bold text-[8.5px]">Exec Time</p>
                <p className="font-mono font-semibold text-forest-950 mt-0.5">
                  {latencyMs !== null ? (latencyMs >= 1000 ? `${(latencyMs / 1000).toFixed(2)}s` : `${latencyMs}ms`) : "—"}
                  {ttftMs !== null ? ` (${ttftMs}ms TTFT)` : ""}
                </p>
              </div>
              <div className="rounded-lg bg-forest-50/70 border border-forest-200/60 px-2.5 py-1.5">
                <p className="text-silver-500 uppercase tracking-wider font-bold text-[8.5px]">Est. Cost</p>
                <p className="font-mono font-semibold text-forest-950 mt-0.5">
                  {costUsd !== null ? `$${costUsd.toFixed(5)}` : "—"}
                </p>
              </div>
              <div className="rounded-lg bg-forest-50/70 border border-forest-200/60 px-2.5 py-1.5">
                <p className="text-silver-500 uppercase tracking-wider font-bold text-[8.5px]">Cache Hits</p>
                <p className="font-mono font-semibold text-forest-950 mt-0.5">{cacheHits}</p>
              </div>
              <div className="rounded-lg bg-forest-50/70 border border-forest-200/60 px-2.5 py-1.5">
                <p className="text-silver-500 uppercase tracking-wider font-bold text-[8.5px]">Fallback</p>
                <p className={`font-mono font-semibold mt-0.5 ${fallbackUsed ? "text-gold-700" : "text-forest-950"}`}>
                  {fallbackUsed ? `Yes${fallbackReason ? ` (${fallbackReason.replace("providers_", "")})` : ""}` : "No"}
                </p>
              </div>
            </div>
          )}

          {/* Optional raw MCP tool JSON */}
          {trace.length > 0 && (
            <div>
              <button
                type="button"
                onClick={() => setShowRaw((r) => !r)}
                className="text-[10px] font-bold uppercase tracking-wider text-gold-700 hover:text-forest-900 inline-flex items-center gap-1 transition"
              >
                {showRaw ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                {showRaw ? "Hide" : "Show"} raw MCP tool traces ({trace.length})
              </button>
              {showRaw && (
                <div className="mt-2 space-y-1.5 bg-forest-950 border border-gold-400/30 text-silver-100 rounded-xl p-3 text-[11px] font-mono overflow-x-auto">
                  {trace.map((t, idx) => (
                    <div key={idx} className="border-b border-forest-800 last:border-0 pb-2 last:pb-0">
                      <div className="flex items-center justify-between gap-2 text-gold-300 font-semibold">
                        <span>
                          {t.pending ? "⏳ " : "✓ "}
                          {t.name}({JSON.stringify(t.args)})
                        </span>
                        {t.latency_ms !== undefined && <span className="text-silver-400">{t.latency_ms}ms</span>}
                      </div>
                      {t.result && (
                        <pre className="text-silver-300/90 mt-1 whitespace-pre-wrap break-all max-h-40 overflow-y-auto">
                          {JSON.stringify(t.result, null, 2)}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const ORDER_STAGE_STEPS = [
  { key: "PLACED", label: "Placed" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "PREPARING", label: "Preparing" },
  { key: "OUT_FOR_DELIVERY", label: "Out for deliv." },
  { key: "DELIVERED", label: "Delivered" },
] as const;

export const OrderCardInline: React.FC<{ order: OrderData; onCancel?: (id: string) => void }> = ({ order, onCancel }) => {
  // Optional evaluation-only fast simulation preview (keeps real DB order & normal timer intact)
  const [fastSimActive, setFastSimActive] = useState(false);
  const [fastSimStep, setFastSimStep] = useState(0);

  useEffect(() => {
    if (!fastSimActive) return;
    if (fastSimStep >= ORDER_STAGE_STEPS.length - 1) return;
    const timer = window.setTimeout(() => {
      setFastSimStep((prev) => Math.min(ORDER_STAGE_STEPS.length - 1, prev + 1));
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [fastSimActive, fastSimStep]);

  const isCancelled = order.status === "CANCELLED";
  const realStageIdx = Math.max(
    0,
    ORDER_STAGE_STEPS.findIndex((s) => s.key === order.status),
  );
  const activeStageIdx = fastSimActive && !isCancelled ? fastSimStep : realStageIdx;
  const activeStatus = fastSimActive && !isCancelled ? ORDER_STAGE_STEPS[fastSimStep].key : order.status;
  // Exact visual alignment: when fast-simming snap cleanly to 0/25/50/75/100; otherwise use backend segment progress
  const activeProgressPct =
    fastSimActive && !isCancelled
      ? Math.round((fastSimStep / (ORDER_STAGE_STEPS.length - 1)) * 100)
      : Math.min(100, Math.max(0, order.progress_pct));
  const etaLabel = isCancelled
    ? "Cancelled"
    : activeStatus === "DELIVERED"
      ? "Delivered"
      : fastSimActive
        ? `Fast-sim · ETA ~${Math.max(1, Math.round(order.eta_minutes * (1 - activeProgressPct / 100)))} min`
        : `ETA ~${order.remaining_eta_minutes} min`;

  const toggleFastSim = () => {
    if (fastSimActive) {
      setFastSimActive(false);
      setFastSimStep(0);
    } else {
      setFastSimStep(realStageIdx < ORDER_STAGE_STEPS.length - 1 ? realStageIdx : 0);
      setFastSimActive(true);
    }
  };

  return (
    <div className="mt-3 rounded-2xl border border-gold-300/70 bg-[#fdfcf9] p-4 shadow-soft space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[9.5px] font-bold text-gold-700 uppercase tracking-[0.18em] flex items-center gap-1.5">
            <span>Live Order Status</span>
            {fastSimActive && !isCancelled && (
              <span className="text-[8.5px] font-bold tracking-[0.1em] px-1.5 py-0.5 rounded bg-forest-900 text-gold-200 border border-gold-400/50">
                EVAL FAST-SIM
              </span>
            )}
          </p>
          <p className="font-serif text-xl font-semibold text-forest-950 leading-tight mt-0.5">{order.restaurant_name}</p>
        </div>
        <span
          className={`text-[10px] font-bold tracking-[0.1em] uppercase px-2.5 py-1 rounded-full ${
            isCancelled
              ? "bg-[#faf0f0] border border-[#e3c3c3] text-[#8c2d2d]"
              : activeStatus === "DELIVERED"
                ? "bg-forest-900 border border-gold-400/60 text-gold-200"
                : "bg-gold-50 border border-gold-300 text-gold-700"
          }`}
        >
          {activeStatus.replace(/_/g, " ")}
        </span>
      </div>

      {!isCancelled && (
        <div className="pt-1">
          {/* Aligned milestone bar + dots at exact 0 / 25 / 50 / 75 / 100% */}
          <div className="relative h-3 flex items-center mx-2">
            <div className="w-full h-1.5 bg-silver-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-forest-800 transition-all duration-700 ease-out"
                style={{ width: `${activeProgressPct}%` }}
              />
            </div>
            {ORDER_STAGE_STEPS.map((s, idx) => {
              const reached = idx <= activeStageIdx;
              const current = idx === activeStageIdx;
              return (
                <span
                  key={s.key}
                  style={{ left: `${(idx / (ORDER_STAGE_STEPS.length - 1)) * 100}%` }}
                  className={`absolute -translate-x-1/2 rounded-full transition-all duration-500 ${
                    current
                      ? "w-3.5 h-3.5 bg-gold-500 border-2 border-forest-950 shadow-sm"
                      : reached
                        ? "w-2.5 h-2.5 bg-forest-800 border border-[#fdfcf9]"
                        : "w-2 h-2 bg-silver-300 border border-[#fdfcf9]"
                  }`}
                />
              );
            })}
          </div>
          <div className="grid grid-cols-5 mt-2 text-[9px] font-semibold tracking-wider uppercase text-silver-400">
            {ORDER_STAGE_STEPS.map((s, idx) => (
              <span
                key={s.key}
                className={`${idx === 0 ? "text-left" : idx === ORDER_STAGE_STEPS.length - 1 ? "text-right" : "text-center"} ${
                  idx === activeStageIdx
                    ? "text-forest-950 font-bold"
                    : idx < activeStageIdx
                      ? "text-forest-700"
                      : ""
                }`}
              >
                {s.label}
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-silver-600 pt-2 border-t border-silver-100 tabular-nums">
        <span className="font-semibold text-forest-900">
          ₹{order.total} · <span className="text-silver-500 font-medium">{etaLabel}</span>
        </span>
        <div className="flex items-center gap-2.5">
          {!isCancelled && order.status !== "DELIVERED" && (
            <button
              type="button"
              onClick={toggleFastSim}
              title="Preview full order lifecycle quickly for evaluation (does not alter DB order)"
              className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold tracking-wide border transition ${
                fastSimActive
                  ? "bg-forest-900 border-gold-400 text-gold-200 hover:bg-forest-800"
                  : "bg-gold-50 border-gold-300 text-gold-700 hover:bg-gold-100 hover:text-forest-950"
              }`}
            >
              {fastSimActive
                ? fastSimStep >= ORDER_STAGE_STEPS.length - 1
                  ? "Reset Sim"
                  : "Stop Sim"
                : "Fast Sim"}
            </button>
          )}
          {order.can_cancel && onCancel && (
            <button
              type="button"
              onClick={() => {
                setFastSimActive(false);
                onCancel(order.order_id);
              }}
              className="text-[#8c2d2d] hover:underline font-semibold text-[11px]"
            >
              Cancel Order
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

export const ChatView: React.FC<Props> = ({
  user,
  llmConfigured,
  active = true,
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
  const [showTodPicks, setShowTodPicks] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [voiceLang, setVoiceLang] = useState<VoiceLanguage>(() => getStoredVoiceLanguage());
  const [voiceReviewNotice, setVoiceReviewNotice] = useState<{
    message: string;
    uncertain: boolean;
  } | null>(null);
  const [essentialMode, setEssentialMode] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const abortRefs = useRef<AbortController[]>([]);
  const hydratedRef = useRef(false);
  const activeRef = useRef(active);
  const speakRepliesRef = useRef(speakReplies);
  const voiceLangRef = useRef(voiceLang);
  const muteVersionRef = useRef(0);
  const ttsRunIdRef = useRef(0);
  const ttsQueueRef = useRef<string[]>([]);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const prevSessionIdRef = useRef<string | null>(sessionId);

  activeRef.current = active;
  speakRepliesRef.current = speakReplies;
  voiceLangRef.current = voiceLang;

  const stopSpeech = useCallback(() => {
    muteVersionRef.current += 1;
    ttsRunIdRef.current += 1;
    ttsQueueRef.current = [];
    const prevUtter = activeUtteranceRef.current;
    activeUtteranceRef.current = null;
    if (prevUtter) {
      prevUtter.onend = null;
      prevUtter.onerror = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        const synth = window.speechSynthesis;
        // pause() before cancel() flushes active Windows SAPI/Chrome buffers immediately
        if (synth.speaking || synth.pending) {
          synth.pause?.();
        }
        synth.cancel();
      } catch {
        // Ignore TTS cancellation errors
      }
    }
  }, []);

  const selectVoiceLang = useCallback((lang: VoiceLanguage) => {
    setVoiceLang(lang);
    setStoredVoiceLanguage(lang);
  }, []);

  const voice = useVoiceInput({
    lang: voiceLang,
    disabled: streaming,
    onBeforeStart: () => {
      stopSpeech();
      setVoiceReviewNotice(null);
    },
    onFinalTranscript: (finalText, originalDraft, hadUnconfirmedInterim) => {
      setInput(appendTranscript(originalDraft, finalText));
      setVoiceReviewNotice({
        uncertain: hadUnconfirmedInterim,
        message: hadUnconfirmedInterim
          ? "Voice captured (some trailing words weren’t finalized yet). Double-check wording, quantities, allergens and budget before sending."
          : "Voice captured. Review quantities, allergens and budget before sending.",
      });
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    },
    onCancelRestore: (originalDraft) => {
      setInput(originalDraft);
      setVoiceReviewNotice(null);
    },
  });
  const isVoiceBusy = voice.status !== "idle";
  const voiceCancelRef = useRef(voice.cancel);
  voiceCancelRef.current = voice.cancel;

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
      stopSpeech();
    };
  }, [stopSpeech]);

  // Cancel active mic recognition and playback when navigating away from Genie
  useEffect(() => {
    if (!active) {
      voiceCancelRef.current();
      stopSpeech();
    }
  }, [active, stopSpeech]);

  // Cancel active mic recognition and playback when switching chat sessions
  useEffect(() => {
    const prev = prevSessionIdRef.current;
    prevSessionIdRef.current = sessionId;
    if (prev !== null && prev !== sessionId) {
      voiceCancelRef.current();
      stopSpeech();
    }
  }, [sessionId, stopSpeech]);

  // Escape cancels active dictation and restores the original draft
  useEffect(() => {
    if (!isVoiceBusy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        voiceCancelRef.current();
        window.requestAnimationFrame(() => inputRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isVoiceBusy]);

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

  const maybeSpeak = useCallback((text: string, turnMuteVersion?: number) => {
    if (
      !speakRepliesRef.current ||
      !activeRef.current ||
      (turnMuteVersion !== undefined && turnMuteVersion !== muteVersionRef.current) ||
      typeof window === "undefined" ||
      !("speechSynthesis" in window)
    ) {
      return;
    }
    const spoken = formatReplyForSpeech(text);
    const chunks = splitSpeechChunks(spoken);
    if (!chunks.length) return;

    const synth = window.speechSynthesis;
    const runId = ttsRunIdRef.current + 1;
    ttsRunIdRef.current = runId;
    ttsQueueRef.current = chunks;

    const prevUtter = activeUtteranceRef.current;
    activeUtteranceRef.current = null;
    if (prevUtter) {
      prevUtter.onend = null;
      prevUtter.onerror = null;
    }

    try {
      synth.cancel();
      // Recover if a prior pause()+cancel() left the browser queue paused
      if (synth.paused) {
        synth.resume?.();
      }
      const matchedVoice = pickSynthesisVoice(synth.getVoices(), voiceLangRef.current);

      const speakNext = () => {
        if (
          runId !== ttsRunIdRef.current ||
          !speakRepliesRef.current ||
          !activeRef.current
        ) {
          activeUtteranceRef.current = null;
          ttsQueueRef.current = [];
          return;
        }
        const nextChunk = ttsQueueRef.current.shift();
        if (!nextChunk) {
          activeUtteranceRef.current = null;
          return;
        }
        const utter = new SpeechSynthesisUtterance(nextChunk);
        utter.lang = voiceLangRef.current;
        utter.rate = 1.03;
        if (matchedVoice) {
          utter.voice = matchedVoice;
        }
        utter.onend = () => {
          if (runId !== ttsRunIdRef.current) return;
          speakNext();
        };
        utter.onerror = () => {
          if (runId !== ttsRunIdRef.current) return;
          activeUtteranceRef.current = null;
          ttsQueueRef.current = [];
        };
        activeUtteranceRef.current = utter;
        synth.speak(utter);
      };

      speakNext();
    } catch {
      activeUtteranceRef.current = null;
      ttsQueueRef.current = [];
    }
  }, []);

  const toggleSpeakReplies = () => {
    const next = !speakRepliesRef.current;
    speakRepliesRef.current = next;
    if (!next) {
      // Cancel synchronously inside the click handler instead of inside a state updater
      stopSpeech();
    }
    setSpeakReplies(next);
  };

  const sendMessage = async (textOverride?: string) => {
    if (!textOverride && isVoiceBusy) return;
    if (textOverride && isVoiceBusy) {
      voice.cancel();
    }
    const msg = (textOverride ?? input).trim();
    if (!msg || streaming) return;
    voice.clearError();
    if (!textOverride) {
      setInput("");
      setVoiceReviewNotice(null);
    }

    const userMsgId = `u-${Date.now()}`;
    const aiMsgId = `a-${Date.now()}`;
    const turnMuteVersion = muteVersionRef.current;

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
            } else if (event === "mode") {
              setEssentialMode(data?.execution_mode === "local_rules");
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
            } else if (event === "done") {
              setMessages((prev) =>
                prev.map((m) => (m.id === aiMsgId ? { ...m, meta: { ...(m.meta || {}), ...(data || {}) } } : m)),
              );
            }
          },
        },
      );
      if (fullText) maybeSpeak(fullText, turnMuteVersion);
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
    if (isVoiceBusy) voice.cancel();
    const turnMuteVersion = muteVersionRef.current;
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
      if (fullText) maybeSpeak(fullText, turnMuteVersion);
    } finally {
      setStreaming(false);
    }
  };

  const handleCancelConfirmation = async () => {
    if (!sessionId) return;
    if (isVoiceBusy) voice.cancel();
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

  const cleanPicksLabel = (raw: string) => raw.replace(/\s*right\s+now\s*/gi, "").trim();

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
          <div className="max-w-3xl mx-auto py-10 md:py-14 text-center animate-fade-up">
            <h2 className="font-serif text-4xl md:text-[46px] font-medium tracking-[-0.015em] text-forest-950 leading-tight">
              What may I prepare in{" "}
              <span className="relative inline-block italic text-gold-600 pb-0.5">
                {user.city}
                <span className="absolute left-0 right-0 bottom-0 h-[2.5px] bg-gradient-to-r from-forest-900 via-forest-700 to-silver-400/80 rounded-full" />
              </span>
              ?
            </h2>
            <p className="text-xs text-silver-500 mt-3 max-w-md mx-auto leading-relaxed">
              Enforcing{" "}
              <span className="font-semibold text-forest-800 capitalize">{user.diet}</span> diet
              {user.allergens.length > 0 ? (
                <>
                  {" "}
                  &amp; excluding{" "}
                  <span className="font-semibold text-forest-800">
                    {user.allergens.map((a) => a.replace("_", " ")).join(", ")}
                  </span>
                </>
              ) : null}
              . Orders always await your confirmation.
            </p>

            {/* High-visibility button for Weather / Location / Time-of-Day picks */}
            {todSuggestion && todSuggestion.recommendations.length > 0 && (
              <div className="mt-6 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowTodPicks(true)}
                  className="group inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-forest-900 hover:bg-forest-800 border border-gold-400/70 text-gold-200 text-xs font-semibold tracking-wide shadow-glow transition active:scale-[0.98]"
                >
                  <Sparkles className="w-3.5 h-3.5 text-gold-300" />
                  <span>{cleanPicksLabel(todSuggestion.label)}</span>
                  <span className="px-2 py-0.5 rounded-full bg-gold-400/20 border border-gold-300/40 text-[10px] font-bold text-gold-200">
                    View {todSuggestion.recommendations.length} Picks
                  </span>
                </button>
              </div>
            )}

            <div className="grid sm:grid-cols-2 gap-2.5 mt-7 text-left max-w-2xl mx-auto">
              {STARTER_PROMPTS.map((p) => (
                <button
                  key={p}
                  onClick={() => sendMessage(p)}
                  className="group px-4 py-3 rounded-xl bg-white border border-silver-200 hover:border-gold-400 hover:bg-gold-50/50 text-xs font-medium text-forest-900 transition-all text-left shadow-soft flex items-center justify-between gap-2"
                >
                  <span>“{p}”</span>
                  <span className="text-gold-600 opacity-0 group-hover:opacity-100 transition text-sm shrink-0">→</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex gap-3 ${m.role === "user" ? "justify-end" : "justify-start"}`}>
              {m.role === "assistant" && (
                <div className="w-8 h-8 rounded-lg bg-forest-900 border border-gold-400/50 text-gold-300 flex items-center justify-center shrink-0 mt-0.5 shadow-sm">
                  <Bot className="w-4 h-4" />
                </div>
              )}
              <div className={`max-w-[82%] ${m.role === "user" ? "order-first" : ""}`}>
                {m.role === "assistant" && <ToolTraceBlock trace={m.tool_trace} meta={m.meta} />}
                <div
                  className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                    m.role === "user"
                      ? "bg-forest-900 border border-gold-400/35 text-[#f6f5f0] rounded-tr-sm shadow-soft"
                      : "bg-white border border-silver-200 text-silver-900 rounded-tl-sm shadow-soft"
                  }`}
                >
                  {m.content ? (
                    renderRichText(m.content)
                  ) : streaming && m.role === "assistant" ? (
                    <span className="inline-flex items-center gap-1.5 text-silver-500 text-xs">
                      <span className="w-2 h-2 rounded-full bg-gold-500 animate-pulse" /> Consulting kitchens...
                    </span>
                  ) : null}

                  {m.pendingConfirmation && (
                    <div className="mt-3 pt-3 border-t border-gold-200/80 space-y-2.5">
                      <p className="text-xs font-bold text-forest-900">
                        {m.pendingConfirmation.requires_high_value_ack
                          ? "High-value order (>₹2,000) — please explicitly acknowledge first"
                          : "Ready to confirm and place this order?"}
                      </p>
                      <div className="flex gap-2">
                        <button
                          onClick={handleConfirmButton}
                          disabled={streaming}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/60 text-gold-200 text-xs font-bold tracking-wide transition"
                        >
                          <CheckCircle2 className="w-4 h-4 text-gold-300" />
                          {m.pendingConfirmation.requires_high_value_ack ? "Acknowledge (>₹2,000)" : "Confirm Order"}
                        </button>
                        <button
                          onClick={handleCancelConfirmation}
                          disabled={streaming}
                          className="py-2 px-3 rounded-xl bg-silver-100 hover:bg-silver-200 text-silver-700 text-xs font-semibold transition"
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
                <div className="w-8 h-8 rounded-lg bg-gold-100 border border-gold-300/70 text-forest-900 flex items-center justify-center shrink-0 mt-0.5">
                  <UserIcon className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}
        <div ref={endRef} />
      </div>

      {/* Subtle Essential Mode Banner (Tier-3 local fallback) */}
      {essentialMode && (
        <div className="px-4 md:px-6 pt-2.5 bg-[#fafaf8] border-t border-gold-200/70">
          <div className="max-w-4xl mx-auto flex items-center gap-2 rounded-xl bg-gold-50 border border-gold-300/80 px-3.5 py-2 text-[11px] text-forest-900">
            <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
            <span>
              <strong className="font-bold">Essential Mode</strong> — AI services are temporarily unavailable. You can still search, customise and place orders.
            </span>
          </div>
        </div>
      )}

      {/* Composer */}
      <div className={`px-3 sm:px-6 py-3 sm:py-4 bg-[#fafaf8] ${essentialMode ? "" : "border-t border-silver-200"}`}>
        {/* Polite live region for voice dictation status, preview, and errors */}
        <div role="status" aria-live="polite" aria-atomic="true" className="max-w-4xl mx-auto">
          {isVoiceBusy && (
            <div className="mb-2.5 rounded-2xl border border-gold-400/80 bg-[#fdfcf9] px-3.5 py-2.5 shadow-soft space-y-2 motion-reduce:transition-none">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      voice.status === "listening"
                        ? "bg-forest-700 motion-safe:animate-pulse"
                        : voice.status === "starting"
                          ? "bg-amber-500 motion-safe:animate-pulse"
                          : "bg-gold-500"
                    }`}
                  />
                  <span className="text-xs font-semibold text-forest-950">
                    {voice.status === "starting"
                      ? "Starting mic…"
                      : voice.status === "listening"
                        ? "Listening…"
                        : "Finishing…"}
                  </span>
                  <span
                    className="px-1.5 py-0.5 rounded-full border border-silver-200 bg-white text-[10px] font-semibold text-forest-900"
                    title={voiceLang === "en-IN" ? "English (India)" : "Hindi (India)"}
                  >
                    {voiceLang === "en-IN" ? "EN" : "HI"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <div
                    aria-hidden="true"
                    className="inline-flex items-center gap-[2.5px] h-5 px-2 rounded-full bg-forest-50 border border-gold-300/70"
                    title={
                      voice.hasLiveMeter
                        ? "Live microphone frequency level"
                        : "Waiting for microphone audio level"
                    }
                  >
                    {voice.levels.map((lvl, idx) => {
                      const activeScale =
                        voice.status === "listening" && voice.hasLiveMeter
                          ? Math.max(0.2, Math.min(1, 0.2 + lvl * 0.8))
                          : 0.22;
                      return (
                        <span
                          key={idx}
                          style={{
                            transform: `scaleY(${activeScale.toFixed(3)})`,
                            opacity:
                              voice.status === "listening" && voice.hasLiveMeter
                                ? Math.max(0.5, Math.min(1, 0.5 + lvl * 0.5))
                                : 0.4,
                          }}
                          className={`w-[2.5px] h-4 rounded-full origin-center transition-transform duration-75 motion-reduce:transition-none ${
                            idx % 2 === 0 ? "bg-forest-800" : "bg-gold-500"
                          }`}
                        />
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    onClick={voice.stop}
                    disabled={voice.status === "finishing"}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-forest-900 hover:bg-forest-800 disabled:opacity-50 border border-gold-400/60 text-gold-200 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1"
                  >
                    <Square className="w-2.5 h-2.5 fill-current" />
                    <span>Stop</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      voice.cancel();
                      window.requestAnimationFrame(() => inputRef.current?.focus());
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-silver-100 hover:bg-silver-200 border border-silver-200 text-silver-700 text-[11px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1"
                  >
                    <X className="w-3 h-3" />
                    <span>Cancel</span>
                  </button>
                </div>
              </div>
              <p className="text-xs text-forest-900/90 leading-snug break-words">
                {voice.transcript || (
                  <span className="text-silver-500 italic">
                    {voice.status === "starting"
                      ? "Opening microphone — wait a moment before speaking…"
                      : "Speak your full order, then tap Stop to review before sending."}
                  </span>
                )}
              </p>
            </div>
          )}

          {!isVoiceBusy && voice.error && (
            <div className="mb-2.5 rounded-xl border border-gold-300 bg-gold-50/90 px-3 py-2 text-[11.5px] text-forest-950 flex items-center justify-between gap-2 shadow-soft">
              <div className="flex items-center gap-2 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 text-gold-700 shrink-0" />
                <span className="leading-snug">{voice.error}</span>
              </div>
              <button
                type="button"
                onClick={voice.clearError}
                aria-label="Dismiss voice message"
                className="p-1 rounded-full text-silver-500 hover:text-forest-900 hover:bg-gold-100 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {!isVoiceBusy && !voice.error && voiceReviewNotice && (
            <div
              className={`mb-2.5 rounded-xl border px-3 py-2 text-[11.5px] flex items-center justify-between gap-2 shadow-soft ${
                voiceReviewNotice.uncertain
                  ? "border-amber-300 bg-amber-50/95 text-amber-950"
                  : "border-forest-200 bg-forest-50/90 text-forest-950"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Mic
                  className={`w-3.5 h-3.5 shrink-0 ${
                    voiceReviewNotice.uncertain ? "text-amber-700" : "text-forest-700"
                  }`}
                />
                <span className="leading-snug">{voiceReviewNotice.message}</span>
              </div>
              <button
                type="button"
                onClick={() => setVoiceReviewNotice(null)}
                aria-label="Dismiss review reminder"
                className="p-1 rounded-full text-silver-500 hover:text-forest-900 hover:bg-white/80 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (isVoiceBusy) return;
            sendMessage();
          }}
          className="max-w-4xl mx-auto min-w-0 flex items-center gap-1.5 sm:gap-2 bg-white border border-silver-200 hover:border-gold-400/80 shadow-soft focus-within:border-forest-700 focus-within:ring-2 focus-within:ring-gold-300/60 rounded-2xl px-2 sm:px-3 py-2 transition motion-reduce:transition-none"
        >
          {todSuggestion && todSuggestion.recommendations.length > 0 && (
            <button
              type="button"
              onClick={() => setShowTodPicks(true)}
              aria-label="Curated picks for weather and time of day"
              className="p-2 rounded-xl text-gold-600 hover:text-forest-900 hover:bg-gold-50 transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500"
              title="Curated picks for weather & time of day"
            >
              <Sparkles className="w-4 h-4" />
            </button>
          )}
          <input
            ref={inputRef}
            value={input}
            readOnly={isVoiceBusy}
            onChange={(e) => {
              if (!isVoiceBusy) {
                const next = e.target.value;
                setInput(next);
                if (!next.trim()) setVoiceReviewNotice(null);
              }
            }}
            placeholder={
              voice.status === "starting"
                ? "Starting microphone…"
                : isVoiceBusy
                  ? "Listening… review text before sending"
                  : "Ask Genie: 'spicy veg under ₹300 within 30 min'..."
            }
            aria-label="Message Genie"
            className="flex-1 min-w-0 bg-transparent outline-none text-sm text-forest-950 placeholder:text-silver-400 read-only:text-silver-600"
          />
          <button
            type="button"
            onClick={() => {
              if (voice.status === "listening") {
                voice.stop();
              } else {
                voice.start(input);
              }
            }}
            disabled={
              streaming ||
              voice.status === "starting" ||
              voice.status === "finishing" ||
              !voice.isSupported ||
              !voice.isSecureContext
            }
            aria-label={
              !voice.isSupported
                ? "Voice input not supported in this browser"
                : !voice.isSecureContext
                  ? "Voice input requires HTTPS or localhost"
                  : voice.status === "starting"
                    ? "Starting microphone"
                    : voice.status === "listening"
                      ? "Stop voice dictation"
                      : voice.status === "finishing"
                        ? "Finishing voice dictation"
                        : `Start voice input (${voiceLang})`
            }
            aria-pressed={isVoiceBusy}
            title={
              !voice.isSupported
                ? "Voice input isn’t supported in this browser"
                : !voice.isSecureContext
                  ? "Voice input requires HTTPS or localhost"
                  : voice.status === "listening"
                    ? "Stop listening"
                    : `Dictate order (${voiceLang === "hi-IN" ? "Hindi - India" : "English - India"})`
            }
            className={`p-2 rounded-xl transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1 disabled:opacity-45 disabled:cursor-not-allowed motion-reduce:transition-none ${
              isVoiceBusy
                ? "bg-forest-900 text-gold-200 border border-gold-400/70"
                : "text-silver-500 hover:text-forest-900 hover:bg-gold-50 border border-transparent"
            }`}
          >
            {voice.isSupported && voice.isSecureContext ? (
              <Mic className={`w-4 h-4 ${voice.status === "listening" ? "motion-safe:animate-pulse" : ""}`} />
            ) : (
              <MicOff className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={toggleSpeakReplies}
            aria-label={speakReplies ? "Mute spoken replies" : "Enable spoken replies"}
            aria-pressed={speakReplies}
            className={`p-2 rounded-xl transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1 ${
              speakReplies ? "text-gold-700 bg-gold-100" : "text-silver-500 hover:text-forest-900 hover:bg-gold-50"
            }`}
            title={speakReplies ? "Spoken replies on (click to mute)" : "Enable spoken replies"}
          >
            {speakReplies ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            type="submit"
            disabled={streaming || isVoiceBusy || !input.trim()}
            aria-label="Send message"
            className="inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 rounded-xl bg-forest-900 hover:bg-forest-800 border border-gold-400/55 disabled:opacity-45 text-gold-200 text-xs font-bold tracking-wider uppercase transition shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 focus-visible:ring-offset-1"
          >
            <Send className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="max-w-4xl mx-auto mt-1.5 px-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className="text-[10px] leading-snug text-silver-500 min-w-0">
            {!voice.isSupported
              ? "Voice input isn’t supported in this browser — typing and audio playback remain available."
              : !voice.isSecureContext
                ? "Voice input requires HTTPS or localhost — typing and audio playback remain available."
                : "Browser speech recognition may send audio to your browser’s speech service. Only reviewed text is sent to Twiggy."}
          </p>
          {voice.isSupported && voice.isSecureContext && (
            <div
              className="inline-flex items-center rounded-full border border-silver-200 bg-white p-0.5 text-[10px] font-semibold shrink-0"
              role="group"
              aria-label="Voice input language"
            >
              {(["en-IN", "hi-IN"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => selectVoiceLang(code)}
                  disabled={isVoiceBusy || streaming}
                  aria-pressed={voiceLang === code}
                  className={`px-2 py-0.5 rounded-full transition disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gold-500 ${
                    voiceLang === code
                      ? "bg-forest-900 text-gold-200"
                      : "text-silver-600 hover:text-forest-900"
                  }`}
                  title={
                    isVoiceBusy
                      ? "Stop dictation to change language"
                      : code === "en-IN"
                        ? "English (India)"
                        : "Hindi (India)"
                  }
                >
                  {code === "en-IN" ? "EN" : "HI"}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Weather / Time-of-Day Curated Picks Modal */}
      {showTodPicks && todSuggestion && (
        <div
          className="fixed inset-0 bg-forest-950/55 backdrop-blur-sm flex items-center justify-center p-4 z-50"
          onClick={() => setShowTodPicks(false)}
        >
          <div
            className="w-full max-w-5xl max-h-[92vh] overflow-y-auto scrollbar-thin rounded-3xl p-[1.5px] bg-gradient-to-br from-gold-300 via-gold-500/75 to-gold-300/60 shadow-card animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="rounded-[22px] bg-[#fafaf8] px-6 py-4 space-y-3.5">
              <div className="flex items-center justify-between gap-4 border-b border-gold-200/80 pb-3">
                <div>
                  <p className="text-[9.5px] font-bold tracking-[0.2em] uppercase text-gold-700">
                    Curated Picks · {user.city}
                  </p>
                  <h3 className="font-serif text-2xl font-semibold text-forest-950 leading-tight">
                    {cleanPicksLabel(todSuggestion.label)}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTodPicks(false)}
                  className="p-1.5 rounded-full border border-silver-200 hover:border-gold-400 bg-white text-silver-500 hover:text-forest-900 transition shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <RecommendationCards
                cards={todSuggestion.recommendations}
                onAddToCart={async (card) => {
                  const updated = await api.setCartItem(card.dish_id, card.quantity || 1);
                  onCartUpdate(updated);
                }}
                onShowAlternatives={(card) => {
                  setShowTodPicks(false);
                  sendMessage(`Show me safe alternatives to ${card.dish_name}`);
                }}
              />

              <div className="flex items-center justify-end pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setShowTodPicks(false);
                    sendMessage(todSuggestion.suggested_prompt);
                  }}
                  className="px-4 py-1.5 rounded-full bg-gold-50 hover:bg-gold-100 border border-gold-300 text-forest-900 text-[11px] font-semibold transition"
                >
                  Ask Genie for more like this →
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
