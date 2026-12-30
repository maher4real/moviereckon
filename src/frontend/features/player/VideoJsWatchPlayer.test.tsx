import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { ReactNode, Ref } from "react";
import type { DirectMediaSource } from "@/shared/types/watchSources";
import VideoJsWatchPlayer, { type PlaybackPosition } from "./VideoJsWatchPlayer";

type MediaProps = { ref?: Ref<HTMLVideoElement>; src?: string; source?: { src: string }; children?: ReactNode; playsInline?: boolean; preload?: string; "aria-label"?: string } & Record<string, unknown>;
function media({ ref, src, source, children, playsInline: _inline, preload, ...props }: MediaProps) {
  const events = Object.fromEntries(Object.entries(props).filter(([name]) => /^on[A-Z]/.test(name)));
  return <video ref={ref} data-testid="media" data-src={source?.src ?? src} preload={preload} aria-label={props["aria-label"] as string} {...events}>{children}</video>;
}
vi.mock("@videojs/react/video", () => ({
  VideoPlayer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  // Stands in for the skin's own hotkey listener on its container.
  VideoSkin: ({ children }: { children: ReactNode }) => <div data-testid="skin" onKeyDown={(event) => { if (event.key.startsWith("Arrow")) event.currentTarget.dataset.lastKey = event.key; }}>{children}</div>,
  Video: media,
}));
vi.mock("@videojs/react/media/hlsjs-video", () => ({ HlsJsVideo: media }));
vi.mock("@videojs/react/video/skin.css", () => ({}));

const mp4: DirectMediaSource = { url: "https://files.example.com/movie.mp4", format: "mp4", label: "1080p" };
const blocked = () => Promise.reject(Object.assign(new Error("play() needs a user gesture"), { name: "NotAllowedError" }));
let play: Mock<() => Promise<void>>;
let pause: Mock<() => void>;

function renderPlayer(tv: boolean, onFailure = vi.fn()) {
  const positionRef = { current: { time: 0, paused: false, muted: false, volume: 1, rate: 1 } as PlaybackPosition | null };
  render(<VideoJsWatchPlayer title="Heat" sources={[mp4]} positionRef={positionRef} onFailure={onFailure} tv={tv} />);
  return { onFailure, media: screen.getByTestId("media") as HTMLVideoElement, frame: screen.getByRole("group", { name: "Heat player" }) };
}

