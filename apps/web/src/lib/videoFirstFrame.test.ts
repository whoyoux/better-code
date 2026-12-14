import { describe, expect, it, vi } from "vite-plus/test";

import { prepareVideoFirstFrame } from "./videoFirstFrame";

type PreviewVideo = Parameters<typeof prepareVideoFirstFrame>[0];

function previewVideo(overrides: Partial<PreviewVideo> = {}): PreviewVideo {
  return {
    autoplay: false,
    paused: true,
    seeking: false,
    currentTime: 0,
    duration: 5,
    readyState: 1,
    played: { length: 0, start: () => 0, end: () => 0 },
    src: "https://environment.test/api/assets/signed/video.mp4?signature=example",
    ...overrides,
  };
}

describe("prepareVideoFirstFrame", () => {
  it.each([
    ["video.mp4#t=0,4", false],
    ["video.mp4#xywh=0,0,100,100&%74=3", false],
    ["video%23t=3.mp4", true],
  ])("distinguishes temporal fragments from encoded filename hashes: %s", (path, shouldSeek) => {
    const video = previewVideo({ src: `https://environment.test/${path}` });
    const seek = vi.fn();
    Object.defineProperty(video, "currentTime", { get: () => 0, set: seek });

    prepareVideoFirstFrame(video);

    expect(seek.mock.calls).toEqual(shouldSeek ? [[0]] : []);
  });
});
