import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ health: vi.fn() }));
vi.mock("@/backend/services/watchSources/cacheStore", () => ({ hostHealth: mocks.health }));
import { GET } from "@/app/api/watch-sources/health/route";

const get = (hosts: string) => GET(new Request(`https://moviereckon.test/api/watch-sources/health?hosts=${encodeURIComponent(hosts)}`));
beforeEach(() => { vi.resetAllMocks(); mocks.health.mockResolvedValue({ "hubcdn.club": { ok: 3, fail: 1 } }); });

describe("host health endpoint", () => {
  it("returns recent outcomes for normalized, de-duplicated hostnames", async () => {
    const response = await get("HubCDN.club, hubcdn.club,hdstream4u.com");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hosts: { "hubcdn.club": { ok: 3, fail: 1 } } });
    expect(mocks.health).toHaveBeenCalledWith(["hubcdn.club", "hdstream4u.com"]);
  });
  it.each(["", "localhost", "a.example:8080", "a.example/path", "user@a.example", Array.from({ length: 41 }, (_, i) => `h${i}.example`).join(",")])(
    "rejects %j without touching the database", async (hosts) => {
      expect((await get(hosts)).status).toBe(400);
      expect(mocks.health).not.toHaveBeenCalled();
    });
});
