import "server-only";
import type { OpportunityStatus } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { tenantDb } from "@/lib/tenant-db";
import { PIPELINE_ORDER, STAGE_ORDER } from "@/lib/crm/stages";
import { periodStart, type ListPeriod } from "@/lib/obras/dates";
import { closedDate, closedInPeriod } from "@/lib/crm/closed-in";
import { companyCity } from "@/lib/crm/company-city";
import { CLOSED_PAGE_SIZE } from "@/lib/crm/closed-list";
import type { PeriodRange } from "@/lib/dashboard-range";

export type BoardCard = {
  id: string;
  code: string | null;
  title: string;
  value: number;
  status: string;
  companyName: string | null;
  contactName: string | null;
  contactId: string | null;
  contactPhone: string | null;
  order: number;
};

export type BoardColumn = {
  id: string;
  name: string;
  probability: number;
  cards: BoardCard[];
};

export type Board = {
  pipelineId: string;
  pipelineName: string;
  columns: BoardColumn[];
};

/** The default pipeline (or the first one) for this org. */
async function defaultPipeline(organizationId: string) {
  const db = tenantDb(organizationId);
  return (
    (await db.pipeline.findFirst({
      where: { isDefault: true },
      orderBy: PIPELINE_ORDER,
    })) ?? (await db.pipeline.findFirst({ orderBy: PIPELINE_ORDER }))
  );
}

// ── Board filters (status + period) ─────────────────────────────────────────
/** "ACTIVE" = the default board (open + on-hold); the rest narrow to one status. */
export type BoardStatusFilter = "ACTIVE" | "OPEN" | "ON_HOLD" | "WON" | "LOST" | "CANCELED" | "DECLINED";
export type BoardPeriodFilter = ListPeriod;

export const BOARD_STATUS_FILTERS: BoardStatusFilter[] = ["ACTIVE", "OPEN", "ON_HOLD", "WON", "LOST", "CANCELED", "DECLINED"];
export const BOARD_PERIOD_FILTERS: BoardPeriodFilter[] = ["ALL", "TODAY", "7D", "30D", "MONTH", "YEAR"];

/** The Prisma `status` condition for a board status filter. */
function boardStatusWhere(status?: BoardStatusFilter): OpportunityStatus | { in: OpportunityStatus[] } {
  switch (status) {
    case "OPEN":
    case "ON_HOLD":
    case "WON":
    case "LOST":
    case "CANCELED":
    case "DECLINED":
      return status;
    default:
      return { in: ["OPEN", "ON_HOLD"] };
  }
}

/** Text-search condition over a card's title/code and its company/contact name. */
function boardSearchWhere(search?: string) {
  const term = (search ?? "").trim();
  if (!term) return {};
  const c = { contains: term, mode: "insensitive" as const };
  return { OR: [{ title: c }, { code: c }, { company: { name: c } }, { contact: { name: c } }] };
}

/** The full Kanban board: ordered stages, each with its ordered cards. When
 * `pipelineId` is given (and belongs to the org) that pipeline is shown;
 * otherwise the default (also the fallback when a stale id no longer exists).
 * `filters` narrows the cards by status and creation period. */
export async function getBoard(
  organizationId: string,
  pipelineId?: string,
  ownerId?: string,
  filters: { status?: BoardStatusFilter; period?: BoardPeriodFilter; search?: string; from?: Date; to?: Date } = {},
): Promise<Board | null> {
  const db = tenantDb(organizationId);
  const pipeline =
    (pipelineId ? await db.pipeline.findFirst({ where: { id: pipelineId } }) : null) ??
    (await defaultPipeline(organizationId));
  if (!pipeline) return null;

  // Today, this month and this year are Brasília's (periodStart), not the UTC server's.
  const cutoff = periodStart(filters.period);
  // Explicit date range (from the calendar) wins over the legacy period preset.
  const createdAt =
    filters.from || filters.to
      ? {
          ...(filters.from ? { gte: filters.from } : {}),
          ...(filters.to ? { lte: filters.to } : {}),
        }
      : cutoff
        ? { gte: cutoff }
        : null;
  const [stages, opportunities] = await Promise.all([
    db.stage.findMany({
      where: { pipelineId: pipeline.id },
      orderBy: STAGE_ORDER,
      select: { id: true, name: true, probability: true },
    }),
    db.opportunity.findMany({
      // Default board keeps OPEN + ON_HOLD (paused-but-open, badged); a status
      // filter narrows to one situation (closed ones show in their last stage).
      where: {
        pipelineId: pipeline.id,
        status: boardStatusWhere(filters.status),
        ...(ownerId ? { ownerId } : {}),
        ...(createdAt ? { createdAt } : {}),
        ...boardSearchWhere(filters.search),
      },
      orderBy: { order: "asc" },
      select: {
        id: true,
        code: true,
        title: true,
        value: true,
        order: true,
        stageId: true,
        status: true,
        company: { select: { name: true } },
        contact: { select: { id: true, name: true, phone: true } },
      },
    }),
  ]);

  const columns: BoardColumn[] = stages.map((s) => ({
    id: s.id,
    name: s.name,
    probability: s.probability,
    cards: opportunities
      .filter((o) => o.stageId === s.id)
      .map((o) => ({
        id: o.id,
        code: o.code,
        title: o.title,
        value: Number(o.value),
        status: o.status,
        companyName: o.company?.name ?? null,
        contactName: o.contact?.name ?? null,
        contactId: o.contact?.id ?? null,
        contactPhone: o.contact?.phone ?? null,
        order: o.order,
      })),
  }));

  return { pipelineId: pipeline.id, pipelineName: pipeline.name, columns };
}

