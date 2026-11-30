import { z } from "zod";
import { clockTimeSchema, mobileUuidSchema, positiveCreationIdSchema } from "./creation";

export const notificationPreferencesSchema = z.object({ materialReceipts: z.boolean().optional(), assignments: z.boolean(), timers: z.boolean(), remindAfterMinutes: z.union([z.literal(30), z.literal(60), z.literal(120)]), repeatEveryMinutes: z.union([z.literal(60), z.literal(120), z.literal(240)]), quietHoursStart: clockTimeSchema, quietHoursEnd: clockTimeSchema }).strict();
export const notificationDeviceInputSchema = z.object({ installationId: mobileUuidSchema, expoPushToken: z.string().regex(/^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]{10,200}\]$/), projectId: mobileUuidSchema, platform: z.enum(["android", "ios"]), companyBranchId: positiveCreationIdSchema, preferences: notificationPreferencesSchema }).strict();
export const notificationKindSchema = z.enum(["WORK_TECHNICIAN_ASSIGNED", "RUNNING_TIMER_REMINDER", "MOBILE_PUSH_TEST", "MATERIAL_RECEIPT_AVAILABLE", "MATERIAL_RECEIPT_REMINDER", "NOTICE"]);
/** Cabecera con la que la app avisa a la pasarela que entiende el aviso genérico (las apps antiguas no lo reciben en la bandeja). */
export const NOTICE_KINDS_HEADER = "X-Qualitzer-Notice-Kinds";
/** Aviso genérico del gestor de notificaciones: título y texto ya redactados, y un destino opcional ({ maintenanceId } o { requestId }). */
export const notificationNoticeSchema = z.object({
  title: z.string().min(1).max(100),
  body: z.string().max(300),
  target: z.record(z.string().regex(/^[A-Za-z]{1,40}$/), positiveCreationIdSchema).refine((value) => Object.keys(value).length <= 5).optional(),
}).strip();
export const notificationStateSchema = z.enum(["pending", "sending", "accepted", "receiving", "receipt_ok", "receipt_unknown", "cancelled", "expired", "dead"]);
export const notificationDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const timestamp = Date.parse(`${value}T00:00:00.000Z`);
  return value >= "0001-01-01" && Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
});
export const notificationOriginSchema = z.string().max(2048).refine((value) => {
  if (/[\s\x00-\x1f\x7f]/.test(value)) return false;
  try { const url = new URL(value); return ["http:", "https:"].includes(url.protocol) && url.origin === value; } catch { return false; }
});
export const notificationDataSchema = z.object({ recipient: z.object({ userId: positiveCreationIdSchema, workerId: positiveCreationIdSchema }).optional(), tenantOrigin: notificationOriginSchema, companyBranchId: positiveCreationIdSchema, eventId: mobileUuidSchema, kind: notificationKindSchema, groupType: z.enum(["work", "negotiation", "maintenance"]).nullable(), groupId: positiveCreationIdSchema.nullable(), workId: positiveCreationIdSchema.nullable(), date: notificationDateSchema.nullable(),
  materialReceiptIds: z.array(positiveCreationIdSchema).min(1).max(50).optional(), notice: notificationNoticeSchema.optional() }).refine((value) => {
  if (value.materialReceiptIds !== undefined && value.kind !== "MATERIAL_RECEIPT_AVAILABLE" && value.kind !== "MATERIAL_RECEIPT_REMINDER") return false;
  // Aviso genérico: lleva su texto; sin trabajo ni fecha; como grupo solo la OT de destino (mantenimiento) o nada.
  if ((value.notice !== undefined) !== (value.kind === "NOTICE")) return false;
  if (value.kind === "NOTICE") {
    if (value.workId !== null || value.date !== null) return false;
    if (value.groupType === null) return value.groupId === null;
    return value.groupType === "maintenance" && value.groupId !== null && value.notice?.target?.maintenanceId === value.groupId;
  }
  if (value.kind === "MOBILE_PUSH_TEST" || value.kind === "MATERIAL_RECEIPT_AVAILABLE" || value.kind === "MATERIAL_RECEIPT_REMINDER") return value.groupType === null && value.groupId === null && value.workId === null && value.date === null;
  if (value.groupType === null || value.groupId === null) return false;
  return value.workId !== null || (value.kind === "WORK_TECHNICIAN_ASSIGNED" && (value.groupType === "negotiation" || value.groupType === "maintenance"));
}, "MOBILE_PUSH_INVALID_DATA");
const isoDate = z.iso.datetime({ offset: true });
const reason = z.string().max(100).regex(/^(MOBILE_PUSH_[A-Z_]+|EXPO_[A-Z0-9_]+|DEVICE_NOT_REGISTERED|DEMO)$/);
const projectedPreferences = notificationPreferencesSchema.strip();
export const notificationStatusSchema = z.object({ enabled: z.boolean(), reasons: z.array(reason), projectId: mobileUuidSchema.nullable(), reconciliationSeconds: z.literal(120), deliveryGuaranteed: z.literal(false), reconciliationStale: z.boolean().optional(), device: z.object({ installationId: mobileUuidSchema, active: z.boolean(), disabledReason: reason.nullable(), preferences: projectedPreferences }).nullable().optional(), lastReconciledAt: isoDate.nullable().optional(), lastFailure: reason.nullable().optional(), deadLetters: z.number().int().nonnegative().optional() });
export const notificationDeviceResultSchema = z.object({ installationId: mobileUuidSchema, active: z.literal(true), preferences: projectedPreferences, baselineCapturedAt: isoDate.nullable() });
export const notificationInboxItemSchema = z.object({ id: mobileUuidSchema, kind: notificationKindSchema, state: notificationStateSchema, data: notificationDataSchema, lastFailure: reason.nullable(), readAt: isoDate.nullable(), createdAt: isoDate }).refine((value) => value.id === value.data.eventId && value.kind === value.data.kind, "MOBILE_PUSH_INVALID_EVENT");
export const notificationInboxSchema = z.object({ items: z.array(notificationInboxItemSchema).max(25), page: z.number().int().min(1).max(1000), pageSize: z.literal(25), unreadCount: z.number().int().nonnegative().optional(), total: z.number().int().nonnegative().optional(), canDelete: z.boolean().optional() });
export const notificationReadResultSchema = z.object({ id: mobileUuidSchema, read: z.literal(true) });
export const notificationReadAllResultSchema = z.object({ read: z.literal(true), updated: z.number().int().nonnegative() });
export const notificationDeleteResultSchema =z.object({ id: mobileUuidSchema, deleted: z.literal(true) });
export const notificationTestResultSchema = z.object({ eventId: mobileUuidSchema, state: z.literal("pending") });
/** Cronómetros en curso del técnico sin importar la fecha planificada del trabajo (misma fuente que el aviso de cronómetro). */
export const activeTimerSchema = z.object({ groupType: z.enum(["work", "negotiation", "maintenance"]), groupId: positiveCreationIdSchema, workId: positiveCreationIdSchema,
  date: notificationDateSchema.nullable(), startedAt: isoDate, title: z.string().max(300).nullable() }).strict();
export const activeTimersSchema = z.object({ items: z.array(activeTimerSchema).max(20) }).strict();
export type ActiveTimer = z.infer<typeof activeTimerSchema>;
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;
export type NotificationDeviceInput = z.infer<typeof notificationDeviceInputSchema>;
export type NotificationData = z.infer<typeof notificationDataSchema>;
export type NotificationStatus = z.infer<typeof notificationStatusSchema>;
export type NotificationDeviceResult = z.infer<typeof notificationDeviceResultSchema>;
export type NotificationInboxItem = z.infer<typeof notificationInboxItemSchema>;
export type NotificationInbox = z.infer<typeof notificationInboxSchema>;
export type NotificationReadResult = z.infer<typeof notificationReadResultSchema>;
export type NotificationReadAllResult = z.infer<typeof notificationReadAllResultSchema>;
export type NotificationDeleteResult =z.infer<typeof notificationDeleteResultSchema>;
export type NotificationTestResult = z.infer<typeof notificationTestResultSchema>;