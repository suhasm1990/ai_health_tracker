import { describe, expect, it } from "vitest";
import { MAX_IMAGES, parseChangeRequest } from "../changeRequests";

const png = "data:image/png;base64,iVBORw0KGgo=";

describe("parseChangeRequest", () => {
  it("accepts a request and trims text", () => {
    const req = parseChangeRequest({ title: "  Weekly totals ", details: "Show them on Today", area: "", images: [png] });
    expect(req).toEqual({ title: "Weekly totals", details: "Show them on Today", area: null, kind: "change", images: [{ contentType: "image/png", data: "iVBORw0KGgo=" }] });
  });

  it("requires a title and details", () => {
    expect(() => parseChangeRequest({ title: " ", details: "x" })).toThrow(/Title is required/);
    expect(() => parseChangeRequest({ title: "x" })).toThrow(/Details is required/);
  });

  it("rejects unknown kinds, too many screenshots and non-images", () => {
    expect(() => parseChangeRequest({ title: "x", details: "y", kind: "feature" })).toThrow(/kind/);
    expect(() => parseChangeRequest({ title: "x", details: "y", images: Array(MAX_IMAGES + 1).fill(png) })).toThrow(/at most/);
    expect(() => parseChangeRequest({ title: "x", details: "y", images: ["data:image/svg+xml;base64,PHN2Zz4="] })).toThrow(/JPEG, PNG or WebP/);
    expect(() => parseChangeRequest({ title: "x", details: "y", images: ["https://example.com/a.png"] })).toThrow(/JPEG, PNG or WebP/);
  });
});
