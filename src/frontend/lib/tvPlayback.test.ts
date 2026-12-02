import { describe, expect, it } from "vitest";
import type { DirectMediaSource } from "@/shared/types/watchSources";
import { detectMediaSupport, isRemoteBack, isTvBrowser, planPlayback, playbackTimeouts, remoteAction } from "./tvPlayback";

const userAgents = {
  tizen: "Mozilla/5.0 (SMART-TV; LINUX; Tizen 6.5) AppleWebKit/537.36 (KHTML, like Gecko) 85.0.4183.93/6.5 TV Safari/537.36",
  webos: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/94.0.4606.128 Safari/537.36 WebAppManager",
  fireTv: "Mozilla/5.0 (Linux; Android 9; AFTMM Build/PS7633) AppleWebKit/537.36 (KHTML, like Gecko) Silk/120.4.1 like Chrome/120.0.6099.230 Safari/537.36",
  androidTv: "Mozilla/5.0 (Linux; Android 12; BRAVIA 4K VH2 Build/STT1.211025.001) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
  shield: "Mozilla/5.0 (Linux; Android 11; SHIELD Android TV Build/RQ1A.210105.003; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/127.0.0.0 Safari/537.36",
  desktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  phone: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

const hubStream: DirectMediaSource = { url: "https://hubstream.art/hlsmod/x/index-f1-v1-a1.m3u8", format: "hls", label: "HubStream · 720p", hlsPlaylist: "#EXTM3U\n" };
const hdStream: DirectMediaSource = { url: "https://a1.acek-cdn.com/movie/index.m3u8", format: "hls", label: "HDStream · 1080p", hlsPlaylist: "#EXTM3U\n", nativePlayback: true };
const plainHls: DirectMediaSource = { url: "https://cdn.example.com/movie/master.m3u8", format: "hls", label: "Auto" };
const mp4: DirectMediaSource = { url: "https://files.example.com/movie.mp4", format: "mp4", label: "1080p" };

describe("TV browser detection", () => {
  it("recognises TV and streaming-stick browsers but not desktops or phones", () => {
    for (const ua of [userAgents.tizen, userAgents.webos, userAgents.fireTv, userAgents.androidTv, userAgents.shield]) expect(isTvBrowser(ua)).toBe(true);
    for (const ua of [userAgents.desktop, userAgents.phone, "Mozilla/5.0 aftermath AFT"]) expect(isTvBrowser(ua)).toBe(false);
  });
});

describe("media support", () => {
  const video = (hls: string) => () => ({ canPlayType: (type: string) => type.includes("mpegurl") || type.includes("mpegURL") ? hls : "" });
  it("finds Media Source Extensions the way hls.js does, including ManagedMediaSource", () => {
    const supported = { isTypeSupported: () => true };
    const buffer = { prototype: { appendBuffer() {}, remove() {} } };
    expect(detectMediaSupport({ MediaSource: supported, SourceBuffer: buffer }, video(""))).toEqual({ mse: true, nativeHls: false });
    expect(detectMediaSupport({ ManagedMediaSource: supported }, video("maybe"))).toEqual({ mse: true, nativeHls: true });
  });
  it("accepts browsers that support hls.js codecs without supporting H.264", () => {
    const source = { isTypeSupported: (type: string) => type.includes("vp09") };
    expect(detectMediaSupport({ MediaSource: source }, video("")).mse).toBe(true);
  });
  it("reports no MSE when it is missing, rejects all supported codecs or has a broken SourceBuffer", () => {
    expect(detectMediaSupport({}, video("probably"))).toEqual({ mse: false, nativeHls: true });
    expect(detectMediaSupport({ MediaSource: { isTypeSupported: () => false } }, video(""))).toEqual({ mse: false, nativeHls: false });
    expect(detectMediaSupport({ MediaSource: { isTypeSupported: () => true }, SourceBuffer: { prototype: {} } }, () => null).mse).toBe(false);
  });
});

describe("playback plan", () => {
  it("keeps every source where hls.js can run", () => {
    expect(planPlayback([hubStream, hdStream, mp4], { mse: true, nativeHls: false })).toEqual({ sources: [hubStream, hdStream, mp4], unsupported: 0 });
  });
  it("hands native HLS only streams it can open by URL, and drops disguised-segment playlists", () => {
    const { hlsPlaylist: _playlist, ...nativeHd } = hdStream;
    expect(planPlayback([hubStream, hdStream, plainHls, mp4], { mse: false, nativeHls: true })).toEqual({ sources: [nativeHd, plainHls, mp4], unsupported: 1 });
  });
  it("keeps direct files and skips all HLS when the browser has neither engine", () => {
    expect(planPlayback([hubStream, plainHls, mp4], { mse: false, nativeHls: false })).toEqual({ sources: [mp4], unsupported: 2 });
  });
});

describe("remote control", () => {
  it("allows TVs longer to start a stream before treating it as dead", () => {
    expect(playbackTimeouts(true).load).toBeGreaterThan(playbackTimeouts(false).load);
    expect(playbackTimeouts(true).stall).toBeGreaterThan(playbackTimeouts(false).stall);
  });
  it("maps media keys by name and by legacy TV key codes", () => {
    expect(remoteAction({ key: "MediaPlayPause" })).toBe("toggle");
    expect(remoteAction({ key: "Unidentified", keyCode: 415 })).toBe("play");
    expect(remoteAction({ key: "Unidentified", keyCode: 19 })).toBe("pause");
    expect(remoteAction({ key: "MediaFastForward" })).toBe("forward");
    expect(remoteAction({ key: "Unidentified", keyCode: 412 })).toBe("rewind");
    expect(remoteAction({ key: "ArrowLeft", keyCode: 37 })).toBeNull();
    expect(remoteAction({ key: "Enter", keyCode: 13 })).toBeNull();
  });
  it("recognises the Back button on Tizen, webOS and Android TV only", () => {
    expect(isRemoteBack({ key: "Unidentified", keyCode: 10009 })).toBe(true);
    expect(isRemoteBack({ key: "Unidentified", keyCode: 461 })).toBe(true);
    expect(isRemoteBack({ key: "GoBack" })).toBe(true);
    expect(isRemoteBack({ key: "Escape", keyCode: 27 })).toBe(false);
    expect(isRemoteBack({ key: "Backspace", keyCode: 8 })).toBe(false);
  });
});
