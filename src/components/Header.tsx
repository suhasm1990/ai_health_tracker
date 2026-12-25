"use client";

import { ChevronDown, Code2, LogIn, LogOut, Radio, RefreshCw, Settings, Share2, User } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { clearOfflineData } from "@/components/ServiceWorker";
import { TopTabs } from "@/components/shell/AppNav";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Avatar } from "@/components/ui/Avatar";
import type { Tab } from "@/hooks/useTab";
import type { AuthStatus, PairedDevice } from "@/lib/types";

interface HeaderProps {
  authStatus: AuthStatus;
  devices: PairedDevice[];
  isRefreshing: boolean;
  onToggleDemo: () => void;
  onRefresh: () => void;
  /** When metrics last arrived (epoch ms); shown as "Updated 3m ago". */
  loadedAt?: number | null;
  /** Developer tool; only passed for admins. */
  onOpenApiTester?: () => void;
  onOpenShareCard: () => void;
  /** The section tabs sit in the header on tablet and desktop. */
  tab: Tab;
  onTabChange: (tab: Tab) => void;
}

/** The pre-consent page, which explains what connecting shares before sending people to Google. */
const LOGIN_URL = "/connect";

/** Re-renders every `ms` so relative times stay true. */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

function updatedText(loadedAt: number, now: number) {
  const minutes = Math.max(0, Math.floor((now - loadedAt) / 60_000));
  return minutes < 1 ? "Updated just now" : minutes < 60 ? `Updated ${minutes} min ago` : `Updated ${Math.floor(minutes / 60)} h ago`;
}

/** Clears the session cookie, then reloads so the server re-renders in demo mode. */
async function logout() {
  try {
    await fetch("/api/auth/logout", { method: "POST" });
    await clearOfflineData();
  } finally {
    window.location.reload();
  }
}

const ICON_BTN =
  "touch-target inline-flex items-center justify-center size-9 rounded-full text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors";
const MENU_ITEM =
  "w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors text-left";

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5 shrink-0 rounded-xl" aria-label="AI Health Tracker, home">
      <span className="relative size-8 rounded-[10px] bg-gradient-to-br from-emerald-400 via-emerald-500 to-teal-600 flex items-center justify-center shadow-[0_4px_14px_-4px_rgb(16_185_129/0.6)]">
        {/* A pulse line drawn as one stroke: the app's mark. */}
        <svg viewBox="0 0 24 24" className="size-[18px] text-white" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
        </svg>
      </span>
      <span className="font-semibold text-[15px] tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
        AI Health<span className="hidden min-[400px]:inline"> Tracker</span>
      </span>
    </Link>
  );
}

