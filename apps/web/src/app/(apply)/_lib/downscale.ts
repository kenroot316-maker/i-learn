'use client';

/**
 * Getting a phone photo under the cap without telling a family their camera is
 * wrong.
 *
 * A 12-megapixel phone JPEG is routinely 3.5–5.5 MB, so "5 MB or smaller" is a
 * rule that a correct, well-lit photograph of a birth certificate will fail
 * several times a day. Refusing it would be technically defensible and useless.
 * So when an image is over the cap the browser redraws it through a canvas at
 * `q0.82` with a 2200px long edge — still far more resolution than a form needs
 * and still legible when a registrar zooms into a small print — and only refuses
 * if that somehow fails too.
 *
 * A PDF cannot be shrunk here, so an oversized one is refused honestly rather
 * than silently mangled.
 */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const MAX_EDGE = 2200;
const JPEG_QUALITY = 0.82;

export function formatMB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type PrepareResult =
  | { ok: true; file: File; shrunkFrom: number | null }
  | { ok: false; message: string };

/**
 * Ready a picked file for upload.
 *
 * Returns the file unchanged when it already fits. Otherwise it is an image and
 * gets shrunk, and the caller is told how big it was so it can say so out loud —
 * "This photo is 6.1 MB. We can shrink it for you — it stays readable." — rather
 * than quietly altering a family's document.
 */
export async function prepareDocumentFile(file: File): Promise<PrepareResult> {
  if (file.size <= MAX_UPLOAD_BYTES) return { ok: true, file, shrunkFrom: null };

  if (!file.type.startsWith('image/')) {
    return {
      ok: false,
      message:
        `That file is ${formatMB(file.size)}. Files need to be 5 MB or smaller. ` +
        'A PDF that large is usually a scan — try scanning again at a lower quality, ' +
        'or photograph the page instead.',
    };
  }

  const shrunk = await downscaleImage(file);
  if (shrunk && shrunk.size <= MAX_UPLOAD_BYTES) {
    return { ok: true, file: shrunk, shrunkFrom: file.size };
  }

  return {
    ok: false,
    message:
      `This photo is ${formatMB(file.size)} and we could not shrink it on this device. ` +
      'Try taking the photo again — most cameras have a smaller size setting — ' +
      'or choose a file already on your phone.',
  };
}

/** Long edge capped, re-encoded as JPEG. Returns null when the browser refuses. */
export async function downscaleImage(file: File): Promise<File | null> {
  if (typeof document === 'undefined') return null;

  const source = await loadImage(file);
  if (!source) return null;

  try {
    const { width, height } = source;
    const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
    const targetWidth = Math.max(1, Math.round(width * scale));
    const targetHeight = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // White behind the draw: a transparent PNG re-encoded as JPEG would
    // otherwise come back with a black background, which is exactly the kind of
    // silent mangling this function exists to avoid.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(source.element, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY),
    );
    if (!blob) return null;

    return new File([blob], renameToJpg(file.name), { type: 'image/jpeg' });
  } catch {
    return null;
  } finally {
    source.release();
  }
}

async function loadImage(
  file: File,
): Promise<{ element: CanvasImageSource; width: number; height: number; release: () => void } | null> {
  // `createImageBitmap` is the shorter and more reliable path where it exists.
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        element: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close?.(),
      };
    } catch {
      // Fall through to the <img> path below — some browsers refuse certain
      // source formats here but decode them fine as an image element.
    }
  }

  if (typeof Image === 'undefined') return null;

  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () =>
      resolve({
        element: image,
        width: image.naturalWidth,
        height: image.naturalHeight,
        release: () => URL.revokeObjectURL(url),
      });
    image.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    image.src = url;
  });
}

function renameToJpg(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, '');
  return `${base || 'document'}.jpg`;
}
