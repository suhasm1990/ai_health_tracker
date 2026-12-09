"use client";

import { BatteryCharging, Bot, ChevronDown, ChevronUp, Footprints, Heart, Loader2, Maximize2, Minimize2, Moon, Send, Sparkles, Trash2, User, Wrench, X } from "lucide-react";
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import { useDialog } from "@/hooks/useDialog";
import { CHAT_TTL_DAYS, readPreferences, usePreferences } from "@/lib/preferences";
import { renderMarkdown } from "@/lib/markdown";
import { SUGGESTION_ICONS } from "@/components/GoalsPanel";
import { GOAL_MUTATION_TOOLS, type GoalSuggestion } from "@/lib/goals/types";
import { JOURNAL_MUTATION_TOOLS } from "@/lib/journal/habits";
import type { AgentResponse, ChatMessage, ToolExecutionSummary } from "@/lib/llm/types";
import type { LlmStatus } from "@/lib/types";
import { clientLocale, formatClock } from "@/lib/utils";

interface MessageItem extends ChatMessage {
  id: string;
  timestamp: string;
  toolsCalled?: ToolExecutionSummary[];
}

/** Imperative API so other dashboard panels can open the assistant with a question. */
export interface ChatAssistantHandle {
  ask(text: string): void;
  /** Opens the assistant without sending anything, e.g. to pick a goal suggestion. */
  open(): void;
  /** Opens the assistant with text in the composer, ready to finish and send. */
  draft(text: string): void;
}

interface ChatAssistantProps {
  ref?: Ref<ChatAssistantHandle>;
  llm?: LlmStatus;
  /** Goal ideas sized from the user's own data, offered as one-tap prompts. */
  suggestions?: GoalSuggestion[];
  /** Called after the coach creates or removes a goal, so the dashboard can reload. */
  onGoalsChanged?: () => void;
  /** Called after the coach saves a memory or logs a habit. */
  onJournalChanged?: () => void;
  /** Conversation is kept in this browser under this key, so the coach picks up where you left off. */
  storageKey?: string;
}

const MAX_STORED_MESSAGES = 40;
const CHAT_TTL_MS = CHAT_TTL_DAYS * 24 * 60 * 60 * 1000;

/** The saved conversation, unless it is older than CHAT_TTL_DAYS (then it is removed). */
function readStoredChat(key?: string): MessageItem[] | null {
  if (!key) return null;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "null") as { savedAt?: number; messages?: MessageItem[] } | MessageItem[] | null;
    // Older versions stored a bare array with no date: treat it as saved now, so it expires on schedule from here.
    const stored = Array.isArray(parsed) ? { savedAt: Date.now(), messages: parsed } : parsed;
    if (!stored?.messages?.length) return null;
    if (!stored.savedAt || Date.now() - stored.savedAt > CHAT_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return stored.messages;
  } catch {
    return null;
  }
}

const STARTER_PROMPTS = [
  { text: "How is my overall health today?", icon: Footprints },
  { text: "How well did I sleep last night?", icon: Moon },
  { text: "Analyze my heart rate and cardio zones", icon: Heart },
  { text: "Check my wearable battery and sync status", icon: BatteryCharging },
];

const WELCOME =
  'Hello! I am your **AI Health Coach** (Powered by Google Health API).\n\nI can inspect your live wearable data using real-time tool calling. I can **set goals and build training plans** that your dashboard tracks automatically, and I **remember** what you tell me (an injury, your schedule) across visits:\n- *"Train me for a half marathon"*\n- *"Set a goal of 300k steps this month"*\n- *"How well did I sleep?"*';

const assistantMessage = (content: string, extra: Partial<MessageItem> = {}): MessageItem => ({
  id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  role: "assistant",
  content,
  timestamp: formatClock(),
  ...extra,
});

const MODEL_STORAGE_KEY = "health-ai-model";

function readStoredModel(): string | null {
  try {
    return localStorage.getItem(MODEL_STORAGE_KEY);
  } catch {
    return null;
  }
}

