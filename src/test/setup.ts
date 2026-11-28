import * as domMatchers from "@testing-library/jest-dom/matchers";
import { expect, vi } from "vitest";

expect.extend(domMatchers);

vi.mock("server-only", () => ({}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
  }),
});

// jsdom has no Media Source Extensions; stand in for a desktop browser where hls.js runs.
// Tests for browsers without MSE pass their own support to the playback helpers.
if (!("MediaSource" in window)) {
  Object.defineProperty(window, "MediaSource", {
    writable: true, configurable: true,
    value: class { static isTypeSupported() { return true; } },
  });
}