/** One menu for account, appearance and the less-used actions, so the bar itself stays calm. */
function ProfileMenu({
  authStatus,
  showDemoToggle,
  isRefreshing,
  loadedAt,
  onToggleDemo,
  onRefresh,
  onOpenShareCard,
  onOpenApiTester,
}: {
  authStatus: AuthStatus;
  showDemoToggle: boolean;
  isRefreshing: boolean;
  loadedAt: number | null;
  onToggleDemo: () => void;
  onRefresh: () => void;
  onOpenShareCard: () => void;
  onOpenApiTester?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const now = useNow(30_000);
  const { user } = authStatus;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const then = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Account and settings"
        className="touch-target flex items-center gap-1 rounded-full p-0.5 pr-1.5 hover:bg-slate-900/5 dark:hover:bg-white/10 transition-colors"
      >
        {authStatus.isAuthenticated ? (
          <Avatar user={user} size="md" className="ring-0!" />
        ) : (
          <span className="size-8 rounded-full bg-slate-200 dark:bg-white/10 flex items-center justify-center text-slate-600 dark:text-slate-300">
            <User className="w-4 h-4" />
          </span>
        )}
        <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 top-[calc(100%+8px)] w-72 p-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-white/10 shadow-2xl shadow-slate-900/10 dark:shadow-black/50 animate-in fade-in zoom-in-95 slide-in-from-top-1 duration-150 origin-top-right"
        >
          <div className="px-3 pt-2 pb-3 mb-1 border-b border-slate-100 dark:border-white/[0.06]">
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{authStatus.isAuthenticated ? user?.displayName || "Your account" : "Not connected"}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {authStatus.isDemo ? "Showing sample data" : loadedAt !== null ? updatedText(loadedAt, now) : user?.email || "Connected"}
            </p>
          </div>
          <button role="menuitem" onClick={then(onRefresh)} disabled={isRefreshing} className={MENU_ITEM}>
            <RefreshCw className={`w-4 h-4 text-slate-500 ${isRefreshing ? "animate-spin text-emerald-500" : ""}`} />
            {isRefreshing ? "Syncing…" : "Sync now"}
          </button>
          <button role="menuitem" onClick={then(onOpenShareCard)} className={MENU_ITEM}>
            <Share2 className="w-4 h-4 text-slate-500" />
            Share today&apos;s card
          </button>
          {showDemoToggle && (
            <button role="menuitem" onClick={then(onToggleDemo)} className={MENU_ITEM}>
              <Radio className="w-4 h-4 text-slate-500" />
              {authStatus.isDemo ? "Use my data" : "Try demo data"}
            </button>
          )}
          <Link role="menuitem" href="/settings" className={MENU_ITEM}>
            <Settings className="w-4 h-4 text-slate-500" />
            Settings &amp; privacy
          </Link>
          {onOpenApiTester && (
            <button role="menuitem" onClick={then(onOpenApiTester)} className={MENU_ITEM}>
              <Code2 className="w-4 h-4 text-slate-500" />
              API explorer
            </button>
          )}
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 mt-1 border-t border-slate-100 dark:border-white/[0.06]">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">Theme</span>
            <ThemeToggle />
          </div>
          {authStatus.isAuthenticated && (
            <button role="menuitem" onClick={logout} className={`${MENU_ITEM} text-rose-600! dark:text-rose-400!`}>
              <LogOut className="w-4 h-4" />
              Sign out
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Header({ authStatus, devices, isRefreshing, loadedAt = null, onToggleDemo, onRefresh, onOpenApiTester, onOpenShareCard, tab, onTabChange }: HeaderProps) {
  // Signed-out visitors can only see the demo; the Connect button is their way out of it.
  const showDemoToggle = authStatus.isAuthenticated && (authStatus.isDemo || devices.length === 0);
  const hasInbox = authStatus.isAuthenticated && !authStatus.isDemo;

  return (
    <header className="sticky top-0 z-30 bg-slate-50/75 dark:bg-slate-950/75 backdrop-blur-xl backdrop-saturate-150 border-b border-slate-200/70 dark:border-white/[0.06]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 h-14 sm:h-16 grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <Brand />

        <div className="justify-self-center">
          <TopTabs tab={tab} onChange={onTabChange} />
        </div>

        <div className="justify-self-end flex items-center gap-1 sm:gap-1.5">
          <button onClick={onRefresh} disabled={isRefreshing} title="Sync now" aria-label="Sync now" className={`${ICON_BTN} max-sm:hidden!`}>
            <RefreshCw className={`w-[18px] h-[18px] ${isRefreshing ? "animate-spin text-emerald-500" : ""}`} />
          </button>
          <NotificationBell enabled={hasInbox} className={`${ICON_BTN} p-0!`} />
          {!authStatus.isAuthenticated && (
            <a
              href={LOGIN_URL}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[13px] font-semibold hover:opacity-90 active:scale-[0.97] transition"
            >
              <LogIn className="w-4 h-4" />
              <span>Connect<span className="hidden sm:inline"> Google</span></span>
            </a>
          )}
          <ProfileMenu
            authStatus={authStatus}
            showDemoToggle={showDemoToggle}
            isRefreshing={isRefreshing}
            loadedAt={loadedAt}
            onToggleDemo={onToggleDemo}
            onRefresh={onRefresh}
            onOpenShareCard={onOpenShareCard}
            onOpenApiTester={onOpenApiTester}
          />
        </div>
      </div>
    </header>
  );
}