async function requestReply(history: MessageItem[], modelId?: string): Promise<Partial<AgentResponse>> {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messages: history.map(({ role, content }) => ({ role, content })), ...clientLocale(), ...(modelId ? { modelId } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Chat error (${res.status})`);
  return data;
}

const CHIP = "inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-full bg-white dark:bg-slate-800 border text-slate-700 dark:text-slate-300 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 text-[11px] transition-all shadow-xs";
const ICON_BTN = "touch-target p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors";

export function ChatAssistant({ ref, llm, suggestions = [], onGoalsChanged, onJournalChanged, storageKey }: ChatAssistantProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [input, setInput] = useState("");
  const [provider, setProvider] = useState({ name: llm?.provider ?? "Sandbox Health Advisor", model: llm?.model ?? "ai-health-tracker-agent" });
  const models = llm?.models ?? [];
  /** The free model picked in the header; remembered per browser. Falls back to the server's default. */
  // The panel opens closed, so reading storage here cannot change the first (server-rendered) markup.
  const [modelId, setModelId] = useState<string | undefined>(() => {
    const stored = readStoredModel();
    return stored && llm?.models?.some((m) => m.id === stored && m.available) ? stored : llm?.defaultModelId;
  });
  const pickModel = (id: string) => {
    setModelId(id);
    try {
      localStorage.setItem(MODEL_STORAGE_KEY, id);
    } catch {
      /* storage blocked; the choice lasts for this page only */
    }
  };
  const [prefs, setPrefs] = usePreferences();
  const saveHistory = prefs.saveChatHistory;
  // The panel opens closed, so restoring here cannot change the server-rendered markup.
  const [messages, setMessages] = useState<MessageItem[]>(() => (readPreferences().saveChatHistory ? readStoredChat(storageKey) : null) ?? [assistantMessage(WELCOME, { id: "welcome" })]);
  useEffect(() => {
    if (!storageKey) return;
    try {
      // Turning saving off also removes what was already saved.
      if (!saveHistory) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify({ savedAt: Date.now(), messages: messages.slice(-MAX_STORED_MESSAGES) }));
    } catch {
      /* storage full or blocked: the chat still works for this page */
    }
  }, [messages, storageKey, saveHistory]);
  /** Conversation awaiting a reply; non-null while a request is in flight. */
  const [pending, setPending] = useState<MessageItem[] | null>(null);
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const inFlight = useRef<MessageItem[] | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const loading = pending !== null;
  /** The last reply created or removed a goal: offer follow-ups instead of leaving a dead end. */
  const goalChanged = !loading && Boolean(messages[messages.length - 1]?.toolsCalled?.some((t) => GOAL_MUTATION_TOOLS.includes(t.name)));

  const submit = (raw: string) => {
    const query = raw.trim();
    if (!query || pending) return;
    const history = [...messages, { id: `user-${Date.now()}`, role: "user" as const, content: query, timestamp: formatClock() }];
    setInput("");
    setMessages(history);
    setPending(history);
  };

  useImperativeHandle(ref, () => ({
    ask(text: string) {
      setIsOpen(true);
      submit(text);
    },
    open() {
      setIsOpen(true);
    },
    draft(text: string) {
      setIsOpen(true);
      setInput(text);
    },
  }));

  useEffect(() => {
    if (!pending || inFlight.current === pending) return;
    inFlight.current = pending;
    requestReply(pending, modelId)
      .then((data) => {
        setMessages((prev) => [...prev, assistantMessage(data.message?.content || "I couldn't generate a response.", { toolsCalled: data.toolsCalled ?? [] })]);
        if (data.provider && data.model) setProvider({ name: data.provider, model: data.model });
        if (data.toolsCalled?.some((t) => GOAL_MUTATION_TOOLS.includes(t.name))) onGoalsChanged?.();
        if (data.toolsCalled?.some((t) => JOURNAL_MUTATION_TOOLS.includes(t.name))) onJournalChanged?.();
      })
      .catch((err: unknown) => {
        const reason = err instanceof Error ? err.message : "Network error";
        setMessages((prev) => [...prev, assistantMessage(`Sorry, an error occurred while analyzing your health data: ${reason}. Please check your connection or LLM API keys in .env.local.`)]);
      })
      .finally(() => {
        inFlight.current = null;
        setPending(null);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the callback is only used when a reply lands
  }, [pending]);

  useEffect(() => {
    if (isOpen) endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading, isOpen]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submit(input);
    }
  };

  const close = () => setIsOpen(false);
  const dialogRef = useDialog<HTMLDivElement>(isOpen, close, inputRef);

  const clearChat = () => setMessages([assistantMessage("Conversation cleared. What health or sleep question can I answer for you?", { id: "welcome-cleared" })]);

  if (!isOpen) {
    return (
      <button
        onClick={() => setIsOpen(true)}
        aria-label="Open Health AI Assistant"
        className="hidden sm:flex fixed bottom-6 right-6 z-40 items-center sm:space-x-2.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white p-3.5 sm:px-4 sm:py-3 rounded-full shadow-xl shadow-emerald-900/30 hover:shadow-emerald-900/50 hover:scale-105 active:scale-95 transition-all duration-200"
      >
        <Sparkles className="w-5 h-5 text-emerald-100 shrink-0 animate-pulse" />
        <span className="hidden sm:inline font-semibold text-sm tracking-tight pr-1">Ask your coach</span>
      </button>
    );
  }

  return (
    <div
      className={`fixed z-50 transition-all duration-300 flex flex-col bg-white/95 dark:bg-slate-900/95 backdrop-blur-xl border border-slate-200 dark:border-slate-800 shadow-2xl rounded-3xl overflow-hidden ${
        isExpanded ? "inset-4 sm:inset-10" : "bottom-6 right-6 w-full max-w-[440px] h-[640px] max-h-[90vh] max-sm:inset-0 max-sm:h-auto max-sm:max-h-none max-sm:max-w-none max-sm:rounded-none max-sm:pb-[env(safe-area-inset-bottom)]"
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="AI coach"
      ref={dialogRef}
    >
      {/* Header */}
      <div className="p-4 bg-gradient-to-r from-emerald-500/10 via-teal-500/10 to-transparent border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
        <div className="flex items-center space-x-2.5">
          <div className="p-2 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-500 text-white shadow-md shadow-emerald-900/20">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center space-x-2">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">AI Coach</h3>
              <span className="inline-flex rounded-full h-2 w-2 bg-emerald-500" title="Online" />
            </div>
            {models.length > 0 ? (
              <label className="flex items-center text-xs text-slate-500 dark:text-slate-400">
                <span className="sr-only">AI model</span>
                <select
                  value={modelId ?? ""}
                  onChange={(e) => pickModel(e.target.value)}
                  disabled={loading}
                  title={`${provider.name} (${provider.model})`}
                  className="max-w-[220px] truncate bg-transparent border border-slate-200 dark:border-slate-700 rounded-md px-1.5 py-0.5 text-[11px] text-slate-600 dark:text-slate-300 focus:border-emerald-500 disabled:opacity-60"
                >
                  {!modelId && <option value="">{provider.name} ({provider.model})</option>}
                  {models.map((m) => (
                    <option key={m.id} value={m.id} disabled={!m.available}>
                      {m.label} · Free{m.available ? "" : " (API key not set)"}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                {provider.name} ({provider.model})
              </div>
            )}
          </div>
        </div>
        <div className="flex items-center space-x-1">
          <button onClick={clearChat} title="Clear chat" aria-label="Clear chat" className={ICON_BTN}>
            <Trash2 className="w-4 h-4" />
          </button>
          <button onClick={() => setIsExpanded((v) => !v)} title={isExpanded ? "Collapse" : "Expand"} aria-label={isExpanded ? "Collapse coach" : "Expand coach"} className={`${ICON_BTN} max-sm:hidden`}>
            {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button onClick={close} title="Close (Esc)" aria-label="Close coach" className={ICON_BTN}>
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
        {messages.map((msg) => {
          const isUser = msg.role === "user";
          const tools = msg.toolsCalled ?? [];
          return (
            <div key={msg.id} className={`flex flex-col ${isUser ? "items-end" : "items-start"}`}>
              <div className={`flex items-start space-x-2 max-w-[88%] ${isUser ? "flex-row-reverse space-x-reverse" : ""}`}>
                <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${isUser ? "bg-emerald-600 text-white" : "bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"}`}>
                  {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
                </div>
                <div className={`rounded-2xl p-3.5 shadow-sm ${isUser ? "bg-emerald-600 text-white rounded-tr-sm" : "bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 rounded-tl-sm text-slate-800 dark:text-slate-200"}`}>
                  {tools.length > 0 && (
                    <div className="mb-2.5 pb-2 border-b border-slate-200 dark:border-slate-700">
                      <button onClick={() => setExpandedTools((p) => ({ ...p, [msg.id]: !p[msg.id] }))} className="w-full flex items-center justify-between text-xs font-mono text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 hover:bg-emerald-500/20 px-2.5 py-1.5 rounded-lg transition-colors">
                        <span className="flex items-center space-x-1.5">
                          <Wrench className="w-3.5 h-3.5" />
                          <span>
                            {tools.length} health tool{tools.length > 1 ? "s" : ""} called
                          </span>
                        </span>
                        {expandedTools[msg.id] ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      </button>
                      {expandedTools[msg.id] && (
                        <div className="mt-2 space-y-1.5 animate-in fade-in duration-150">
                          {tools.map((tool, i) => (
                            <div key={i} className="p-2 rounded-lg bg-white/60 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 text-[11px]">
                              <div className="font-semibold text-emerald-600 dark:text-emerald-400 font-mono">⚡ {tool.name}</div>
                              {tool.resultSummary && <div className="text-slate-600 dark:text-slate-400 mt-0.5 text-[11px]">{tool.resultSummary}</div>}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  <div className={isUser ? "[&_p]:text-white [&_strong]:text-white" : ""}>{renderMarkdown(msg.content)}</div>
                  <div className={`text-[11px] mt-1.5 text-right ${isUser ? "text-emerald-100/70" : "text-slate-500 dark:text-slate-400"}`}>{msg.timestamp}</div>
                </div>
              </div>
            </div>
          );
        })}
        {loading && (
          <div className="flex items-center space-x-2 text-slate-500 dark:text-slate-400 italic p-2 bg-slate-50 dark:bg-slate-950/40 rounded-xl border border-slate-100 dark:border-slate-800/60 w-fit">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500" />
            <span className="text-[11px]">Analyzing Google Health data & synthesizing advice...</span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      {(messages.length <= 3 || goalChanged) && (
        <div className="px-4 py-2 border-t border-slate-100 dark:border-slate-800/60 bg-slate-50/50 dark:bg-slate-950/30 max-h-32 overflow-y-auto">
          <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">{goalChanged ? "What next?" : "Try asking:"}</div>
          <div className="flex flex-wrap gap-1.5">
            {suggestions.slice(0, goalChanged ? 4 : 3).map(({ label, prompt, icon }) => {
              const Icon = SUGGESTION_ICONS[icon];
              return (
                <button key={prompt} onClick={() => submit(prompt)} disabled={loading} className={`${CHIP} border-emerald-500/40 bg-emerald-500/5`}>
                  <Icon className="w-3 h-3 text-emerald-500" />
                  <span>{label}</span>
                </button>
              );
            })}
            {!goalChanged &&
              STARTER_PROMPTS.map(({ text, icon: Icon }) => (
                <button key={text} onClick={() => submit(text)} disabled={loading} className={`${CHIP} border-slate-200 dark:border-slate-700`}>
                  <Icon className="w-3 h-3 text-emerald-500" />
                  <span>{text}</span>
                </button>
              ))}
          </div>
        </div>
      )}

      {/* Composer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="relative flex items-center">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder="Ask about your health, or set a goal..."
            rows={1}
            disabled={loading}
            aria-label="Message"
            className="w-full pl-3.5 pr-12 py-2.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-2xl text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-600 focus:border-emerald-500 resize-none max-h-28"
          />
          <button onClick={() => submit(input)} disabled={loading || !input.trim()} aria-label="Send message" className="absolute right-2 p-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:hover:bg-emerald-600 text-white rounded-xl shadow-md transition-colors">
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 px-1">
          <span>Can&apos;t detect emergencies. Chest pain or stroke signs: call emergency services.</span>
        </div>
        <label className="mt-1 flex items-center gap-1.5 px-1 text-xs text-slate-500 dark:text-slate-400">
          <input type="checkbox" checked={saveHistory} onChange={(e) => setPrefs({ saveChatHistory: e.target.checked })} className="accent-emerald-600" />
          {saveHistory ? `History is saved on this device for ${CHAT_TTL_DAYS} days` : "History isn't saved: it's gone when you leave"}
        </label>
      </div>
    </div>
  );
}
