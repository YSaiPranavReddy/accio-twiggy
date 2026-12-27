import { useCallback, useEffect, useRef, useState } from "react";

export type VoiceLanguage = "en-IN" | "hi-IN";
export type VoiceStatus = "idle" | "starting" | "listening" | "finishing";

interface SpeechRecognitionAlternativeLike {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  readonly [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  readonly length: number;
  readonly [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onaudiostart?: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechRecognitionWindow extends Window {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
  webkitAudioContext?: typeof AudioContext;
}

const FINISH_SAFETY_TIMEOUT_MS = 3000;
const STOP_TAIL_BUFFER_MS = 350;
const NO_SPEECH_FALLBACK_MS = 2000;
export const VOICE_LANG_STORAGE_KEY = "twiggy_voice_lang";

export function getStoredVoiceLanguage(): VoiceLanguage {
  if (typeof window === "undefined") return "en-IN";
  try {
    const raw = window.localStorage.getItem(VOICE_LANG_STORAGE_KEY);
    return raw === "hi-IN" ? "hi-IN" : "en-IN";
  } catch {
    return "en-IN";
  }
}

export function setStoredVoiceLanguage(lang: VoiceLanguage): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VOICE_LANG_STORAGE_KEY, lang);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}
const METER_BAR_COUNT = 5;
const ZERO_LEVELS: readonly number[] = [0, 0, 0, 0, 0];
// Speech-band bin ranges for fftSize=128 (~344–375 Hz per bin at 44.1/48 kHz)
const SPEECH_BANDS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 2, 1.0],
  [2, 4, 1.15],
  [4, 6, 1.35],
  [6, 9, 1.6],
  [9, 13, 1.9],
];

const SILENCE_MESSAGE = "I didn’t catch that. Try again or type your order.";

function getRecognitionConstructor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as SpeechRecognitionWindow;
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isVoiceRecognitionSupported(): boolean {
  return getRecognitionConstructor() !== null;
}

export function isVoiceSecureContext(): boolean {
  if (typeof window === "undefined") return false;
  return window.isSecureContext !== false;
}

/**
 * Append a finalized voice transcript to an existing draft once,
 * preserving spacing and avoiding accidental leading/trailing gaps.
 */
export function appendTranscript(baseDraft: string, transcript: string): string {
  const clean = transcript.trim().replace(/\s+/g, " ");
  if (!clean) return baseDraft;
  if (!baseDraft.trim()) return clean;
  return /\s$/.test(baseDraft) ? `${baseDraft}${clean}` : `${baseDraft} ${clean}`;
}

/**
 * Sanitize assistant replies for speech synthesis without stripping amounts,
 * currency values, quantities, or negation words.
 */
