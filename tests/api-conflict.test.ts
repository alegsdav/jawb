import { afterEach, describe, expect, it, vi } from "vitest";
import { getApi, patchApi } from "@/lib/api";

function respond(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })));
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readApi conflict flag", () => {
  it("marks a 409 that carries conflict: true", async () => {
    respond(409, { error: "About Me changed somewhere else.", conflict: true });
    const res = await patchApi("/api/tutor/memory", { op: "profile" });
    expect(res.conflict).toBe(true);
    expect(res.error).toBeTruthy();
    expect(res.data).toBeUndefined();
  });

  it("does not mark a 409 without the flag", async () => {
    respond(409, { error: "It's on your resume, so it can't change here." });
    const res = await getApi("/api/tutor/memory");
    expect(res.conflict).toBeUndefined();
    expect(res.error).toBeTruthy();
  });

  it("does not mark a non-409 response that carries the flag", async () => {
    respond(500, { error: "Couldn't save that change. Try again.", conflict: true });
    const res = await patchApi("/api/tutor/memory", { op: "profile" });
    expect(res.conflict).toBeUndefined();
  });

  it("passes a successful body through without the flag", async () => {
    respond(200, { profile: {} });
    const res = await getApi<{ profile: object }>("/api/tutor/memory");
    expect(res.data).toEqual({ profile: {} });
    expect(res.conflict).toBeUndefined();
  });
});
