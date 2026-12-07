/**
 * Smart select: finds the main object in a picture, on this device.
 * The model (RMBG-1.4, free for personal use) is downloaded once and cached by the browser;
 * the picture itself never leaves the device.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let segmenter: Promise<any> | null = null;
const MODEL = 'briaai/RMBG-1.4';
/** Settings from the model's own instructions (the library can't read them from the model by itself). */
const PROCESSOR_CONFIG = {
  do_normalize: true, do_pad: false, do_rescale: true, do_resize: true, feature_extractor_type: 'ImageFeatureExtractor',
  image_mean: [0.5, 0.5, 0.5], image_std: [1, 1, 1], resample: 2, rescale_factor: 1 / 255, size: { width: 1024, height: 1024 },
};

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Returns a canvas the same size as `source` whose alpha channel is the main-object mask. */
export async function subjectMask(source: HTMLCanvasElement, onProgress: (text: string) => void): Promise<HTMLCanvasElement> {
  const { AutoModel, AutoProcessor, RawImage } = await import('@huggingface/transformers');
  if (!segmenter) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const progress_callback = (p: any) => {
      if (p.status === 'progress' && String(p.file).endsWith('.onnx')) onProgress(`Getting the smart-select model (first time only)… ${Math.round(p.progress)}%`);
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const load = (opts: any) => AutoModel.from_pretrained(MODEL, { config: { model_type: 'custom' } as any, progress_callback, ...opts });
    segmenter = (async () => {
      // The graphics card (WebGPU) takes well under a second per picture; without it the same model takes around half a minute.
      const gpu = 'gpu' in navigator;
      const model = gpu ? await load({ device: 'webgpu', dtype: 'fp16' }).catch(() => load({ device: 'wasm', dtype: 'q8' })) : await load({ device: 'wasm', dtype: 'q8' });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const processor = await AutoProcessor.from_pretrained(MODEL, { config: PROCESSOR_CONFIG as any });
      return { model, processor, slow: !gpu };
    })();
    segmenter.catch(() => (segmenter = null));
  }
  const { model, processor, slow } = await segmenter;
  onProgress(slow ? 'Finding the main object… this can take up to a minute on this device.' : 'Finding the main object…');
  const image = RawImage.fromCanvas(source);
  const { pixel_values } = await processor(image);
  const { output } = await model({ input: pixel_values });
  const m = RawImage.fromTensor(output[0].mul(255).to('uint8')) as { width: number; height: number; channels: number; data: Uint8Array | Uint8ClampedArray };
  const small = makeCanvas(m.width, m.height);
  const ctx = small.getContext('2d')!;
  const img = ctx.createImageData(m.width, m.height);
  for (let i = 0; i < m.width * m.height; i++) {
    img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = 255;
    img.data[i * 4 + 3] = m.data[i * m.channels];
  }
  ctx.putImageData(img, 0, 0);
  const mask = makeCanvas(source.width, source.height);
  mask.getContext('2d')!.drawImage(small, 0, 0, source.width, source.height);
  return mask;
}

/** Crops a canvas to the part that is not transparent. Null when nothing is left. */
export function trimToContent(canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (d[(y * w + x) * 4 + 3] > 12) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  const out = makeCanvas(x1 - x0 + 1, y1 - y0 + 1);
  out.getContext('2d')!.drawImage(canvas, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}