/** A single opportunity (edit + view pages). Scoped to the org; resolves the
 * stage/product/owner names for the read-only view. */
export async function getOpportunity(organizationId: string, id: string) {
  const db = tenantDb(organizationId);
  const opp = await db.opportunity.findFirst({
    where: { id },
    select: {
      id: true,
      code: true,
      title: true,
      value: true,
      stageId: true,
      status: true,
      companyId: true,
      contactId: true,
      productServiceId: true,
      ownerId: true,
      expectedCloseDate: true,
      notes: true,
      outcomeReason: true,
      closedAt: true,
      createdAt: true,
      company: { select: { name: true } },
      contact: { select: { name: true, phone: true } },
      stage: { select: { name: true } },
      productService: { select: { name: true } },
    },
  });
  if (!opp) return null;
  const owner = opp.ownerId
    ? await prisma.user.findUnique({ where: { id: opp.ownerId }, select: { name: true } })
    : null;
  return {
    ...opp,
    value: Number(opp.value),
    companyName: opp.company?.name ?? null,
    contactName: opp.contact?.name ?? null,
    contactPhone: opp.contact?.phone ?? null,
    stageName: opp.stage?.name ?? null,
    productServiceName: opp.productService?.name ?? null,
    ownerName: owner?.name ?? null,
  };
}

/** Open opportunities owned by a user (for the "My items" view). */
export async function listMyOpportunities(organizationId: string, userId: string, page = 1, pageSize = 10) {
  const db = tenantDb(organizationId);
  const where = { status: "OPEN" as const, ownerId: userId };
  
  const [total, opps] = await Promise.all([
    db.opportunity.count({ where }),
    db.opportunity.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: { id: true, code: true, title: true, value: true, stage: { select: { name: true } } },
    }),
  ]);
  
  const data = opps.map((o) => ({
    id: o.id,
    code: o.code,
    title: o.title,
    value: Number(o.value),
    stageName: o.stage?.name ?? null,
  }));

  return { data, total };
}

export type ClosedStatusFilter = "LOST" | "CANCELED" | "DECLINED" | "WON" | "ALL";

export type ClosedRow = {
  id: string;
  code: string | null;
  title: string;
  value: number;
  status: OpportunityStatus;
  closedAt: Date | null;
  /** The day it counts at (closedIn): closedAt, or updatedAt for a deal closed before closedAt existed. */
  closedOn: Date;
  outcomeReason: string | null;
  stageName: string | null;
  companyName: string | null;
  contactName: string | null;
  /** The opportunity's product or service (its catalog name). */
  service: string | null;
  /** City/UF of the client company (companyCity). */
  city: string | null;
};

export type ClosedList = {
  rows: ClosedRow[];
  total: number;
  page: number;
  pageCount: number;
  /** The funnel that filtered, once found in this company; null = every funnel. */
  funnel: { id: string; name: string } | null;
};

export type ClosedListOpts = {
  status?: ClosedStatusFilter;
  range?: PeriodRange;
  pipelineId?: string | null;
  page?: number;
  ownerId?: string;
};

/**
 * Closed opportunities (won/lost/canceled/declined) — the "archive" where deals go when they leave the board,
 * found and reopened on the closed page. With `range`, the ones closed in it (closedInPeriod, the dashboard's won
 * card rule); with `pipelineId`, that funnel's, once found in this company (an id from elsewhere is ignored: every
 * funnel). A page of CLOSED_PAGE_SIZE in a stable order (closedAt desc, the old ones without it last; updatedAt;
 * id), the total and the page count. Past the last page: no rows, and no query with a huge offset. Reads scoped to
 * the org via `tenantDb`.
 */
