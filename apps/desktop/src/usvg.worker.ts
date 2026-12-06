import { prepareUnlimitedSvg, type RgbaImage } from "@raveanima/agent";

self.onmessage = (e: MessageEvent<RgbaImage>) => {
  try {
    const out = prepareUnlimitedSvg(e.data);
    self.postMessage({ ok: true, ...out }, { transfer: [out.image.data.buffer] });
  } catch (err) {
    self.postMessage({ ok: false, message: err instanceof Error ? err.message : String(err) });
  }
};