beforeEach(() => {
  vi.useFakeTimers();
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => play());
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => pause());
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("Video.js watch player on TV browsers", () => {
  it("asks for a press instead of failing over when the browser blocks playback", async () => {
    play.mockImplementation(blocked);
    const { onFailure } = renderPlayer(true);
    await act(async () => { vi.advanceTimersByTime(0); });
    const button = screen.getByRole("button", { name: "Press OK to play" });
    expect(button).toHaveFocus();
    // Waiting for the viewer is not a dead source, however long it takes.
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(onFailure).not.toHaveBeenCalled();

    play.mockImplementation(() => Promise.resolve());
    await act(async () => { fireEvent.click(button); });
    expect(play).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: "Press OK to play" })).not.toBeInTheDocument();
    // Once playing was requested, a source that never sends metadata still fails over.
    await act(async () => { vi.advanceTimersByTime(30_000); });
    expect(onFailure).toHaveBeenCalledWith(mp4.url);
  });

  it("gives a TV longer than a desktop before treating a silent source as dead", async () => {
    const tv = renderPlayer(true);
    await act(async () => { vi.advanceTimersByTime(16_000); });
    expect(tv.onFailure).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(15_000); });
    expect(tv.onFailure).toHaveBeenCalledTimes(1);
  });

  it("focuses the picture and maps OK, left/right and media keys to playback", async () => {
    const { frame, media } = renderPlayer(true);
    await act(async () => { vi.advanceTimersByTime(0); });
    expect(frame).toHaveFocus();
    play.mockClear();
    fireEvent.keyDown(frame, { key: "Enter", keyCode: 13 });
    expect(play).toHaveBeenCalledTimes(1);

    let time = 30;
    Object.defineProperty(media, "currentTime", { configurable: true, get: () => time, set: (value: number) => { time = value; } });
    fireEvent.keyDown(frame, { key: "ArrowRight", keyCode: 39 });
    expect(time).toBe(40);
    fireEvent.keyDown(frame, { key: "Unidentified", keyCode: 412 });
    expect(time).toBe(30);
    fireEvent.keyDown(media, { key: "MediaFastForward" });
    expect(time).toBe(40);
  });

  it("lets up/down leave the player on a TV instead of changing the volume", () => {
    renderPlayer(true);
    fireEvent.keyDown(screen.getByTestId("media"), { key: "ArrowUp", keyCode: 38 });
    expect(screen.getByTestId("skin").dataset.lastKey).toBeUndefined();
    fireEvent.keyDown(screen.getByTestId("media"), { key: "ArrowLeft", keyCode: 37 });
    expect(screen.getByTestId("skin").dataset.lastKey).toBe("ArrowLeft");
  });

  it("keeps the skin's own keys and adds no remote toolbar on a desktop", () => {
    renderPlayer(false);
    fireEvent.keyDown(screen.getByTestId("media"), { key: "ArrowUp", keyCode: 38 });
    expect(screen.getByTestId("skin").dataset.lastKey).toBe("ArrowUp");
    expect(screen.queryByRole("toolbar", { name: "Playback controls" })).not.toBeInTheDocument();
  });

  it("offers large remote-friendly transport buttons on a TV", async () => {
    const { frame } = renderPlayer(true);
    const toolbar = screen.getByRole("toolbar", { name: "Playback controls" });
    expect(frame).toContainElement(toolbar);
    expect(toolbar).toHaveTextContent("Full screen");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Play" })); });
    expect(play).toHaveBeenCalled();
  });

  it("switches quality inside the picture and preserves the playback position", () => {
    const positionRef = { current: { time: 0, paused: false, muted: false, volume: 1, rate: 1 } };
    const next = { ...mp4, url: "https://files.example.com/movie-720p.mp4", label: "720p" };
    render(<VideoJsWatchPlayer title="Heat" sources={[mp4, next]} positionRef={positionRef} onFailure={vi.fn()} tv={false} />);
    const picker = screen.getByRole("combobox", { name: "Video quality" });
    expect(screen.getByRole("group", { name: "Heat player" })).toContainElement(picker);
    const media = screen.getByTestId("media") as HTMLVideoElement;
    fireEvent.loadedMetadata(media);
    media.currentTime = 12;
    fireEvent.play(media);
    fireEvent.change(picker, { target: { value: "1" } });
    expect(screen.getByTestId("media")).toHaveAttribute("data-src", next.url);
    expect(positionRef.current).toMatchObject({ time: 12, paused: false });
    expect(picker).toHaveValue("1");
  });

  it("recovers if a stream says playing but its timeline freezes silently", async () => {
    const { media, onFailure } = renderPlayer(false);
    await act(async () => { vi.advanceTimersByTime(0); });
    fireEvent.loadedMetadata(media);
    fireEvent.play(media);
    fireEvent.playing(media);
    await act(async () => { vi.advanceTimersByTime(16_000); });
    expect(onFailure).toHaveBeenCalledExactlyOnceWith(mp4.url);
  });

  it("reports a start once playback advances after the playing event", () => {
    const started = vi.fn();
    const positionRef = { current: { time: 12, paused: false, muted: false, volume: 1, rate: 1 } };
    render(<VideoJsWatchPlayer title="Heat" sources={[mp4]} positionRef={positionRef} onFailure={vi.fn()} onPlaybackStart={started} tv={false} />);
    const media = screen.getByTestId("media") as HTMLVideoElement;
    Object.defineProperty(media, "paused", { value: false });
    Object.defineProperty(media, "videoWidth", { value: 1920 });
    media.currentTime = 12;
    fireEvent.timeUpdate(media);
    expect(started).not.toHaveBeenCalled();
    fireEvent.playing(media);
    fireEvent.timeUpdate(media);
    expect(started).not.toHaveBeenCalled();
    media.currentTime = 12.5;
    fireEvent.timeUpdate(media);
    media.currentTime = 13;
    fireEvent.timeUpdate(media);
    expect(started).toHaveBeenCalledOnce();
  });
});
