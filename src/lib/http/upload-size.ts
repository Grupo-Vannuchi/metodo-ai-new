/**
 * Refuse an upload by its declared size BEFORE reading it: `req.formData()`
 * loads the whole body into memory, so an oversized file would sit there only to
 * be refused afterwards. Routes still check `file.size` after reading (a client
 * may lie, or send no Content-Length at all); this only spares the memory when
 * the declared size already says no.
 */

/** Room for the multipart envelope around the file (boundaries, other fields). */
export const MULTIPART_OVERHEAD = 1024 * 1024;

/** Whether the request declares a body larger than a file of `maxFileBytes` can need. */
export function declaredTooLarge(req: Request, maxFileBytes: number): boolean {
  const declared = Number(req.headers.get("content-length") ?? "");
  return Number.isFinite(declared) && declared > maxFileBytes + MULTIPART_OVERHEAD;
}
