/** Shared by the server and the request form, so it must not import server-only code. */

export const CHANGE_REQUEST_KINDS = ["change", "bug"] as const;
export type ChangeRequestKind = (typeof CHANGE_REQUEST_KINDS)[number];

/**
 * new: waiting for Claude. building: Claude is on it. pr_open: a pull request waits for the owner.
 * needs_info: Claude or the owner asked a question (see `response`). done: merged. declined: not built.
 */
export const CHANGE_REQUEST_STATUSES = ["new", "building", "pr_open", "needs_info", "done", "declined"] as const;
export type ChangeRequestStatus = (typeof CHANGE_REQUEST_STATUSES)[number];

export const STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  new: "Waiting",
  building: "Being built",
  pr_open: "Ready for review",
  needs_info: "Question for you",
  done: "Shipped",
  declined: "Declined",
};

export const TITLE_MAX = 120;
export const DETAILS_MAX = 4000;
export const AREA_MAX = 60;
export const MAX_IMAGES = 3;
/** Base64 characters per screenshot, about 750 KB of image; the form shrinks pictures well below this. */
export const IMAGE_MAX_CHARS = 1_000_000;

export interface ChangeRequestItem {
  id: string;
  email: string;
  title: string;
  details: string;
  area: string | null;
  kind: ChangeRequestKind;
  status: ChangeRequestStatus;
  prUrl: string | null;
  response: string | null;
  createdAt: string;
  updatedAt: string;
  imageIds: string[];
}
