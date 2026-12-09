import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Activity, Brain, Database, Eye, LogIn, ShieldCheck, Smartphone } from "lucide-react";
import { listFreeModels, PROVIDER_LABELS, resolveLlmConfig } from "@/lib/llm/config";

export const metadata: Metadata = {
  title: "Connect your data | AI Health Tracker",
  description: "What connecting your Google account shares with AI Health Tracker, what is stored, and how to bring in iPhone and Apple Watch data.",
};

const APPLE_SYNC_HELP = "https://support.google.com/googlehealth/answer/17037331";

function Card({ icon: Icon, title, children }: { icon: typeof Activity; title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-900/60 p-4 sm:p-5 space-y-2">
      <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900 dark:text-white">
        <Icon className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
        {title}
      </h2>
      <div className="space-y-2 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{children}</div>
    </section>
  );
}

/** Pre-consent screen: what Google will ask for and why, before the user leaves for Google's consent page. */
export default function ConnectPage() {
  const llm = resolveLlmConfig();
  const providers = [...new Set([...(llm.provider === "mock" ? [] : [llm.provider]), ...listFreeModels().filter((m) => m.available).map((m) => m.provider)])];
  const aiNames = providers.map((p) => PROVIDER_LABELS[p] ?? "an outside AI provider");

  return (
    <main className="mx-auto max-w-2xl space-y-4 px-4 py-8 sm:py-12">
      <header className="space-y-2">
        <Link href="/" className="text-sm text-emerald-700 dark:text-emerald-400 underline underline-offset-2">
          ← Back to the demo
        </Link>
        <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">Connect your health data</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          The dashboard you saw is sample data. Connecting your Google account replaces it with your own. Here is what that means before Google asks you.
        </p>
      </header>

      <Card icon={Eye} title="What Google will ask you to share (read-only)">
        <ul className="list-disc pl-5 space-y-1">
          <li><strong>Your name, email and photo</strong>, to show who is signed in.</li>
          <li><strong>Activity and fitness:</strong> steps, distance, calories, active minutes and workouts.</li>
          <li><strong>Health metrics:</strong> heart rate, HRV, breathing rate, blood oxygen, skin temperature, weight and height.</li>
          <li><strong>Sleep:</strong> sessions and stages.</li>
          <li><strong>Device settings:</strong> which watches and apps send your data, and their battery and sync status.</li>
        </ul>
        <p>You can untick any of these on Google&apos;s screen. The app never writes to or deletes anything in your Google account.</p>
      </Card>

      <Card icon={Database} title="What is stored">
        <p>
          Daily summaries and workouts (the last 90 days to start, then a nightly update), your goals, journal and anything you ask the coach
          to remember, plus an encrypted token so the nightly sync can run. You can download or delete all of it at any time in Settings.
        </p>
      </Card>

      <Card icon={Brain} title="What is sent to an AI">
        <p>
          Only when you use the coach: the numbers needed to answer your question are sent to {aiNames.length ? aiNames.join(" or ") : "no outside provider (the coach runs inside the app)"}.
          The dashboard itself, scores and charts never leave the app.
        </p>
      </Card>

      <Card icon={Smartphone} title="Using an iPhone or Apple Watch?">
        <p>Apple Health has no web connection, so your iPhone data reaches this app through Google Health:</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Install the <strong>Google Health</strong> app on your iPhone and sign in with the same Google account you&apos;ll use here.</li>
          <li>In Google Health, turn on <strong>Apple Health sync</strong> and allow it to read steps, workouts, heart rate, HRV and sleep.</li>
          <li>Open Google Health once a day (or allow Background App Refresh) so new data uploads.</li>
          <li>Come back here and connect. Data from your Apple Watch shows up as &ldquo;Apple Watch&rdquo; on the Health tab.</li>
        </ol>
        <p>
          <a className="text-emerald-700 dark:text-emerald-400 underline underline-offset-2" href={APPLE_SYNC_HELP} target="_blank" rel="noreferrer">
            Google&apos;s guide to syncing with Apple Health
          </a>
        </p>
      </Card>

      <Card icon={ShieldCheck} title="Not medical advice">
        <p>Scores, flags and coach answers are for general wellness. They can&apos;t detect emergencies or diagnose anything.</p>
      </Card>

      <div className="flex flex-col sm:flex-row gap-3 pt-2">
        <a href="/api/auth/login" className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow">
          <LogIn className="w-4 h-4" />
          Continue to Google
        </a>
        <Link href="/" className="inline-flex items-center justify-center px-5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 font-semibold">
          Keep exploring the demo
        </Link>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        Read the full <Link href="/privacy" className="underline">privacy policy</Link>.
      </p>
    </main>
  );
}
