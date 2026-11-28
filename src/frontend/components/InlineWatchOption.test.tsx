import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import type { DirectMediaSource } from "@/shared/types/watchSources";
import InlineWatchOption from "./InlineWatchOption";

const support = vi.hoisted(() => ({ current: { mse: false, nativeHls: false } }));
vi.mock("@/frontend/lib/tvPlayback", async (original) => ({
  ...await original<typeof import("@/frontend/lib/tvPlayback")>(),
  detectMediaSupport: () => support.current,
}));
vi.mock("@/frontend/lib/mongodbClient", () => ({ resolveDownloadLink: vi.fn(), resolveWatchLink: vi.fn() }));
vi.mock("./VideoJsWatchPlayer", () => ({
  default: ({ sources }: { sources: DirectMediaSource[] }) => <div data-testid="player">{sources.map((source) => source.url).join(" ")}</div>,
}));

const hubStream: DirectMediaSource = { url: "https://hubstream.art/hlsmod/x/index-f1-v1-a1.m3u8", format: "hls", label: "HubStream · 720p", hlsPlaylist: "#EXTM3U\n" };
const hdStream: DirectMediaSource = { url: "https://a1.acek-cdn.com/movie/index.m3u8", format: "hls", label: "HDStream · 1080p", hlsPlaylist: "#EXTM3U\n", nativePlayback: true };

function renderOption(files: DirectMediaSource[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>
    <InlineWatchOption title="Heat" selected={{ key: "a", scope: "movie", files }} alternatives={[]} onClose={() => {}}
      external={[{ href: "https://source.example.com/watch/heat", label: "1080p" }]} />
  </QueryClientProvider>);
}

describe("in-app playback on browsers without hls.js", () => {
  it("says plainly that this browser cannot play the streams, without waiting out timeouts", async () => {
    support.current = { mse: false, nativeHls: false };
    renderOption([hubStream]);
    expect(await screen.findByRole("alert")).toHaveTextContent("This browser can’t play these streams in the MovieReckon player");
    expect(screen.getByRole("link", { name: /Open in source player/ })).toHaveAttribute("href", "https://source.example.com/watch/heat");
    expect(screen.queryByTestId("player")).not.toBeInTheDocument();
  });

  it("plays a natively playable stream by its own URL in the MovieReckon player", async () => {
    support.current = { mse: false, nativeHls: true };
    renderOption([hubStream, hdStream]);
    expect(await screen.findByTestId("player")).toHaveTextContent(hdStream.url);
    expect(screen.getByTestId("player")).not.toHaveTextContent(hubStream.url);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
