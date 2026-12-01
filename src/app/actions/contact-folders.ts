"use server";

import { revalidatePath } from "next/cache";
import { getOrgContext } from "@/lib/tenant";
import { canUseScreen } from "@/lib/access";
import { tenantDb } from "@/lib/tenant-db";
import {
  contactFolderSchema,
  type ContactFolderInput,
} from "@/lib/validations/contact-folder";

export type FolderResult =
  | { ok: true; id: string }
  | { ok: false; error: "unauthorized" | "invalid" | "unknown" };

export async function createFolder(input: ContactFolderInput): Promise<FolderResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "contacts")) return { ok: false, error: "unauthorized" };

  const parsed = contactFolderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    const count = await db.contactFolder.count();
    const folder = await db.contactFolder.create({
      data: { organizationId: ctx.organizationId, name: parsed.data.name, order: count },
    });
    revalidatePath("/app/contacts");
    return { ok: true, id: folder.id };
  } catch (error) {
    console.error("Failed to create folder", error);
    return { ok: false, error: "unknown" };
  }
}

export async function renameFolder(
  id: string,
  input: ContactFolderInput,
): Promise<FolderResult> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "contacts")) return { ok: false, error: "unauthorized" };

  const parsed = contactFolderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };

  try {
    const db = tenantDb(ctx.organizationId);
    await db.contactFolder.updateMany({ where: { id }, data: { name: parsed.data.name } });
    revalidatePath("/app/contacts");
    return { ok: true, id };
  } catch (error) {
    console.error("Failed to rename folder", error);
    return { ok: false, error: "unknown" };
  }
}

/** Delete a folder. Its contacts are kept and only leave this folder (their links
 * to it go by FK cascade); a contact in no other folder shows in "Sem pasta". */
export async function deleteFolder(id: string): Promise<{ ok: boolean }> {
  const ctx = await getOrgContext();
  if (!ctx || !canUseScreen(ctx, "contacts")) return { ok: false };

  try {
    const db = tenantDb(ctx.organizationId);
    await db.contactFolder.deleteMany({ where: { id } });
    revalidatePath("/app/contacts");
    return { ok: true };
  } catch (error) {
    console.error("Failed to delete folder", error);
    return { ok: false };
  }
}
