import { json, Router, type RequestHandler } from "express";
import { bearer } from "../auth";
import { GatewayError } from "../errors";
import type { Upstream } from "../upstream";
import { emptySchema } from "../validation";
import { OrderService } from "./service";
import { deliveryInputSchema, ORDER_DELIVERY_JSON_LIMIT_BYTES, orderRequest } from "./validation";
import { assignedGroup, AssignmentAuthorization } from "../assignments/authorization";

/** Tope del informe PDF que pasa al teléfono (con fotos puede pesar varios MB). */
const ORDER_PDF_MAX_BYTES = 40 * 1024 * 1024;

export function createOrderRouter(upstream: Upstream): Router {
  const router = Router();
  const service = new OrderService(upstream);
  const scoped: RequestHandler = (req, res, next) => {
    bearer(req);
    orderRequest(req);
    res.set("Cache-Control", "no-store");
    next();
  };
  const requireJson: RequestHandler = (req, _res, next) => {
    if (!req.is("application/json")) throw new GatewayError(415, "JSON_REQUIRED");
    next();
  };
  router.get("/:groupId/maintenance-delivery", scoped, async (req, res) => {
    emptySchema.parse(req.body ?? {});
    res.json(await service.details(req));
  });
  /**
   * Informe PDF de la OT (el mismo de la web). Solo de una OT que está en la agenda de la persona; el backend vuelve a
   * revisar y, a una cuenta del cliente, le entrega la versión sin costos, repuestos ni notas internas.
   */
  router.get("/:groupId/report.pdf", scoped, async (req, res) => {
    emptySchema.parse(req.body ?? {});
    const groupId = orderRequest(req);
    const { token, data } = await new AssignmentAuthorization(upstream).snapshot(req);
    const group = assignedGroup(data.groups, groupId);
    if (group.type !== "internal_maintenance") throw new GatewayError(400, "ORDER_SOURCE_UNSUPPORTED");
    const maintenanceId = Number(group.id.slice("maintenance-".length));
    const { bytes } = await upstream.download(`/maintenances/${maintenanceId}/pdf`, token, ORDER_PDF_MAX_BYTES, {
      notFound: "La orden de trabajo ya no está disponible.",
      tooLarge: "El informe es demasiado grande para el teléfono. Descárgalo desde la web.",
      fallbackType: "application/pdf",
    });
    if (bytes.subarray(0, 5).toString("latin1") !== "%PDF-") throw new GatewayError(502, "UPSTREAM_INVALID_SOURCE");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="orden-${maintenanceId}.pdf"`);
    res.end(bytes);
  });
  router.post("/:groupId/start", scoped, requireJson, json({ limit: "1kb", strict: true, inflate: false }), async (req, res) => {
    emptySchema.parse(req.body);
    await service.start(req);
    res.json({ success: true });
  });
  router.post("/:groupId/deliver", scoped, requireJson, json({ limit: ORDER_DELIVERY_JSON_LIMIT_BYTES, strict: true, inflate: false }), async (req, res) => {
    const body: unknown = req.body;
    req.body = undefined;
    const input = deliveryInputSchema.parse(body);
    await service.deliver(req, input);
    res.json({ success: true });
  });
  return router;
}