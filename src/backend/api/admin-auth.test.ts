import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUserFromRequest: vi.fn(),
  userHasRoleAtLeast: vi.fn(),
}));

vi.mock("@/backend/services/auth/auth", () => mocks);

import handler from "@/pages/api/admin/auth";
import { createMockResponse } from "@/test/mockResponse";

function response() {
  return createMockResponse() as any;
}

describe("admin session endpoint", () => {
  beforeEach(() => vi.clearAllMocks());

  it("accepts current DB-backed admin session", async () => {
    const user = { id: "507f1f77bcf86cd799439011", role: "admin" };
    mocks.getUserFromRequest.mockResolvedValue(user);
    mocks.userHasRoleAtLeast.mockResolvedValue(true);
    const res = response();
    await handler({ method: "GET", headers: { cookie: "session=value" } } as never, res as never);
    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ authorized: true, user });
    expect(mocks.userHasRoleAtLeast).toHaveBeenCalledWith(user, "admin");
  });

  it("rejects missing or non-admin sessions", async () => {
    mocks.getUserFromRequest.mockResolvedValue(null);
    const res = response();
    await handler({ method: "GET", headers: {} } as never, res as never);
    expect(res.statusCode).toBe(403);
    expect(res.body).toEqual({ error: "Admin access required" });
  });

  it("does not accept password login anymore", async () => {
    const res = response();
    await handler({ method: "POST", body: { password: "legacy" }, headers: {} } as never, res as never);
    expect(res.statusCode).toBe(405);
  });
});
