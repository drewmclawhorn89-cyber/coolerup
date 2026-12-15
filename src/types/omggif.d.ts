declare module "omggif" {
  export interface GifFrameInfo {
    x: number;
    y: number;
    width: number;
    height: number;
    has_local_palette: boolean;
    palette_offset: number;
    palette_size: number;
    data_offset: number;
    data_length: number;
    transparent_index: number | null;
    interlaced: boolean;
    /** Frame delay in 10ms (1/100s) ticks. */
    delay: number;
    /** 0/1 = leave, 2 = restore background, 3 = restore previous. */
    disposal: number;
  }

  export class GifReader {
    readonly width: number;
    readonly height: number;
    constructor(buf: Uint8Array);
    numFrames(): number;
    loopCount(): number | null;
    frameInfo(frameNum: number): GifFrameInfo;
    decodeAndBlitFrameRGBA(frameNum: number, pixels: Uint8Array | Uint8ClampedArray): void;
  }
}
