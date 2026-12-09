/**
 * Web Push needs a VAPID key pair (generate one with `npx web-push generate-vapid-keys`).
 * Without it reminders are switched off and Settings says so.
 */
export function vapidConfig(): { publicKey: string; privateKey: string; subject: string } | null {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: process.env.VAPID_SUBJECT?.trim() || appOrigin() };
}

/** Push services want a contact URL; the app's own address is the default. */
function appOrigin(): string {
  try {
    const redirect = process.env.GOOGLE_REDIRECT_URI;
    if (redirect) return new URL(redirect).origin;
  } catch {
    /* fall through */
  }
  return process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "https://localhost";
}
