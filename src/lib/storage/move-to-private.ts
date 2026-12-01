import "server-only";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { deleteMedia, listMediaFiles, mediaUrlFor, putPrivate, readMedia, readPrivateBytes } from "@/lib/storage/blob";
import { legacyMediaPathname } from "@/lib/storage/file-headers";
import { attachmentContentType } from "@/lib/email-broadcast/attachments";

/**
 * The one-off move of attachments uploaded before 01/12/2026 from the public `media` bucket to `private`
 * (spec 2026-12-01-anexos-privados). System context, run by hand through /api/cron/private-attachments: raw
 * Prisma over every company, touching only the `url` column of the three attachment tables (guide 03).
 * Per file: read, copy to private, confirm the copy, swap the row's URL only if it is still the old one, and
 * only then delete the original. One failure never stops the others, and running it again is safe. Logs carry ids or the folder,
 * never a file name.
 */
export type Kind = "opportunity" | "proposal" | "task" | "email";
type Counts = { pending: number; moved: number; failed: number };
type Row = { id: string; url: string; mime: string };
type Table = { pending(): Promise<Row[]>; swap(id: string, from: string, to: string): Promise<number> };

const NOT_PRIVATE = { NOT: { url: { startsWith: "private:" } } };
const SELECT = { id: true, url: true, mime: true } as const;

const TABLES: Record<Exclude<Kind, "email">, Table> = {
  opportunity: {
    pending: () => prisma.opportunityAttachment.findMany({ where: NOT_PRIVATE, select: SELECT }),
    swap: async (id, from, to) =>
      (await prisma.opportunityAttachment.updateMany({ where: { id, url: from }, data: { url: to } })).count,
  },
  proposal: {
    pending: () => prisma.proposalAttachment.findMany({ where: NOT_PRIVATE, select: SELECT }),
    swap: async (id, from, to) =>
      (await prisma.proposalAttachment.updateMany({ where: { id, url: from }, data: { url: to } })).count,
  },
  task: {
    pending: () => prisma.taskAttachment.findMany({ where: NOT_PRIVATE, select: SELECT }),
    swap: async (id, from, to) =>
      (await prisma.taskAttachment.updateMany({ where: { id, url: from }, data: { url: to } })).count,
  },
};

const EMAIL_FOLDER = "email-attachments";

/** Where an e-mail attachment lives, without its file name: `email-attachments/<org>`. */
function emailFolderOf(pathname: string): string {
  return pathname.split("/").slice(0, 2).join("/");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What a POST would move, without touching anything. */
export async function countPendingPrivate(): Promise<Record<Kind, { pending: number }>> {
  const [opportunity, proposal, task, email] = await Promise.all([
    TABLES.opportunity.pending(),
    TABLES.proposal.pending(),
    TABLES.task.pending(),
    listMediaFiles(EMAIL_FOLDER),
  ]);
  return {
    opportunity: { pending: opportunity.length },
    proposal: { pending: proposal.length },
    task: { pending: task.length },
    email: { pending: email.length },
  };
}

async function moveRow(kind: Exclude<Kind, "email">, row: Row): Promise<boolean> {
  const pathname = legacyMediaPathname(row.url, env.SUPABASE_URL);
  if (!pathname) {
    console.error("[private-attachments] unknown URL shape", kind, row.id);
    return false;
  }
  try {
    const bytes = await readMedia(pathname);
    const { ref } = await putPrivate(pathname, bytes, row.mime || "application/octet-stream", { upsert: true });
    // The original is gone for good once deleted: confirm the copy first, as for the e-mail files.
    const copy = await readPrivateBytes(ref);
    if (!copy || copy.byteLength !== bytes.byteLength) {
      console.error("[private-attachments] copy not confirmed", kind, row.id);
      return false;
    }
    const swapped = await TABLES[kind].swap(row.id, row.url, ref);
    if (swapped !== 1) {
      console.error("[private-attachments] row changed meanwhile", kind, row.id);
      return false;
    }
    await deleteMedia(row.url);
    return true;
  } catch (error) {
    console.error("[private-attachments] move failed", kind, row.id, errorText(error));
    return false;
  }
}

async function moveEmailFile(pathname: string): Promise<boolean> {
  try {
    const bytes = await readMedia(pathname);
    const type = attachmentContentType(pathname.split("/").pop() ?? "") ?? "application/octet-stream";
    await putPrivate(pathname, bytes, type, { upsert: true });
    const copy = await readPrivateBytes(`private:${pathname}`);
    if (!copy || copy.byteLength !== bytes.byteLength) {
      console.error("[private-attachments] copy not confirmed", "email", emailFolderOf(pathname));
      return false;
    }
    await deleteMedia(mediaUrlFor(pathname));
    return true;
  } catch (error) {
    console.error("[private-attachments] move failed", "email", emailFolderOf(pathname), errorText(error));
    return false;
  }
}

/** Moves everything still public, one file at a time; returns the counts per kind. */
export async function moveAllToPrivate(): Promise<Record<Kind, Counts>> {
  const result = {} as Record<Kind, Counts>;
  for (const kind of ["opportunity", "proposal", "task"] as const) {
    const rows = await TABLES[kind].pending();
    const counts: Counts = { pending: rows.length, moved: 0, failed: 0 };
    for (const row of rows) {
      if (await moveRow(kind, row)) counts.moved++;
      else counts.failed++;
    }
    result[kind] = counts;
  }
  const files = await listMediaFiles(EMAIL_FOLDER);
  const email: Counts = { pending: files.length, moved: 0, failed: 0 };
  for (const pathname of files) {
    if (await moveEmailFile(pathname)) email.moved++;
    else email.failed++;
  }
  result.email = email;
  return result;
}
