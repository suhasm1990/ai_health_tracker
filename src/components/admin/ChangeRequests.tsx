"use client";

import { ArrowLeft, Bug, ExternalLink, ImagePlus, Lightbulb, MessageSquarePlus, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { DETAILS_MAX, MAX_IMAGES, STATUS_LABELS, TITLE_MAX, type ChangeRequestItem, type ChangeRequestKind, type ChangeRequestStatus } from "@/lib/changeRequestTypes";
import { formatRelativeTime } from "@/lib/utils";

/** Longest side of an uploaded screenshot; enough to read app text, small enough to store. */
const MAX_SIDE = 1600;

const STATUS_TONES: Record<ChangeRequestStatus, string> = {
  new: "bg-slate-100 text-slate-700 dark:bg-white/10 dark:text-slate-200",
  building: "bg-sky-100 text-sky-800 dark:bg-sky-500/15 dark:text-sky-300",
  pr_open: "bg-violet-100 text-violet-800 dark:bg-violet-500/15 dark:text-violet-300",
  needs_info: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  done: "bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300",
  declined: "bg-rose-100 text-rose-800 dark:bg-rose-500/15 dark:text-rose-300",
};

const FIELD =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 dark:border-white/10 dark:bg-white/5 dark:text-white";

/** Shrinks a picture to MAX_SIDE and re-encodes it as JPEG, so phone screenshots stay small. */
async function shrink(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not read the image");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}

function RequestForm() {
  const router = useRouter();
  const [kind, setKind] = useState<ChangeRequestKind>("change");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [area, setArea] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);

  async function addImages(files: FileList | null) {
    if (!files) return;
    setError(null);
    const room = MAX_IMAGES - images.length;
    const picked = [...files].filter((f) => f.type.startsWith("image/")).slice(0, room);
    if (files.length > room) setError(`You can attach up to ${MAX_IMAGES} screenshots.`);
    try {
      const shrunk = await Promise.all(picked.map(shrink));
      setImages((prev) => [...prev, ...shrunk].slice(0, MAX_IMAGES));
    } catch {
      setError("One of those images could not be read. Try a PNG or JPEG screenshot.");
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/change-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, title, details, area, images }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? "Could not send the request");
      setTitle("");
      setDetails("");
      setArea("");
      setImages([]);
      setSent(true);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send the request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel>
      <PanelHeader icon={MessageSquarePlus} iconClass="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" title="Request a change" subtitle="Describe what you want changed or what is broken. Claude builds it and sends it for review." />
      <form onSubmit={submit} className="space-y-4">
        <div role="radiogroup" aria-label="Type of request" className="flex gap-2">
          {(
            [
              ["change", "Suggest a change", Lightbulb],
              ["bug", "Report a problem", Bug],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => setKind(value)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors ${
                kind === value
                  ? "border-slate-900 bg-slate-900 text-white dark:border-white dark:bg-white dark:text-slate-900"
                  : "border-slate-200 bg-white text-slate-600 hover:border-slate-400 dark:border-white/10 dark:bg-white/5 dark:text-slate-300"
              }`}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {label}
            </button>
          ))}
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Title</span>
          <input
            className={FIELD}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            required
            placeholder={kind === "bug" ? "Sleep chart is empty on Sundays" : "Show weekly step totals on Today"}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Details</span>
          <textarea
            className={`${FIELD} min-h-32`}
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            maxLength={DETAILS_MAX}
            required
            placeholder={kind === "bug" ? "What you did, what you expected, and what happened instead." : "What should change, who it helps, and how you would know it works."}
          />
          <span className="block text-right text-[11px] tabular-nums text-slate-400">
            {details.length}/{DETAILS_MAX}
          </span>
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Where in the app (optional)</span>
          <input className={FIELD} value={area} onChange={(e) => setArea(e.target.value)} maxLength={60} placeholder="Today, Training, Health, Admin…" />
        </label>
        <div className="space-y-2">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-300">Screenshots (optional, up to {MAX_IMAGES})</span>
          <div className="flex flex-wrap gap-2">
            {images.map((src, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL preview */}
                <img src={src} alt={`Screenshot ${i + 1}`} className="h-20 w-20 rounded-xl border border-slate-200 object-cover dark:border-white/10" />
                <button
                  type="button"
                  onClick={() => setImages((prev) => prev.filter((_, j) => j !== i))}
                  aria-label={`Remove screenshot ${i + 1}`}
                  className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-0.5 text-white dark:bg-white dark:text-slate-900"
                >
                  <X className="h-3 w-3" aria-hidden />
                </button>
              </div>
            ))}
            {images.length < MAX_IMAGES && (
              <label className="flex h-20 w-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-300 text-[11px] text-slate-500 hover:border-emerald-500 hover:text-emerald-600 dark:border-white/15 dark:text-slate-400">
                <ImagePlus className="h-5 w-5" aria-hidden />
                Add
                <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => (addImages(e.target.files), (e.target.value = ""))} />
              </label>
            )}
          </div>
        </div>
        {error && <p role="alert" className="text-sm text-rose-600 dark:text-rose-400">{error}</p>}
        {sent && !error && <p role="status" className="text-sm text-emerald-700 dark:text-emerald-400">Sent. It shows below and updates as it moves along.</p>}
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-60"
        >
          {busy ? "Sending…" : "Send request"}
        </button>
      </form>
    </Panel>
  );
}

function RequestCard({ item }: { item: ChangeRequestItem }) {
  return (
    <li className="rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-white/[0.07] dark:bg-white/[0.035]">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-medium text-slate-900 dark:text-white">
            {item.kind === "bug" ? <Bug className="h-4 w-4 shrink-0 text-rose-500" aria-label="Problem" /> : <Lightbulb className="h-4 w-4 shrink-0 text-amber-500" aria-label="Change" />}
            <span className="break-words">{item.title}</span>
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {item.email} · {formatRelativeTime(item.createdAt).toLowerCase()}
            {item.area && <> · {item.area}</>}
          </p>
        </div>
        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_TONES[item.status]}`}>{STATUS_LABELS[item.status]}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700 dark:text-slate-300">{item.details}</p>
      {item.imageIds.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {item.imageIds.map((id, i) => (
            <a key={id} href={`/api/admin/change-requests/images/${id}`} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- admin-only image route */}
              <img src={`/api/admin/change-requests/images/${id}`} alt={`Screenshot ${i + 1}`} loading="lazy" className="h-20 w-20 rounded-xl border border-slate-200 object-cover dark:border-white/10" />
            </a>
          ))}
        </div>
      )}
      {item.response && (
        <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700 dark:bg-white/5 dark:text-slate-300">
          <span className="font-medium">Reply: </span>
          {item.response}
        </p>
      )}
      {item.prUrl && (
        <a href={item.prUrl} target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400">
          View pull request <ExternalLink className="h-3.5 w-3.5" aria-hidden />
        </a>
      )}
    </li>
  );
}

export function ChangeRequests({ items }: { items: ChangeRequestItem[] | null }) {
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 sm:py-8">
      <header className="flex items-center justify-between gap-3">
        <Link href="/admin" className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden />
          Admin
        </Link>
        <ThemeToggle />
      </header>
      {items === null ? (
        <Panel>
          <p className="text-sm text-slate-600 dark:text-slate-300">Set DATABASE_URL to collect change requests.</p>
        </Panel>
      ) : (
        <>
          <RequestForm />
          <section aria-labelledby="requests-heading" className="space-y-3">
            <h2 id="requests-heading" className="text-base font-semibold text-slate-900 dark:text-white">
              Requests <span className="text-sm font-normal text-slate-500 dark:text-slate-400">{items.length}</span>
            </h2>
            {items.length ? (
              <ul className="space-y-3">
                {items.map((item) => (
                  <RequestCard key={item.id} item={item} />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-slate-500 dark:text-slate-400">No requests yet.</p>
            )}
          </section>
        </>
      )}
    </main>
  );
}
