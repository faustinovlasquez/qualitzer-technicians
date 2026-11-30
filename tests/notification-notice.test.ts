import assert from "node:assert/strict";
import { test } from "node:test";
import { notificationDataSchema, notificationInboxItemSchema, type NotificationInboxItem } from "../src/domain/notifications";
import { notificationItemText, notificationKinds, notificationNoticeMessage, notificationWorkReference } from "../src/screens/notifications/notificationPresentation";
import { sameNotification } from "../src/notifications/notificationSafety";

const eventId = "00000000-0000-4000-8000-000000000071";
const base = { tenantOrigin: "https://tenant.example", companyBranchId: 2, eventId, kind: "NOTICE" as const, groupType: null, groupId: null, workId: null, date: null,
  recipient: { userId: 9, workerId: 73 } };
const withOrder = { ...base, groupType: "maintenance" as const, groupId: 412,
  notice: { title: "Orden entregada", body: "OT-PRE-0412 · Revisión hidráulica", target: { maintenanceId: 412 } } };

test("el aviso genérico se acepta con su texto, con o sin OT de destino", () => {
  assert.equal(notificationDataSchema.safeParse(withOrder).success, true);
  const plain = { ...base, notice: { title: "Nueva solicitud", body: "SOL-00031 · Cambio de neumáticos", target: { requestId: 31 } } };
  assert.deepEqual(notificationDataSchema.parse(plain).notice, plain.notice);
  assert.equal(notificationDataSchema.safeParse({ ...base, notice: { title: "Aviso", body: "" } }).success, true);
});

test("el aviso genérico rechaza datos incoherentes o sin límites", () => {
  const invalid = [
    { ...base },
    { ...withOrder, workId: 5 },
    { ...withOrder, date: "2026-09-12" },
    { ...withOrder, groupType: "work" },
    { ...withOrder, groupId: 413 },
    { ...withOrder, groupId: null },
    { ...base, groupId: 412, notice: withOrder.notice },
    { ...withOrder, notice: { ...withOrder.notice, title: "" } },
    { ...withOrder, notice: { ...withOrder.notice, title: "x".repeat(101) } },
    { ...withOrder, notice: { ...withOrder.notice, body: "y".repeat(301) } },
    { ...withOrder, notice: { ...withOrder.notice, target: { maintenanceId: 0 } } },
    { ...withOrder, notice: { ...withOrder.notice, target: { "maintenance-id": 412 } } },
    // Solo el aviso genérico lleva texto propio.
    { ...base, kind: "MOBILE_PUSH_TEST", notice: { title: "Aviso", body: "" } },
  ];
  for (const value of invalid) assert.equal(notificationDataSchema.safeParse(value).success, false, JSON.stringify(value));
});

test("la bandeja muestra el título y el texto propios del aviso genérico", () => {
  const item: NotificationInboxItem = notificationInboxItemSchema.parse({
    id: eventId, kind: "NOTICE", state: "receipt_ok", lastFailure: null, readAt: null, createdAt: "2026-11-30T12:00:00.000Z", data: withOrder,
  });
  assert.deepEqual(notificationItemText(item), { title: "Orden entregada", description: "OT-PRE-0412 · Revisión hidráulica" });
  assert.equal(notificationWorkReference(item), null);
  const empty = { ...item, data: { ...item.data, notice: { title: "Aviso de prueba", body: "" } } };
  assert.deepEqual(notificationItemText(empty), { title: "Aviso de prueba", description: notificationKinds.NOTICE.description });
  const assignment: NotificationInboxItem = { ...item, kind: "WORK_TECHNICIAN_ASSIGNED",
    data: { ...base, kind: "WORK_TECHNICIAN_ASSIGNED", groupType: "work", groupId: 4, workId: 4, date: "2026-09-12" } };
  assert.deepEqual(notificationItemText(assignment), { title: notificationKinds.WORK_TECHNICIAN_ASSIGNED.title, description: notificationKinds.WORK_TECHNICIAN_ASSIGNED.description });
  assert.equal(notificationNoticeMessage("Tienes un aviso nuevo en tu bandeja."), "Tienes un aviso nuevo en tu bandeja.");
});

test("el mismo evento genérico se reconoce entre el push y la bandeja", () => {
  const parsed = notificationDataSchema.parse(withOrder);
  assert.equal(sameNotification(parsed, notificationDataSchema.parse({ ...withOrder })), true);
  assert.equal(sameNotification(parsed, notificationDataSchema.parse({ ...withOrder, eventId: "00000000-0000-4000-8000-000000000072" })), false);
});
