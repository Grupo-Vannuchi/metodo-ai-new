/**
 * Puts the entries of an .xlsx (a zip) in the order exceljs's streaming reader needs, without copying or inflating
 * anything: the parts returned are `subarray`s of the same Buffer.
 *
 * Why: exceljs 4.4.0 reads a worksheet straight from the zip only after it has read xl/sharedStrings.xml and
 * xl/_rels/workbook.xml.rels (the `this.sharedStrings && this.workbookRels` test near line 110 of
 * lib/stream/xlsx/workbook-reader.js). Otherwise it writes the sheet to a temp file (`tmp.file`) and reads it at the
 * end, and line 17 (`tmp.setGracefulCleanup()`) removes those files only when the process exits. The Caixa's file,
 * and every file exceljs itself writes, put the sheets before both. The sheet names come from xl/workbook.xml, which
 * the Caixa's file puts after the sheets too.
 *
 * THIS DEPENDS ON exceljs 4.4.0 INTERNALS. What notices an upgrade that changes them is the case of check:orcamentos
 * with `tmp.file` armed to throw.
 *
 * A second dependency, on unzipper 0.10.14 (the zip parser exceljs 4.4.0 pulls in): its Parse emits 'end' as soon
 * as it has read the end record (the 'finish' handler at the top of lib/parse.js), even with entries still waiting,
 * unread, in its buffer; exceljs's lib/utils/iterate-stream.js stops at that 'end', and those entries never arrive.
 * The parser runs ahead of the reader whenever the rest of the file fits in the stream buffers, which happens while
 * the reader waits on someone else (the database, between two batches) and the entries left are small: always in
 * the synthetic file, and in the Caixa's after its last large sheet. So one more entry goes after the last real one:
 * STREAM_GUARD_NAME, 1 MiB stored, far more than those buffers hold (2 x 16 KiB per stream on Node 20, 2 x 64 KiB
 * from Node 22). The parser cannot get past it before the reader has taken every entry ahead of it, and exceljs
 * drains it as an unknown name. What notices a change here is the case of check:orcamentos with a slow sink.
 *
 * The entries are found through the central directory, never by walking the local headers. Anything unexpected is
 * refused (null), and the caller reports "not the Caixa's .xlsx": no end record, zip64, more than one disk, an
 * encrypted entry (bit 0), an entry with a data descriptor (bit 3: neither the Caixa nor exceljs writes it, and the
 * streaming reader would have to find the entry's end by itself), a repeated name, a local header that is not where
 * the directory says or that does not end where the next entry starts, a directory that does not end at the end
 * record, and a missing workbook.xml, workbook.xml.rels or sharedStrings.xml.
 */

export const STREAM_FIRST = ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml"] as const;

/** The guard entry's name: no path exceljs reads, so it only drains it. */
export const STREAM_GUARD_NAME = "metodoai-stream-guard";
export const STREAM_GUARD_BYTES = 1024 * 1024;

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const ZIP64_LOCATOR_SIG = 0x07064b50;
const EOCD_SIZE = 22;
const CD_SIZE = 46;
const LOCAL_SIZE = 30;
const ENCRYPTED = 0x0001;
const DATA_DESCRIPTOR = 0x0008;
const ZIP64_16 = 0xffff;
const ZIP64_32 = 0xffffffff;

/** "PK\x03\x04": a zip that starts with an entry. */
export function looksLikeZip(buf: Uint8Array): boolean {
  return buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
}

/** The entry name in the local header at the start of `part`, or null if there is none. */
export function localEntryName(part: Buffer): string | null {
  if (part.length < LOCAL_SIZE || part.readUInt32LE(0) !== LOCAL_SIG) return null;
  const nameLen = part.readUInt16LE(26);
  if (LOCAL_SIZE + nameLen > part.length) return null;
  return part.toString("utf8", LOCAL_SIZE, LOCAL_SIZE + nameLen);
}

/** The end-of-central-directory record, which must end the file (with its comment). */
function findEocd(buf: Buffer): number {
  const last = buf.length - EOCD_SIZE;
  for (let i = last; i >= 0 && i >= last - 0xffff; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG && i + EOCD_SIZE + buf.readUInt16LE(i + 20) === buf.length) return i;
  }
  return -1;
}

