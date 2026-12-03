import { isCustomerAccount } from "../domain/customerAccount";
import type { TechnicianRepository } from "../domain/TechnicianRepository";
import type { MaintenanceResourcesPort } from "../domain/maintenanceResources";
import { userSignaturesPort, type UserSignaturesPort } from "../domain/userSignatures";
import { ownProfilePort, type OwnProfilePort } from "../domain/ownProfile";
import type { Assignments, Attachment, CommentPage, DateRange, GroupScope, LocalPhoto, Session, StepAnswer, User, WorkScope } from "../domain/models";
import { creationInputSchema, creationOptionsQuerySchema, creationOptionsSchema, type CreationInput, type CreationOptions, type CreationOptionsQuery, type CreationResult } from "../domain/creation";
import { OfflineQueuedError, OfflineUnavailableError, type OfflineAttachment, type OfflineController, type OfflineFile, type OfflineOperation, type OfflineOperationBase, type OfflinePreparationOptions, type OfflineScope } from "../domain/offline";
import { answerFromStep } from "../domain/format";
import { assignmentDays, dailyRange, mergeDailyAssignments, withoutScheduleCopies } from "../domain/assignmentSchedule";
import { ApiError, NetworkError } from "../infrastructure/errors";
import { OFFLINE_LIMITS, type CacheEntry, type EngineDependencies } from "./contracts";
import { OfflineEngine, canUseCache, findDraftDocument, resolveScope, sameOfflineUser } from "./engine";
import { offlineUserSchema, putCache, updateState } from "./state";
import { overlayCreations, type SnapshotTimes } from "./overlay";
import { syncAnswerFromStep, toSyncAnswer, syncCompletionInputSchema } from "../domain/offlineProtocol";
import { notificationInboxSchema, notificationStatusSchema } from "../domain/notifications";
import { cachedAssignmentsSchema, cachedAttachmentSchema, cachedCommentsSchema, cachedDeliverySchema, resourceCacheKey, sameResource } from "./cacheSchemas";
import { checklistAssignmentInputSchema, checklistCatalogPageSchema, checklistCatalogQuerySchema, type ChecklistAssignmentPort } from "../domain/checklistAssignment";
import { assignmentsWithTimerRead, canonicalIntentionScopeSchema, checklistCatalogCacheKey } from "./queueIntentions";
import { isServiceFailure, requiresDeployment } from "./connection";
import { ASSIGNMENTS_REVISION_PATTERN, AssignmentsUnchangedError, type AssignmentReadOptions } from "../domain/assignmentRead";
import { withAssignmentReadBatch, type AssignmentReadBatch } from "../infrastructure/assignmentReadBatch";
import { workActions, workActivitySchema, workActivityInputSchema, type WorkActivitiesPort } from "../domain/workActivities";
import { conflictedTimerScopes, isStatusConflict, rebaseTimerChain, type ServerWorkStatus } from "./timerConflicts";

