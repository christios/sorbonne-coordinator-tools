/**
 * The words of a PDF the app made, for the tests to read (15 Dec 2026). Its pages are compressed
 * since then — a semester's plan and brief went from 2.5 MB to under 0.4 MB — so the bytes as
 * they stand no longer hold the text: each compressed stream is inflated first.
 */
import { inflateSync } from "node:zlib";

export function pdfText(pdf: ArrayBuffer | Uint8Array): string {
  const bytes = pdf instanceof Uint8Array ? pdf : new Uint8Array(pdf);
  const raw = Buffer.from(bytes).toString("latin1");
  const pieces: string[] = [];
  let at = 0;
  for (;;) {
    const start = raw.indexOf("stream", at);
    if (start < 0) break;
    const open = raw.indexOf("\n", start) + 1;
    const close = raw.indexOf("endstream", open);
    if (open <= 0 || close < 0) break;
    const head = raw.lastIndexOf("<<", start);
    const flate = head >= 0 && raw.slice(head, start).includes("/FlateDecode");
    const body = Buffer.from(bytes.subarray(open, close));
    pieces.push(raw.slice(at, start));
    try {
      pieces.push(flate ? inflateSync(body).toString("latin1") : body.toString("latin1"));
    } catch {
      pieces.push(body.toString("latin1"));
    }
    at = close + "endstream".length;
  }
  pieces.push(raw.slice(at));
  return pieces.join("");
}
