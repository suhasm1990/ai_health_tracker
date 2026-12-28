"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { AlertTriangle, Check, ChevronRight, Download, ExternalLink, Hand, LogIn, Smartphone, Watch } from "lucide-react";

type Phone = "iphone" | "android";
type DeviceId = "apple-watch" | "oura" | "ringconn" | "whoop" | "samsung" | "fitbit" | "phone-only";

/** One instruction inside step 2: where to do it, the taps in order, and the screen it ends on. */
interface SubStep {
  app: string;
  text: ReactNode;
  taps: string[];
  screen?: Screen;
}

/** A simplified drawing of the screen the user should end up on. Illustrative only, not a copy of the real app. */
interface Screen {
  app: string;
  title: string;
  rows: { label: string; on?: boolean; button?: boolean }[];
}

interface Device {
  id: DeviceId;
  label: string;
  phones: Phone[];
  /** Shown when Google doesn't list this device for the chosen phone. */
  caution?: Partial<Record<Phone, ReactNode>>;
}

const DEVICES: Device[] = [
  { id: "apple-watch", label: "Apple Watch", phones: ["iphone"] },
  { id: "oura", label: "Oura Ring", phones: ["iphone", "android"] },
  { id: "ringconn", label: "RingConn", phones: ["iphone", "android"] },
  {
    id: "whoop",
    label: "WHOOP",
    phones: ["iphone", "android"],
    caution: {
      iphone: (
        <>
          Google lists WHOOP for Android phones only. On an iPhone, some WHOOP data may not reach Google Health through Apple Health. Try the steps
          below, then check that sleep and steps appear in Google Health before you connect here.
        </>
      ),
    },
  },
  { id: "samsung", label: "Galaxy Watch", phones: ["android"] },
  { id: "fitbit", label: "Fitbit or Pixel Watch", phones: ["iphone", "android"] },
  { id: "phone-only", label: "Just my phone", phones: ["iphone", "android"] },
];

const PLAY_STORE = "https://play.google.com/store/search?q=google%20health&c=apps";
const APPLE_HELP = "https://support.google.com/googlehealth/answer/17037331";
const DEVICES_HELP = "https://support.google.com/googlehealth/answer/14236613";

const APPLE_HEALTH_IN_GOOGLE: SubStep = {
  app: "Google Health",
  text: (
    <>
      Link Apple Health. When Apple asks which data to share, choose <strong>Turn All Categories On</strong>, then <strong>Allow</strong>. Needs iOS 16.4 or later.
    </>
  ),
  taps: ["Connections", "Apps and services", "Apple Health", "Get started", "Agree"],
  screen: {
    app: "Health access",
    title: "Google Health would like to read",
    rows: [{ label: "Turn All Categories On", button: true }, { label: "Steps", on: true }, { label: "Sleep", on: true }, { label: "Heart Rate", on: true }, { label: "Workouts", on: true }],
  },
};

const HEALTH_CONNECT_IN_GOOGLE: SubStep = {
  app: "Google Health",
  text: (
    <>
      Link Health Connect and <strong>allow all</strong> the data types it asks about.
    </>
  ),
  taps: ["Connections", "Apps and services", "Health Connect", "Allow all"],
  screen: {
    app: "Health Connect",
    title: "Let Google Health read",
    rows: [{ label: "Allow all", on: true }, { label: "Steps", on: true }, { label: "Sleep", on: true }, { label: "Heart rate", on: true }, { label: "Exercise", on: true }],
  },
};

/** Step inside the watch or ring's own app that sends its data to the phone's health store. */
function deviceAppStep(app: string, phone: Phone): SubStep {
  const store = phone === "iphone" ? "Apple Health" : "Health Connect";
  return {
    app: `${app} app`,
    text: (
      <>
        Open the {app} app, find its <strong>{store}</strong> setting (usually under your profile or settings) and turn it on. Allow every data type it asks for.
      </>
    ),
    taps: ["Profile or Settings", store, "Turn on", "Allow all"],
  };
}