export class OfflineTechnicianRepository implements TechnicianRepository, OfflineController {
  readonly engine: OfflineEngine;
  private readonly fileReads = new Map<string, symbol>();
  private readonly activityReads = new Map<string, symbol>();
  private activityFileRevision = 0;
  constructor(readonly remote: TechnicianRepository, readonly session: Session, readonly dependencies: EngineDependencies, private readonly disableProfile: () => Promise<void> = async () => undefined) {
    this.engine = new OfflineEngine(dependencies);
  }
  getSnapshot = () => this.engine.getSnapshot();
  subscribe = (listener: () => void) => this.engine.subscribe(listener);
  private resolvingTimers = false;
  private readonly timerResolveAttempts = new Map<string, number>();
  private unsubscribeTimerResolution: (() => void) | null = null;
  start = () => {
    // Un inicio, pausa o entrega en conflicto de estado se resuelve solo al volver la conexión, sin esperar al técnico.
    this.unsubscribeTimerResolution ??= this.engine.subscribe(() => {
      const snapshot = this.engine.getSnapshot();
      if (snapshot?.connection?.status === "ready" && !snapshot.syncing && snapshot.operations.some(isStatusConflict)) setTimeout(() => { void this.resolveTimerConflicts().catch(() => undefined); }, 0);
    });
    return this.engine.start();
  };
  stop = () => { this.unsubscribeTimerResolution?.(); this.unsubscribeTimerResolution = null; return this.engine.stop(); };
  setForeground = (active: boolean) => this.engine.setForeground(active);
  syncNow = () => this.engine.syncNow();
  requestSync = () => this.engine.requestSync();
  retry = async (id: string) => {
    const operation = this.engine.getSnapshot()?.operations.find(entry => entry.id === id);
    if (operation && isStatusConflict(operation)) { this.timerResolveAttempts.clear(); await this.resolveTimerConflicts(); return; }
    return this.engine.retry(id);
  };
  discard = (id: string) => this.engine.discard(id);
  freeSpace = () => this.engine.freeSpace();
  quarantineText = () => this.engine.quarantineText();
  discardQuarantine = () => this.engine.discardQuarantine();
  /**
   * Relee el estado real de cada trabajo con un cronómetro o entrega en conflicto y reescribe la cadena local sobre ese estado,
   * conservando la hora original de cada acción. Devuelve cuántas operaciones se reemplazaron o se dieron por reflejadas.
   */
  resolveTimerConflicts = async (): Promise<number> => {
    if (this.resolvingTimers) return 0;
    this.resolvingTimers = true;
    try {
      const { store, namespace, uuid } = this.dependencies;
      const state = await store.read(namespace);
      if (state.authBlocked) return 0;
      let changed = 0;
      for (const scope of conflictedTimerScopes(state)) {
        const key = JSON.stringify(scope);
        const attempts = this.timerResolveAttempts.get(key) ?? 0;
        if (attempts >= 3) continue;
        this.timerResolveAttempts.set(key, attempts + 1);
        const fresh = await this.remote.assignments(dailyRange(scope.startDate), scope.companyBranchId);
        if (fresh.technician.id !== this.session.user.workerId) throw new ApiError(401, "OFFLINE_WORKER_CHANGED", "La identidad cambió.");
        const work = fresh.groups.find(group => group.id === scope.groupId)?.works.find(item => item.id === scope.workId);
        if (!work) continue;
        await updateState(store, namespace, (draft) => {
          const result = rebaseTimerChain(draft, scope, work.status as ServerWorkStatus, uuid);
          changed += result.replaced.length + result.resolved.length;
        });
      }
      if (changed > 0) { await this.engine.refresh(); void this.engine.requestSync(); }
      return changed;
    } finally { this.resolvingTimers = false; }
  };
  hasPendingChanges = () => this.engine.hasPendingChanges();
  readLocalFile = (id: string) => this.engine.readLocalFile(id);
  activities: WorkActivitiesPort["activities"] = async scope => {
    this.branch(scope.companyBranchId);
    await this.assertReadable();
    await this.dependency(scope);
    const resolved = resolveScope(scope, (await this.dependencies.store.read(this.dependencies.namespace)).operations);
    if (!resolved?.workId) return [];
    const canonical = { ...resolved, workId: resolved.workId };
    this.checklistScope(canonical);
    const key = `activities:${JSON.stringify(canonical)}`;
    const revision = Symbol();
    this.activityReads.set(key, revision);
    let appliedOperationIds: string[] = [];
    try {
      return await this.read(key, async () => {
        const before = await this.dependencies.store.read(this.dependencies.namespace);
        appliedOperationIds = before.operations.filter(operation => operation.kind === "activity" && operation.status === "applied"
          && sameResource(resolveScope(operation.scope, before.operations) ?? operation.scope, canonical)).map(operation => operation.id);
        return workActivitySchema.array().parse(await workActions(this.remote).activities(canonical));
      }, (json, entry) => Object.assign(workActivitySchema.array().parse(JSON.parse(json)), { appliedOperationIds: entry.activityReadOperationIds ?? [] }), undefined, async activities => {
        if (this.activityReads.get(key) === revision) {
          await updateState(this.dependencies.store, this.dependencies.namespace, state => {
            if (this.activityReads.get(key) !== revision) return;
            putCache(state, { key, json: JSON.stringify(activities), fetchedAt: this.dependencies.now(), activityReadOperationIds: appliedOperationIds });
            state.revokedResources = state.revokedResources.filter(entry => entry.key !== key);
          });
        }
        return Object.assign(activities, { appliedOperationIds });
      });
    } finally { if (this.activityReads.get(key) === revision) this.activityReads.delete(key); }
  };
  createActivity: WorkActivitiesPort["createActivity"] = async (scope, input, operationId) => {
    this.branch(scope.companyBranchId);
    const operations = await this.engine.enqueue([{ ...this.base(operationId), kind: "activity", scope, payload: workActivityInputSchema.parse(input) }]);
    await this.finish(operations);
    const activityId = operations[0]?.receipt?.activityId;
    if (activityId === undefined) throw new OfflineUnavailableError("OFFLINE_INVALID_RECEIPT");
    return { id: activityId };
  };
  updateActivity: WorkActivitiesPort["updateActivity"] = (scope, id, input) => this.onlineOnly(() => workActions(this.remote).updateActivity(scope, id, input), scope);
  completeActivity: WorkActivitiesPort["completeActivity"] = (scope, id, isCompleted = true) => this.onlineOnly(() => workActions(this.remote).completeActivity(scope, id, isCompleted), scope);
  deleteActivity: WorkActivitiesPort["deleteActivity"] = (scope, id) => this.onlineOnly(() => workActions(this.remote).deleteActivity(scope, id), scope);
  activityFiles: WorkActivitiesPort["activityFiles"] = async (scope, id) => {
    this.checklistScope(scope);
    const key = `activity-files:${JSON.stringify([scope, id])}`;
    const revision = this.activityFileRevision;
    return this.read(key, () => workActions(this.remote).activityFiles(scope, id), json => cachedAttachmentSchema.array().parse(JSON.parse(json)), undefined, async files => {
      await updateState(this.dependencies.store, this.dependencies.namespace, state => {
        if (revision !== this.activityFileRevision) throw new ApiError(409, "ACTIVITY_FILES_CHANGED", "Los archivos cambiaron. Actualiza la lista.");
        putCache(state, { key, json: JSON.stringify(files), fetchedAt: this.dependencies.now() });
        state.revokedResources = state.revokedResources.filter(entry => entry.key !== key);
      });
      return files;
    });
  };
  deleteActivityFile: WorkActivitiesPort["deleteActivityFile"] = async (scope, id, fileId) => {
    await this.onlineOnly(() => workActions(this.remote).deleteActivityFile(scope, id, fileId), scope);
    this.activityFileRevision += 1;
    await updateState(this.dependencies.store, this.dependencies.namespace, state => {
      state.cache = state.cache.filter(entry => !entry.key.startsWith("activity-files:"));
    });
  };
  uploadActivityFiles: WorkActivitiesPort["uploadActivityFiles"] = (scope, id, files) => this.onlineOnly(() => workActions(this.remote).uploadActivityFiles(scope, id, files), scope);
  reopenWork: WorkActivitiesPort["reopenWork"] = scope => this.onlineOnly(() => workActions(this.remote).reopenWork(scope), scope);
  // La información general del mantenimiento solo con conexión: se guarda contra la versión vigente del servidor.
  maintenanceInfo: NonNullable<TechnicianRepository["maintenanceInfo"]> = scope => this.onlineOnly(() => {
    if (!this.remote.maintenanceInfo) throw new Error("Actualiza el servidor para ver la información del mantenimiento.");
    return this.remote.maintenanceInfo(scope);
  }, scope);
  updateMaintenanceInfo: NonNullable<TechnicianRepository["updateMaintenanceInfo"]> = (scope, expectedRevision, changes) => this.onlineOnly(() => {
    if (!this.remote.updateMaintenanceInfo) throw new Error("Actualiza el servidor para editar el mantenimiento.");
    return this.remote.updateMaintenanceInfo(scope, expectedRevision, changes);
  }, scope);
  // Los recursos del mantenimiento solo con conexión: catálogo, precios y stock se resuelven en el servidor.
  private resourcesPort(): MaintenanceResourcesPort {
    const remote = this.remote;
    if (!remote.maintenanceResources || !remote.maintenanceResourceCatalog || !remote.addMaintenanceResource || !remote.setMaintenanceResourceQuantity || !remote.removeMaintenanceResource) {
      throw new Error("Actualiza el servidor para gestionar los recursos desde la app.");
    }
    return remote as MaintenanceResourcesPort;
  }
  maintenanceResources: NonNullable<TechnicianRepository["maintenanceResources"]> = scope => this.onlineOnly(() => this.resourcesPort().maintenanceResources(scope), scope);
  maintenanceResourceCatalog: NonNullable<TechnicianRepository["maintenanceResourceCatalog"]> = (scope, query) => this.onlineOnly(() => this.resourcesPort().maintenanceResourceCatalog(scope, query), scope);
  addMaintenanceResource: NonNullable<TechnicianRepository["addMaintenanceResource"]> = (scope, productId, quantity) => this.onlineOnly(() => this.resourcesPort().addMaintenanceResource(scope, productId, quantity), scope);
  setMaintenanceResourceQuantity: NonNullable<TechnicianRepository["setMaintenanceResourceQuantity"]> = (scope, resourceId, quantity) => this.onlineOnly(() => this.resourcesPort().setMaintenanceResourceQuantity(scope, resourceId, quantity), scope);
  removeMaintenanceResource: NonNullable<TechnicianRepository["removeMaintenanceResource"]> = (scope, resourceId) => this.onlineOnly(() => this.resourcesPort().removeMaintenanceResource(scope, resourceId), scope);
  // La pauta del preventivo solo con conexión: se lee del catálogo vigente y agrega trabajos en el servidor.
  maintenancePauta: NonNullable<TechnicianRepository["maintenancePauta"]> = scope => this.onlineOnly(() => {
    if (!this.remote.maintenancePauta) throw new Error("Actualiza el servidor para ver la pauta del equipo.");
    return this.remote.maintenancePauta(scope);
  }, scope);
  addPautaItems: NonNullable<TechnicianRepository["addPautaItems"]> = (scope, itemIds) => this.onlineOnly(() => {
    if (!this.remote.addPautaItems) throw new Error("Actualiza el servidor para agregar ítems de la pauta.");
    return this.remote.addPautaItems(scope, itemIds);
  }, scope);
  // El equipo del trabajo solo se gestiona con conexión: cambia la jornada de otros técnicos.
  workTeam: NonNullable<TechnicianRepository["workTeam"]> = scope => this.onlineOnly(() => {
    if (!this.remote.workTeam) throw new Error("Actualiza el servidor para gestionar el equipo del trabajo.");
    return this.remote.workTeam(scope);
  }, scope);
  addWorkTeamMember: NonNullable<TechnicianRepository["addWorkTeamMember"]> = (scope, workerId) => this.onlineOnly(() => {
    if (!this.remote.addWorkTeamMember) throw new Error("Actualiza el servidor para gestionar el equipo del trabajo.");
    return this.remote.addWorkTeamMember(scope, workerId);
  }, scope);
  removeWorkTeamMember: NonNullable<TechnicianRepository["removeWorkTeamMember"]> = (scope, workerId) => this.onlineOnly(() => {
    if (!this.remote.removeWorkTeamMember) throw new Error("Actualiza el servidor para gestionar el equipo del trabajo.");
    return this.remote.removeWorkTeamMember(scope, workerId);
  }, scope);
  equipmentLocation: NonNullable<TechnicianRepository["equipmentLocation"]> = (scope, target) => this.onlineOnly(() => {
    if (!this.remote.equipmentLocation) throw new Error("La ubicación del equipo no está disponible.");
    return this.remote.equipmentLocation(scope, target);
  }, scope);
  workEdit: NonNullable<TechnicianRepository["workEdit"]> = scope => this.onlineOnly(() => {
    if (!this.remote.workEdit) throw new Error("Actualiza el servidor para editar trabajos.");
    return this.remote.workEdit(scope);
  }, scope);
  updateWork: NonNullable<TechnicianRepository["updateWork"]> = (scope, input) => this.onlineOnly(() => {
    if (!this.remote.updateWork) throw new Error("Actualiza el servidor para editar trabajos.");
    return this.remote.updateWork(scope, input);
  }, scope);
  updateEquipmentLocation: NonNullable<TechnicianRepository["updateEquipmentLocation"]> = (scope, target, input) => this.onlineOnly(() => {
    if (!this.remote.updateEquipmentLocation) throw new Error("La edición de ubicación no está disponible.");
    return this.remote.updateEquipmentLocation(scope, target, input);
  }, scope);
  private branch(branchId: number): void {
    if (branchId !== this.dependencies.branchId) throw new OfflineUnavailableError("OFFLINE_BRANCH_NAMESPACE_MISMATCH");
  }
  private async assertReadable(): Promise<void> {
    if ((await this.dependencies.store.read(this.dependencies.namespace)).authBlocked) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
    if (this.dependencies.canAccessLocal && !await this.dependencies.canAccessLocal()) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
  }
  private async cacheEntry(key: string): Promise<CacheEntry | undefined> {
    await this.assertReadable();
    const state = await this.dependencies.store.read(this.dependencies.namespace);
    const revoked = state.revokedResources.find((entry) => entry.key === key);
    if (revoked) throw new ApiError(revoked.status, "OFFLINE_RESOURCE_ACCESS_REVOKED", "El acceso al recurso fue revocado.");
    const entry = state.cache.filter((entry) => entry.key === key).sort((left, right) => right.fetchedAt - left.fetchedAt)[0];
    if (entry?.coverage && (entry.coverage.branchId !== this.dependencies.branchId || key !== `assignments:${entry.coverage.date}`)) throw new OfflineUnavailableError("OFFLINE_CACHE_SCOPE_MISMATCH");
    return entry;
  }
  private async remember(key: string, value: object, date?: string): Promise<void> {
    const { now, store, namespace, branchId } = this.dependencies;
    const fetchedAt = now();
    await updateState(store, namespace, (state) => {
      putCache(state, { key, json: JSON.stringify(value), fetchedAt, ...(date ? { coverage: { date, branchId, fetchedAt } } : {}) });
      state.revokedResources = state.revokedResources.filter((entry) => entry.key !== key);
    });
    await this.engine.refresh();
  }
  private async rememberAssignments(date: string, incoming: Assignments, batch: AssignmentReadBatch, timerReadOperationIds: string[], requestedAt?: number): Promise<Assignments> {
    const { now, store, namespace, branchId } = this.dependencies;
    const key = `assignments:${date}`;
    let value = incoming;
    let readIds = timerReadOperationIds;
    await batch.wait(() => this.assertReadable());
    await updateState(store, namespace, (state) => {
      batch.check();
      if (state.authBlocked) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
      value = incoming;
      readIds = timerReadOperationIds;
      const cached = state.cache.find((entry) => entry.key === key);
      if (cached?.coverage?.branchId === branchId && cached.coverage.date === date) {
        try {
          const previous = cachedAssignmentsSchema.parse(JSON.parse(cached.json));
          if (previous.technician.id === incoming.technician.id && (Date.parse(previous.generatedAt) > Date.parse(incoming.generatedAt)
            || cached.timerReadOperationIds?.some((id) => !timerReadOperationIds.includes(id)))) {
            value = previous;
            readIds = cached.timerReadOperationIds ?? [];
            return;
          }
        } catch {}
      }
      const fetchedAt = now();
      try {
        putCache(state, { key, json: JSON.stringify(incoming), fetchedAt, ...(requestedAt === undefined ? {} : { requestedAt }), timerReadOperationIds, coverage: { date, branchId, fetchedAt } });
      } catch (error) {
        // Una jornada que no cabe en la copia local se muestra igual: solo ese día queda sin copia nueva para usar sin conexión.
        if (!(error instanceof OfflineUnavailableError) || error.code !== "OFFLINE_CACHE_ENTRY_TOO_LARGE") throw error;
      }
      state.revokedResources = state.revokedResources.filter((entry) => entry.key !== key);
    });
    batch.check();
    await this.engine.refresh();
    return assignmentsWithTimerRead(value, date, branchId, readIds);
  }
  private async read<T extends object>(key: string, remote: () => Promise<T>, decode: (json: string, entry: CacheEntry) => T, date?: string, save?: (value: T) => Promise<T>, batch?: AssignmentReadBatch): Promise<T> {
    batch?.check();
    await this.assertReadable();
    batch?.check();
    let generation = this.engine.getConnectionGeneration();
    let data: T;
    try {
      const connected = await this.dependencies.connectivity.current();
      batch?.check();
      if (generation === this.engine.getConnectionGeneration()) {
        this.engine.noteNetworkState(connected);
        generation = this.engine.getConnectionGeneration();
      }
      if (connected === false) throw new NetworkError("network");
      data = await remote();
      batch?.check();
      this.engine.noteConnectionSuccess(generation);
    } catch (error) {
      batch?.check();
      if (!canUseCache(error)) batch?.fail(error);
      if (error instanceof ApiError && error.status === 401) await this.engine.blockAuth();
      else if (error instanceof NetworkError || isServiceFailure(error)) this.engine.noteConnectionFailure(error, generation);
      if (error instanceof ApiError && [403, 404].includes(error.status) && !requiresDeployment(error.code)) {
        const status = error.status === 403 ? 403 : 404;
        await updateState(this.dependencies.store, this.dependencies.namespace, (state) => {
          state.cache = state.cache.filter((entry) => entry.key !== key);
          state.revokedResources = state.revokedResources.filter((entry) => entry.key !== key).concat({ key, status });
        });
      }
      if (!canUseCache(error)) throw error;
      const entry = await this.cacheEntry(key);
      batch?.check();
      if (!entry) throw new OfflineUnavailableError("OFFLINE_CACHE_MISS");
      return decode(entry.json, entry);
    }
    batch?.check();
    if (save) return save(data);
    await this.remember(key, data, date);
    return data;
  }
  async me(branchId = this.dependencies.branchId): Promise<User> {
    this.branch(branchId);
    return this.read("me", async () => {
      const user = await this.remote.me(branchId);
      if (!sameOfflineUser(this.session.user, user, branchId)) throw new ApiError(401, "OFFLINE_IDENTITY_CHANGED", "La identidad cambió.");
      await this.dependencies.onVerified?.(user);
      return offlineUserSchema.parse(user);
    }, (json) => {
      const user = offlineUserSchema.parse(JSON.parse(json));
      if (!sameOfflineUser(this.session.user, user, branchId)) throw new OfflineUnavailableError("OFFLINE_CACHE_IDENTITY_MISMATCH");
      return user;
    });
  }
  async assignments(range: DateRange, branchId: number, options?: AssignmentReadOptions): Promise<Assignments> {
    this.branch(branchId);
    return withAssignmentReadBatch(options, async (batch) => {
      const days = assignmentDays(range);
      const requestedDays = options?.priorityDate && days.includes(options.priorityDate) ? [options.priorityDate, ...days.filter(date => date !== options.priorityDate)] : days;
      const completed: Array<{ date: string; data: Assignments }> = [];
      const missingDates = new Set<string>();
      const results = await batch.map(requestedDays, async (date) => {
        let data: Assignments;
        let timerReadOperationIds: string[] = [];
        let requestedAt: number | undefined;
        const fresh = options?.maxAgeMs !== undefined ? await this.freshAssignments(date, branchId, options.maxAgeMs, batch) : null;
        try {
          data = fresh ?? await batch.wait(() => this.read(`assignments:${date}`, async () => {
            const beforeRead = await batch.wait(() => this.dependencies.store.read(this.dependencies.namespace));
            if (beforeRead.authBlocked || (this.dependencies.canAccessLocal && !await this.dependencies.canAccessLocal())) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
            batch.check();
            timerReadOperationIds = beforeRead.operations.filter((operation) => (operation.kind === "timer" || operation.kind === "completion") && operation.status === "applied"
              && operation.scope.companyBranchId === branchId && operation.scope.startDate === date && operation.scope.endDate === date).map((operation) => operation.id);
            // Con copia local del día se envía su huella: si el servidor confirma que no cambió se reutiliza sin descargarla.
            const known = this.revisionCopy(beforeRead.cache, date, branchId);
            let value: Assignments;
            requestedAt = this.dependencies.now();
            try { value = await this.remote.assignments(dailyRange(date), branchId, { signal: batch.signal, ...(known ? { knownRevision: known.revision } : {}) }); }
            catch (error) {
              if (!known || !(error instanceof AssignmentsUnchangedError) || error.revision !== known.revision) throw error;
              value = known.value;
            }
            batch.check();
            if (!cachedAssignmentsSchema.safeParse(value).success) throw new ApiError(502, "UPSTREAM_INVALID_RESPONSE", "La API devolvió un formato inesperado.");
            if (value.technician.id !== this.session.user.workerId) throw new ApiError(401, "OFFLINE_WORKER_CHANGED", "La identidad cambió.");
            return withoutScheduleCopies(value);
          }, (json, entry) => {
            const value = cachedAssignmentsSchema.parse(JSON.parse(json));
            if (value.technician.id !== this.session.user.workerId) throw new OfflineUnavailableError("OFFLINE_CACHE_IDENTITY_MISMATCH");
            return assignmentsWithTimerRead(value, date, branchId, entry.timerReadOperationIds);
          }, date, (value) => this.rememberAssignments(date, value, batch, timerReadOperationIds, requestedAt), batch));
        } catch (error) {
          batch.check();
          if (!(error instanceof OfflineUnavailableError) || error.code !== "OFFLINE_CACHE_MISS") throw error;
          const state = await batch.wait(() => this.dependencies.store.read(this.dependencies.namespace));
          missingDates.add(date);
          if (!state.operations.some((op) => op.kind === "create" && op.input.schedule.date === date)) return undefined;
          data = this.emptyAssignments();
        }
        await batch.wait(() => this.assertReadable());
        const state = await batch.wait(() => this.dependencies.store.read(this.dependencies.namespace));
        if (state.authBlocked) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
        const snapshot = { date, data: overlayCreations(data, date, state.operations, this.session, this.assignmentsTimes(state.cache, date, branchId, missingDates)) };
        completed.push(snapshot);
        batch.check();
        options?.onProgress?.(mergeDailyAssignments(completed, range.startDate), completed.map(item => item.date));
        return snapshot;
      }, options?.getPriorityDate);
      await batch.wait(() => this.assertReadable());
      const snapshots = results.filter((snapshot) => snapshot !== undefined);
      this.engine.setMissingDates(days.filter((date) => missingDates.has(date)));
      if (!snapshots.length) throw new OfflineUnavailableError("OFFLINE_CACHE_MISS");
      return mergeDailyAssignments(snapshots, range.startDate);
    });
  }
  /** Horas (del teléfono) de la copia del día usada; sin copia (día vacío por falta de datos) no hay horas. */
  private assignmentsTimes(cache: readonly CacheEntry[], date: string, branchId: number, missingDates: ReadonlySet<string>): SnapshotTimes {
    if (missingDates.has(date)) return {};
    const key = `assignments:${date}`;
    const entry = cache.filter((item) => item.key === key).sort((left, right) => right.fetchedAt - left.fetchedAt)[0];
    return entry && entry.coverage?.branchId === branchId && entry.coverage.date === date ? { fetchedAt: entry.fetchedAt, requestedAt: entry.requestedAt } : {};
  }
  /** Copia local del día con la huella que entregó el gateway, para preguntar si cambió antes de volver a descargarla. */
  private revisionCopy(cache: readonly CacheEntry[], date: string, branchId: number): { revision: string; value: Assignments } | null {
    const key = `assignments:${date}`;
    const entry = cache.filter((item) => item.key === key).sort((left, right) => right.fetchedAt - left.fetchedAt)[0];
    if (!entry || entry.coverage?.branchId !== branchId || entry.coverage.date !== date) return null;
    let json: unknown;
    try { json = JSON.parse(entry.json); } catch { return null; }
    const revision = typeof json === "object" && json !== null && "revision" in json && typeof json.revision === "string" && ASSIGNMENTS_REVISION_PATTERN.test(json.revision) ? json.revision : null;
    if (!revision || !cachedAssignmentsSchema.safeParse(json).success) return null;
    const value = json as Assignments;
    if (value.technician.id !== this.session.user.workerId) return null;
    return { revision, value };
  }
  /** Copia local del día si se descargó hace menos de `maxAgeMs`; así volver a la agenda no repite la descarga. */
  private async freshAssignments(date: string, branchId: number, maxAgeMs: number, batch: { wait<T>(operation: () => Promise<T>): Promise<T> }): Promise<Assignments | null> {
    const key = `assignments:${date}`;
    const state = await batch.wait(() => this.dependencies.store.read(this.dependencies.namespace));
    if (state.authBlocked || state.revokedResources.some((entry) => entry.key === key)) return null;
    const entry = state.cache.filter((item) => item.key === key).sort((left, right) => right.fetchedAt - left.fetchedAt)[0];
    if (!entry || this.dependencies.now() - entry.fetchedAt >= maxAgeMs || entry.coverage?.branchId !== branchId || entry.coverage.date !== date) return null;
    let json: unknown;
    try { json = JSON.parse(entry.json); } catch { return null; }
    const parsed = cachedAssignmentsSchema.safeParse(json);
    if (!parsed.success || parsed.data.technician.id !== this.session.user.workerId) return null;
    return assignmentsWithTimerRead(parsed.data, date, branchId, entry.timerReadOperationIds);
  }
  private emptyAssignments(): Assignments {
    return { generatedAt: "", technician: { id: this.session.user.workerId, name: this.session.user.name, allowEditExecutionTime: false }, summary: { totalGroups: 0, totalWorks: 0, activeWorks: 0, overdueWorks: 0, plannedMinutes: 0 }, groups: [] };
  }
  async localAssignments(range: DateRange, branchId: number): Promise<Assignments> {
    this.branch(branchId);
    const days = assignmentDays(range);
    await this.assertReadable();
    await this.engine.refresh();
    const state = await this.dependencies.store.read(this.dependencies.namespace);
    if (state.authBlocked) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
    const missingDates: string[] = [];
    const snapshots: Array<{ date: string; data: Assignments }> = [];
    for (const date of days) {
      const key = `assignments:${date}`;
      const revoked = state.revokedResources.find((entry) => entry.key === key);
      if (revoked) throw new ApiError(revoked.status, "OFFLINE_RESOURCE_ACCESS_REVOKED", "El acceso al recurso fue revocado.");
      const entry = state.cache.filter((item) => item.key === key).sort((left, right) => right.fetchedAt - left.fetchedAt)[0];
      let data: Assignments;
      if (entry) {
        if (entry.coverage && (entry.coverage.branchId !== branchId || entry.coverage.date !== date)) throw new OfflineUnavailableError("OFFLINE_CACHE_SCOPE_MISMATCH");
        data = cachedAssignmentsSchema.parse(JSON.parse(entry.json));
        if (data.technician.id !== this.session.user.workerId) throw new OfflineUnavailableError("OFFLINE_CACHE_IDENTITY_MISMATCH");
        data = assignmentsWithTimerRead(data, date, branchId, entry.timerReadOperationIds);
      } else {
        missingDates.push(date);
        if (!state.operations.some((op) => op.kind === "create" && op.input.companyBranchId === branchId && op.input.schedule.date === date)) continue;
        data = this.emptyAssignments();
      }
      snapshots.push({ date, data: overlayCreations(data, date, state.operations, this.session, entry ? { fetchedAt: entry.fetchedAt, requestedAt: entry.requestedAt } : {}) });
    }
    await this.assertReadable();
    this.engine.setMissingDates(missingDates);
    if (!snapshots.length) throw new OfflineUnavailableError("OFFLINE_CACHE_MISS");
    return mergeDailyAssignments(snapshots, range.startDate);
  }
  async creationOptions(query: CreationOptionsQuery): Promise<CreationOptions> {
    const parsed = creationOptionsQuerySchema.parse(query);
    this.branch(parsed.companyBranchId);
    const normalized = { companyBranchId: parsed.companyBranchId, ...(parsed.kind ? { kind: parsed.kind } : {}), search: parsed.search ?? "", page: parsed.page ?? 0,
      ...(parsed.internalNumber === undefined ? {} : { internalNumber: parsed.internalNumber }),
      ...(parsed.systemId === undefined ? {} : { systemId: parsed.systemId }) };
    return this.read(`options:${JSON.stringify(normalized)}`, () => this.remote.creationOptions(normalized), (json) => {
      const options = creationOptionsSchema.parse(JSON.parse(json));
      if (options.companyBranchId !== parsed.companyBranchId || options.userId !== this.session.user.id || options.workerId !== this.session.user.workerId) throw new OfflineUnavailableError("OFFLINE_CACHE_IDENTITY_MISMATCH");
      return options;
    });
  }
  private base(id = this.dependencies.uuid()): OfflineOperationBase { return { id, createdAt: this.dependencies.now(), status: "pending", attempts: 0, nextAttemptAt: 0 }; }
  private async dependency(scope: OfflineScope): Promise<string | undefined> {
    this.branch(scope.companyBranchId);
    await this.assertReadable();
    if (!scope.groupId.startsWith("local-") && !scope.workId?.startsWith("local-")) return undefined;
    const state = await this.dependencies.store.read(this.dependencies.namespace);
    const parent = state.operations.find((op) => op.kind === "create" && op.localGroupId === scope.groupId && (!scope.workId || op.localWorkId === scope.workId));
    if (!parent) throw new OfflineUnavailableError("OFFLINE_UNKNOWN_LOCAL_RESOURCE");
    return parent.id;
  }
  private async finish(operations: OfflineOperation[]): Promise<void> {
    if (operations.every((op) => op.status === "applied")) return;
    const first = operations[0];
    if (!first) return;
    throw new OfflineQueuedError({ operationId: first.id, operationIds: operations.map((op) => op.id), kind: first.kind, date: first.kind === "create" ? first.input.schedule.date : first.scope.startDate,
      localGroupId: first.kind === "create" ? first.localGroupId : first.scope.groupId,
      localWorkId: first.kind === "create" ? first.localWorkId : first.scope.workId, ownsFiles: operations.some((op) => op.kind === "document") });
  }
  async createRecord(input: CreationInput): Promise<CreationResult> {
    const parsed = creationInputSchema.parse(input);
    this.branch(parsed.companyBranchId);
    if (parsed.kind === "work" && parsed.maintenanceId !== undefined) return this.onlineOnly(() => this.remote.createRecord(parsed));
    const operation: OfflineOperation = { ...this.base(parsed.clientRequestId), kind: "create", input: parsed, localGroupId: `local-${parsed.clientRequestId}`, localWorkId: `local-${parsed.clientRequestId}` };
    let registered = await this.engine.enqueue([operation]);
    if (this.getSnapshot().online && registered.some(item => item.status === "pending" || item.status === "syncing")) {
      let unsubscribe = () => {};
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await new Promise<void>(resolve => {
          const check = () => {
            const snapshot = this.getSnapshot();
            const current = snapshot.operations.find(item => item.id === operation.id);
            if (!snapshot.online || !current || !["pending", "syncing"].includes(current.status)
              || current.status === "pending" && current.nextAttemptAt > this.dependencies.now()) resolve();
          };
          unsubscribe = this.subscribe(check);
          timeout = setTimeout(resolve, 8_000);
          void this.engine.syncNow().then(check, () => resolve());
          check();
        });
      } finally { unsubscribe(); if (timeout !== undefined) clearTimeout(timeout); }
      registered = this.getSnapshot().operations.filter(item => item.id === operation.id);
    }
    await this.finish(registered);
    const current = registered.find((op) => op.id === operation.id);
    if (!current || current.kind !== "create" || !current.result) throw new OfflineUnavailableError("OFFLINE_CREATION_RECEIPT_MISSING");
    return current.result;
  }
  async addComment(scope: WorkScope, text: string): Promise<void> {
    if (!text.trim()) throw new OfflineUnavailableError("OFFLINE_EMPTY_COMMENT");
    const operation: OfflineOperation = { ...this.base(), kind: "comment", scope, text, dependencyId: await this.dependency(scope) };
    const registered = await this.engine.enqueue([operation], { reusePendingComments: true });
    await this.finish(registered);
  }
  /**
   * Choque de checklist (otro cambió el mismo paso): «mantener» relee el trabajo desde Qualitzer y vuelve a guardar la
   * respuesta del técnico sobre la respuesta actual; «no mantener» descarta la del técnico y queda la de Qualitzer.
   */
  resolveAnswerConflict = async (id: string, keep: boolean): Promise<void> => {
    const operation = this.getSnapshot().operations.find((entry) => entry.id === id);
    if (!operation || operation.kind !== "answer" || operation.status !== "conflict") throw new OfflineUnavailableError("OFFLINE_OPERATION_NOT_FOUND");
    if (!keep) { await this.engine.discard(id); return; }
    if (!("executionStatus" in operation.answer)) throw new OfflineUnavailableError("OFFLINE_ANSWER_TYPE_UNKNOWN");
    if (!this.getSnapshot().online) throw new OfflineUnavailableError("OFFLINE_NETWORK_UNAVAILABLE");
    const { scope, stepId } = operation;
    const answer = operation.answer as StepAnswer;
    // Base fresca: la respuesta que hoy tiene Qualitzer para ese paso.
    await this.assignments(dailyRange(scope.startDate), scope.companyBranchId);
    await this.engine.discard(id);
    await this.answer(scope, stepId, answer);
  };
  async answer(scope: WorkScope, stepId: string, answer: StepAnswer): Promise<void> {
    const dependencyId = await this.dependency(scope);
    if (dependencyId) throw new OfflineUnavailableError("OFFLINE_LOCAL_CHECKLIST_NOT_AVAILABLE");
    const entry = await this.cacheEntry(`assignments:${scope.startDate}`);
    if (!entry) throw new OfflineUnavailableError("OFFLINE_ANSWER_BASE_MISSING");
    const assignments = cachedAssignmentsSchema.parse(JSON.parse(entry.json));
    if (assignments.technician.id !== this.session.user.workerId) throw new OfflineUnavailableError("OFFLINE_CACHE_IDENTITY_MISMATCH");
    const work = assignments.groups.find((group) => group.id === scope.groupId)?.works.find((item) => item.id === scope.workId);
    const step = work?.checklists.flatMap((checklist) => checklist.steps).find((item) => String(item.stepId) === stepId);
    if (!step) throw new OfflineUnavailableError("OFFLINE_ANSWER_BASE_MISSING");
    const state = await this.dependencies.store.read(this.dependencies.namespace);
    const queued = state.operations.filter((entry): entry is Extract<OfflineOperation, { kind: "answer" }> => entry.kind === "answer" && entry.stepId === stepId
      && sameResource(entry.scope, scope) && entry.scope.startDate === scope.startDate && ["pending", "syncing"].includes(entry.status) && entry.wire !== undefined).at(-1);
    const base = queued ? queued.answer : answerFromStep(step);
    const wire = { answer: toSyncAnswer(step.type, answer), base: queued?.wire ? queued.wire.answer : syncAnswerFromStep(step) };
    const operation: OfflineOperation = { ...this.base(), kind: "answer", scope, stepId, answer, base, wire };
    const registered = await this.engine.enqueue([operation]);
    await this.finish(registered);
  }
  private async documents(scope: OfflineScope, photos: LocalPhoto[], stepId?: string): Promise<void> {
    if (!photos.length) return;
    const dependencyId = await this.dependency(scope);
    if (dependencyId && stepId) throw new OfflineUnavailableError("OFFLINE_LOCAL_CHECKLIST_NOT_AVAILABLE");
    const owned: OfflineFile[] = [];
    const operations: OfflineOperation[] = [];
    let registered: OfflineOperation[] = [];
    let committed = false;
    try {
      for (const photo of photos) {
        if (!photo.id) throw new OfflineUnavailableError("OFFLINE_SOURCE_DRAFT_ID_REQUIRED");
        const state = await this.dependencies.store.read(this.dependencies.namespace);
        const previous = findDraftDocument([...state.operations, ...operations], this.dependencies.namespace, scope, photo.id, stepId);
        if (previous) {
          await this.verifyDraftPhoto(photo, previous.file);
          operations.push(previous);
          continue;
        }
        const file = await this.dependencies.fileStore.own(this.dependencies.namespace, photo);
        owned.push(file);
        operations.push({ ...this.base(), kind: "document", scope, stepId, file, dependencyId, sourceDraftId: photo.id });
      }
      registered = await this.engine.enqueue(operations);
      committed = true;
    } finally {
      if (!committed) for (const file of owned) await this.dependencies.fileStore.remove(file);
    }
    for (const file of owned) {
      if (!registered.some((op) => op.kind === "document" && op.file.id === file.id)) {
        try { await this.dependencies.fileStore.remove(file); } catch { /* A redundant copy must not invalidate durable ownership. */ }
      }
    }
    await this.finish([...new Map(registered.map((op) => [op.id, op])).values()]);
  }
  private async verifyDraftPhoto(photo: LocalPhoto, file: OfflineFile): Promise<void> {
    if (photo.name !== file.name || photo.mimeType !== file.mimeType || (photo.size !== undefined && photo.size !== file.size)) throw new OfflineUnavailableError("OFFLINE_SOURCE_DRAFT_COLLISION");
    const fileStore = this.dependencies.fileStore;
    if (!fileStore.fingerprint) throw new OfflineUnavailableError("OFFLINE_SOURCE_VERIFICATION_UNAVAILABLE");
    const fingerprint = await fileStore.fingerprint(photo);
    if (fingerprint && (fingerprint.size !== file.size || fingerprint.sha256 !== file.sha256)) throw new OfflineUnavailableError("OFFLINE_SOURCE_DRAFT_COLLISION");
    await fileStore.resolveURI(file);
  }
  upload = (scope: WorkScope, photos: LocalPhoto[], stepId?: string) => this.documents(scope, photos, stepId);
  uploadDocuments = (scope: WorkScope, photos: LocalPhoto[], stepId?: string) => this.documents(scope, photos, stepId);
  uploadGroupFiles = (scope: GroupScope, photos: LocalPhoto[]) => this.documents(scope, photos);

  private async fileList(scope: OfflineScope, stepId: string | undefined, load: () => Promise<Attachment[]>): Promise<Attachment[]> {
    this.branch(scope.companyBranchId);
    await this.assertReadable();
    const local = !!await this.dependency(scope);
    const key = resourceCacheKey("files", scope, stepId);
    const request = Symbol();
    let fileReadOperationIds: string[] = [];
    let files: Attachment[] = [];
    if (!local) {
      this.fileReads.set(key, request);
      try {
        files = await this.read(key, async () => {
          const before = await this.dependencies.store.read(this.dependencies.namespace);
          fileReadOperationIds = before.operations.filter(op => {
            if (op.kind !== "document" || op.status !== "applied" || op.receipt?.fileId === undefined || op.stepId !== stepId) return false;
            const resolved = resolveScope(op.scope, before.operations);
            return sameResource(op.scope, scope) || resolved !== null && sameResource(resolved, scope);
          }).map(op => op.id);
          return load();
        }, (json, entry) => {
          fileReadOperationIds = entry.fileReadOperationIds ?? [];
          return cachedAttachmentSchema.array().parse(JSON.parse(json));
        }, undefined, async incoming => {
          await this.assertReadable();
          let result = incoming;
          await updateState(this.dependencies.store, this.dependencies.namespace, state => {
            if (state.authBlocked) throw new OfflineUnavailableError("OFFLINE_AUTH_REQUIRED");
            const cached = state.cache.find(entry => entry.key === key);
            if (this.fileReads.get(key) !== request && cached) {
              result = cachedAttachmentSchema.array().parse(JSON.parse(cached.json));
              fileReadOperationIds = cached.fileReadOperationIds ?? [];
              return;
            }
            putCache(state, { key, json: JSON.stringify(incoming), fetchedAt: this.dependencies.now(), fileReadOperationIds });
            state.revokedResources = state.revokedResources.filter(entry => entry.key !== key);
          });
          await this.engine.refresh();
          return result;
        });
      }
      catch (error) {
        const state = await this.dependencies.store.read(this.dependencies.namespace);
        if (!(error instanceof OfflineUnavailableError) || error.code !== "OFFLINE_CACHE_MISS" || !state.operations.some((op) => op.kind === "document" && sameResource(op.scope, scope) && op.stepId === stepId)) throw error;
      } finally {
        if (this.fileReads.get(key) === request) this.fileReads.delete(key);
      }
    }
    const state = await this.dependencies.store.read(this.dependencies.namespace);
    for (const op of state.operations) {
      if (op.kind !== "document" || op.stepId !== stepId) continue;
      const resolved = resolveScope(op.scope, state.operations);
      const matches = sameResource(op.scope, scope) || (!!resolved && sameResource(resolved, scope));
      if (!matches) continue;
      const confirmed = op.status === "applied";
      const canonicalId = confirmed ? op.receipt?.fileId : undefined;
      const canonical = canonicalId === undefined ? undefined : files.find((file) => String(file.id) === String(canonicalId));
      if (canonical) {
        const index = files.indexOf(canonical);
        const bound: OfflineAttachment = { ...canonical, type: canonical.type ?? op.file.mimeType, size: canonical.size ?? op.file.size, offline: { operationId: op.id, status: op.status, downloaded: true, confirmed: true, localFileId: op.file.id } };
        files[index] = bound;
        continue;
      }
      if (confirmed && (canonicalId === undefined || fileReadOperationIds.includes(op.id))) continue;
      const localFile: OfflineAttachment = { id: canonicalId ?? `local-${op.file.id}`, name: op.file.name, type: op.file.mimeType, size: op.file.size, url: await this.dependencies.fileStore.resolveURI(op.file), createdAt: new Date(op.createdAt).toISOString(), offline: { operationId: op.id, status: op.status, downloaded: true, confirmed, localFileId: op.file.id } };
      files.push(localFile);
    }
    return Promise.all(files.map(async (file): Promise<Attachment> => {
      if ("offline" in file) return file;
      const cached = state.attachments.find((entry) => entry.attachmentId === String(file.id) && sameResource(entry.scope, scope) && entry.stepId === stepId);
      const attachment: OfflineAttachment = { ...file, offline: { downloaded: false, confirmed: true } };
      if (cached) {
        attachment.size = file.size ?? cached.file.size;
        attachment.type = file.type ?? cached.file.mimeType;
        attachment.offline = { downloaded: true, confirmed: true, localFileId: cached.file.id };
      }
      return attachment;
    }));
  }
  files = (scope: WorkScope) => this.fileList(scope, undefined, () => this.remote.files(scope));
  stepFiles = (scope: WorkScope, stepId: string) => this.fileList(scope, stepId, () => this.remote.stepFiles(scope, stepId));
  groupFiles = (scope: GroupScope) => this.fileList(scope, undefined, () => this.remote.groupFiles(scope));
  async comments(scope: WorkScope, page: number): Promise<CommentPage> {
    this.branch(scope.companyBranchId);
    await this.assertReadable();
    if (await this.dependency(scope)) return { data: [], totalRows: 0, totalPages: 0 };
    return this.read(resourceCacheKey("comments", scope, page), () => this.remote.comments(scope, page), (json) => cachedCommentsSchema.parse(JSON.parse(json)));
  }
  private async onlineOnly<T>(action: () => Promise<T>, scope?: OfflineScope): Promise<T> {
    await this.assertReadable();
    if (scope) { this.branch(scope.companyBranchId); if (await this.dependency(scope)) throw new OfflineUnavailableError("OFFLINE_ACTION_REQUIRES_SERVER_RESOURCE"); }
    const connected = await this.dependencies.connectivity.current();
    this.engine.noteNetworkState(connected);
    if (connected === false) throw new OfflineUnavailableError("OFFLINE_ACTION_REQUIRES_CONNECTION");
    const generation = this.engine.getConnectionGeneration();
    try {
      if (!this.getSnapshot().online) {
        await this.engine.revalidate();
        this.engine.noteConnectionSuccess(generation);
      }
      if (!this.getSnapshot().online || generation !== this.engine.getConnectionGeneration()) throw new OfflineUnavailableError("OFFLINE_ACTION_REQUIRES_CONNECTION");
      const result = await action();
      this.engine.noteConnectionSuccess(generation);
      return result;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) await this.engine.blockAuth();
      else if (error instanceof NetworkError || isServiceFailure(error)) this.engine.noteConnectionFailure(error, generation);
      throw error;
    }
  }
  private checklistScope(scope: WorkScope): void {
    this.branch(scope.companyBranchId);
    if (!/^[1-9]\d*$/.test(scope.workId) || !/^(?:external|maintenance|direct(?:-np)?)-[1-9]\d*$/.test(scope.groupId)) throw new OfflineUnavailableError("OFFLINE_ACTION_REQUIRES_SERVER_RESOURCE");
  }
  checklistOptions: ChecklistAssignmentPort["checklistOptions"] = async (scope, query) => {
    this.checklistScope(scope);
    const canonical = canonicalIntentionScopeSchema.parse(scope);
    const parsed = checklistCatalogQuerySchema.parse(query);
    return this.read(checklistCatalogCacheKey(canonical, parsed), async () => {
      if (!this.remote.checklistOptions) throw new ApiError(501, "CHECKLIST_ASSIGNMENT_CONTRACT_UNAVAILABLE", "El servidor no permite asociar checklists.");
      return checklistCatalogPageSchema.parse(await this.remote.checklistOptions(canonical, parsed));
    }, (json) => checklistCatalogPageSchema.parse(JSON.parse(json)));
  };
  attachChecklist: ChecklistAssignmentPort["attachChecklist"] = async (scope, checklistId) => {
    this.checklistScope(scope);
    const canonical = canonicalIntentionScopeSchema.parse(scope);
    const payload = checklistAssignmentInputSchema.parse({ checklistId });
    const registered = await this.engine.enqueue([{ ...this.base(), kind: "checklist", scope: canonical, payload }]);
    await this.finish(registered);
    return { checklistId, alreadyAssigned: true };
  };
  status: TechnicianRepository["status"] = async (scope, input) => {
    // Etapa 9 (revisión S26): una persona del cliente entrega con conexión, directo al servidor; su sincronización sin
    // conexión no admite «completar» y la operación quedaría atascada en la cola.
    if ((input.status === "completed" || input.status === "delivered") && isCustomerAccount(this.session.user)) {
      await this.onlineOnly(() => this.remote.status(scope, input), scope);
      return;
    }
    if (input.status === "completed" || input.status === "delivered") {
      this.branch(scope.companyBranchId);
      const canonical = canonicalIntentionScopeSchema.parse(scope);
      const operation: OfflineOperation = { ...this.base(), kind: "completion", scope: canonical,
        payload: { input: syncCompletionInputSchema.parse(input), recordedAt: new Date(this.dependencies.now()).toISOString(), observedAt: new Date(this.dependencies.now()).toISOString(), baseStatus: "pending" },
        prerequisiteIds: [], localClock: { elapsedSeconds: 0 } };
      await this.finish(await this.engine.enqueue([operation]));
      return;
    }
    if (input.status !== "in_progress" && input.status !== "paused") throw new OfflineUnavailableError("OFFLINE_TIMER_INVALID_TRANSITION");
    if (Object.keys(input).some((key) => key !== "status" && key !== "executionDates")
      || input.executionDates !== undefined && (input.executionDates.length !== 1 || input.executionDates[0] !== scope.startDate)) throw new OfflineUnavailableError("OFFLINE_TIMER_INVALID_INPUT");
    this.branch(scope.companyBranchId);
    const canonical = canonicalIntentionScopeSchema.parse(scope);
    const registered = await this.engine.enqueue([{ ...this.base(), kind: "timer", scope: canonical, payload: { status: input.status, baseStatus: "pending" } }]);
    await this.finish(registered);
  };
  report: TechnicianRepository["report"] = async (scope, note) => {
    this.branch(scope.companyBranchId);
    const canonical = canonicalIntentionScopeSchema.parse(scope);
    const text = note.trim();
    if (!text || text.length > 10000 || text.includes("\u0000")) throw new OfflineUnavailableError("OFFLINE_REPORT_INVALID");
    await this.assertReadable();
    if (!canonical.groupId.startsWith("maintenance-")) return this.addComment(canonical, text);
    const state = await this.dependencies.store.read(this.dependencies.namespace);
    const previous = state.operations.find(operation => operation.kind === "document" && sameResource(operation.scope, canonical)
      && operation.scope.startDate === canonical.startDate && operation.reportText === text);
    if (previous?.kind === "document") {
      await this.dependencies.fileStore.resolveURI(previous.file);
      await this.finish([previous]); return;
    }
    const files = this.dependencies.fileStore;
    if (!files.ownText) throw new OfflineUnavailableError("OFFLINE_REPORT_STORAGE_UNAVAILABLE");
    const file = await files.ownText(this.dependencies.namespace, text, `reporte-tecnico-${canonical.startDate}.txt`);
    let registered: OfflineOperation[] = [];
    let committed = false;
    try {
      registered = await this.engine.enqueue([{ ...this.base(), kind: "document", scope: canonical, file,
        sourceDraftId: `report-${file.sha256}`, reportText: text }]);
      committed = true;
    } finally {
      if (!committed) await files.remove(file);
    }
    if (!registered.some(operation => operation.kind === "document" && operation.file.id === file.id)) {
      try { await files.remove(file); } catch {}
    }
    await this.finish(registered);
  };
  deleteFile: TechnicianRepository["deleteFile"] = (scope, id, stepId) => this.onlineOnly(() => this.remote.deleteFile(scope, id, stepId), scope);
  deleteGroupFile: TechnicianRepository["deleteGroupFile"] = (scope, id) => this.onlineOnly(() => this.remote.deleteGroupFile(scope, id), scope);
  startOrder: TechnicianRepository["startOrder"] = (scope) => this.onlineOnly(() => this.remote.startOrder(scope), scope);
  downloadOrderPdf: NonNullable<TechnicianRepository["downloadOrderPdf"]> = (scope, name, action) => this.onlineOnly(async () => {
    if (!this.remote.downloadOrderPdf) throw new Error("Esta versión no permite descargar el PDF.");
    return this.remote.downloadOrderPdf(scope, name, action);
  }, scope);
  deliverOrder: TechnicianRepository["deliverOrder"] = (scope, input) => this.onlineOnly(() => this.remote.deliverOrder(scope, input), scope);
  orderDelivery: TechnicianRepository["orderDelivery"] = async (scope, requireFresh = false) => {
    this.branch(scope.companyBranchId);
    if (requireFresh) return this.onlineOnly(() => this.remote.orderDelivery(scope, true), scope);
    return this.read(`delivery:${JSON.stringify(scope)}`, () => this.remote.orderDelivery(scope), (json) => cachedDeliverySchema.parse(JSON.parse(json)));
  };
  health: TechnicianRepository["health"] = () => this.remote.health();
  userSignatures: UserSignaturesPort["userSignatures"] = (branchId) => {
    this.branch(branchId);
    return this.onlineOnly(() => userSignaturesPort(this.remote).userSignatures(branchId));
  };
  saveUserSignature: UserSignaturesPort["saveUserSignature"] = (branchId, input) => {
    this.branch(branchId);
    return this.onlineOnly(() => userSignaturesPort(this.remote).saveUserSignature(branchId, input));
  };
  deleteUserSignature: UserSignaturesPort["deleteUserSignature"] = (branchId, signatureId) => {
    this.branch(branchId);
    return this.onlineOnly(() => userSignaturesPort(this.remote).deleteUserSignature(branchId, signatureId));
  };
  ownProfile: OwnProfilePort["ownProfile"] = () => this.onlineOnly(() => ownProfilePort(this.remote).ownProfile());
  saveOwnProfile: OwnProfilePort["saveOwnProfile"] = (input) => this.onlineOnly(() => ownProfilePort(this.remote).saveOwnProfile(input));
  saveOwnAvatar: OwnProfilePort["saveOwnAvatar"] = (input) => this.onlineOnly(() => ownProfilePort(this.remote).saveOwnAvatar(input));
  removeOwnAvatar: OwnProfilePort["removeOwnAvatar"] = () => this.onlineOnly(() => ownProfilePort(this.remote).removeOwnAvatar());
  login: TechnicianRepository["login"] = (username, password) => this.remote.login(username, password);
  forcePassword: TechnicianRepository["forcePassword"] = (password, confirmation) => this.onlineOnly(() => this.remote.forcePassword(password, confirmation));
  async logout(): Promise<void> {
    if (await this.hasPendingChanges()) throw new OfflineUnavailableError("OFFLINE_LOGOUT_HAS_PENDING_CHANGES");
    this.stop();
    await this.disableProfile();
    await this.remote.logout();
  }
  notificationStatus: TechnicianRepository["notificationStatus"] = async (branch) => {
    this.branch(branch);
    return this.read("notification-status", () => this.remote.notificationStatus(branch), (json) => notificationStatusSchema.parse(JSON.parse(json)));
  };
  notificationInbox: TechnicianRepository["notificationInbox"] = async (branch, page, unreadOnly) => {
    this.branch(branch);
    return this.read(`notification-inbox:${page}${unreadOnly === true ? ":unread" : ""}`, () => this.remote.notificationInbox(branch, page, unreadOnly), (json) => notificationInboxSchema.parse(JSON.parse(json)));
  };
  registerNotificationDevice: TechnicianRepository["registerNotificationDevice"] = (input) => this.onlineOnly(() => this.remote.registerNotificationDevice(input));
  unregisterNotificationDevice: TechnicianRepository["unregisterNotificationDevice"] = (branch, installation) => { this.branch(branch); return this.onlineOnly(() => this.remote.unregisterNotificationDevice(branch, installation)); };
  readNotification: TechnicianRepository["readNotification"] = (branch, id) => { this.branch(branch); return this.onlineOnly(() => this.remote.readNotification(branch, id)); };
  readAllNotifications: TechnicianRepository["readAllNotifications"] = (branch) => {
    this.branch(branch);
    return this.onlineOnly(() => {
      if (!this.remote.readAllNotifications) throw new Error("MOBILE_PUSH_INBOX_UPDATE_REQUIRED");
      return this.remote.readAllNotifications(branch);
    });
  };
  deleteNotification: TechnicianRepository["deleteNotification"] = (branch, id) => { this.branch(branch); return this.onlineOnly(() => this.remote.deleteNotification(branch, id)); };
  testNotification: TechnicianRepository["testNotification"] = (branch) => { this.branch(branch); return this.onlineOnly(() => this.remote.testNotification(branch)); };
  async prepareWeek(range: DateRange, branchId: number, options?: OfflinePreparationOptions): Promise<void> {
    this.branch(branchId);
    if (assignmentDays(range).length > 7) throw new OfflineUnavailableError("OFFLINE_PREPARE_MAX_SEVEN_DAYS");
    if (options && (!Number.isSafeInteger(options.byteBudget) || options.byteBudget < 0 || options.byteBudget > OFFLINE_LIMITS.totalFileBytes)) throw new OfflineUnavailableError("OFFLINE_INVALID_DOWNLOAD_BUDGET");
    this.engine.setPreparing(true);
    try {
      const data = await this.assignments(range, branchId);
      // Opciones para crear: una cuenta de cliente no crea y el puente se las niega; eso no es un fallo de la semana.
      const skipForCustomer = (caught: unknown): undefined => {
        const code = (caught as { code?: unknown } | null)?.code;
        if (code === "CUSTOMER_ACCOUNT_FORBIDDEN" || (caught instanceof Error && caught.message.includes("CUSTOMER_ACCOUNT_FORBIDDEN"))) return undefined;
        throw caught;
      };
      const canCreate = await this.creationOptions({ companyBranchId: branchId }).then(() => true, (caught: unknown) => skipForCustomer(caught) ?? false);
      if (canCreate) {
        await this.creationOptions({ companyBranchId: branchId, kind: "equipment", page: 0 });
        await this.creationOptions({ companyBranchId: branchId, kind: "specialties", page: 0 });
        await this.creationOptions({ companyBranchId: branchId, kind: "systems", page: 0 }).catch(() => undefined);
      }
      const works = data.groups.flatMap((group) => group.works.map((work) => ({ group, work }))).slice(0, OFFLINE_LIMITS.prepareWorks);
      const downloads: Array<{ attachment: Attachment; scope: OfflineScope; stepId?: string }> = [];
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(2, works.length) }, async () => {
        while (cursor < works.length) {
          const { group, work } = works[cursor++];
          const scope: WorkScope = { ...dailyRange(work.schedules?.[0]?.date ?? work.scheduledDate), groupId: group.id, workId: work.id, companyBranchId: branchId };
          const files = await this.files(scope);
          downloads.push(...files.filter((file) => !String(file.id).startsWith("local-")).map((attachment) => ({ attachment, scope })));
          for (const step of work.checklists.flatMap((checklist) => checklist.steps)) {
            const stepId = String(step.stepId);
            const stepFiles = await this.stepFiles(scope, stepId);
            downloads.push(...stepFiles.filter((file) => !String(file.id).startsWith("local-")).map((attachment) => ({ attachment, scope, stepId })));
          }
          await this.comments(scope, 0);
        }
      }));
      for (const group of data.groups.slice(0, OFFLINE_LIMITS.prepareWorks)) {
        const scope: GroupScope = { ...dailyRange(group.works[0]?.schedules?.[0]?.date ?? group.works[0]?.scheduledDate ?? group.scheduledDate), groupId: group.id, companyBranchId: branchId };
        const files = await this.groupFiles(scope);
        downloads.push(...files.filter((file) => !String(file.id).startsWith("local-")).map((attachment) => ({ attachment, scope })));
      }
      if (options) {
        let remaining = options.byteBudget;
        for (const item of downloads) {
          if (remaining <= 0) break;
          const state = await this.dependencies.store.read(this.dependencies.namespace);
          if (state.attachments.some((entry) => entry.attachmentId === String(item.attachment.id) && sameResource(entry.scope, item.scope) && entry.stepId === item.stepId)) continue;
          if (item.attachment.size !== undefined && (item.attachment.size > remaining || item.attachment.size > OFFLINE_LIMITS.fileBytes)) continue;
          const photo = await options.downloadAttachment(item.attachment, item.scope, Math.min(remaining, OFFLINE_LIMITS.fileBytes));
          const file = await this.dependencies.fileStore.own(this.dependencies.namespace, photo);
          if (file.size > remaining) { await this.dependencies.fileStore.remove(file); throw new OfflineUnavailableError("OFFLINE_DOWNLOAD_BUDGET_EXCEEDED"); }
          try {
            await updateState(this.dependencies.store, this.dependencies.namespace, (draft) => { draft.attachments.push({ scope: item.scope, stepId: item.stepId, attachmentId: String(item.attachment.id), file }); });
          } catch (error) { await this.dependencies.fileStore.remove(file); throw error; }
          remaining -= file.size;
        }
      }
    } finally { this.engine.setPreparing(false); }
  }
}