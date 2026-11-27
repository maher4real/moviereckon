import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSourceDocument } from "@/backend/services/watchSources/http";
import { GET } from "./route";

vi.mock("@/backend/services/watchSources/http", () => ({ fetchSourceDocument: vi.fn() }));
const fetchCatalog = vi.mocked(fetchSourceDocument);
const request = () => new Request("https://moviereckon.example/api/watch-sources/catalog?title=Black%20Mirror&year=2011&type=tv");
const match = { id: 3882, type: "tv", title: "Black Mirror", release_date: "2011-12-04" };

function respondWith(items: unknown[]) {
  fetchCatalog.mockResolvedValue({ html: JSON.stringify({ data: { items: { movies: { items } } } }), etag: null, lastModified: null });
}

describe("external catalog lookup", () => {
  beforeEach(() => fetchCatalog.mockReset());

  it("redirects to the exact title on the current provider host", async () => {
    respondWith([{ ...match, id: 1, release_date: "2024-01-01" }, match]);
    const response = await GET(request());
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe("https://purstream.vc/serie/3882-black-mirror");
    expect(fetchCatalog).toHaveBeenCalledWith(
      "https://api.purstream.ad/api/v1/search-bar/search/Black%20Mirror",
      "https://api.purstream.ad", {}, expect.objectContaining({ format: "json" }),
    );
  });

  it("rejects ambiguous matches", async () => {
    respondWith([match, { ...match, id: 123 }]);
    expect((await GET(request())).status).toBe(404);
  });
});
