/**
 * The content type a stored file is SERVED with. Many files come from outside
 * (a WhatsApp contact, an e-mail, an upload) with a type the sender declared,
 * and the storage serves them from a public URL. A type the browser would run as
 * a page — HTML, SVG, XML, script — would turn a received "document" into a page
 * on the storage's origin, good for phishing. Those are stored as
 * `application/octet-stream` (downloaded, never rendered); every other type,
 * with its parameters (`audio/ogg; codecs=opus`), is kept. The subtype is read
 * by shape, not by substring: `xml` and `*+xml` render, but the Office types
 * (`vnd.openxmlformats-...`) don't. Pure: the check script imports it.
 */
function rendersAsPage(kind: string, sub: string): boolean {
  return kind === "multipart" || /html|svg|script|xsl/.test(sub) || /^xml|\+xml$/.test(sub);
}

export function servedContentType(declared: string | null | undefined): string {
  const type = (declared ?? "").trim();
  const base = type.split(";")[0].trim().toLowerCase();
  const [kind, sub] = base.split("/");
  if (!kind || !sub) return "application/octet-stream";
  return rendersAsPage(kind, sub) ? "application/octet-stream" : type;
}
