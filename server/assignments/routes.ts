import { createHash } from "node:crypto";
import { Router, type RequestHandler } from "express";
import type { Assignments } from "../../src/domain/models";
import { bearer } from "../auth";
import { GatewayError } from "../errors";
import { readPhotos } from "../files/uploads";
import type { Upstream } from "../upstream";
import { resourceParamsSchema } from "../validation";
import { ownedStep } from "./authorization";
import { AssignmentService } from "./service";
import { customerEquipmentSchema, parseUpstream } from "../contracts";
import { registerWorkActions } from "./workActions";

export interface UploadConcurrency { active: number; }

export const KNOWN_REVISION_HEADER = "X-Qualitzer-Known-Revision";
const REVISION_PATTERN = /^[a-f0-9]{64}$/;

/** Huella del contenido de la agenda sin la hora de generación, que cambia en cada consulta aunque nada haya cambiado. */
export function assignmentsRevision(data: Assignments): string {
  const { generatedAt: _generatedAt, ...content } = data;
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

export function assignmentRouter(upstream: Upstream, uploadLimiter: RequestHandler, uploads: UploadConcurrency = { active: 0 }): Router {
  const router = Router();
  const service = new AssignmentService(upstream);
  router.use((req, _res, next) => { bearer(req); next(); });
  registerWorkActions(router, upstream, uploadLimiter, uploads);
  router.get("/", async (req, res) => {
    const known = req.get(KNOWN_REVISION_HEADER);
    const data = await service.authorization.list(req);
    const revision = assignmentsRevision(data);
    // El teléfono envía la huella de su copia: si no cambió nada se responde solo eso, sin repetir la agenda completa.
    if (known !== undefined && REVISION_PATTERN.test(known) && known === revision) { res.json({ unchanged: true, revision }); return; }
    res.json({ ...data, revision });
  });
  // Etapa 9: «Equipos» de una persona del cliente (el servidor revisa que el cliente sea de su cuenta).
  router.get("/customer-equipment", async (req, res) => {
    const customerId = Number(req.query.customerId);
    if (!Number.isSafeInteger(customerId) || customerId <= 0) throw new GatewayError(400, "CUSTOMER_REQUIRED");
    const query = new URLSearchParams({ customerId: String(customerId) });
    res.json(parseUpstream(customerEquipmentSchema, await upstream.request("/technician-dashboard/customer-equipment", { token: bearer(req), query })));
  });
  const base = "/:groupId/works/:workId";
  router.get(`${base}/files`, async (req, res) => { res.json(await service.files(req)); });
  router.post(`${base}/status`, async (req, res) => {
    await service.mutate(req, () => service.status(req));
    res.json({ success: true });
  });
  router.patch(`${base}/steps/:stepId`, async (req, res) => {
    await service.mutate(req, () => service.step(req));
    res.json({ success: true });
  });
  router.post(`${base}/report`, async (req, res) => {
    await service.mutate(req, () => service.report(req));
    res.json({ success: true });
  });
  const upload: RequestHandler = async (req, res) => {
    if (uploads.active >= 2) throw new GatewayError(429, "UPLOAD_BUSY");
    uploads.active += 1;
    try {
      await service.mutate(req, async () => {
        const scope = await service.authorization.work(req, true);
        const { stepId } = resourceParamsSchema.parse(req.params);
        if (stepId) {
          ownedStep(scope, stepId);
          if (scope.maintenanceId === null) throw new GatewayError(400, "STANDARD_STEP_UPLOAD_UNSUPPORTED", "El backend no admite archivos por paso en trabajos estándar; use los archivos del trabajo.");
        }
        const files = await readPhotos(req, res);
        try { await service.upload(req, files); }
        finally { for (const file of files) file.buffer = Buffer.alloc(0); }
      });
      res.status(201).json({ success: true });
    } finally { uploads.active -= 1; }
  };
  router.post(`${base}/files`, uploadLimiter, upload);
  router.post(`${base}/steps/:stepId/files`, uploadLimiter, upload);
  return router;
}