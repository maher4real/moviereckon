import { afterEach, describe, expect, it, vi } from "vitest";
import { probePlayback } from "./probePlayback";

const source = { format: "webm" as const, label: "HD", url: "https://example.test/video.webm" };
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("browser stream verification", () => {
  function setup() {
    vi.useFakeTimers();
    const media = document.createElement("video");
    vi.spyOn(document, "createElement").mockReturnValue(media);
    vi.spyOn(media, "play").mockResolvedValue();
    vi.spyOn(media, "pause").mockImplementation(() => {});
    vi.spyOn(media, "load").mockImplementation(() => {});
    Object.defineProperties(media, { paused: { value: false }, readyState: { value: 3 }, videoWidth: { value: 640 } });
    return media;
  }
  it("rejects a stalled player even after playing and loadedmetadata", async () => {
    const media = setup();
    const result = probePlayback([source], new AbortController().signal);
    media.dispatchEvent(new Event("loadedmetadata"));
    media.dispatchEvent(new Event("playing"));
    await vi.advanceTimersByTimeAsync(31_000);
    expect(await result).toEqual([]);
    expect(media.load).toHaveBeenCalledOnce();
  });
  it("requires time advancement and drops an expired first source", async () => {
    const media = setup();
    const result = probePlayback([{ ...source, expiresAt: new Date().toISOString() }, source], new AbortController().signal);
    media.dispatchEvent(new Event("playing"));
    media.currentTime = 0.6;
    media.dispatchEvent(new Event("timeupdate"));
    expect(await result).toEqual([source]);
  });
  it("requires decoded audio and displayed frames before accepting Matroska", async () => {
    const media = setup();
    let audio = 0, frames = 0;
    Object.defineProperties(media, {
      webkitAudioDecodedByteCount: { get: () => audio },
      getVideoPlaybackQuality: { value: () => ({ totalVideoFrames: frames, droppedVideoFrames: 1 }) },
    });
    const mkv = { ...source, format: "mkv" as const };
    const result = probePlayback([mkv], new AbortController().signal);
    media.dispatchEvent(new Event("playing"));
    media.currentTime = 0.6;
    frames = 5;
    media.dispatchEvent(new Event("timeupdate"));
    await vi.advanceTimersByTimeAsync(10);
    expect(media.pause).not.toHaveBeenCalled();
    frames = 1;
    audio = 500;
    media.dispatchEvent(new Event("timeupdate"));
    await vi.advanceTimersByTimeAsync(10);
    expect(media.pause).not.toHaveBeenCalled();
    frames = 8;
    media.dispatchEvent(new Event("timeupdate"));
    expect(await result).toEqual([mkv]);
  });
  it("releases the media immediately on cancellation", async () => {
    const media = setup();
    const controller = new AbortController();
    const result = probePlayback([source], controller.signal);
    controller.abort();
    expect(await result).toEqual([]);
    expect(media.hasAttribute("src")).toBe(false);
  });
});
