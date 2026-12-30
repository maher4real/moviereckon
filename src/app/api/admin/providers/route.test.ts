import { it, expect, vi } from "vitest";
import { GET, POST } from "./route";
const mocks = vi.hoisted(() => ({ role: vi.fn(), save: vi.fn(), read: vi.fn() }));
vi.mock("@/backend/services/auth/auth", () => ({ getUserFromRequest: async () => ({ id: "user" }), userHasRoleAtLeast: mocks.role }));
vi.mock("@/backend/providers/core/settings", () => ({ readSettings: mocks.read, saveSettings: mocks.save }));
it("denies non-admin reads and writes before accessing settings", async () => {
  mocks.role.mockResolvedValue(false);
  expect((await GET(new Request("https://example.com/api/admin/providers"))).status).toBe(403);
  expect((await POST(new Request("https://example.com/api/admin/providers", { method: "POST" }))).status).toBe(403);
  expect(mocks.read).not.toHaveBeenCalled();
  expect(mocks.save).not.toHaveBeenCalled();
});
it("requires an AJAX request from the trusted origin even for administrators", async () => {
  mocks.role.mockResolvedValue(true);
  expect((await POST(new Request("https://example.com/api/admin/providers", { method: "POST" }))).status).toBe(403);
  expect(mocks.save).not.toHaveBeenCalled();
});
