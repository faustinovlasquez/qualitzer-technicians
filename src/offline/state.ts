import { z } from "zod";
import { creationInputSchema, creationResultSchema } from "../domain/creation";
import { OfflineUnavailableError, type OfflineOperation } from "../domain/offline";
import type { CacheEntry, DurableStore, OfflineState } from "./contracts";
import { OFFLINE_LIMITS } from "./contracts";
import { syncAnswerSchema, syncAnswerFromStep, toSyncAnswer, syncCompletionPayloadSchema } from "../domain/offlineProtocol";
import { answerFromStep } from "../domain/format";
import { cachedAssignmentsSchema, resourceCacheKey, sameResource } from "./cacheSchemas";
import { canonicalIntentionScopeSchema, timerPayloadSchema } from "./queueIntentions";
import { checklistAssignmentInputSchema } from "../domain/checklistAssignment";
import { workActivityInputSchema } from "../domain/workActivities";

const choice = z.object({ value: z.string(), label: z.string() });
const uiAnswer = z.object({ responseValue: z.union([z.string(), z.boolean(), z.array(choice), z.null()]), isCompleted: z.boolean(), executionStatus: z.enum(["completed", "partial", "not_completed"]).nullable(), comment: z.string().nullable() }).strict();
const answer = z.union([uiAnswer, syncAnswerSchema]);
const scope = z.object({ groupId: z.string(), workId: z.string().optional(), startDate: z.string(), endDate: z.string(), companyBranchId: z.number() });
const workScope = scope.extend({ workId: z.string() });
const fileSchema = z.object({ id: z.string(), namespace: z.string(), name: z.string(), mimeType: z.string(), size: z.number(), sha256: z.string() });
export const receiptSchema = z.object({ operationId: z.string(), state: z.enum(["applied", "conflict", "rejected", "needs_review"]), error: z.string().optional(), fileId: z.union([z.string(), z.number()]).optional(), activityId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional() });
const common = z.object({ id: z.string(), createdAt: z.number(), status: z.enum(["pending", "syncing", "applied", "blocked", "auth_required", "needs_review", "conflict"]), attempts: z.number(), nextAttemptAt: z.number(), lastError: z.string().optional(), contractRecoveryVersion: z.literal(1).optional(), dependencyId: z.string().optional(), receipt: receiptSchema.optional() });
const operation = z.discriminatedUnion("kind", [
  common.extend({ kind: z.literal("create"), input: creationInputSchema, localGroupId: z.string(), localWorkId: z.string(), result: creationResultSchema.optional(), appliedAt: z.number().optional() }),
  common.extend({ kind: z.literal("comment"), scope: workScope, text: z.string() }),
  common.extend({ kind: z.literal("activity"), scope: workScope, payload: workActivityInputSchema }),
  common.extend({ kind: z.literal("answer"), scope: workScope, stepId: z.string(), answer, base: answer, wire: z.object({ answer: syncAnswerSchema, base: syncAnswerSchema }).optional() }),
  common.extend({ kind: z.literal("document"), scope, stepId: z.string().optional(), file: fileSchema, sourceDraftId: z.string().min(1).optional(), reportText: z.string().min(1).max(10000).optional() }),
  common.extend({ kind: z.literal("timer"), scope: canonicalIntentionScopeSchema, payload: timerPayloadSchema, localClock: z.object({ elapsedSeconds: z.number().finite().nonnegative() }).strict().optional() }),
  common.extend({ kind: z.literal("checklist"), scope: canonicalIntentionScopeSchema, payload: checklistAssignmentInputSchema }),
  common.extend({ kind: z.literal("completion"), scope: canonicalIntentionScopeSchema, payload: syncCompletionPayloadSchema,
    prerequisiteIds: z.array(z.string()), localClock: z.object({ elapsedSeconds: z.number().finite().nonnegative() }).strict() }),
]);
const tenant = z.object({ id: z.string(), name: z.string(), portalOrigin: z.string(), environment: z.enum(["development", "production"]), logo: z.string().nullish(), description: z.string().nullish() });
export const offlineUserSchema = z.object({
  id: z.number(), workerId: z.number().nullable(), name: z.string(), lastnames: z.string(), email: z.string(), avatarThumbnail: z.string().optional(),
  role: z.object({ name: z.string(), isTechnician: z.boolean().optional() }),
  accessBranchs: z.array(z.object({ id: z.number(), name: z.string(), main: z.boolean(), isEnabled: z.boolean().optional(), isDeleted: z.boolean().optional() })),
  system: z.object({ name: z.string(), timezone: z.string() }), tenant: tenant.optional(),
  // Etapa 9: persona de un cliente (se conserva al abrir sin conexión).
  accountType: z.enum(["SYSTEM", "CUSTOMER"]).optional(),
  customerAccess: z.array(z.object({ customerId: z.number(), customerName: z.string(), role: z.enum(["ADMIN", "OPERATOR"]) })).optional(),
});
const stateSchema = z.object({
  version: z.literal(1), revision: z.number().int().nonnegative(), operations: z.array(operation),
  revokedResources: z.array(z.object({ key: z.string(), status: z.union([z.literal(403), z.literal(404)]) })).default([]),
  cache: z.array(z.object({ key: z.string(), json: z.string(), fetchedAt: z.number().nonnegative(), requestedAt: z.number().nonnegative().optional(),timerReadOperationIds: z.array(z.string()).optional(), fileReadOperationIds: z.array(z.string()).optional(), activityReadOperationIds: z.array(z.string()).optional(), coverage: z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), branchId: z.number().int().positive(), fetchedAt: z.number().nonnegative() }).optional() })),
  passports: z.array(z.object({ key: z.string(), user: offlineUserSchema, verifiedAt: z.number(), disabled: z.boolean() })),
  reservations: z.array(z.object({ id: z.string(), size: z.number(), namespace: z.string() })),
  attachments: z.array(z.object({ scope, stepId: z.string().optional(), attachmentId: z.string(), file: fileSchema })).default([]),
  lease: z.object({ owner: z.string(), until: z.number() }).nullable(), authBlocked: z.boolean(), lastSyncedAt: z.number().nullable(),
  quarantine: z.array(z.unknown()).max(500).optional(),
});
export function emptyState(): OfflineState { return { version: 1, revision: 0, operations: [], cache: [], revokedResources: [], passports: [], reservations: [], attachments: [], lease: null, authBlocked: false, lastSyncedAt: null }; }
export function decodeState(json: string): OfflineState {
  return decodeStateValue(JSON.parse(json));
}
/**
 * Copia independiente y barata de un estado ya validado: las operaciones y listas pequeñas se copian completas; de la caché
 * se copian las entradas, pero el texto de cada una (inmutable, puede pesar megas) se comparte en vez de duplicarlo.
 */