function stepsFor(phone: Phone, device: DeviceId): SubStep[] {
  const hub = phone === "iphone" ? APPLE_HEALTH_IN_GOOGLE : HEALTH_CONNECT_IN_GOOGLE;
  switch (device) {
    case "apple-watch":
      return [
        { app: "Apple Watch", text: <>Make sure your watch is paired with this iPhone. Its data already goes to Apple Health, so there&apos;s no extra app to set up.</>, taps: [] },
        hub,
      ];
    case "oura":
      return [deviceAppStep("Oura", phone), hub];
    case "ringconn":
      return [deviceAppStep("RingConn", phone), hub];
    case "whoop":
      return [deviceAppStep("WHOOP", phone), hub];
    case "samsung":
      return [
        {
          app: "Samsung Health",
          text: (
            <>
              In Samsung Health, turn on <strong>Health Connect</strong> sync and agree to its health-data consent, then allow all data types.
            </>
          ),
          taps: ["Settings", "Health Connect", "Allow all"],
        },
        hub,
      ];
    case "fitbit":
      return [
        {
          app: "Google Health",
          text: (
            <>
              Fitbit and Pixel Watch talk to Google Health directly. In Google Health, add your device and follow the pairing steps.
              {phone === "iphone" ? " (Pixel Watch needs an Android phone.)" : ""}
            </>
          ),
          taps: ["Add a device", "Choose your Fitbit or Pixel Watch", "Follow the pairing steps"],
        },
      ];
    case "phone-only":
      return [
        {
          app: phone === "iphone" ? "iPhone" : "Android phone",
          text: <>Your phone counts steps by itself. Keep it with you during the day.</>,
          taps: [],
        },
        hub,
      ];
  }
}

function StepBadge({ n, done }: { n: number; done?: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${
        done ? "bg-emerald-600 text-white" : "bg-emerald-600/10 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-600/30"
      }`}
    >
      {n}
    </span>
  );
}

/** Taps shown as a row of buttons with arrows, the last one highlighted. */
function TapPath({ taps }: { taps: string[] }) {
  if (!taps.length) return null;
  return (
    <ol className="flex flex-wrap items-center gap-1.5 text-xs" aria-label="Taps in order">
      {taps.map((t, i) => (
        <li key={t} className="flex items-center gap-1.5">
          <span
            className={`rounded-lg px-2.5 py-1 font-semibold ${
              i === taps.length - 1
                ? "bg-emerald-600 text-white shadow-sm"
                : "bg-slate-100 text-slate-700 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
            }`}
          >
            {t}
          </span>
          {i < taps.length - 1 && <ChevronRight className="h-3.5 w-3.5 text-slate-400" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

/** A small phone outline holding a simplified screen. */
function PhoneFrame({ children, caption }: { children: ReactNode; caption: string }) {
  return (
    <figure className="mx-auto w-44 shrink-0 sm:mx-0" aria-hidden>
      <div className="rounded-[1.6rem] border-[5px] border-slate-800 bg-white p-2 shadow-lg dark:border-slate-600 dark:bg-slate-950">
        <div className="mx-auto mb-2 h-1.5 w-12 rounded-full bg-slate-200 dark:bg-slate-700" />
        <div className="min-h-[13rem] space-y-1.5 text-[10px] leading-tight text-slate-700 dark:text-slate-200">{children}</div>
      </div>
      <figcaption className="mt-1.5 text-center text-[11px] text-slate-500 dark:text-slate-400">{caption}</figcaption>
    </figure>
  );
}

function Toggle({ on }: { on?: boolean }) {
  return (
    <span className={`relative inline-block h-3.5 w-6 rounded-full ${on ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"}`}>
      <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${on ? "left-3" : "left-0.5"}`} />
    </span>
  );
}

function ScreenMock({ screen }: { screen: Screen }) {
  return (
    <PhoneFrame caption="What you should end up on">
      <p className="font-semibold text-slate-500 dark:text-slate-400">{screen.app}</p>
      <p className="text-[11px] font-bold text-slate-900 dark:text-white">{screen.title}</p>
      {screen.rows.map((r) =>
        r.button ? (
          <div key={r.label} className="relative rounded-md bg-emerald-600 px-2 py-1.5 text-center font-semibold text-white ring-2 ring-emerald-300 dark:ring-emerald-700">
            {r.label}
            <Hand className="absolute -bottom-2 -right-1 h-4 w-4 text-slate-900 dark:text-white" />
          </div>
        ) : (
          <div key={r.label} className="flex items-center justify-between rounded-md bg-slate-50 px-2 py-1.5 dark:bg-slate-900">
            <span>{r.label}</span>
            <Toggle on={r.on} />
          </div>
        ),
      )}
    </PhoneFrame>
  );
}

function StoreMock({ phone }: { phone: Phone }) {
  return (
    <PhoneFrame caption={phone === "iphone" ? "App Store" : "Google Play"}>
      <div className="rounded-md bg-slate-100 px-2 py-1.5 text-slate-500 dark:bg-slate-800 dark:text-slate-400">🔍 google health</div>
      <div className="flex items-center gap-2 rounded-md p-1.5 ring-2 ring-emerald-500">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 via-emerald-400 to-amber-300 text-white">
          <Smartphone className="h-4 w-4" />
        </span>
        <span className="flex-1">
          <span className="block font-bold text-slate-900 dark:text-white">Google Health</span>
          <span className="block text-slate-500">Google LLC</span>
        </span>
        <span className="relative rounded-full bg-emerald-600 px-2 py-0.5 font-bold text-white">
          {phone === "iphone" ? "Get" : "Install"}
          <Hand className="absolute -bottom-3 -right-2 h-4 w-4 text-slate-900 dark:text-white" />
        </span>
      </div>
      <div className="h-px bg-slate-200 dark:bg-slate-800" />
      <p className="pt-1 font-semibold text-slate-900 dark:text-white">Then open it and</p>
      <div className="flex items-center gap-1.5 rounded-md border border-slate-200 px-2 py-1.5 dark:border-slate-700">
        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-slate-900 text-[8px] font-bold text-white dark:bg-white dark:text-slate-900">G</span>
        Sign in with Google
      </div>
    </PhoneFrame>
  );
}

function ConsentMock() {
  const rows = ["See your activity and fitness", "See your heart rate and vitals", "See your sleep", "See your devices"];
  return (
    <PhoneFrame caption="Tick every box">
      <p className="text-[11px] font-bold text-slate-900 dark:text-white">AI Health Tracker wants access</p>
      <div className="flex items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-1.5 font-semibold ring-2 ring-emerald-500 dark:bg-emerald-950/40">
        <Check className="h-3 w-3 rounded-sm bg-emerald-600 text-white" /> Select all
      </div>
      {rows.map((r) => (
        <div key={r} className="flex items-center gap-1.5 px-2 py-1">
          <Check className="h-3 w-3 shrink-0 rounded-sm bg-emerald-600 text-white" /> {r}
        </div>
      ))}
      <div className="flex justify-end pt-1">
        <span className="rounded-full bg-sky-600 px-2.5 py-1 font-semibold text-white">Continue</span>
      </div>
    </PhoneFrame>
  );
}

function WarningMock() {
  return (
    <PhoneFrame caption="Only if this warning appears">
      <AlertTriangle className="h-5 w-5 text-amber-500" />
      <p className="text-[11px] font-bold text-slate-900 dark:text-white">Google hasn&apos;t verified this app</p>
      <p className="text-slate-500 dark:text-slate-400">The app is requesting access to sensitive info in your Google Account…</p>
      <div className="relative inline-block rounded px-1 font-semibold text-sky-700 ring-2 ring-emerald-500 dark:text-sky-400">
        1. Advanced
      </div>
      <div className="relative rounded px-1 py-0.5 font-semibold text-sky-700 underline ring-2 ring-emerald-500 dark:text-sky-400">
        2. Go to AI Health Tracker (unsafe)
        <Hand className="absolute -bottom-3 right-0 h-4 w-4 text-slate-900 dark:text-white" />
      </div>
      <div className="flex justify-end pt-2">
        <span className="rounded-full bg-sky-600 px-2.5 py-1 font-semibold text-white">Back to safety</span>
      </div>
    </PhoneFrame>
  );
}

function Choice({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-sm font-semibold transition-colors ${
        selected
          ? "bg-emerald-600 text-white shadow-sm"
          : "bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-800"
      }`}
    >
      {selected && <Check className="h-4 w-4" aria-hidden />}
      {children}
    </button>
  );
}