type Entry = { name: string; offset: number; compressed: number };

let guard: Buffer | null = null;

/** A stored entry of STREAM_GUARD_BYTES zeros. Built once and only ever read; unzipper's Parse checks neither the CRC
 *  nor the date, and the central directory does not list it (the parser only skips the directory). */
function streamGuard(): Buffer {
  if (guard) return guard;
  const name = Buffer.from(STREAM_GUARD_NAME, "utf8");
  const part = Buffer.alloc(LOCAL_SIZE + name.length + STREAM_GUARD_BYTES);
  part.writeUInt32LE(LOCAL_SIG, 0);
  part.writeUInt16LE(20, 4); // version needed to extract: 2.0; flags, method (0 = stored), time, date and CRC stay 0
  part.writeUInt32LE(STREAM_GUARD_BYTES, 18);
  part.writeUInt32LE(STREAM_GUARD_BYTES, 22);
  part.writeUInt16LE(name.length, 26);
  name.copy(part, LOCAL_SIZE);
  guard = part;
  return part;
}

/** The zip's parts with STREAM_FIRST in front, then the other entries in their order, then the guard entry, then the
 *  central directory; null when the file breaks any rule above. Every part but the guard is a view of `buf`. */
export function streamOrderParts(buf: Buffer): Buffer[] | null {
  if (buf.length < EOCD_SIZE || !looksLikeZip(buf)) return null;
  const eocd = findEocd(buf);
  if (eocd < 0) return null;
  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === ZIP64_LOCATOR_SIG) return null;
  const disk = buf.readUInt16LE(eocd + 4);
  const cdDisk = buf.readUInt16LE(eocd + 6);
  const onDisk = buf.readUInt16LE(eocd + 8);
  const total = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== total) return null;
  if (total === ZIP64_16 || cdSize === ZIP64_32 || cdOffset === ZIP64_32) return null;
  if (cdOffset + cdSize !== eocd) return null;

  const entries: Entry[] = [];
  const names = new Set<string>();
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (p + CD_SIZE > eocd || buf.readUInt32LE(p) !== CD_SIG) return null;
    const flags = buf.readUInt16LE(p + 8);
    const compressed = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const diskStart = buf.readUInt16LE(p + 34);
    const offset = buf.readUInt32LE(p + 42);
    if ((flags & (ENCRYPTED | DATA_DESCRIPTOR)) !== 0) return null;
    if (compressed === ZIP64_32 || size === ZIP64_32 || offset === ZIP64_32 || diskStart !== 0) return null;
    const end = p + CD_SIZE + nameLen + extraLen + commentLen;
    if (end > eocd) return null;
    const name = buf.toString("utf8", p + CD_SIZE, p + CD_SIZE + nameLen);
    if (names.has(name)) return null;
    names.add(name);
    entries.push({ name, offset, compressed });
    p = end;
  }
  if (p !== eocd) return null;

  entries.sort((a, b) => a.offset - b.offset);
  const spans: { name: string; part: Buffer }[] = [];
  let expected = 0;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const next = i + 1 < entries.length ? entries[i + 1].offset : cdOffset;
    if (e.offset !== expected || next <= e.offset) return null;
    const part = buf.subarray(e.offset, next);
    if (localEntryName(part) !== e.name) return null;
    if (LOCAL_SIZE + part.readUInt16LE(26) + part.readUInt16LE(28) + e.compressed !== part.length) return null;
    spans.push({ name: e.name, part });
    expected = next;
  }
  if (expected !== cdOffset) return null;

  const byName = new Map(spans.map((s) => [s.name, s.part]));
  const front: Buffer[] = [];
  for (const name of STREAM_FIRST) {
    const part = byName.get(name);
    if (!part) return null;
    front.push(part);
  }
  const first = new Set<string>(STREAM_FIRST);
  const rest = spans.filter((s) => !first.has(s.name)).map((s) => s.part);
  const parts = [...front, ...rest, streamGuard(), buf.subarray(cdOffset)];
  // The cheap assertion asked in review: after reordering, the first three parts are those entries, by their own
  // local headers, before anything reaches the WorkbookReader.
  for (let i = 0; i < STREAM_FIRST.length; i++) {
    if (localEntryName(parts[i]) !== STREAM_FIRST[i]) return null;
  }
  return parts;
}
