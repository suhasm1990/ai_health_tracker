"use client";

import { Bell, BellOff, Loader2, Send } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { usePreferences } from "@/lib/preferences";
import { currentSubscription, pushSupport, subscribeThisDevice, unsubscribeThisDevice, type PushSupport } from "@/lib/push/client";
import { clock12 } from "@/lib/push/messages";
import { morningFallbackTime, nudgeTime, settingsBedtime, WIND_DOWN_MINUTES } from "@/lib/push/schedule";

const BTN = "inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors disabled:opacity-50";

interface ServerState {
  publicKey: string | null;
  available: boolean;
  signedIn: boolean;
  subscribed: boolean;
}

/** Morning briefing and bedtime nudge, sent as notifications to the devices the user turns them on for. */
export function RemindersPanel({ signedIn }: { signedIn: boolean }) {
  const [prefs, setPrefs] = usePreferences();
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [server, setServer] = useState<ServerState | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const refresh = useCallback(async () => {
    const s = pushSupport();
    setSupport(s);
    const sub = s === "supported" ? await currentSubscription().catch(() => null) : null;
    const res = await fetch(`/api/push${sub ? `?endpoint=${encodeURIComponent(sub.endpoint)}` : ""}`, { cache: "no-store" }).catch(() => null);
    setServer(res?.ok ? await res.json() : { publicKey: null, available: false, signedIn, subscribed: false });
  }, [signedIn]);

  useEffect(() => {
    // Reads browser-only APIs, so it runs after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  const run = async (work: () => Promise<string | void>) => {
    setBusy(true);
    setMessage(null);
    try {
      const text = await work();
      if (text) setMessage({ error: false, text });
    } catch (err) {
      setMessage({ error: true, text: err instanceof Error ? err.message : "Something went wrong" });
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  const enable = () =>
    run(async () => {
      await subscribeThisDevice(server!.publicKey!);
      if (!prefs.reminders.morning && !prefs.reminders.bedtime) setPrefs({ reminders: { morning: true, bedtime: true } });
      return "Reminders are on for this device.";
    });
  const disable = () => run(async () => void (await unsubscribeThisDevice()));
  const test = () =>
    run(async () => {
      const res = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "test" }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't send a test");
      if (!data.delivered) throw new Error("No device accepted it. Turn reminders off and on again here.");
      return "Test sent. It should appear in a few seconds.";
    });

  let status: React.ReactNode = null;
  if (!signedIn) status = "Sign in with Google to get reminders.";
  else if (!server || support === null) status = "Checking this device…";
  else if (!server.publicKey) status = "Reminders aren't set up on this server yet.";
  else if (support === "needs-install") status = "On iPhone and iPad, add this app to your Home Screen first (Share → Add to Home Screen), then open it from there.";
  else if (support === "unsupported") status = "This browser can't show notifications.";

  const ready = !status && server?.publicKey;

  return (
    <Panel>
      <PanelHeader icon={Bell} iconClass="bg-amber-500/10 text-amber-600 border-amber-500/20" title="Reminders" subtitle="Notifications on the devices you choose" />
      <div className="space-y-3">
        {(
          [
            [
              "morning",
              "Morning briefing",
              `After you wake up, once your watch syncs last night's sleep and you're on your feet: the coach's read on your sleep, recovery and what matters today. If it can't tell you're up, it comes by ${clock12(morningFallbackTime(prefs))}.`,
            ],
            [
              "bedtime",
              "Bedtime nudge",
              `${WIND_DOWN_MINUTES} minutes before tonight's bedtime on your Today plan, which moves with your sleep debt and training. Without sleep data, at ${clock12(nudgeTime(settingsBedtime(prefs)))}.`,
            ],
          ] as const
        ).map(([kind, label, hint]) => (
          <label key={kind} className="flex items-start justify-between gap-4 py-1">
            <span>
              <span className="block text-sm font-medium text-slate-900 dark:text-white">{label}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">{hint}</span>
            </span>
            <input
              type="checkbox"
              checked={prefs.reminders[kind]}
              disabled={!signedIn}
              onChange={(e) => setPrefs({ reminders: { ...prefs.reminders, [kind]: e.target.checked } })}
              className="w-5 h-5 mt-0.5 accent-emerald-600 shrink-0"
            />
          </label>
        ))}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
          {status ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">{status}</p>
          ) : server?.subscribed ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-emerald-700 dark:text-emerald-400 font-medium mr-auto">This device gets your reminders.</span>
              <button onClick={test} disabled={busy} className={`${BTN} border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800`}>
                <Send className="w-4 h-4" />
                Send a test
              </button>
              <button onClick={disable} disabled={busy} className={`${BTN} text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800`}>
                <BellOff className="w-4 h-4" />
                Stop on this device
              </button>
            </div>
          ) : ready ? (
            <button onClick={enable} disabled={busy} className={`${BTN} bg-emerald-600 hover:bg-emerald-500 text-white`}>
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Bell className="w-4 h-4" />}
              Get reminders on this device
            </button>
          ) : null}
          {message && (
            <p role={message.error ? "alert" : "status"} className={`text-sm ${message.error ? "text-rose-600 dark:text-rose-400" : "text-emerald-700 dark:text-emerald-400"}`}>
              {message.text}
            </p>
          )}
          <p className="text-xs text-slate-500 dark:text-slate-400">Checked about once an hour in your time zone, so the briefing can come up to an hour after you wake, and the nudge up to half an hour early. Nothing is sent unless you turn a reminder on.</p>
        </div>
      </div>
    </Panel>
  );
}