export function formatReplyForSpeech(text: string): string {
  let out = text;
  // Drop fenced code blocks and raw tool/JSON payloads
  out = out.replace(/```[\s\S]*?```/g, " ");
  out = out.replace(/\{\s*"[^"]+"\s*:[\s\S]*?\}/g, " ");
  // Keep link labels, drop URLs
  out = out.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
  // Drop inline code backticks while preserving readable text unless it looks like an internal ID
  out = out.replace(/`([^`]+)`/g, "$1");
  // Drop internal identifiers (UUIDs, catalog codes, request/order/token IDs)
  out = out.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    "",
  );
  out = out.replace(/\b(?:ORD|req|conf|ack|sess|grp|usr|rcp|cat)[-_][A-Za-z0-9_-]{4,}\b/gi, "");
  out = out.replace(/\b[DR]\d{3,}\b/g, "");
  // Clean empty wrappers left behind after stripping IDs or payloads
  out = out.replace(/\(\s*[/,;:\-–—]*\s*\)/g, "");
  out = out.replace(/\b(?:Ref|ID|Order ID|Request ID|Raw)\s*:\s*(?=[.,;\n]|$)/gi, "");
  // Strip Markdown formatting symbols while keeping ₹, numbers, punctuation, and negation
  out = out.replace(/^\s{0,3}#{1,6}\s+/gm, "");
  out = out.replace(/^\s*[-*•>]\s+/gm, "");
  out = out.replace(/\*\*/g, "");
  out = out.replace(/__/g, "");
  out = out.replace(/\*/g, "");
  out = out.replace(/\|/g, ", ");
  // Convert line breaks into clean pauses
  out = out.replace(/\n+/g, ". ");
  out = out.replace(/\.\s*\./g, ".");
  out = out.replace(/\s+/g, " ").replace(/\s+([.,;!?])/g, "$1").trim();
  return out;
}

/**
 * Split sanitized speech text into short chunks so browser speech engines
 * (especially Chrome/Edge on Windows) cancel promptly when muted mid-reply.
 */
export function splitSpeechChunks(text: string, maxLen = 140): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const sentences = clean.split(/(?<=(?<!\d)\.(?!\d)|[!?])\s+/);
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const part = raw.trim();
    if (!part) continue;
    if (!current) {
      current = part;
    } else if (current.length + 1 + part.length <= maxLen) {
      current = `${current} ${part}`;
    } else {
      chunks.push(current);
      current = part;
    }
    while (current.length > maxLen) {
      const cut = current.lastIndexOf(",", maxLen);
      const spaceCut = current.lastIndexOf(" ", maxLen);
      const splitAt = cut > maxLen * 0.4 ? cut + 1 : spaceCut > 0 ? spaceCut : maxLen;
      chunks.push(current.slice(0, splitAt).trim());
      current = current.slice(splitAt).trim();
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

export function pickSynthesisVoice(
  voices: readonly SpeechSynthesisVoice[],
  lang: VoiceLanguage,
): SpeechSynthesisVoice | null {
  if (!voices.length) return null;
  const target = lang.toLowerCase();
  const prefix = target.split("-")[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === target) ??
    voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ??
    null
  );
}

function mapRecognitionError(code: string): string {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission was denied. Allow mic access in your browser settings or type your order.";
    case "audio-capture":
      return "No microphone was found. Connect a mic or type your order.";
    case "no-speech":
      return SILENCE_MESSAGE;
    case "network":
      return "Voice recognition couldn’t reach the browser service. Check your connection or type your order.";
    case "language-not-supported":
      return "That language isn’t supported by this browser. Try English (India) or type your order.";
    case "aborted":
      return "";
    default:
      return "Voice input stopped unexpectedly. Try again or type your order.";
  }
}

export interface UseVoiceInputOptions {
  lang: VoiceLanguage;
  disabled?: boolean;
  onBeforeStart?: () => void;
  onFinalTranscript: (
    finalText: string,
    originalDraft: string,
    hadUnconfirmedInterim: boolean,
  ) => void;
  onCancelRestore: (originalDraft: string) => void;
}

export interface UseVoiceInputResult {
  isSupported: boolean;
  isSecureContext: boolean;
  status: VoiceStatus;
  transcript: string;
  error: string | null;
  levels: readonly number[];
  hasLiveMeter: boolean;
  start: (currentDraft: string) => void;
  stop: () => void;
  cancel: () => void;
  clearError: () => void;
}

export function useVoiceInput({
  lang,
  disabled = false,
  onBeforeStart,
  onFinalTranscript,
  onCancelRestore,
}: UseVoiceInputOptions): UseVoiceInputResult {
  const [isSupported] = useState<boolean>(() => isVoiceRecognitionSupported());
  const [isSecureContext] = useState<boolean>(() => isVoiceSecureContext());
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [levels, setLevels] = useState<readonly number[]>(ZERO_LEVELS);
  const [hasLiveMeter, setHasLiveMeter] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const runIdRef = useRef(0);
  const modeRef = useRef<VoiceStatus>("idle");
  const originalDraftRef = useRef("");
  const finalTextRef = useRef("");
  const interimTextRef = useRef("");
  const errorTextRef = useRef<string | null>(null);
  const settledRef = useRef(false);
  const finishTimerRef = useRef<number | null>(null);
  const stopTailTimerRef = useRef<number | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const meterSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const lastMeterPaintRef = useRef(0);

  const onBeforeStartRef = useRef(onBeforeStart);
  const onFinalTranscriptRef = useRef(onFinalTranscript);
  const onCancelRestoreRef = useRef(onCancelRestore);
  onBeforeStartRef.current = onBeforeStart;
  onFinalTranscriptRef.current = onFinalTranscript;
  onCancelRestoreRef.current = onCancelRestore;

  const stopAudioMeter = useCallback(() => {
    if (meterRafRef.current !== null) {
      window.cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (meterSourceRef.current) {
      try {
        meterSourceRef.current.disconnect();
      } catch {
        // Ignore disconnect errors
      }
      meterSourceRef.current = null;
    }
    analyserRef.current = null;
    if (audioCtxRef.current) {
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      void ctx.close().catch(() => {});
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      mediaStreamRef.current = null;
    }
    setHasLiveMeter(false);
    setLevels(ZERO_LEVELS);
  }, []);

  const startAudioMeter = useCallback(
    async (runId: number) => {
      if (
        typeof window === "undefined" ||
        typeof navigator === "undefined" ||
        !navigator.mediaDevices?.getUserMedia
      ) {
        return;
      }
      const AudioCtxCtor =
        window.AudioContext ?? (window as SpeechRecognitionWindow).webkitAudioContext;
      if (!AudioCtxCtor) return;

      let stream: MediaStream;
      try {
        // Keep DSP disabled on the analyser-only stream so it does not duck or contend
        // with the browser recognizer's microphone processing pipeline.
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
      } catch {
        // Live meter is progressive enhancement; never break SpeechRecognition if unavailable
        return;
      }

      if (runId !== runIdRef.current || settledRef.current || modeRef.current !== "listening") {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore track stop errors
          }
        });
        return;
      }

      try {
        const ctx = new AudioCtxCtor();
        if (ctx.state === "suspended") {
          void ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 128;
        analyser.smoothingTimeConstant = 0.68;
        source.connect(analyser);

        mediaStreamRef.current = stream;
        audioCtxRef.current = ctx;
        meterSourceRef.current = source;
        analyserRef.current = analyser;
        setHasLiveMeter(true);

        const bins = new Uint8Array(analyser.frequencyBinCount);
        const smoothed = new Array<number>(METER_BAR_COUNT).fill(0);

        const tick = (now: number) => {
          if (
            runId !== runIdRef.current ||
            settledRef.current ||
            modeRef.current !== "listening" ||
            !analyserRef.current
          ) {
            return;
          }
          analyserRef.current.getByteFrequencyData(bins);
          let changed = false;
          for (let b = 0; b < METER_BAR_COUNT; b++) {
            const [startIdx, endIdx, gain] = SPEECH_BANDS[b];
            const safeEnd = Math.min(endIdx, bins.length);
            let sum = 0;
            let count = 0;
            for (let i = startIdx; i < safeEnd; i++) {
              sum += bins[i];
              count += 1;
            }
            const raw = count > 0 ? (sum / (count * 255)) * gain : 0;
            // Subtle noise gate so ambient hum settles cleanly near silence
            const gated = raw < 0.05 ? 0 : Math.min(1, (raw - 0.05) / 0.7);
            const next = gated > smoothed[b] ? gated : smoothed[b] * 0.78;
            if (Math.abs(next - smoothed[b]) > 0.015) changed = true;
            smoothed[b] = next < 0.01 ? 0 : next;
          }
          if (changed && now - lastMeterPaintRef.current >= 45) {
            lastMeterPaintRef.current = now;
            setLevels([...smoothed]);
          }
          meterRafRef.current = window.requestAnimationFrame(tick);
        };
        lastMeterPaintRef.current = 0;
        meterRafRef.current = window.requestAnimationFrame(tick);
      } catch {
        stream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {
            // Ignore track stop errors
          }
        });
        stopAudioMeter();
      }
    },
    [stopAudioMeter],
  );

  const clearFinishTimer = useCallback(() => {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = null;
    }
    if (stopTailTimerRef.current !== null) {
      window.clearTimeout(stopTailTimerRef.current);
      stopTailTimerRef.current = null;
    }
  }, []);

  const detachRecognition = useCallback((rec: SpeechRecognitionLike | null) => {
    if (!rec) return;
    rec.onstart = null;
    rec.onaudiostart = null;
    rec.onresult = null;
    rec.onerror = null;
    rec.onend = null;
  }, []);

  const resetActiveState = useCallback(() => {
    clearFinishTimer();
    modeRef.current = "idle";
    setStatus("idle");
    setTranscript("");
  }, [clearFinishTimer]);

  const settleRun = useCallback(
    (runId: number) => {
      if (runId !== runIdRef.current || settledRef.current) return;
      settledRef.current = true;
      stopAudioMeter();
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      detachRecognition(rec);
      resetActiveState();

      const errMsg = errorTextRef.current;
      const finalPart = finalTextRef.current.trim();
      const interimPart = interimTextRef.current.trim();
      const hadUnconfirmedInterim = Boolean(interimPart);
      // Always preserve BOTH finalized chunks AND any trailing interim words,
      // while flagging unconfirmed interim text so the user reviews it before sending.
      const combined = [finalPart, interimPart]
        .filter(Boolean)
        .join(" ")
        .replace(/\s+/g, " ");
      const originalDraft = originalDraftRef.current;

      if (errMsg) {
        onCancelRestoreRef.current(originalDraft);
        setError(errMsg);
        return;
      }

      if (!combined) {
        onCancelRestoreRef.current(originalDraft);
        setError(SILENCE_MESSAGE);
        return;
      }

      setError(null);
      onFinalTranscriptRef.current(combined, originalDraft, hadUnconfirmedInterim);
    },
    [detachRecognition, resetActiveState, stopAudioMeter],
  );

  const cancel = useCallback(() => {
    const wasActive = modeRef.current !== "idle" || recognitionRef.current !== null;
    const originalDraft = originalDraftRef.current;
    runIdRef.current += 1;
    settledRef.current = true;
    clearFinishTimer();
    stopAudioMeter();

    const rec = recognitionRef.current;
    recognitionRef.current = null;
    detachRecognition(rec);
    if (rec) {
      try {
        rec.abort();
      } catch {
        // Ignore abort exceptions from already-ended instances
      }
    }

    modeRef.current = "idle";
    setStatus("idle");
    setTranscript("");
    setError(null);
    if (wasActive) {
      onCancelRestoreRef.current(originalDraft);
    }
  }, [clearFinishTimer, detachRecognition, stopAudioMeter]);

  const stop = useCallback(() => {
    if (modeRef.current !== "listening" && modeRef.current !== "starting") return;
    const rec = recognitionRef.current;
    if (!rec) {
      settleRun(runIdRef.current);
      return;
    }

    const activeRunId = runIdRef.current;
    const wasListening = modeRef.current === "listening";
    modeRef.current = "finishing";
    setStatus("finishing");
    clearFinishTimer();

    const triggerStop = () => {
      if (activeRunId !== runIdRef.current || settledRef.current) return;
      stopAudioMeter();
      finishTimerRef.current = window.setTimeout(() => {
        try {
          rec.abort();
        } catch {
          // Ignore abort exceptions
        }
        settleRun(activeRunId);
      }, FINISH_SAFETY_TIMEOUT_MS);

      try {
        rec.stop();
      } catch {
        settleRun(activeRunId);
      }
    };

    if (wasListening) {
      // Brief tail buffer catches the last syllable spoken as Stop is pressed
      stopTailTimerRef.current = window.setTimeout(triggerStop, STOP_TAIL_BUFFER_MS);
    } else {
      triggerStop();
    }
  }, [clearFinishTimer, settleRun, stopAudioMeter]);

  const start = useCallback(
    (currentDraft: string) => {
      if (disabled || modeRef.current !== "idle" || recognitionRef.current !== null) return;

      if (!isSupported) {
        setError("Voice input isn’t supported in this browser. Typing and audio playback remain available.");
        return;
      }
      if (!isSecureContext) {
        setError("Voice input requires HTTPS or localhost. You can still type your order.");
        return;
      }

      const Ctor = getRecognitionConstructor();
      if (!Ctor) {
        setError("Voice input isn’t supported in this browser. Typing and audio playback remain available.");
        return;
      }

      onBeforeStartRef.current?.();
      clearFinishTimer();
      setError(null);

      const runId = runIdRef.current + 1;
      runIdRef.current = runId;
      originalDraftRef.current = currentDraft;
      finalTextRef.current = "";
      interimTextRef.current = "";
      errorTextRef.current = null;
      settledRef.current = false;

      let rec: SpeechRecognitionLike;
      try {
        rec = new Ctor();
        rec.lang = lang;
        // Keep continuous=true so brief mid-sentence pauses don't clip the trailing words
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
      } catch {
        setError("Couldn’t start microphone. Try again or type your order.");
        return;
      }

      const markListening = () => {
        if (runId !== runIdRef.current || settledRef.current || modeRef.current !== "starting") {
          return;
        }
        modeRef.current = "listening";
        setStatus("listening");
        void startAudioMeter(runId);
      };

      rec.onstart = markListening;
      rec.onaudiostart = markListening;

      rec.onresult = (event: SpeechRecognitionEventLike) => {
        if (runId !== runIdRef.current || settledRef.current) return;
        // User resumed speaking after a prior no-speech warning; cancel fallback cleanup
        if (modeRef.current === "listening" && finishTimerRef.current !== null) {
          window.clearTimeout(finishTimerRef.current);
          finishTimerRef.current = null;
        }
        let finalBuf = "";
        let interimBuf = "";
        for (let i = 0; i < event.results.length; i++) {
          const result = event.results[i];
          const piece = (result?.[0]?.transcript ?? "").trim();
          if (!piece) continue;
          if (result.isFinal) {
            finalBuf = finalBuf ? `${finalBuf} ${piece}` : piece;
          } else {
            interimBuf = interimBuf ? `${interimBuf} ${piece}` : piece;
          }
        }
        finalTextRef.current = finalBuf;
        interimTextRef.current = interimBuf;
        const preview = [finalBuf, interimBuf].filter(Boolean).join(" ").trim();
        setTranscript(preview);
      };

      rec.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (runId !== runIdRef.current || settledRef.current) return;
        const hasText = Boolean(finalTextRef.current.trim() || interimTextRef.current.trim());
        const mapped = mapRecognitionError(event.error);
        if (event.error === "no-speech" && hasText) {
          // Don't discard words already captured just because silence followed,
          // and schedule a fallback cleanup in case the browser skips onend.
          clearFinishTimer();
          finishTimerRef.current = window.setTimeout(() => {
            try {
              rec.abort();
            } catch {
              // Ignore abort exceptions
            }
            settleRun(runId);
          }, NO_SPEECH_FALLBACK_MS);
          return;
        }
        if (event.error === "aborted") {
          if (modeRef.current === "finishing" && hasText) {
            return;
          }
          if (!errorTextRef.current) {
            errorTextRef.current = "";
          }
        } else {
          errorTextRef.current = mapped;
        }
        // Let onend settle cleanly, or settle immediately if browser skips onend
        clearFinishTimer();
        finishTimerRef.current = window.setTimeout(() => settleRun(runId), 300);
      };

      rec.onend = () => {
        if (runId !== runIdRef.current || settledRef.current) return;
        settleRun(runId);
      };

      recognitionRef.current = rec;
      // Show "starting" until the browser confirms the mic stream is actually capturing
      modeRef.current = "starting";
      setStatus("starting");
      setTranscript("");

      try {
        rec.start();
      } catch {
        stopAudioMeter();
        recognitionRef.current = null;
        detachRecognition(rec);
        resetActiveState();
        onCancelRestoreRef.current(currentDraft);
        setError("Couldn’t start microphone. Try again or type your order.");
      }
    },
    [
      clearFinishTimer,
      detachRecognition,
      disabled,
      isSecureContext,
      isSupported,
      lang,
      resetActiveState,
      settleRun,
      startAudioMeter,
      stopAudioMeter,
    ],
  );

  const clearError = useCallback(() => setError(null), []);

  useEffect(() => {
    return () => {
      runIdRef.current += 1;
      settledRef.current = true;
      clearFinishTimer();
      stopAudioMeter();
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      detachRecognition(rec);
      if (rec) {
        try {
          rec.abort();
        } catch {
          // Ignore unmount abort errors
        }
      }
    };
  }, [clearFinishTimer, detachRecognition, stopAudioMeter]);

  return {
    isSupported,
    isSecureContext,
    status,
    transcript,
    error,
    levels,
    hasLiveMeter,
    start,
    stop,
    cancel,
    clearError,
  };
}