export function copyState(state: OfflineState): OfflineState {
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  return {
    ...state,
    operations: plain(state.operations),
    revokedResources: plain(state.revokedResources),
    passports: plain(state.passports),
    reservations: plain(state.reservations),
    attachments: plain(state.attachments),
    lease: state.lease ? { ...state.lease } : null,
    cache: state.cache.map((entry) => ({
      ...entry,
      ...(entry.coverage ? { coverage: { ...entry.coverage } } : {}),
      ...(entry.timerReadOperationIds ? { timerReadOperationIds: [...entry.timerReadOperationIds] } : {}),
      ...(entry.fileReadOperationIds ? { fileReadOperationIds: [...entry.fileReadOperationIds] } : {}),
      ...(entry.activityReadOperationIds ? { activityReadOperationIds: [...entry.activityReadOperationIds] } : {}),
    })),
    ...(state.quarantine ? { quarantine: plain(state.quarantine) } : {}),
  };
}
export function decodeStateValue(raw: unknown): OfflineState {
  // Cada operación se lee por separado: una que esta versión no entiende se aparta (sin borrarla) en vez de dejar
  // ilegible toda la cola.
  const record = raw !== null && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const rawOperations = Array.isArray(record.operations) ? record.operations : [];
  const operations: unknown[] = [];
  const quarantined: unknown[] = Array.isArray(record.quarantine) ? [...record.quarantine] : [];
  for (const entry of rawOperations) (operation.safeParse(entry).success ? operations : quarantined).push(entry);
  const state: OfflineState = stateSchema.parse({ ...record, operations, ...(quarantined.length ? { quarantine: quarantined.slice(-500) } : {}) });
  for (const entry of state.cache) {
    const kind = entry.key.startsWith("files:") ? "files" : entry.key.startsWith("comments:") ? "comments" : undefined;
    if (!kind) continue;
    try {
      const key = z.tuple([scope, z.union([z.string(), z.number(), z.null()])]).safeParse(JSON.parse(entry.key.slice(kind.length + 1)));
      if (key.success) entry.key = resourceCacheKey(kind, key.data[0], key.data[1] ?? undefined);
    } catch { /* Leave unknown legacy keys intact. */ }
  }
  for (const op of state.operations) {
    if (op.kind !== "answer" || op.wire || op.status === "applied") continue;
    try {
      if (!("executionStatus" in op.answer) && !("executionStatus" in op.base)) {
        op.wire = { answer: syncAnswerSchema.parse(op.answer), base: syncAnswerSchema.parse(op.base) };
        continue;
      }
      const entry = state.cache.find((item) => item.key === `assignments:${op.scope.startDate}`);
      if (entry?.coverage && (entry.coverage.date !== op.scope.startDate || entry.coverage.branchId !== op.scope.companyBranchId)) throw new Error("OFFLINE_CACHE_SCOPE_MISMATCH");
      const data = entry && cachedAssignmentsSchema.parse(JSON.parse(entry.json));
      const step = data?.groups.find((group) => group.id === op.scope.groupId)?.works.find((work) => work.id === op.scope.workId)?.checklists.flatMap((checklist) => checklist.steps).find((step) => String(step.stepId) === op.stepId);
      if (!step) throw new Error("OFFLINE_ANSWER_TYPE_UNKNOWN");
      const base = "executionStatus" in op.base ? toSyncAnswer(step.type, op.base) : syncAnswerSchema.parse(op.base);
      op.wire = { answer: "executionStatus" in op.answer ? toSyncAnswer(step.type, op.answer) : syncAnswerSchema.parse(op.answer),
        base: JSON.stringify(op.base) === JSON.stringify(answerFromStep(step)) ? syncAnswerFromStep(step) : base };
    } catch {
      op.status = "needs_review";
      op.lastError = "OFFLINE_ANSWER_TYPE_UNKNOWN";
    }
  }
  for (const op of state.operations) {
    if (op.kind !== "document" || op.status !== "applied" || op.receipt?.fileId === undefined) continue;
    let scope = op.scope;
    if (scope.groupId.startsWith("local-") || scope.workId?.startsWith("local-")) {
      const parent = state.operations.find((entry) => entry.kind === "create" && entry.localGroupId === scope.groupId);
      if (parent?.kind !== "create" || parent.status !== "applied" || !parent.result || (scope.workId && scope.workId !== parent.localWorkId)) continue;
      scope = { ...scope, groupId: parent.result.groupId, ...(scope.workId ? { workId: String(parent.result.workId) } : {}) };
    }
    if (!state.attachments.some((entry) => sameResource(entry.scope, scope) && entry.stepId === op.stepId && entry.attachmentId === String(op.receipt?.fileId))) {
      state.attachments.push({ scope, stepId: op.stepId, attachmentId: String(op.receipt.fileId), file: op.file });
    }
  }
  return state;
}
export function cloneState(state: OfflineState): OfflineState { return decodeState(JSON.stringify(state)); }

