import { describe, expect, it } from "vitest";
import { decryptSession, decryptString, encryptSession, encryptString } from "../session";

describe("session encryption", () => {
  it("round-trips a string", () => {
    const token = encryptString("refresh-token-123");
    expect(token).not.toContain("refresh-token-123");
    expect(decryptString(token)).toBe("refresh-token-123");
  });

  it("uses a fresh IV each time", () => {
    expect(encryptString("same")).not.toBe(encryptString("same"));
  });

  it("rejects tampered or malformed input", () => {
    const token = encryptString("secret");
    const [iv, tag, body] = token.split(".");
    const flipped = body.slice(0, -2) + (body.endsWith("AA") ? "BB" : "AA");
    expect(decryptString(`${iv}.${tag}.${flipped}`)).toBeNull();
    expect(decryptString("not-a-token")).toBeNull();
    expect(decryptString(undefined)).toBeNull();
  });

  it("round-trips a session", () => {
    const session = { access_token: "a", refresh_token: "r", expires_at: 123, user: { id: "u1", email: "x@example.com" } };
    expect(decryptSession(encryptSession(session))).toEqual(session);
  });
});
