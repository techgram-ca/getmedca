/**
 * A POST that says how far it has got, and can be called off.
 *
 * `fetch` cannot report how many bytes have actually left the phone: there
 * is no upload-progress event for it in any browser. On a good connection
 * that costs nothing, and on one bar it is the whole problem — a spinner
 * that is working and a spinner that is dead look identical, and the driver
 * holding the phone has no way to tell which one they are looking at.
 * XMLHttpRequest still has `upload.onprogress`, so it is what this uses.
 */

export type UploadFailure = "network" | "timeout" | "aborted";

export class UploadError extends Error {
  constructor(readonly kind: UploadFailure) {
    super(kind);
    this.name = "UploadError";
  }
}

export type UploadResponse = {
  ok: boolean;
  status: number;
  /** Our own JSON body, where the response was ours. Empty for a proxy error page. */
  body: { error?: string };
};

export function postWithProgress(
  url: string,
  body: FormData,
  {
    signal,
    timeoutMs = 120_000,
    onProgress,
  }: {
    signal?: AbortSignal;
    /** How long before giving up entirely. Two minutes by default. */
    timeoutMs?: number;
    onProgress?: (sent: { loaded: number; total: number }) => void;
  } = {},
): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.timeout = timeoutMs;

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress?.({ loaded: e.loaded, total: e.total });
    };
    xhr.onload = () => {
      let parsed: { error?: string } = {};
      try {
        parsed = JSON.parse(xhr.responseText) as { error?: string };
      } catch {
        // A gateway timeout page or an empty body. The status still decides.
      }
      resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, body: parsed });
    };
    xhr.onerror = () => reject(new UploadError("network"));
    xhr.ontimeout = () => reject(new UploadError("timeout"));
    xhr.onabort = () => reject(new UploadError("aborted"));

    if (signal) {
      if (signal.aborted) {
        reject(new UploadError("aborted"));
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }

    xhr.send(body);
  });
}