export async function updateState(store: DurableStore, namespace: string, change: (state: OfflineState) => void): Promise<OfflineState> {
  for (let attempt = 0; attempt < 40; attempt++) {
    const state = await store.read(namespace);
    const revision = state.revision;
    change(state);
    state.revision = revision + 1;
    if (await store.compareAndSwap(namespace, revision, state)) return state;
  }
  throw new OfflineUnavailableError("OFFLINE_STORAGE_BUSY");
}
export function pendingOperation(operation: OfflineOperation): boolean { return operation.status !== "applied"; }
export async function hasPendingChanges(store: DurableStore): Promise<boolean> {
  for (const namespace of await store.namespaces()) {
    const state = await store.read(namespace);
    // Lo apartado por no poder leerse también cuenta: no se pierde sin que el técnico lo decida.
    if (state.operations.some(pendingOperation) || (state.quarantine?.length ?? 0) > 0) return true;
  }
  return false;
}

/**
 * Archiva lo ya confirmado más antiguo que `before` y borra sus copias de archivos, sin tocar nada que otra operación
 * pendiente necesite (dependencias, prerrequisitos, lecturas del cronómetro o trabajos locales en uso).
 * Devuelve los archivos que se deben borrar del teléfono.
 */
export function pruneApplied(state: OfflineState, before: number): import("../domain/offline").OfflineFile[] {
  const referenced = new Set<string>();
  const localGroupsInUse = new Set<string>();
  for (const op of state.operations) {
    if (op.status === "applied") continue;
    if (op.dependencyId) referenced.add(op.dependencyId);
    if (op.kind === "completion") for (const id of op.prerequisiteIds) referenced.add(id);
    if (op.kind !== "create") localGroupsInUse.add(op.scope.groupId);
  }
  for (const entry of state.cache) for (const id of [...(entry.timerReadOperationIds ?? []), ...(entry.fileReadOperationIds ?? []), ...(entry.activityReadOperationIds ?? [])]) referenced.add(id);
  const keep = (op: OfflineOperation) => op.status !== "applied" || op.createdAt > before || referenced.has(op.id)
    || (op.kind === "create" && localGroupsInUse.has(op.localGroupId));
  const removed = state.operations.filter((op) => !keep(op));
  if (removed.length === 0) return [];
  state.operations = state.operations.filter(keep);
  const files = removed.flatMap((op) => op.kind === "document" ? [op.file] : []);
  const fileIds = new Set(files.map((file) => file.id));
  state.attachments = state.attachments.filter((entry) => !fileIds.has(entry.file.id));
  return files;
}
export function putCache(state: OfflineState, entry: CacheEntry): void {
  if (entry.json.length * 2 > OFFLINE_LIMITS.cacheBytes) throw new OfflineUnavailableError("OFFLINE_CACHE_ENTRY_TOO_LARGE");
  const entries = state.cache.filter((item) => item.key !== entry.key).concat(entry).sort((a, b) => a.fetchedAt - b.fetchedAt || a.key.localeCompare(b.key));
  let bytes = entries.reduce((total, item) => total + item.json.length * 2, 0);
  // La agenda de cada día es la base para ver las OT y trabajar offline: se expulsan primero archivos, comentarios y catálogos,
  // después agendas sin cambios pendientes y nunca la agenda de un día con trabajo local por enviar ni la entrada recién guardada.
  const pendingDates = new Set(state.operations.filter((operation) => operation.status !== "applied")
    .map((operation) => operation.kind === "create" ? operation.input.schedule.date : operation.scope.startDate));
  const agenda = (item: CacheEntry) => item.key.startsWith("assignments:");
  // El catálogo base para crear trabajos (primera página sin búsqueda) y la identidad son necesarios para trabajar sin señal:
  // se expulsan después de archivos, comentarios y búsquedas, y antes que la agenda.
  const essential = (item: CacheEntry) => item.key === "me" || (item.key.startsWith("options:") && /"search":"","page":0/.test(item.key));
  const order = [
    ...entries.filter((item) => !agenda(item) && !essential(item)),
    ...entries.filter((item) => essential(item)),
    ...entries.filter((item) => agenda(item) && !pendingDates.has(item.key.slice("assignments:".length)))
  ];
  const evicted = new Set<CacheEntry>();
  for (const item of order) {
    if (entries.length - evicted.size <= OFFLINE_LIMITS.cacheEntries && bytes <= OFFLINE_LIMITS.cacheBytes) break;
    if (item === entry) continue;
    evicted.add(item);
    bytes -= item.json.length * 2;
  }
  state.cache = entries.filter((item) => !evicted.has(item));
}
export function validateQuota(size: number, used: number, limit: number = OFFLINE_LIMITS.totalFileBytes): void {
  if (!Number.isSafeInteger(size) || size <= 0 || size > OFFLINE_LIMITS.fileBytes) throw new OfflineUnavailableError("OFFLINE_FILE_LIMIT_25_MIB");
  if (!Number.isSafeInteger(used) || used < 0 || !Number.isSafeInteger(limit) || limit < 0 || used + size > limit) throw new OfflineUnavailableError("OFFLINE_STORAGE_FULL");
}