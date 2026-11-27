import { afterEach, describe, expect, it } from "vitest";
import { clearProgress, formatClock, playerPrefs, resumePoint, saveProgress, savePlayerPrefs } from "./watchProgress";

afterEach(() => localStorage.clear());

describe("device playback memory", () => {
  it("offers a resume point only between the opening and the closing minutes", () => {
    saveProgress("movie:1:movie", 10, 6000);
    expect(resumePoint("movie:1:movie")).toBeNull();
    saveProgress("movie:1:movie", 1400.7, 6000);
    expect(resumePoint("movie:1:movie")).toMatchObject({ time: 1400, duration: 6000 });
    saveProgress("movie:1:movie", 5950, 6000);
    expect(resumePoint("movie:1:movie")).toBeNull();
    saveProgress("movie:1:movie", 1400, 6000); clearProgress("movie:1:movie");
    expect(resumePoint("movie:1:movie")).toBeNull();
  });

  it("ignores corrupt entries and invalid preferences", () => {
    localStorage.setItem("mr:watch-progress:tv:2:episode:1:1", "{not json");
    expect(resumePoint("tv:2:episode:1:1")).toBeNull();
    saveProgress("tv:2:episode:1:1", Number.NaN, 100);
    expect(resumePoint("tv:2:episode:1:1")).toBeNull();
    expect(playerPrefs()).toEqual({ volume: 1, muted: false, rate: 1 });
    savePlayerPrefs({ volume: 0.4, muted: true, rate: 1.5 });
    expect(playerPrefs()).toEqual({ volume: 0.4, muted: true, rate: 1.5 });
    localStorage.setItem("mr:player-prefs", JSON.stringify({ volume: 9, rate: 99 }));
    expect(playerPrefs()).toEqual({ volume: 1, muted: false, rate: 1 });
  });

  it("formats clock times", () => {
    expect(formatClock(75)).toBe("1:15");
    expect(formatClock(3725)).toBe("1:02:05");
  });
});
