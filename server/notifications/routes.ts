import { Router } from "express";
import { z } from "zod";
import { mobileUuidSchema } from "../../src/domain/creation";
import { notificationDeleteResultSchema, notificationDeviceInputSchema, notificationDeviceResultSchema, notificationInboxSchema, notificationKindSchema, notificationReadAllResultSchema, notificationReadResultSchema, notificationStatusSchema, notificationTestResultSchema, activeTimersSchema, NOTICE_KINDS_HEADER } from "../../src/domain/notifications";
import { mobileActor } from "../creation/authorization";
import { parseUpstream } from "../contracts";
import { GatewayError } from "../errors";
import type { Upstream } from "../upstream";
import { emptySchema, positiveId } from "../validation";

const branchQuery = z.object({ companyBranchId: positiveId.transform(Number) }).strict();
const inboxQuery = branchQuery.extend({ page: positiveId.transform(Number).pipe(z.number().max(1000)).default(1), unreadOnly: z.enum(["true", "false"]).optional() });
const queryFor = (branch: number) => new URLSearchParams({ companyBranchId: String(branch) });

/** ¿La app declaró que entiende el aviso genérico? (cabecera con tipos separados por coma). */
export function understandsNotices(header: string | string[] | undefined): boolean {
  const values = Array.isArray(header) ? header : header === undefined ? [] : [header];
  return values.some((value) => value.split(",").some((kind) => kind.trim() === "NOTICE"));
}

/**
 * Un tipo de aviso que esta pasarela todavía no conoce (servidor más nuevo) se omite en vez de invalidar toda la
 * bandeja; todo lo demás se sigue validando estrictamente.
 */
export function withoutUnknownKinds(value: unknown): unknown {
  if (value === null || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)) return value;
  const known: readonly string[] = notificationKindSchema.options;
  return { ...value, items: value.items.filter((item: unknown) => {
    const kind = item !== null && typeof item === "object" && "kind" in item ? item.kind : undefined;
    return typeof kind !== "string" || known.includes(kind);
  }) };
}

export function createNotificationsRouter(upstream: Upstream, tenantOrigin: string): Router {
  const router = Router();
  router.use((req, _res, next) => {
    const hasBody = Number(req.headers["content-length"] ?? 0) > 0 || req.headers["transfer-encoding"] !== undefined;
    if (hasBody && (!["POST", "PUT"].includes(req.method) || !req.is("application/json"))) throw new GatewayError(400, "INVALID_INPUT");
    next();
  });
  router.get("/status", async (req, res) => {
    emptySchema.parse(req.body ?? {});
    const { companyBranchId } = branchQuery.parse(req.query);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    res.json(parseUpstream(notificationStatusSchema, await upstream.request("/mobile-notifications/status", { token, query: queryFor(companyBranchId) })));
  });
  router.get("/active-timers", async (req, res) => {
    emptySchema.parse(req.body ?? {});
    const { companyBranchId } = branchQuery.parse(req.query);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    res.json(parseUpstream(activeTimersSchema, await upstream.request("/mobile-notifications/active-timers", { token, query: queryFor(companyBranchId) })));
  });
  router.put("/device", async (req, res) => {
    const body: unknown = req.body;
    req.body = undefined;
    emptySchema.parse(req.query);
    const input = notificationDeviceInputSchema.parse(body);
    const { token } = await mobileActor(upstream, req, input.companyBranchId);
    const status = parseUpstream(notificationStatusSchema, await upstream.request("/mobile-notifications/status", { token, query: queryFor(input.companyBranchId) }));
    if (!status.enabled) throw new GatewayError(503, "MOBILE_PUSH_UNAVAILABLE");
    if (status.projectId !== input.projectId) throw new GatewayError(400, "MOBILE_PUSH_PROJECT_NOT_ALLOWED");
    const result = parseUpstream(notificationDeviceResultSchema, await upstream.request("/mobile-notifications/device", { method: "PUT", token, json: input }));
    if (result.installationId !== input.installationId) throw new GatewayError(502, "UPSTREAM_INVALID_RESPONSE");
    res.json(result);
  });
  router.delete("/device/:installationId", async (req, res) => {
    emptySchema.parse(req.body ?? {});
    const { companyBranchId } = branchQuery.parse(req.query);
    const installation = mobileUuidSchema.parse(req.params.installationId);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    await upstream.request(`/mobile-notifications/device/${installation}`, { method: "DELETE", token, query: queryFor(companyBranchId) });
    res.status(200).send();
  });
  router.get("/inbox", async (req, res) => {
    emptySchema.parse(req.body ?? {});
    const { companyBranchId, page, unreadOnly } = inboxQuery.parse(req.query);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    const query = queryFor(companyBranchId);
    query.set("page", String(page));
    if (unreadOnly === "true") query.set("unreadOnly", "true");
    const result = parseUpstream(notificationInboxSchema, withoutUnknownKinds(await upstream.request("/mobile-notifications/inbox", { token, query })));
    if (result.page !== page) throw new GatewayError(502, "MOBILE_PUSH_IDENTITY_MISMATCH");
    // El aviso genérico solo va a las apps que lo entienden: una app antigua rechazaría la página completa.
    const notices = understandsNotices(req.headers[NOTICE_KINDS_HEADER.toLowerCase()]);
    // Si la base de datos es compartida por varias empresas, un aviso ajeno se omite en vez de invalidar toda la bandeja.
    res.json({ ...result, items: result.items.filter((item) => item.data.tenantOrigin === tenantOrigin && item.data.companyBranchId === companyBranchId
      && (notices || item.kind !== "NOTICE")) });
  });
  router.patch("/inbox/read-all", async (req, res) => {
    if (req.body !== undefined) throw new GatewayError(400, "INVALID_INPUT");
    const { companyBranchId } = branchQuery.parse(req.query);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    res.json(parseUpstream(notificationReadAllResultSchema, await upstream.request("/mobile-notifications/inbox/read-all", { method: "PATCH", token, query: queryFor(companyBranchId) })));
  });
  router.patch("/inbox/:id/read", async (req, res) => {
    if (req.body !== undefined) throw new GatewayError(400, "INVALID_INPUT");
    const { companyBranchId } = branchQuery.parse(req.query);
    const id = mobileUuidSchema.parse(req.params.id);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    const result = parseUpstream(notificationReadResultSchema, await upstream.request(`/mobile-notifications/inbox/${id}/read`, { method: "PATCH", token, query: queryFor(companyBranchId) }));
    if (result.id !== id) throw new GatewayError(502, "UPSTREAM_INVALID_RESPONSE");
    res.json(result);
  });
  router.delete("/inbox/:id", async (req, res) => {
    if (req.body !== undefined) throw new GatewayError(400, "INVALID_INPUT");
    const { companyBranchId } = branchQuery.parse(req.query);
    const id = mobileUuidSchema.parse(req.params.id);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    const result = parseUpstream(notificationDeleteResultSchema, await upstream.request(`/mobile-notifications/inbox/${encodeURIComponent(id)}`, { method: "DELETE", token, query: queryFor(companyBranchId) }));
    if (result.id !== id) throw new GatewayError(502, "UPSTREAM_INVALID_RESPONSE");
    res.json(result);
  });
  router.post("/test", async (req, res) => {
    emptySchema.parse(req.body ?? {});
    const { companyBranchId } = branchQuery.parse(req.query);
    const { token } = await mobileActor(upstream, req, companyBranchId);
    res.status(201).json(parseUpstream(notificationTestResultSchema, await upstream.request("/mobile-notifications/test", { method: "POST", token, query: queryFor(companyBranchId) })));
  });
  return router;
}