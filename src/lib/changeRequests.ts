import { randomUUID } from "node:crypto";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { changeRequestImages, changeRequests, type Db } from "./db";
import { ValidationError } from "./errors";
import {
  AREA_MAX,
  CHANGE_REQUEST_KINDS,
  CHANGE_REQUEST_STATUSES,
  DETAILS_MAX,
  IMAGE_MAX_CHARS,
  MAX_IMAGES,
  TITLE_MAX,
  type ChangeRequestItem,
  type ChangeRequestKind,
  type ChangeRequestStatus,
} from "./changeRequestTypes";

export * from "./changeRequestTypes";

const IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DATA_URL = /^data:(image\/[a-z]+);base64,([A-Za-z0-9+/]+={0,2})$/;

export interface NewImage {
  contentType: string;
  data: string;
}

export interface NewChangeRequest {
  title: string;
  details: string;
  area: string | null;
  kind: ChangeRequestKind;
  images: NewImage[];
}


const text = (value: unknown, field: string, max: number, required: boolean): string | null => {
  if (value === undefined || value === null || value === "") {
    if (required) throw new ValidationError(`${field} is required`);
    return null;
  }
  if (typeof value !== "string") throw new ValidationError(`${field} must be text`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new ValidationError(`${field} is required`);
  if (trimmed.length > max) throw new ValidationError(`${field} must be ${max} characters or fewer`);
  return trimmed || null;
};

/** Checks a submitted request; screenshots arrive as data URLs. */
export function parseChangeRequest(body: unknown): NewChangeRequest {
  if (!body || typeof body !== "object") throw new ValidationError("Send a JSON object");
  const b = body as Record<string, unknown>;
  const kind = b.kind ?? "change";
  if (!CHANGE_REQUEST_KINDS.includes(kind as ChangeRequestKind)) throw new ValidationError('kind must be "change" or "bug"');
  const rawImages = b.images ?? [];
  if (!Array.isArray(rawImages)) throw new ValidationError("images must be a list");
  if (rawImages.length > MAX_IMAGES) throw new ValidationError(`Attach at most ${MAX_IMAGES} screenshots`);
  const images = rawImages.map((img, i) => {
    const match = typeof img === "string" ? DATA_URL.exec(img) : null;
    if (!match || !IMAGE_TYPES.has(match[1])) throw new ValidationError(`Screenshot ${i + 1} must be a JPEG, PNG or WebP image`);
    if (match[2].length > IMAGE_MAX_CHARS) throw new ValidationError(`Screenshot ${i + 1} is too large`);
    return { contentType: match[1], data: match[2] };
  });
  return {
    title: text(b.title, "Title", TITLE_MAX, true)!,
    details: text(b.details, "Details", DETAILS_MAX, true)!,
    area: text(b.area, "Area", AREA_MAX, false),
    kind: kind as ChangeRequestKind,
    images,
  };
}

export async function createChangeRequest(db: Db, author: { userId: string; email: string }, req: NewChangeRequest): Promise<string> {
  const id = randomUUID();
  await db.transaction(async (tx) => {
    await tx.insert(changeRequests).values({ id, userId: author.userId, email: author.email, title: req.title, details: req.details, area: req.area, kind: req.kind });
    if (req.images.length) {
      await tx.insert(changeRequestImages).values(req.images.map((img, position) => ({ id: randomUUID(), requestId: id, position, ...img })));
    }
  });
  return id;
}

/** Every request, newest first, with the ids of its screenshots. */
export async function listChangeRequests(db: Db, limit = 100): Promise<ChangeRequestItem[]> {
  const rows = await db.select().from(changeRequests).orderBy(desc(changeRequests.createdAt)).limit(limit);
  if (!rows.length) return [];
  const images = await db
    .select({ id: changeRequestImages.id, requestId: changeRequestImages.requestId })
    .from(changeRequestImages)
    .where(
      inArray(
        changeRequestImages.requestId,
        rows.map((r) => r.id)
      )
    )
    .orderBy(asc(changeRequestImages.position));
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    title: r.title,
    details: r.details,
    area: r.area,
    kind: (CHANGE_REQUEST_KINDS.includes(r.kind as ChangeRequestKind) ? r.kind : "change") as ChangeRequestKind,
    status: (CHANGE_REQUEST_STATUSES.includes(r.status as ChangeRequestStatus) ? r.status : "new") as ChangeRequestStatus,
    prUrl: r.prUrl,
    response: r.response,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    imageIds: images.filter((img) => img.requestId === r.id).map((img) => img.id),
  }));
}

export async function loadChangeRequestImage(db: Db, id: string): Promise<{ contentType: string; bytes: Buffer } | null> {
  const [row] = await db.select({ contentType: changeRequestImages.contentType, data: changeRequestImages.data }).from(changeRequestImages).where(eq(changeRequestImages.id, id)).limit(1);
  return row ? { contentType: row.contentType, bytes: Buffer.from(row.data, "base64") } : null;
}
