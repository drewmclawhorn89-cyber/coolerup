import { describe, expect, it } from "vitest";
import { validateLocalVideo } from "@/lib/localVideos";

describe("device-only video imports", () => {
  it("accepts a video from the device", () => {
    expect(() => validateLocalVideo({ name: "holiday.mp4", type: "video/mp4", size: 100 })).not.toThrow();
  });
  it("accepts a recognized video extension when the device omits its type", () => {
    expect(() => validateLocalVideo({ name: "holiday.MOV", type: "", size: 100 })).not.toThrow();
  });
  it("rejects non-video files", () => {
    expect(() => validateLocalVideo({ name: "notes.txt", type: "text/plain", size: 100 })).toThrow("Choose a video file");
  });
  it("rejects a non-video type disguised by its filename", () => {
    expect(() => validateLocalVideo({ name: "notes.mp4", type: "text/plain", size: 100 })).toThrow("Choose a video file");
  });
  it("rejects empty files", () => {
    expect(() => validateLocalVideo({ name: "empty.mp4", type: "video/mp4", size: 0 })).toThrow("This file is empty");
  });
});