export async function listClosedOpportunities(
  organizationId: string,
  opts: ClosedListOpts = {},
): Promise<ClosedList> {
  const db = tenantDb(organizationId);
  const CLOSED: OpportunityStatus[] = ["LOST", "CANCELED", "DECLINED", "WON"];
  const statusWhere = opts.status && opts.status !== "ALL" ? opts.status : { in: CLOSED };
  // The funnel only filters once found in this company: the raw id never becomes a filter (like getSalesReport).
  const funnel = opts.pipelineId
    ? await db.pipeline.findFirst({ where: { id: opts.pipelineId }, select: { id: true, name: true } })
    : null;
  const where = {
    status: statusWhere,
    ...closedInPeriod(opts.range ?? {}),
    ...(funnel ? { pipelineId: funnel.id } : {}),
    ...(opts.ownerId ? { ownerId: opts.ownerId } : {}),
  };

  const total = await db.opportunity.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / CLOSED_PAGE_SIZE));
  const page = opts.page && opts.page > 0 ? Math.floor(opts.page) : 1;
  const opps =
    page > pageCount
      ? []
      : await db.opportunity.findMany({
          where,
          orderBy: [{ closedAt: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * CLOSED_PAGE_SIZE,
          take: CLOSED_PAGE_SIZE,
          select: {
            id: true,
            code: true,
            title: true,
            value: true,
            status: true,
            closedAt: true,
            updatedAt: true,
            outcomeReason: true,
            stage: { select: { name: true } },
            company: { select: { name: true, address: true } },
            contact: { select: { name: true } },
            productService: { select: { name: true } },
          },
        });

  return {
    rows: opps.map((o) => ({
      id: o.id,
      code: o.code,
      title: o.title,
      value: Number(o.value),
      status: o.status,
      closedAt: o.closedAt,
      closedOn: closedDate(o),
      outcomeReason: o.outcomeReason,
      stageName: o.stage?.name ?? null,
      companyName: o.company?.name ?? null,
      contactName: o.contact?.name ?? null,
      service: o.productService?.name ?? null,
      city: companyCity(o.company?.address)?.label ?? null,
    })),
    total,
    page,
    pageCount,
    funnel,
  };
}

/** Open opportunities (id + label) for linking tasks/finance. */
export async function opportunityOptions(organizationId: string) {
  const db = tenantDb(organizationId);
  const opps = await db.opportunity.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "desc" },
    take: 500,
    select: { id: true, title: true, code: true },
  });
  return opps.map((o) => ({ id: o.id, name: o.code ? `${o.code} · ${o.title}` : o.title }));
}

/** Active catalog items for the opportunity form (id + label + price). */
export async function productServiceOptions(organizationId: string) {
  const db = tenantDb(organizationId);
  const items = await db.productService.findMany({
    where: { active: true },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true, kind: true, price: true },
  });
  return items.map((p) => ({ id: p.id, name: p.name, kind: p.kind, price: p.price ? Number(p.price) : null }));
}

export type ProductServiceRow = {
  id: string;
  name: string;
  kind: "PRODUCT" | "SERVICE";
  price: number | null;
  active: boolean;
};

/** The full catalog (products + services), including inactive items, so the
 * manager can show and toggle everything. Ordered by kind then name. */
export async function listProductServices(
  organizationId: string,
): Promise<ProductServiceRow[]> {
  const db = tenantDb(organizationId);
  const items = await db.productService.findMany({
    orderBy: [{ kind: "asc" }, { name: "asc" }],
    select: { id: true, name: true, kind: true, price: true, active: true },
  });
  return items.map((p) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    price: p.price == null ? null : Number(p.price),
    active: p.active,
  }));
}

/** Stage options of a pipeline (for the create form). Defaults to the org's
 * default pipeline when `pipelineId` isn't given. */
export async function stageOptions(organizationId: string, pipelineId?: string) {
  const db = tenantDb(organizationId);
  const pipeline = pipelineId
    ? await db.pipeline.findFirst({ where: { id: pipelineId } })
    : await defaultPipeline(organizationId);
  if (!pipeline) return { pipelineId: null as string | null, stages: [] };
  const stages = await db.stage.findMany({
    where: { pipelineId: pipeline.id },
    orderBy: STAGE_ORDER,
    select: { id: true, name: true },
  });
  return { pipelineId: pipeline.id, stages };
}

/** Attachment metadata for an opportunity (never the bytes — those live in blob
 * storage). Loaded on the detail page; the files are downloaded on demand. */
export async function listOpportunityAttachments(organizationId: string, opportunityId: string) {
  const db = tenantDb(organizationId);
  return db.opportunityAttachment.findMany({
    where: { opportunityId },
    orderBy: { createdAt: "desc" },
    select: { id: true, name: true, mime: true, size: true, createdAt: true },
  });
}