function StepCard({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="rounded-2xl border border-slate-200 bg-white/80 p-4 dark:border-slate-800 dark:bg-slate-900/60 sm:p-5">
      <h3 className="mb-3 flex items-center gap-3 text-base font-semibold text-slate-900 dark:text-white">
        <StepBadge n={n} />
        {title}
      </h3>
      <div className="space-y-3 text-sm leading-relaxed text-slate-700 dark:text-slate-300">{children}</div>
    </li>
  );
}

const noopSubscribe = () => () => {};

const LINK = "inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 underline underline-offset-2";

/** Illustrated three-step setup for new users: Google Health, their watch or ring, then connecting here. */
export function SetupGuide() {
  // Start on the visitor's own kind of phone (iPhone on the server and on desktops); they can still switch.
  const detected = useSyncExternalStore<Phone>(noopSubscribe, () => (/android/i.test(navigator.userAgent) ? "android" : "iphone"), () => "iphone");
  const [picked, setPicked] = useState<Phone | null>(null);
  const [pickedDevice, setDevice] = useState<DeviceId | null>(null);
  const phone = picked ?? detected;

  const devices = DEVICES.filter((d) => d.phones.includes(phone));
  // Keep the chosen device when it works with this phone, otherwise fall back to the first one listed.
  const current = devices.find((d) => d.id === pickedDevice) ?? devices[0];
  const device = current.id;
  const subSteps = stepsFor(phone, device);
  const caution = current.caution?.[phone];

  return (
    <section aria-labelledby="setup-guide" className="space-y-3">
      <div className="space-y-1">
        <h2 id="setup-guide" className="text-xl font-bold text-slate-900 dark:text-white">
          Set up in 3 steps
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          This app reads your data from Google Health, so your watch or ring has to reach Google Health first. It takes about 10 minutes.
        </p>
      </div>

      <div className="space-y-2">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">Which phone do you use?</p>
        <div role="radiogroup" aria-label="Your phone" className="flex flex-wrap gap-2">
          <Choice selected={phone === "iphone"} onClick={() => setPicked("iphone")}>
            iPhone
          </Choice>
          <Choice selected={phone === "android"} onClick={() => setPicked("android")}>
            Android
          </Choice>
        </div>
      </div>

      <ol className="space-y-3">
        <StepCard n={1} title="Install Google Health and sign in">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <StoreMock phone={phone} />
            <div className="space-y-2">
              <p>
                <Download className="mr-1 inline h-4 w-4 text-emerald-600" aria-hidden />
                Search for <strong>Google Health</strong> in the {phone === "iphone" ? "App Store" : "Play Store"} and install it.
              </p>
              <p>
                Open it and <strong>sign in with your Google account</strong>. Use the same account you&apos;ll use here in step 3.
              </p>
              {phone === "android" && (
                <p>
                  <a className={LINK} href={PLAY_STORE} target="_blank" rel="noreferrer">
                    Open Google Play <ExternalLink className="h-3.5 w-3.5" aria-hidden />
                  </a>
                </p>
              )}
            </div>
          </div>
        </StepCard>

        <StepCard n={2} title="Connect your watch or ring">
          <div className="space-y-2">
            <p className="font-semibold text-slate-900 dark:text-white">
              <Watch className="mr-1 inline h-4 w-4 text-emerald-600" aria-hidden />
              What do you wear?
            </p>
            <div role="radiogroup" aria-label="Your watch or ring" className="flex flex-wrap gap-2">
              {devices.map((d) => (
                <Choice key={d.id} selected={device === d.id} onClick={() => setDevice(d.id)}>
                  {d.label}
                </Choice>
              ))}
            </div>
          </div>

          {caution && (
            <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-200 dark:ring-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>{caution}</span>
            </p>
          )}

          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <ol className="flex-1 space-y-4">
              {subSteps.map((s, i) => (
                <li key={`${device}-${i}`} className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                    {subSteps.length > 1 ? `${String.fromCharCode(65 + i)}. ` : ""}In the {s.app}
                  </p>
                  <p>{s.text}</p>
                  <TapPath taps={s.taps} />
                </li>
              ))}
            </ol>
            {subSteps.find((s) => s.screen)?.screen && <ScreenMock screen={subSteps.find((s) => s.screen)!.screen!} />}
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Menu names can change between app versions. Google&apos;s guides:{" "}
            {phone === "iphone" && (
              <>
                <a className={LINK} href={APPLE_HELP} target="_blank" rel="noreferrer">
                  Apple Health
                </a>
                {" · "}
              </>
            )}
            <a className={LINK} href={DEVICES_HELP} target="_blank" rel="noreferrer">
              watches and rings
            </a>
          </p>
        </StepCard>

        <StepCard n={3} title="Check Google Health, then connect here">
          <p>
            Wait until your <strong>steps and last night&apos;s sleep show up in Google Health</strong>. That can take a few minutes after setup, or until
            the next morning for sleep.
          </p>
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start sm:justify-start">
            <ConsentMock />
            <WarningMock />
          </div>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Tap <strong>Continue to Google</strong> below and pick the <strong>same Google account</strong>.
            </li>
            <li>
              <strong>Tick every box</strong> on Google&apos;s screen. Anything you untick won&apos;t show up in the app.
            </li>
            <li>
              If Google says it <strong>hasn&apos;t verified this app</strong>, tap <strong>Advanced</strong>, then the <strong>Go to &hellip; (unsafe)</strong> link.
              This app is small and hasn&apos;t been through Google&apos;s review.
            </li>
          </ul>
          <a
            href="/api/auth/login"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 font-semibold text-white shadow hover:bg-emerald-500"
          >
            <LogIn className="h-4 w-4" />
            Continue to Google
          </a>
        </StepCard>
      </ol>
    </section>
  );
}
