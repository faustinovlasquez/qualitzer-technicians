import assert from "node:assert/strict";
import { test } from "node:test";
import { NOTICE_KINDS_HEADER, notificationInboxSchema } from "../../src/domain/notifications";
import { understandsNotices, withoutUnknownKinds } from "../notifications/routes";
import { gatewayToken, harness, jsonRequest } from "./mock-upstream";

const prefix = "/api/mobile-notifications";
const projectId = "11111111-1111-4111-8111-111111111111";
const status = { enabled: true, reasons: [], projectId, reconciliationSeconds: 120, deliveryGuaranteed: false };
const assignmentId = "33333333-3333-4333-8333-333333333333";
const noticeId = "55555555-5555-4555-8555-555555555555";
const futureId = "66666666-6666-4666-8666-666666666666";

async function inbox(baseUrl: string, kinds?: string) {
  const headers = new Headers({ Authorization: gatewayToken(baseUrl) });
  if (kinds !== undefined) headers.set(NOTICE_KINDS_HEADER, kinds);
  const response = await fetch(`${baseUrl}${prefix}/inbox?companyBranchId=1`, { headers, redirect: "manual" });
  return { response, data: await response.json() as unknown };
}

test("la cabecera declara si la app entiende el aviso genérico", () => {
  assert.equal(understandsNotices(undefined), false);
  assert.equal(understandsNotices(""), false);
  assert.equal(understandsNotices("NOTICES"), false);
  assert.equal(understandsNotices("NOTICE"), true);
  assert.equal(understandsNotices(" OTHER , NOTICE "), true);
  assert.equal(understandsNotices(["OTHER", "NOTICE"]), true);
});

test("un tipo de aviso desconocido se omite sin tocar el resto de la respuesta", () => {
  assert.equal(withoutUnknownKinds(null), null);
  assert.deepEqual(withoutUnknownKinds({ page: 1 }), { page: 1 });
  assert.deepEqual(withoutUnknownKinds({ page: 1, items: [{ kind: "FUTURE_KIND" }, { kind: "NOTICE" }, { kind: 4 }, null] }),
    { page: 1, items: [{ kind: "NOTICE" }, { kind: 4 }, null] });
});

test("la bandeja entrega el aviso genérico solo a las apps que lo entienden y omite tipos futuros", async (t) => {
  const { state, baseUrl } = await harness(t);
  state.failures.set(`${prefix}/status`, { status: 200, body: status });
  await jsonRequest(baseUrl, `${prefix}/status?companyBranchId=1`);
  const tenantOrigin = String(state.calls.at(-1)!.headers.origin);
  const common = { tenantOrigin, companyBranchId: 1, recipient: { userId: 9, workerId: 42 } };
  const assignment = { id: assignmentId, kind: "WORK_TECHNICIAN_ASSIGNED", state: "receipt_ok", lastFailure: null, readAt: null, createdAt: "2026-11-30T12:00:00.000Z",
    data: { ...common, eventId: assignmentId, kind: "WORK_TECHNICIAN_ASSIGNED", groupType: "work", groupId: 82, workId: 82, date: "2026-11-30" } };
  const notice = { id: noticeId, kind: "NOTICE", state: "pending", lastFailure: null, readAt: null, createdAt: "2026-11-30T12:01:00.000Z",
    data: { ...common, eventId: noticeId, kind: "NOTICE", groupType: "maintenance", groupId: 412, workId: null, date: null,
      notice: { title: "Orden entregada", body: "OT-PRE-0412 · Revisión", target: { maintenanceId: 412 }, secret: "private" } } };
  const future = { ...notice, id: futureId, kind: "FUTURE_KIND", data: { ...notice.data, eventId: futureId, kind: "FUTURE_KIND" } };
  state.failures.set(`${prefix}/inbox`, { status: 200, body: { items: [future, notice, assignment], page: 1, pageSize: 25, unreadCount: 3, total: 3, canDelete: true } });

  const legacy = await inbox(baseUrl);
  assert.equal(legacy.response.status, 200);
  assert.deepEqual(notificationInboxSchema.parse(legacy.data).items.map((item) => item.id), [assignmentId]);

  const current = await inbox(baseUrl, "NOTICE");
  assert.equal(current.response.status, 200);
  const items = notificationInboxSchema.parse(current.data).items;
  assert.deepEqual(items.map((item) => item.id), [noticeId, assignmentId]);
  assert.deepEqual(items[0]!.data.notice, { title: "Orden entregada", body: "OT-PRE-0412 · Revisión", target: { maintenanceId: 412 } });
  assert.doesNotMatch(JSON.stringify(current.data), /private|FUTURE_KIND/);

  // Un aviso genérico mal formado sigue invalidando la respuesta (no se relaja la validación).
  state.failures.set(`${prefix}/inbox`, { status: 200, body: { items: [{ ...notice, data: { ...notice.data, workId: 5 } }], page: 1, pageSize: 25 } });
  assert.equal((await inbox(baseUrl, "NOTICE")).response.status, 502);
});
