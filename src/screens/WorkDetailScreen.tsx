import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BackHandler, Image, KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { localTimerElapsedSeconds } from "../offline/queueIntentions";
import { completionForWork, completionStatusLabel, locallySavedWork, pendingDocumentAttachment } from "./offline/offlineUi";
import type { OfflineOperation } from "../domain/offline";
import { assignmentCodes, maintenanceStartNotice } from "../domain/assignmentCodes";
import { answerFromStep, clock, duration, plainText, shortDate, STATUS_LABELS } from "../domain/format";
import type { AssignmentGroup, AssignmentWork, Attachment, ChecklistStep, CommentPage, DateRange, LocalPhoto, StatusInput, StepAnswer, Tenant, WorkDetailTab, WorkStatus } from "../domain/models";
import { Badge, BodyText, Button, Card, IconButton, SectionTitle, type BadgeTone, type IconName } from "../ui/components";
import { palette } from "../ui/theme";
import { SessionContextBar } from "../ui/SessionContextBar";
import { ChecklistTab } from "./workDetail/ChecklistTab";
import { CompletionDialog } from "./workDetail/CompletionDialog";
import { completionStartTime } from "./workDetail/completionTiming";
import { DeliverySuccess } from "./workDetail/DeliverySuccess";
import { Notice } from "./workDetail/DetailUi";
import { answerError, completionReasons, executionDate, manualCompletion, readOnlyWork, withinRange } from "./workDetail/detailRules";
import { styles } from "./workDetail/detailStyles";
import { EvidenceTab } from "./workDetail/EvidenceTab";
import { deleteLocalPhoto, MAX_PHOTOS, openLocalPhotoScope, pickPhotos, preparePhotos, validateLocalPhotos } from "./workDetail/localPhotos";
import { useAttachmentFiles } from "./workDetail/useAttachmentFiles";
import { useWorkDraft, workDetailDraftKey } from "./workDetail/useWorkDraft";
import { EquipmentTab, WorkDescription, WorkTab } from "./workDetail/WorkInformation";
import { FileWorkspace } from "./workDetail/FileWorkspace";
import { FileDrive } from "../files/FileDrive";
import { driveApi, type FileDrivePort } from "../domain/fileDrive";
import { ChatThread } from "../chat/ChatThread";
import { threadApi, type ThreadPort } from "../domain/threads";
import { CommentsTab } from "./workDetail/CommentsTab";
import { automaticExecutionTiming, canTransitionExecution, executionElapsedSeconds, isExecutionFinalization, executionDateAllowed, executionDatesAllowed } from "../domain/workExecution";
import { isOfflineQueuedError, type OfflineController, type OfflineSnapshot } from "../domain/offline";
import { answerKey, confirmedEvidenceWork, isConfirmedAttachment, offlineAttachment, operationsForWork, pendingTimerForWork, timerPendingLabel, queueOwnsDocument, registeredAnswerKey, type PendingAnswer, type PendingChecklist, type PendingComment, type PendingDocument, type QueuedTimerMarker } from "./offline/offlineUi";
import { operationNeedsAttention, syncUserError, userActionError as errorMessage, userErrorText, workActionError } from "./offline/syncUserPresentation";
import { QueuedNotice } from "./offline/QueuedNotice";
import { ChecklistAssociationPanel } from "./workDetail/checklist/ChecklistAssociationPanel";
import { isPreventiveMaintenance, MaintenancePautaPanel, type MaintenancePautaActions } from "./workDetail/MaintenancePautaPanel";
import type { ChecklistAssignmentResult, ChecklistCatalogPage, ChecklistCatalogQuery } from "../domain/checklistAssignment";
import { useTrustedNativePicker } from "../security/useTrustedNativePicker";
import { DeviceSecurityContext } from "../security/DeviceSecurityContext";
import { CameraPermissionError } from "../domain/cameraErrors";
import { CameraPermissionGuide } from "./workDetail/files/CameraPermissionGuide";
import { useCameraPermissionGuide } from "./workDetail/files/useCameraPermissionGuide";
import { WorkActivities, type WorkActivityActions } from "./workDetail/WorkActivities";
import { PrivateModal } from "../security/DeviceSecurityContext";
import { CreationScreen } from "./creation/CreationScreen";
import { workEditDocumentSchema, type WorkEditDocument, type WorkEditInput, type CreationOptionsQuery, type CreationOptions } from "../domain/creation";
import { FadeIn } from "../ui/motion";
import { useHeroCollapsed } from "../ui/heroPreference";
import { useWorkTeamSheet } from "./workTeam/WorkTeamSheet";
import { DeleteRecordDialog } from "../deletion/DeleteRecordDialog";
import { DISCARDABLE_STATUSES } from "../offline/discard";
import { pendingRecordChanges, type DeletionPort } from "../domain/deletion";
import { useAppPermission } from "../application/appPermissions";

export { clearWorkDetailDrafts, workDetailDraftKey } from "./workDetail/useWorkDraft";

export interface WorkDetailScreenProps {
  /** Eliminar el trabajo si lo creó el técnico y sigue pendiente (con conexión). */
  deletionPort?: DeletionPort | null;
  /** Se eliminó el trabajo: volver y actualizar la jornada. */
  onDeleted?: () => void;
  /** Descarta una operación de la cola que Qualitzer no aceptó (por ejemplo, una entrega), para corregirla y repetirla. */
  onDiscardOperation?: (operationId: string) => Promise<unknown>;
  /** Gestor de archivos con carpetas (como la web) para los archivos generales del trabajo, con conexión. */
  drivePort?: FileDrivePort | null;
  /** Comentarios como chat (como la web), con conexión. */
  threadPort?: ThreadPort | null;
  workEditor?: {
    user: import("../domain/models").User;
    load(): Promise<WorkEditDocument>;
    options(query: CreationOptionsQuery): Promise<CreationOptions>;
    save(input: WorkEditInput): Promise<WorkEditDocument>;
    saved(document: WorkEditDocument): Promise<void>;
  };
  activityActions?: WorkActivityActions;
  onReopen?: () => Promise<void>;
  tenant: Tenant;
  branchName: string;
  connectionStatus?: ReactNode;
  group: AssignmentGroup;
  work: AssignmentWork;
  generatedAt: string;
  mode: "live" | "demo";
  range: DateRange;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onHome?: () => void;
  onLocationHistory?: () => void;
  onRefresh: () => Promise<void>;
  onStatus: (input: StatusInput) => Promise<void>;
  onSaveStep: (stepId: string, answer: StepAnswer) => Promise<void>;
  /** Sin estas acciones (persona de un cliente) no se muestra «Asociar checklist». */
  onLoadChecklistOptions?: (query: ChecklistCatalogQuery) => Promise<ChecklistCatalogPage>;
  onAttachChecklist?: (checklistId: number) => Promise<ChecklistAssignmentResult>;
  /** Pauta del equipo (solo preventivos, con conexión). */
  maintenancePauta?: MaintenancePautaActions;
  onLoadFiles: () => Promise<Attachment[]>;
  onLoadStepFiles: (stepId: string) => Promise<Attachment[]>;
  onUpload: (photos: LocalPhoto[], stepId?: string) => Promise<void>;
  onReport: (note: string) => Promise<void>;
  initialTab?: WorkDetailTab;
  /** «deliver»: abre la entrega; «start»: inicia el trabajo apenas carga (crear e iniciar). */
  initialAction?: "deliver" | "start";
  allowEditExecutionTime: boolean;
  /** En false la sucursal trabaja con horas manuales: no se ofrece iniciar el cronómetro. */
  showWorkTimer?: boolean;
  /** Solo muestra la ventana de entrega sobre la pantalla actual (entrega desde la tarjeta). */
  deliveryOnly?: boolean;
  onUploadDocuments: (files: LocalPhoto[], stepId?: string) => Promise<void>;
  onDeleteFile: (fileId: string, stepId?: string) => Promise<void>;
  onLoadComments: (page: number) => Promise<CommentPage>;
  onAddComment: (text: string) => Promise<void>;
  storageKey: string;
  draftIdentity?: { groupId: string; workId: string };
  staleReadOnly?: boolean;
  offline?: OfflineSnapshot | null;
  companyBranchId?: number;
  timezone?: string;
  equipmentLocation?: import("../domain/equipmentLocation").EquipmentLocationPort;
  readLocalFile?: OfflineController["readLocalFile"];
}

type Tab = WorkDetailTab;
const tabs: { id: Tab; label: string; icon: IconName }[] = [
  { id: "work", label: "Trabajo", icon: "construct-outline" },
  { id: "checklist", label: "Checklist", icon: "checkbox-outline" },
  { id: "evidence", label: "Archivos", icon: "folder-open-outline" },
  { id: "comments", label: "Comentarios", icon: "chatbubbles-outline" },
  { id: "equipment", label: "Equipo", icon: "hardware-chip-outline" },
];
const statusTones: { [key in WorkStatus]: BadgeTone } = { pending: "warning", in_progress: "teal", paused: "warning", completed: "success", delivered: "info" };
const statusColors: { [key in WorkStatus]: { soft: string; text: string } } = {
  pending: { soft: palette.amberSoft, text: palette.amber }, in_progress: { soft: palette.primarySoft, text: palette.primary }, paused: { soft: palette.amberSoft, text: palette.amber },
  completed: { soft: palette.successSoft, text: palette.success }, delivered: { soft: palette.infoSoft, text: palette.info },
};
const priorityLabels: { [key in AssignmentWork["priority"]]: string } = { high: "Alta", medium: "Media", low: "Baja" };
// Semáforo de prioridad: rojo alta, amarillo media, verde baja.
const priorityColors: { [key in AssignmentWork["priority"]]: string } = { high: palette.danger, medium: palette.amber, low: palette.success };
function initialsOf(name: string): string {
  return plainText(name).split(/\s+/).filter(Boolean).slice(0, 2).map(part => part.charAt(0).toUpperCase()).join("") || "?";
}

function ElapsedTimer({ work, generatedAt, online = true, pending = false, localTimer, completion }: Pick<WorkDetailScreenProps, "work" | "generatedAt"> & { online?: boolean; pending?: boolean; localTimer?: Extract<OfflineOperation, { kind: "timer" }> | null; completion?: Extract<OfflineOperation, { kind: "completion" }> }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    setNow(Date.now());
    if (completion || (localTimer ? localTimer.payload.status !== "in_progress" : work.status !== "in_progress")) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [work.status, generatedAt, online, pending, localTimer, completion]);
  const snapshotTime = Date.parse(generatedAt);
  const baseline = Number.isFinite(work.elapsedSeconds) ? Math.max(0, work.elapsedSeconds) : 0;
  const extra = !pending && work.status === "in_progress" && Number.isFinite(snapshotTime) ? Math.max(0, Math.floor((now - snapshotTime) / 1000)) : 0;
  const localElapsed = localTimer ? localTimerElapsedSeconds(localTimer, now) : null;
  const elapsed = completion?.localClock.elapsedSeconds ?? localElapsed ?? baseline + extra;
  return <View style={styles.timerBox}>
    <Text style={styles.heroFactLabel}>Tiempo de ejecución</Text>
    <Text style={styles.timer} accessibilityLabel={`Tiempo de ejecución: ${clock(elapsed)}`}>{clock(elapsed)}</Text>
    {pending || !online ? <Text style={styles.heroText}>{localElapsed !== null || !pending ? "Tiempo local · pendiente de confirmar" : "Último tiempo recibido"}</Text> : null}
  </View>;
}

export function WorkDetailScreen(props: WorkDetailScreenProps) {
  const identity = workDetailDraftKey(props.storageKey, props.mode, { type: props.group.type, id: props.draftIdentity?.groupId ?? props.group.id }, props.draftIdentity?.workId ?? props.work.id);
  return <WorkDetailContent key={identity} {...props} />;
}

function WorkDetailContent(props: WorkDetailScreenProps) {
  const { group, work, generatedAt, mode, range, busy, onBack, onRefresh, onStatus, onSaveStep, onUpload, onReport, storageKey } = props;
  const [deliverySucceeded, setDeliverySucceeded] = useState(false);
  const [editing, setEditing] = useState<WorkEditDocument | null>(null);
  const editorBack = useRef<(() => void) | null>(null);
  const [reopening, setReopening] = useState(false);
  const [reopened, setReopened] = useState(false);
  useEffect(() => { if (work.status !== "delivered") setReopened(false); }, [work.status]);
  const [initialChecklistId, setInitialChecklistId] = useState<number>();
  const runNativePicker = useTrustedNativePicker();
  const security = useContext(DeviceSecurityContext);
  const securityRef = useRef(security);
  securityRef.current = security;
  const insets = useSafeAreaInsets();
  const codes = assignmentCodes(group, work);
  const draftGroupId = props.draftIdentity?.groupId ?? group.id;
  const draftWorkId = props.draftIdentity?.workId ?? work.id;
  const identity = workDetailDraftKey(storageKey, mode, { type: group.type, id: draftGroupId }, draftWorkId);
  const resourceKey = JSON.stringify([group.type, group.id, work.id, range.startDate, range.endDate, props.companyBranchId]);
  const activityDraftKey = JSON.stringify([group.type, draftGroupId, draftWorkId, range.startDate, range.endDate, props.companyBranchId]);
  const callbacks = useRef(props);
  callbacks.current = props;
  const draft = useWorkDraft(identity);
  const files = useAttachmentFiles(identity, async () => {
    const current = callbacks.current;
    const attachments = await current.onLoadFiles();
    const operations = operationsForWork(current.offline, { groupId: current.group.id, workId: current.work.id, ...current.range, companyBranchId: current.companyBranchId });
    return attachments.filter((file) => {
      const operationId = offlineAttachment(file)?.offline.operationId;
      return !operationId || operations.some((operation) => operation.id === operationId && operation.kind === "document" && operation.stepId === undefined);
    });
  });
  const online = props.offline === undefined || (props.offline !== null && props.offline.online && !props.offline.authBlocked);
  const offlineReady = props.offline !== null && !props.offline?.authBlocked;
  const localWork = work.id.startsWith("local-") || group.id.startsWith("local-");
  const staleReadOnly = props.staleReadOnly === true || work.missingRequiredInfo.includes("OFFLINE_AWAITING_SERVER_SNAPSHOT");
  const scopedOperations = operationsForWork(props.offline, { groupId: group.id, workId: work.id, ...range, companyBranchId: props.companyBranchId });
  const reportOperation = scopedOperations.filter(operation => operation.kind === "document" ? operation.reportText === draft.data.report.trim()
    : operation.kind === "comment" && operation.text === draft.data.report.trim()).at(-1);
  const queuedCompletion = completionForWork(scopedOperations, work);
  // Entrega guardada que Qualitzer no aceptó: no congela el trabajo, se explica y se puede corregir y volver a entregar.
  const rejectedCompletion = queuedCompletion && DISCARDABLE_STATUSES.includes(queuedCompletion.status) ? queuedCompletion : null;
  const statusLabel = queuedCompletion ? completionStatusLabel(queuedCompletion) : STATUS_LABELS[work.status];
  const durableDelivery = props.offline != null && offlineReady;
  const evidenceWork = durableDelivery ? locallySavedWork(work, scopedOperations) : confirmedEvidenceWork(work);
  const answerOperations = scopedOperations.filter((operation): operation is PendingAnswer => operation.kind === "answer");
  const pendingAnswers = answerOperations.filter((operation) => operation.status !== "applied");
  const pendingComments = scopedOperations.filter((operation): operation is PendingComment => operation.kind === "comment");
  const checklistOperations = scopedOperations.filter((operation): operation is PendingChecklist => operation.kind === "checklist");
  const pendingTimer = pendingTimerForWork(props.offline, { groupId: group.id, workId: work.id, ...range, companyBranchId: props.companyBranchId }, work);
  const [queuedTimer, setQueuedTimer] = useState<QueuedTimerMarker | null>(null);
  const queuedTimerRef = useRef(queuedTimer);
  const unobservedTimer = queuedTimer && !scopedOperations.some((operation) => operation.id === queuedTimer.operationId) ? queuedTimer : null;
  const desiredStatus = unobservedTimer?.status ?? pendingTimer?.payload.status ?? work.status;
  const timerPending = Boolean(pendingTimer || unobservedTimer);
  const timerNeedsAttention = props.offline?.connection?.foreground === false || pendingTimer !== null && !["pending", "syncing", "applied"].includes(pendingTimer.status);
  const pendingDeliveryOperations = [...scopedOperations, ...operationsForWork(props.offline, { groupId: group.id, ...range, companyBranchId: props.companyBranchId })]
    .filter((operation) => operation.status !== "applied");
  const pendingDeliveryCount = new Set(pendingDeliveryOperations.map((operation) => operation.id)).size;
  const hasPendingOperations = timerPending || pendingDeliveryCount > 0;
  const [tab, setTab] = useState<Tab>(props.initialTab ?? "work");
  const [sectionsOpen, setSectionsOpen] = useState(false);
  // El técnico decide si minimiza la tarjeta; la decisión se conserva al salir y volver a entrar.
  const [heroCollapsed, toggleHero] = useHeroCollapsed("work");
  const [activityPanelOpen, setActivityPanelOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const canDeleteOwn = useAppPermission("deleteOwn");
  const [target, setTarget] = useState<string | undefined>();
  const viewHistory = useRef<Array<{ tab: Tab; target?: string; checklistId?: number }>>([]);
  const childBack = useRef<((home?: boolean) => boolean) | null>(null);
  const stepFilesBack = useRef<((home?: boolean) => boolean) | null>(null);
  const checklistVisited = useRef(tab === "checklist");
  if (tab === "checklist") checklistVisited.current = true;
  const detailScroll = useRef<ScrollView>(null);
  const workTabOffset = useRef(0);
  const scrollPositions = useRef<Partial<Record<Tab, number>>>({});
  function navigateTab(next: Tab, nextTarget?: string, checklistId?: number): void {
    if (running.current || parentBusy.current || childBack.current?.(true) || (tab === next && target === nextTarget && initialChecklistId === checklistId)) return;
    viewHistory.current.push({ tab, target, checklistId: initialChecklistId });
    setTarget(nextTarget); setInitialChecklistId(checklistId); setTab(next);
  }
  function workHome(): void {
    if (running.current || parentBusy.current || childBack.current?.(true)) return;
    viewHistory.current = [];
    setTarget(undefined); setInitialChecklistId(undefined); setTab("work");
    scrollPositions.current.work = 0;
    detailScroll.current?.scrollTo({ y: 0, animated: false });
  }
  function leaveDetails(): void {
    if (running.current || parentBusy.current || childBack.current?.(true)) return;
    void runAction("back", async () => {
      try { await draft.store.flush(); }
      catch (error) { if (mounted.current) setExitWarning(true); throw error; }
      if (mounted.current) (callbacks.current.onHome ?? onBack)();
    });
  }
  const allPendingDocuments = scopedOperations.filter((operation): operation is PendingDocument => operation.kind === "document" && operation.status !== "applied");
  const pendingDocuments = allPendingDocuments.filter((operation) => operation.stepId === target);
  const [queuedAnswers, setQueuedAnswers] = useState<{ [stepId: string]: { signature: string; operationId: string } }>({});
  const queuedAnswersRef = useRef(queuedAnswers);
  const [action, setAction] = useState<string | null>(null);
  /** Paso que se está guardando (solo para mostrar "Guardando…"; no bloquea la pantalla). */
  const [savingStep, setSavingStep] = useState<string | null>(null);
  const stepSaves = useRef<Promise<void>>(Promise.resolve());
  const [operationError, setOperationError] = useState<string | null>(workActionError(props.error));
  const [message, setMessage] = useState<string | null>(null);
  const [exitWarning, setExitWarning] = useState(false);
  const [completing, setCompleting] = useState(props.initialAction === "deliver");
  const [awaitingStatus, setAwaitingStatus] = useState<WorkStatus | null>(null);
  // Entrega abierta desde la tarjeta: al cerrar la ventana se vuelve a la lista sin pasar por el detalle.
  useEffect(() => {
    if (props.deliveryOnly && !completing && !deliverySucceeded) onBack();
  }, [props.deliveryOnly, completing, deliverySucceeded]);
  const mounted = useRef(true);
  const running = useRef(false);
  const operationEpoch = useRef(0);
  const pickerEpoch = useRef(0);
  const parentBusy = useRef(busy);
  parentBusy.current = busy;
  const maintenance = group.type === "internal_maintenance";
  const readOnly = readOnlyWork(group, work) || localWork || staleReadOnly || Boolean(queuedCompletion);
  async function openEditor(): Promise<void> {
    await runAction("edit", async () => {
      const current = callbacks.current;
      if (!current.workEditor || readOnly || !online || hasPendingOperations || !(securityRef.current?.isUnlocked() ?? true)) return;
      await draft.store.flush();
      const result = workEditDocumentSchema.parse(await current.workEditor.load());
      if (mounted.current && callbacks.current.work.id === current.work.id && callbacks.current.group.id === current.group.id && (securityRef.current?.isUnlocked() ?? true)) setEditing(result);
    });
  }
  const awaitingConfirmation = awaitingStatus !== null && awaitingStatus !== work.status;
  const locked = busy || action !== null;
  const disabled = locked || !draft.hydrated || !offlineReady || awaitingConfirmation;
  // Equipo del trabajo: solo con conexión y sin cambios locales pendientes de este trabajo.
  const team = useWorkTeamSheet(group, work, locked || !online || localWork || staleReadOnly);
  const executionGates = useRef({ readOnly, disabled, online, hasPendingOperations, desiredStatus, timerNeedsAttention });
  executionGates.current = { readOnly, disabled, online, hasPendingOperations, desiredStatus, timerNeedsAttention };
  const selectedDate = executionDate(work, range);
  const savedFiles = durableDelivery ? [...(files.files ?? []), ...allPendingDocuments.filter(item => item.stepId === undefined).map(pendingDocumentAttachment)] : files.files?.filter(isConfirmedAttachment) ?? null;
  const reasons = completionReasons(group, evidenceWork, savedFiles, durableDelivery && savedFiles?.length ? null : files.error,
    durableDelivery && !online && files.files === null);
  if (!durableDelivery && pendingDeliveryCount > 0) reasons.unshift(`Envía ${pendingDeliveryCount === 1 ? "el cambio pendiente" : `los ${pendingDeliveryCount} cambios pendientes`} de este trabajo y sus archivos compartidos.`);
  if (pendingDeliveryOperations.some(operationNeedsAttention)) reasons.push("Revisa los cambios que requieren atención en el centro de sincronización.");
  if (!durableDelivery && timerPending && pendingDeliveryCount === 0) reasons.push("Actualiza la ficha para confirmar el último cambio del cronómetro.");
  if (!online && !durableDelivery) reasons.push("Conéctate a Qualitzer para confirmar la entrega.");
  if (queuedCompletion) reasons.push("La entrega ya está guardada. Espera su confirmación o revisa la sincronización.");
  if (localWork) reasons.push("Sincroniza la creación de este trabajo para poder entregarlo.");
  if (staleReadOnly) reasons.push("Actualiza la ficha para verificar los datos y permisos del trabajo.");
  if (work.missingRequiredInfo.length > 0 && !staleReadOnly) reasons.push("Completa la información requerida del trabajo y actualiza la ficha.");
  if (work.checklists.some((checklist) => checklist.required === undefined)) reasons.push("Actualiza el checklist para verificar sus requisitos de entrega.");
  if (evidenceWork.checklists.some((checklist) => checklist.required === true && checklist.steps.some((step) => answerError(step, answerFromStep(step)) !== null))) reasons.push("Completa y guarda respuestas válidas y sus evidencias en el checklist obligatorio.");
  const currentStepIds = new Set(work.checklists.flatMap((checklist) => checklist.steps.map((step) => String(step.stepId))));
  const photoScope = JSON.stringify([identity, resourceKey, target]);
  const photoContext = useRef({ key: photoScope, identity: Symbol() });
  if (photoContext.current.key !== photoScope) photoContext.current = { key: photoScope, identity: Symbol() };
  const photoIdentity = photoContext.current.identity;
  const photoGates = useRef(false);
  photoGates.current = !readOnly && draft.hydrated && !awaitingConfirmation && (target === undefined || currentStepIds.has(target));
  // Una respuesta que quedó en la cola y luego el servidor aplicó seguía marcada como "borrador" para siempre (y
  // bloqueaba la entrega). Se marca guardada cuando el servidor ya tiene esa misma respuesta o aplicó exactamente ese envío.
  const draftAnswers = draft.data.answers;
  useEffect(() => {
    if (!draft.hydrated) return;
    for (const checklist of work.checklists) for (const step of checklist.steps) {
      const entry = draftAnswers[String(step.stepId)];
      if (!entry || entry.saved) continue;
      const key = answerKey(step, entry.answer);
      const applied = answerOperations.filter((operation) => operation.stepId === String(step.stepId))
        .reduce<PendingAnswer | undefined>((latest, operation) => !latest || operation.createdAt >= latest.createdAt ? operation : latest, undefined);
      const serverHasIt = key === answerKey(step, answerFromStep(step));
      const appliedSame = applied?.status === "applied" && registeredAnswerKey([applied], step) === key;
      if (serverHasIt || appliedSame) draft.store.confirmAnswer(step, entry.answer);
    }
  }, [draft.hydrated, draftAnswers, work.checklists, answerOperations, draft.store]);
  const photoCallbacks = useRef(choosePhotos);
  photoCallbacks.current = choosePhotos;
  const cameraGuide = useCameraPermissionGuide(photoScope, () => mounted.current && photoGates.current && !callbacks.current.busy && callbacks.current.offline !== null && !callbacks.current.offline?.authBlocked && callbacks.current.offline?.connection?.foreground !== false);
  if (draft.data.report.trim() && draft.data.report.trim() !== draft.data.savedReport && !reportOperation) reasons.push("Guarda el reporte pendiente o vacía el texto antes de cerrar.");
  if (work.checklists.some((checklist) => checklist.steps.some((step) => {
    const answer = draft.data.answers[String(step.stepId)];
    return answer && !answer.saved && answerKey(step, answer.answer) !== answerKey(step, answerFromStep(step))
      && registeredAnswerKey(answerOperations, step, queuedAnswersRef.current[String(step.stepId)]) !== answerKey(step, answer.answer);
  }))) reasons.push("Guarda o descarta las respuestas que aún están en borrador antes de cerrar.");
  if (draft.data.photos.some((item) => !item.uploaded)) reasons.push("Sube o quita las fotos pendientes antes de cerrar el trabajo.");
  const canReviewDelivery = !disabled && props.offline?.connection?.foreground !== false;
  const canSubmitDelivery = !readOnly && (durableDelivery || online && !hasPendingOperations) && work.canExecute === true && reasons.length === 0;
  const deliveryGates = useRef({ canReviewDelivery, canSubmitDelivery });
  deliveryGates.current = { canReviewDelivery, canSubmitDelivery };

  useEffect(() => {
    mounted.current = true;
    openLocalPhotoScope(storageKey);
    return () => { mounted.current = false; };
  }, [storageKey]);
  useEffect(() => { const error = workActionError(props.error); if (error) setOperationError(error); }, [props.error]);
  useEffect(() => { if (awaitingStatus === work.status) setAwaitingStatus(null); }, [awaitingStatus, work.status]);
  useEffect(() => {
    if (!queuedTimerRef.current || !scopedOperations.some((operation) => operation.id === queuedTimerRef.current?.operationId)) return;
    queuedTimerRef.current = null;
    setQueuedTimer(null);
  }, [props.offline?.operations, queuedTimer?.operationId]);
  const previousResource = useRef(resourceKey);
  useEffect(() => {
    if (previousResource.current === resourceKey) return;
    previousResource.current = resourceKey;
    void files.load();
  }, [resourceKey, files.load]);
  // Solo fotos y documentos confirmados cambian la lista de archivos; una respuesta no obliga a recargarla.
  const appliedRevision = scopedOperations.filter((operation) => operation.status === "applied" && operation.kind === "document").map((operation) => operation.id).join("|");
  const previousAppliedRevision = useRef(appliedRevision);
  useEffect(() => {
    if (previousAppliedRevision.current === appliedRevision) return;
    previousAppliedRevision.current = appliedRevision;
    void files.load();
  }, [appliedRevision, files.load]);

  async function runAction(name: string, operation: () => Promise<void>): Promise<void> {
    if (!mounted.current || running.current || parentBusy.current) return;
    running.current = true;
    const epoch = ++operationEpoch.current;
    if (mounted.current) setAction(name);
    try { await operation(); }
    catch (error) { if (mounted.current && epoch === operationEpoch.current) setOperationError(errorMessage(error)); }
    finally {
      if (epoch === operationEpoch.current) {
        running.current = false;
        if (mounted.current) setAction(null);
      }
    }
  }

  async function refreshAfterSave(): Promise<void> {
    if (!mounted.current) return;
    try { await onRefresh(); }
    catch (error) { if (mounted.current) setOperationError(`El envío fue confirmado, pero no se pudo actualizar la ficha. No repitas el envío; actualiza la información: ${errorMessage(error)}`); }
  }

  function goBack(): void {
    if (running.current || parentBusy.current || childBack.current?.()) return;
    void runAction("back", async () => {
      try { await draft.store.flush(); }
      catch (error) { if (mounted.current) setExitWarning(true); throw error; }
      if (!mounted.current) return;
      const previous = viewHistory.current.pop();
      if (previous) { setTab(previous.tab); setTarget(previous.target); setInitialChecklistId(previous.checklistId); return; }
      if (tab !== "work") { setTab("work"); setTarget(undefined); setInitialChecklistId(undefined); return; }
      onBack();
    });
  }
  const back = useRef(goBack);
  back.current = goBack;

  useEffect(() => {
    if (Platform.OS !== "android") return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { back.current(); return true; });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (Platform.OS !== "web") return;
    const warnBeforeExit = (event: BeforeUnloadEvent): void => {
      const snapshot = draft.store.getSnapshot();
      if (running.current || parentBusy.current || snapshot.saving || snapshot.error || snapshot.data.photos.some((photo) => !photo.uploaded)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    globalThis.addEventListener("beforeunload", warnBeforeExit);
    return () => globalThis.removeEventListener("beforeunload", warnBeforeExit);
  }, [draft.store]);

  function refresh(): void {
    void runAction("refresh", async () => {
      await onRefresh();
      if (mounted.current) await files.load();
    });
  }

  function openDeliveryReview(): void {
    if (!mounted.current || running.current || parentBusy.current || !deliveryGates.current.canReviewDelivery) return;
    setCompleting(true);
  }

  function refreshDeliveryReview(): void {
    if (!mounted.current || running.current || parentBusy.current || !deliveryGates.current.canReviewDelivery) return;
    refresh();
  }

  function deliveryInputAllowed(input: StatusInput): boolean {
    const current = callbacks.current;
    if (!deliveryGates.current.canSubmitDelivery || current.busy || current.offline?.connection?.foreground === false || queuedTimerRef.current) return false;
    if (!canTransitionExecution(current.work, input.status) || !input.executionDates || !executionDatesAllowed(current.work, current.range, input.executionDates, current.group.type === "internal_maintenance")) return false;
    if (input.isManual) return current.allowEditExecutionTime && manualCompletion(input.executionDates, input.executionStartTime ?? "", input.executionEndTime ?? "", input.endDateOffset ?? 0, current.range, input.status === "completed" ? "completed" : "delivered", current.work).input !== null;
    if (current.group.type === "internal_maintenance") return true;
    if (durableDelivery && pendingTimer?.localClock) return Math.round((localTimerElapsedSeconds(pendingTimer, Date.now()) ?? 0) / 60) > 0;
    const date = [...input.executionDates].sort()[0];
    const snapshot = current.work.schedules?.find((entry) => date !== undefined && entry.queryDates.includes(date));
    const anchor = date === current.range.startDate ? current.work : snapshot?.work;
    if (durableDelivery && anchor) return Math.round(executionElapsedSeconds(anchor, date === current.range.startDate ? current.generatedAt : snapshot?.generatedAt, Date.now()) / 60) > 0;
    return anchor === undefined || (automaticExecutionTiming(anchor, executionElapsedSeconds(anchor, date === current.range.startDate ? current.generatedAt : snapshot?.generatedAt, Date.now()))?.minutes ?? 0) > 0;
  }

  function updateStatus(input: StatusInput): void {
    const finalizing = isExecutionFinalization(input.status);
    const gates = executionGates.current;
    if (!mounted.current || gates.readOnly || gates.disabled || callbacks.current.offline?.authBlocked || callbacks.current.offline === null || (!gates.online && props.offline === undefined)) return;
    if (finalizing && !deliveryInputAllowed(input)) return;
    if (!finalizing && (gates.timerNeedsAttention || queuedTimerRef.current?.status === input.status || gates.desiredStatus === input.status)) return;
    void runAction("status", async () => {
      if (input.status === "in_progress" && !work.canExecute) throw new Error("Qualitzer no habilita la ejecución de este trabajo.");
      if (isExecutionFinalization(input.status) && reasons.length > 0) throw new Error(reasons.join("\n"));
      if (input.executionDates?.some((date) => !executionDateAllowed(work, range, date))) throw new Error("La fecha de ejecución no está dentro del período o planificación permitidos.");
      await draft.store.flush();
      if (!mounted.current || callbacks.current.offline === null || callbacks.current.offline?.authBlocked || callbacks.current.staleReadOnly || readOnlyWork(callbacks.current.group, callbacks.current.work)) return;
      if (!finalizing && executionGates.current.timerNeedsAttention) return;
      if (finalizing && !deliveryInputAllowed(input)) return;
      const startNotice = maintenanceStartNotice(callbacks.current.group, input.status);
      try { await onStatus(input); }
      catch (error) {
        if (finalizing && isOfflineQueuedError(error) && error.kind === "completion") {
          if (mounted.current) { setCompleting(false); setOperationError(null); setMessage("Entrega guardada en este dispositivo. Se confirmará al sincronizar."); }
          return;
        }
        if (!finalizing && isOfflineQueuedError(error) && error.kind === "timer" && (input.status === "in_progress" || input.status === "paused")) {
          queuedTimerRef.current = { operationId: error.operationId, status: input.status };
          if (mounted.current) { setQueuedTimer(queuedTimerRef.current); setOperationError(null); setCompleting(false); }
          return;
        }
        throw error;
      }
      if (mounted.current) {
        setAwaitingStatus(input.status);
        setCompleting(false);
        if (finalizing) setDeliverySucceeded(true);
        setMessage(startNotice ?? (mode === "demo" ? "Estado guardado localmente en demostración." : "Cambio de estado confirmado por Qualitzer."));
      }
    });
  }

  // Guardar un paso no bloquea la pantalla: los guardados van en fila (uno tras otro) y solo se muestra "Guardando…".
  function saveStep(step: ChecklistStep, answer: StepAnswer): Promise<void> {
    if (!mounted.current || readOnly || !draft.hydrated || !offlineReady || awaitingConfirmation || parentBusy.current) return Promise.reject(new Error("Espera a que termine la operación actual."));
    const next = stepSaves.current.then(() => saveStepNow(step, answer));
    stepSaves.current = next.catch(() => undefined);
    return next;
  }

  async function saveStepNow(step: ChecklistStep, answer: StepAnswer): Promise<void> {
    const id = String(step.stepId);
    const signature = answerKey(step, answer);
    if (registeredAnswerKey(answerOperations, step, queuedAnswersRef.current[id]) === signature) {
      setMessage("Respuesta registrada en el teléfono.");
      return;
    }
    if (mounted.current) setSavingStep(id);
    try {
      const validation = answerError(step, answer);
      if (validation) throw new Error(validation);
      // Si el borrador no se puede proteger en el teléfono, no se envía (se conserva para reintentar).
      draft.store.setAnswer(step, answer);
      await draft.store.flush();
      if (!mounted.current || callbacks.current.offline === null || callbacks.current.offline?.authBlocked || callbacks.current.staleReadOnly || readOnlyWork(callbacks.current.group, callbacks.current.work)) throw new Error("La ficha no permite guardar ahora. El borrador se conserva.");
      await onSaveStep(String(step.stepId), answer);
      draft.store.confirmAnswer(step, answer);
      if (mounted.current) setMessage(mode === "demo" ? "Respuesta guardada localmente en demostración." : "Respuesta guardada en Qualitzer.");
    } catch (error) {
      if (isOfflineQueuedError(error) && error.kind === "answer") {
        queuedAnswersRef.current = { ...queuedAnswersRef.current, [id]: { signature, operationId: error.operationId } };
        if (mounted.current) {
          setQueuedAnswers(queuedAnswersRef.current);
          setOperationError(null);
          setMessage("Guardado en el teléfono");
        }
        return;
      }
      if (mounted.current) setOperationError(errorMessage(error));
      throw error;
    } finally {
      if (mounted.current) setSavingStep((current) => current === id ? null : current);
    }
  }

  function saveReport(): void {
    if (readOnly || disabled || !offlineReady) return;
    void runAction("report", async () => {
      const note = draft.store.getSnapshot().data.report.trim();
      if (!note) throw new Error("Escribe una nota antes de guardar el reporte.");
      if (note === draft.store.getSnapshot().data.savedReport) return;
      await draft.store.flush();
      try { await onReport(note); }
      catch (error) {
        if (isOfflineQueuedError(error) && (error.kind === "comment" || error.kind === "document")) {
          if (mounted.current) setMessage("Reporte guardado en este dispositivo · pendiente de sincronizar.");
          return;
        }
        throw error;
      }
      draft.store.confirmReport(note);
      if (mounted.current) setMessage(mode === "demo" ? "Reporte guardado localmente en demostración." : "Reporte guardado en Qualitzer.");
      await draft.store.flush();
      await refreshAfterSave();
      if (mounted.current && maintenance) await files.load();
    });
  }

  async function choosePhotos(source: "camera" | "library", isCurrent: () => boolean = () => true): Promise<void> {
    const securityBoundResult = securityRef.current !== null;
    const allowed = (): boolean => isCurrent() && mounted.current && photoContext.current.identity === photoIdentity && photoGates.current && (securityBoundResult ? securityRef.current?.isUnlocked() === true : (securityRef.current?.isUnlocked() ?? true)) && !callbacks.current.busy && callbacks.current.offline !== null && !callbacks.current.offline?.authBlocked && callbacks.current.offline?.connection?.foreground !== false;
    if (!allowed() || running.current || parentBusy.current) return;
    const selectedTarget = target;
    const selection = ++pickerEpoch.current;
    const canContinue = (): boolean => selection === pickerEpoch.current && allowed();
    let permissionError: CameraPermissionError | null = null;
    await runAction("photos", async () => {
      try {
        const pending = draft.store.getSnapshot().data.photos.filter((item) => !item.uploaded);
        const result = await pickPhotos(source, MAX_PHOTOS - pending.length, runNativePicker, canContinue);
        if (result.canceled || !canContinue() || result.assets.length === 0) return;
        const photos = await preparePhotos(storageKey, result.assets, pending.map((item) => item.photo));
        if (!canContinue()) {
          for (const photo of photos) deleteLocalPhoto(storageKey, photo);
          return;
        }
        draft.store.addPhotos(photos, selectedTarget);
        await draft.store.flush();
      } catch (error) {
        if (source === "camera" && error instanceof CameraPermissionError) permissionError = error;
        else if (canContinue()) throw error;
      }
    });
    if (permissionError && canContinue()) cameraGuide.handleError(permissionError, {
      onRetry: current => photoCallbacks.current("camera", current),
      onGallery: current => photoCallbacks.current("library", current),
    });
  }

  function cancelWebPicker(): void {
    if (Platform.OS !== "web" || action !== "photos") return;
    pickerEpoch.current += 1;
    operationEpoch.current += 1;
    running.current = false;
    setAction(null);
  }

  async function cleanUploadedPhotos(): Promise<void> {
    await draft.store.flush();
    const confirmed = draft.store.getSnapshot().data.photos.filter((item) => item.uploaded);
    for (const item of confirmed) deleteLocalPhoto(storageKey, item.photo);
    const ids = new Set(confirmed.map((item) => item.photo.id));
    draft.store.setPhotos(draft.store.getSnapshot().data.photos.filter((item) => !ids.has(item.photo.id)));
    await draft.store.flush();
  }

  function uploadPhotos(): void {
    if (disabled) return;
    const selectedTarget = target;
    void runAction("upload", async () => {
      if (selectedTarget !== undefined && !currentStepIds.has(selectedTarget)) throw new Error("No se puede subir evidencia al paso seleccionado.");
      const selected = draft.store.getSnapshot().data.photos.filter((item) => item.stepId === selectedTarget && !item.uploaded);
      if (selected.length === 0) return;
      validateLocalPhotos(storageKey, selected.map((item) => item.photo));
      await draft.store.flush();
      let queued = false;
      for (const item of selected) {
        try { await props.onUploadDocuments([item.photo], selectedTarget); }
        catch (error) {
          if (!queueOwnsDocument(error)) throw error;
          queued = true;
        }
        draft.store.setPhotos(draft.store.getSnapshot().data.photos.map((current) => current.photo.id === item.photo.id ? { ...current, uploaded: true } : current));
        await draft.store.flush();
      }
      if (mounted.current) setMessage(queued ? "Fotos guardadas en este dispositivo · pendientes de sincronizar. No cuentan como evidencia confirmada." : mode === "demo" ? "Fotos guardadas localmente en demostración." : "Fotos guardadas en Qualitzer.");
      try { await cleanUploadedPhotos(); }
      catch (error) { if (mounted.current) setOperationError(`Las fotos ya fueron transferidas a la cola o confirmadas; no las vuelvas a subir. No se pudo terminar la limpieza local: ${errorMessage(error)}`); }
      if (!queued) await refreshAfterSave();
      if (!queued && mounted.current) void files.load();
    });
  }

  function removePhoto(id: string): void {
    if (readOnly || disabled) return;
    void runAction("remove-photo", async () => {
      const photo = draft.store.getSnapshot().data.photos.find((item) => item.photo.id === id);
      if (!photo) return;
      const original = draft.store.getSnapshot().data.photos;
      draft.store.setPhotos(original.filter((item) => item.photo.id !== id));
      try {
        await draft.store.flush();
        deleteLocalPhoto(storageKey, photo.photo);
      } catch (error) {
        draft.store.setPhotos(original);
        throw error;
      }
    });
  }

  // Mantenimientos siempre usan cronómetro; con horas manuales solo se puede pausar un trabajo ya iniciado.
  const timerEnabled = maintenance || props.showWorkTimer !== false || !props.allowEditExecutionTime;
  // «Crear e iniciar»: apenas la ficha está lista, el mismo «Iniciar trabajo» del pie (cronómetro incluido, también sin señal).
  const autoStarted = useRef(false);
  useEffect(() => {
    if (props.initialAction !== "start" || autoStarted.current) return;
    if (readOnly || disabled || timerNeedsAttention || !timerEnabled || !work.canExecute || desiredStatus !== "pending" || !withinRange(selectedDate, range)) return;
    autoStarted.current = true;
    updateStatus({ status: "in_progress", executionDates: [selectedDate] });
  }, [props.initialAction, readOnly, disabled, timerNeedsAttention, timerEnabled, work.canExecute, desiredStatus, selectedDate]);
  // Datos de la tarjeta superior: equipo, ubicación, fotos y el mismo inicio/pausa del pie (con sus mismas condiciones).
  const heroEquipment = maintenance ? group.equipment : work.workEquipment ?? group.equipment;
  // Sistema y subsistema del trabajo (los define el mantenimiento en la web): a la vista en la tarjeta.
  const heroSystem = work.systemName?.trim() || work.componentName?.trim()
    ? { system: plainText(work.systemName ?? "") || "Sin sistema", component: plainText(work.componentName ?? "") || "Sin subsistema" } : null;
  const heroLocation = plainText(group.locationName || group.locationAddress || "");
  const heroPhotos = (savedFiles ?? []).filter(file => /^image\//i.test(file.type ?? "") || /\.(jpe?g|png|webp|heic)$/i.test(file.name)).filter(file => Boolean(file.thumbnailUrl || file.url)).slice(0, 3);
  const heroExecution: { label: string; icon: IconName; disabled: boolean; onPress: () => void } | null = readOnly ? null
    : desiredStatus === "in_progress" ? { label: "Pausar trabajo desde la tarjeta", icon: "pause", disabled: disabled || timerNeedsAttention || !withinRange(selectedDate, range), onPress: () => updateStatus({ status: "paused", executionDates: [selectedDate] }) }
      : timerEnabled && (desiredStatus === "pending" || desiredStatus === "paused") ? { label: desiredStatus === "paused" ? "Reanudar trabajo desde la tarjeta" : "Iniciar trabajo desde la tarjeta", icon: "play",
        disabled: disabled || timerNeedsAttention || !work.canExecute || !withinRange(selectedDate, range), onPress: () => updateStatus({ status: "in_progress", executionDates: [selectedDate] }) } : null;
  const snapshotDate = new Date(generatedAt);
  const loadedAt = Number.isFinite(snapshotDate.getTime()) ? snapshotDate.toLocaleString("es-CL") : "Fecha de actualización no disponible";
  const storageMessage = !draft.hydrated ? "Recuperando borrador de este trabajo…" : draft.saving ? "Protegiendo borrador en dispositivo…" : "Borrador en dispositivo · los envíos a Qualitzer son explícitos";
  const compactDetail = tab === "checklist" || tab === "evidence";
  const checklistNotices = <View style={styles.tight}>
    {mode === "demo" ? <Text style={styles.caption}>Demostración · cambios locales</Text> : null}
    {operationError ? <Notice message={operationError} tone="error" onDismiss={() => setOperationError(null)} /> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={styles.caption}>{message}</Text> : null}
    {draft.error ? <><Notice message={userErrorText(draft.error)} tone="error" /><Button title="Reintentar almacenamiento local" variant="secondary" disabled={locked} onPress={() => { void runAction("draft", draft.store.retry); }} /></> : null}
    {!draft.hydrated || draft.saving ? <Text accessibilityLiveRegion="polite" style={styles.caption}>{storageMessage}</Text> : null}
    {staleReadOnly ? <Notice message="Ficha sin verificar. Actualiza antes de responder; los borradores se conservan." tone="warning" /> : null}
    {localWork ? <Notice message="Trabajo pendiente de sincronizar. Las respuestas se habilitarán después de la confirmación del servidor." tone="warning" /> : null}
    {pendingTimer && operationNeedsAttention(pendingTimer) ? <Notice message={syncUserError(pendingTimer.lastError) || timerPendingLabel(pendingTimer)} tone="error" /> : null}
    <QueuedNotice answers={pendingAnswers} count={pendingAnswers.length + Object.values(queuedAnswers).filter((entry) => !answerOperations.some((operation) => operation.id === entry.operationId)).length} />
    {exitWarning ? <View style={styles.tight}>
      <Notice message="No se pudo proteger el borrador. Volver ahora puede perder cambios al cerrar la aplicación." tone="warning" />
      <Button title="Seguir aquí y conservar los cambios" variant="secondary" disabled={locked} onPress={() => setExitWarning(false)} />
      <Button title="Volver sin copia duradera" variant="danger" disabled={locked} onPress={onBack} />
    </View> : null}
  </View>;

  // Fotos y archivos dentro del mismo paso del checklist (sin abrir otra vista): cámara, galería, archivos y su avance.
  const renderStepFiles = (stepId: string) => {
    const step = work.checklists.flatMap((checklist) => checklist.steps).find((item) => String(item.stepId) === stepId);
    return <FileWorkspace
      key={stepId}
      gallery
      autoSave
      scopeKey={`${storageKey}:work:${draftGroupId}:${draftWorkId}:${stepId}`}
      resourceKey={JSON.stringify([resourceKey, stepId])}
      title="Fotos y archivos"
      initialFiles={step?.attachments}
      requirement={step?.isFilesRequired ? "Evidencia obligatoria · debe estar confirmada" : "Evidencia opcional del paso"}
      mode={mode} readOnly={readOnly || !currentStepIds.has(stepId)} busy={staleReadOnly || !offlineReady} offline={props.offline} pending={pendingDocuments} readLocalFile={props.readLocalFile}
      onLoad={async () => {
        const current = callbacks.current;
        if (!currentStepIds.has(stepId)) return [];
        const attachments = await current.onLoadStepFiles(stepId);
        const operations = operationsForWork(current.offline, { groupId: current.group.id, workId: current.work.id, ...current.range, companyBranchId: current.companyBranchId });
        return attachments.filter((file) => {
          const operationId = offlineAttachment(file)?.offline.operationId;
          return !operationId || operations.some((operation) => operation.id === operationId && operation.kind === "document" && operation.stepId === stepId);
        });
      }}
      onUpload={async (documents) => { await props.onUploadDocuments(documents, stepId); void refreshAfterSave(); }}
      onDelete={async (fileId) => { await props.onDeleteFile(fileId, stepId); await refreshAfterSave(); }}
      onDiscardPending={props.onDiscardOperation ? async (operationId) => { await callbacks.current.onDiscardOperation?.(operationId); } : undefined}
    />;
  };
  const evidenceStep = work.checklists.flatMap((checklist) => checklist.steps).find((step) => String(step.stepId) === target);
  const workspaceContent = <FileWorkspace
    backHandler={tab === "checklist" ? stepFilesBack : childBack}
    compact
    gallery={tab === "checklist"}
    autoSave={tab === "checklist"}
    scopeKey={`${storageKey}:work:${draftGroupId}:${draftWorkId}:${target ?? "files"}`}
    resourceKey={JSON.stringify([resourceKey, target])}
    title={target !== undefined ? plainText(evidenceStep?.title ?? "Paso no disponible") : "Archivos del trabajo"}
    requirement={target !== undefined ? evidenceStep?.isFilesRequired ? "Evidencia obligatoria · debe estar confirmada" : "Evidencia opcional del paso" : work.isFilesRequired ? "Evidencia obligatoria del trabajo" : undefined}
    headerAction={target !== undefined && tab !== "checklist" ? <IconButton name="folder-open-outline" label="Archivos del trabajo" onPress={() => navigateTab("evidence")} /> : undefined}
    notices={<>
      {operationError ? <Notice message={operationError} tone="error" onDismiss={() => setOperationError(null)} /> : null}
      {draft.error ? <Notice message={userErrorText(draft.error)} tone="error" /> : null}
      {target !== undefined && !currentStepIds.has(target) ? <Notice message="El paso ya no está en este trabajo. Vuelve al checklist; el borrador se conserva." tone="warning" /> : null}
      {staleReadOnly ? <Notice message="Ficha sin verificar. Actualiza; los borradores se conservan." tone="warning" /> : null}
      {exitWarning ? <><Notice message="No se pudo proteger el borrador del trabajo." tone="warning" /><Button title="Seguir aquí y conservar los cambios" variant="secondary" onPress={() => setExitWarning(false)} /><Button title="Volver sin copia duradera" variant="danger" onPress={onBack} /></> : null}
    </>}
    mode={mode} readOnly={target !== undefined && !currentStepIds.has(target)} busy={locked || staleReadOnly || !offlineReady} offline={props.offline} pending={pendingDocuments} readLocalFile={props.readLocalFile}
    onLoad={async () => {
      const current = callbacks.current;
      if (target !== undefined && !currentStepIds.has(target)) return [];
      const attachments = await (target !== undefined ? current.onLoadStepFiles(target) : current.onLoadFiles());
      const operations = operationsForWork(current.offline, { groupId: current.group.id, workId: current.work.id, ...current.range, companyBranchId: current.companyBranchId });
      return attachments.filter((file) => {
        const operationId = offlineAttachment(file)?.offline.operationId;
        return !operationId || operations.some((operation) => operation.id === operationId && operation.kind === "document" && operation.stepId === target);
      });
    }}
    onUpload={async (documents) => { await props.onUploadDocuments(documents, target); void refreshAfterSave(); if (mounted.current) void files.load(); }}
    onDelete={async (fileId) => { await props.onDeleteFile(fileId, target); await refreshAfterSave(); if (mounted.current) await files.load(); }}
    onDiscardPending={props.onDiscardOperation ? async (operationId) => { await callbacks.current.onDiscardOperation?.(operationId); if (mounted.current) await files.load(); } : undefined}
    listFooter={draft.data.photos.length > 0 ? <Card style={styles.stack}><SectionTitle title="Fotos pendientes anteriores" subtitle="Conservamos las fotos que preparaste antes de esta actualización." /><EvidenceTab work={work} maintenance={maintenance} mode={mode} files={files.files} loading={files.loading} filesError={files.error} photos={draft.data.photos} target={target} disabled={disabled} readOnly={false} preparing={action === "photos"} uploading={action === "upload"} onTarget={setTarget} onPick={choosePhotos} onCancelPick={cancelWebPicker} onRemove={removePhoto} onUpload={uploadPhotos} onCleanup={() => { void runAction("cleanup", cleanUploadedPhotos); }} onLoad={() => { void runAction("files", files.load); }} /></Card> : undefined}
  />;
  // Archivos generales con conexión: el gestor con carpetas de la web. Sin conexión, con envíos en cola o para la
  // evidencia de un paso, sigue la lista anterior (es la que guarda y reenvía lo pendiente).
  const drive = props.drivePort && mode === "live" && target === undefined && online && !localWork && !staleReadOnly && props.companyBranchId !== undefined
    && allPendingDocuments.length === 0 && draft.data.photos.length === 0
    ? driveApi(props.drivePort, { kind: "assignment", groupId: group.id, workId: work.id, range: { startDate: range.startDate, endDate: range.endDate, companyBranchId: props.companyBranchId } })
    : null;
  // Comentarios con conexión: el chat de la web (pestañas Técnico y General). Sin conexión o con mensajes en cola
  // sigue la lista anterior, que los guarda y reenvía.
  const chat = props.threadPort && mode === "live" && online && !localWork && !staleReadOnly && props.companyBranchId !== undefined
    && pendingComments.filter((operation) => operation.status !== "applied").length === 0
    ? threadApi(props.threadPort, { kind: "assignment", groupId: group.id, workId: work.id, range: { startDate: range.startDate, endDate: range.endDate, companyBranchId: props.companyBranchId } })
    : null;
  const deletion = props.deletionPort && canDeleteOwn && mode === "live" && !localWork && props.companyBranchId !== undefined
    ? { port: props.deletionPort, scope: { groupId: group.id, workId: work.id, range: { startDate: range.startDate, endDate: range.endDate, companyBranchId: props.companyBranchId } } }
    : null;
  const evidenceContent = drive ? <FileDrive key={`${group.id}:${work.id}`} embedded api={drive} title="Archivos del trabajo" subtitle={codes.workCode ?? undefined} readOnly={disabled}
    // Sin señal a mitad de una subida: los archivos pasan a la cola de siempre y se envían solos después.
    onOfflineSave={async (documents) => {
      try { await callbacks.current.onUploadDocuments(documents, undefined); }
      catch (failure) { if (!isOfflineQueuedError(failure)) throw failure; }
    }}
    onChanged={() => { if (mounted.current) void files.load(); }}
    notice={work.isFilesRequired ? <Notice message="Evidencia obligatoria del trabajo." tone="warning" /> : null} /> : workspaceContent;

  // Tarjeta superior compacta, fija arriba de las pestañas (diseño de referencia).
  const heroCard = <LinearGradient colors={[palette.navy, palette.navyLight]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
    <View style={styles.heroTop}>
      {/* Fecha, tiempo asignado, prioridad (semáforo), especialidad y estado en una fila; si no caben pasan a la siguiente. */}
      <View style={[styles.heroFactsLine, styles.grow]} testID="work-hero-facts">
      {heroCollapsed ? null : <>
      <View style={styles.heroChip}><Ionicons name="calendar-outline" size={13} color={palette.onDark} accessible={false} /><Text style={styles.heroChipText} numberOfLines={1}>{shortDate(work.scheduledDate)}{work.scheduledStartTime ? ` · ${work.scheduledStartTime.slice(0, 5)}` : ""}</Text></View>
      <View style={styles.heroChip}><Ionicons name="time-outline" size={13} color={palette.onDark} accessible={false} /><Text style={styles.heroChipText} numberOfLines={1}>{duration(work.plannedMinutes)} asignado</Text></View>
      <View style={styles.heroChip} accessible accessibilityLabel={`Prioridad ${priorityLabels[work.priority]}`}><View style={[styles.priorityDot, { backgroundColor: priorityColors[work.priority] }]} /><Text style={styles.heroChipText}>{priorityLabels[work.priority]}</Text></View>
      </>}
      {plainText(work.specialty) ? <View style={styles.heroBadge}><Text style={styles.heroBadgeText} numberOfLines={1}>{plainText(work.specialty)}</Text></View> : null}
      <View style={[styles.heroStatus, { backgroundColor: statusColors[desiredStatus].soft }]}><Text style={[styles.heroStatusText, { color: statusColors[desiredStatus].text }]}>{statusLabel}</Text></View>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel={heroCollapsed ? "Expandir tarjeta del trabajo" : "Minimizar tarjeta del trabajo"} accessibilityState={{ expanded: !heroCollapsed }} hitSlop={10} onPress={toggleHero} style={({ pressed }) => [styles.heroToggle, pressed && styles.heroCellPressed]} testID="work-hero-toggle">
        <Ionicons name={heroCollapsed ? "chevron-down" : "chevron-up"} size={16} color={palette.white} accessible={false} />
      </Pressable>
    </View>
    {heroCollapsed ? <View style={styles.heroCollapsedRow}>
      <View style={[styles.priorityDot, { backgroundColor: priorityColors[work.priority] }]} accessible accessibilityLabel={`Prioridad ${priorityLabels[work.priority]}`} />
      <Text accessibilityRole="header" style={[styles.heroTitle, styles.grow]} numberOfLines={1}>{plainText(work.title) || "Trabajo sin título"}</Text>
      {heroExecution ? <Pressable accessibilityRole="button" accessibilityLabel={heroExecution.label} accessibilityState={{ disabled: heroExecution.disabled }} disabled={heroExecution.disabled} onPress={heroExecution.onPress}
        style={({ pressed }) => [styles.heroPlaySmall, heroExecution.disabled && styles.heroPlayDisabled, pressed && styles.heroCellPressed]}>
        <Ionicons name={heroExecution.icon} size={16} color={palette.navy} accessible={false} />
      </Pressable> : null}
    </View> : <>
    <View style={styles.heroDescription}>
      <View style={styles.grow}>
        <Text accessibilityRole="header" style={styles.heroTitle} numberOfLines={2}>{plainText(work.title) || "Trabajo sin título"}</Text>
        <WorkDescription key={resourceKey} work={work} disabled={locked} />
      </View>
      {props.workEditor && !readOnly ? <Pressable accessibilityRole="button" accessibilityLabel="Editar trabajo" accessibilityState={{ disabled: locked || !online || hasPendingOperations }} disabled={locked || !online || hasPendingOperations}
        onPress={() => void openEditor()} hitSlop={8} style={({ pressed }) => [styles.heroEdit, (locked || !online || hasPendingOperations) && styles.heroPlayDisabled, pressed && styles.heroCellPressed]}>
        <Ionicons name="create-outline" size={22} color={palette.white} accessible={false} />
      </Pressable> : null}
    </View>
    {heroSystem ? <View style={styles.heroSystemRow} testID="work-hero-system">
      <View style={styles.heroCell}><View style={styles.heroFactText}><Text style={styles.heroFactLabel}>Sistema</Text><Text style={styles.heroCellValue} numberOfLines={2}>{heroSystem.system}</Text></View></View>
      <View style={styles.heroDivider} />
      <View style={styles.heroCell}><View style={styles.heroFactText}><Text style={styles.heroFactLabel}>Subsistema</Text><Text style={styles.heroCellValue} numberOfLines={2}>{heroSystem.component}</Text></View></View>
    </View> : group.type === "internal_maintenance" && props.workEditor && !readOnly ? <Pressable accessibilityRole="button" accessibilityLabel="Agregar sistema y subsistema del trabajo"
      accessibilityState={{ disabled: locked || !online || hasPendingOperations }} disabled={locked || !online || hasPendingOperations} onPress={() => void openEditor()}
      style={({ pressed }) => [styles.heroSystemAdd, (locked || !online || hasPendingOperations) && styles.heroPlayDisabled, pressed && styles.heroCellPressed]} testID="work-hero-system-add">
      <Ionicons name="add-circle-outline" size={16} color={palette.white} accessible={false} /><Text style={styles.heroCellValue}>Agregar sistema y subsistema</Text>
    </Pressable> : null}
    <View style={styles.heroGrid}>
      <Pressable accessibilityRole="button" accessibilityLabel={`Equipo: ${heroEquipment?.label ?? "Sin equipo"}. Ver ficha del equipo`} disabled={locked} onPress={() => navigateTab("equipment")} style={({ pressed }) => [styles.heroCell, pressed && styles.heroCellPressed]}>
        <View style={styles.heroFactText}><Text style={styles.heroFactLabel}>Equipo</Text><Text style={styles.heroCellValue} numberOfLines={2}>{heroEquipment ? plainText(heroEquipment.label) : "Sin equipo"}</Text>
          {heroEquipment?.identifier ? <Text style={styles.heroCellCaption} numberOfLines={1}>{heroEquipment.identifier}</Text> : null}</View>
      </Pressable>
      <View style={styles.heroDivider} />
      <Pressable accessibilityRole="button" accessibilityLabel={`Ubicación: ${heroLocation || "Sin ubicación"}. Ver ubicación y contexto`} disabled={locked} onPress={() => navigateTab("equipment")} style={({ pressed }) => [styles.heroCell, pressed && styles.heroCellPressed]}>
        <View style={styles.heroFactText}><Text style={styles.heroFactLabel}>Ubicación</Text><Text style={styles.heroCellValue} numberOfLines={2}>{heroLocation || "Sin ubicación"}</Text></View>
      </Pressable>
    </View>
    <View style={styles.heroBottom}>
      <Pressable testID="work-hero-team" accessibilityRole={team.open ? "button" : undefined} disabled={!team.open} onPress={team.open ?? undefined}
        accessibilityLabel={`Responsables: ${work.responsibles.length === 0 ? "sin responsables" : work.responsibles.map(person => person.name).join(", ")}${team.open ? ". Gestionar equipo" : ""}`}
        style={({ pressed }) => [styles.heroResponsibles, pressed && styles.heroCellPressed]}>
        <View style={styles.avatarStack}>{work.responsibles.slice(0, 3).map((responsible, index) => <View key={responsible.id} style={[styles.avatar, index > 0 && styles.avatarOverlap]}>
          {responsible.avatarThumbnail ? <Image source={{ uri: responsible.avatarThumbnail }} style={styles.avatarImage} accessible={false} />
            : <Text style={styles.avatarText}>{initialsOf(responsible.name)}</Text>}
        </View>)}{work.responsibles.length === 0 ? <View style={styles.avatar}><Ionicons name="person-outline" size={16} color={palette.onDark} accessible={false} /></View> : null}
          {team.open ? <View style={[styles.avatar, styles.avatarOverlap, styles.avatarAdd]}><Ionicons name="add" size={16} color={palette.navy} accessible={false} /></View> : null}</View>
        <View style={styles.heroFactText}><Text style={styles.heroFactLabel}>{team.open ? "Responsables · Gestionar" : "Responsables"}</Text>
          <Text style={styles.heroCellValue} numberOfLines={1}>{work.responsibles.length === 0 ? "Sin responsables" : work.responsibles.length === 1 ? work.responsibles[0]!.name : `${work.responsibles[0]!.name} +${work.responsibles.length - 1}`}</Text></View>
      </Pressable>
      {team.sheet}
      <View style={styles.heroTimer}>
        <ElapsedTimer work={work} generatedAt={generatedAt} online={online && !localWork && !staleReadOnly} pending={timerPending || Boolean(queuedCompletion)} localTimer={pendingTimer} completion={queuedCompletion} />
        {heroExecution ? <Pressable accessibilityRole="button" accessibilityLabel={heroExecution.label} accessibilityState={{ disabled: heroExecution.disabled }} disabled={heroExecution.disabled} onPress={heroExecution.onPress}
          style={({ pressed }) => [styles.heroPlay, heroExecution.disabled && styles.heroPlayDisabled, pressed && styles.heroCellPressed]}>
          <Ionicons name={heroExecution.icon} size={22} color={palette.navy} accessible={false} />
        </Pressable> : null}
      </View>
    </View>
    </>}
  </LinearGradient>;

  const deliverySuccess = deliverySucceeded ? <DeliverySuccess title="Trabajo entregado" name={plainText(work.title)} demo={mode === "demo"}
    onClose={props.deliveryOnly ? onBack : () => setDeliverySucceeded(false)} onBack={props.deliveryOnly ? onBack : goBack} /> : null;
  const completionDialog = completing ? <CompletionDialog work={pendingTimer?.localClock ? { ...evidenceWork, status: pendingTimer.payload.status, elapsedSeconds: pendingTimer.localClock.elapsedSeconds, firstInProgressTime: completionStartTime(evidenceWork, pendingTimer, scopedOperations, props.timezone) } : evidenceWork} durable={durableDelivery} allowEditExecutionTime={props.allowEditExecutionTime} timerEnabled={timerEnabled} generatedAt={pendingTimer?.payload.recordedAt ?? generatedAt} maintenance={maintenance} initialDate={selectedDate} range={range} reasons={reasons} canSubmit={canSubmitDelivery && canReviewDelivery} error={operationError} busy={locked} mode={mode} onRefresh={online ? refreshDeliveryReview : undefined} onClose={() => setCompleting(false)} onSubmit={updateStatus} /> : null;
  if (props.deliveryOnly) return <>{deliverySuccess}{completionDialog}</>;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={insets.top}>
      {/* Encabezado y tarjeta del trabajo fijos en todas las pestañas (la tarjeta se minimiza con su flecha). */}
      <SessionContextBar tenant={props.tenant} branchName={props.branchName}>{props.connectionStatus}</SessionContextBar>
      <View style={styles.header}>
        <IconButton name="arrow-back-outline" label="Volver conservando el borrador" disabled={locked} onPress={goBack} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.headerCodes} contentContainerStyle={styles.headerCodeRow}>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.headerCode}>{localWork ? "Local" : codes.workCode ?? "Trabajo"}</Text>
          {!localWork && codes.workOrderCode ? <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.headerCode}>{codes.workOrderCode}</Text> : null}
          {!localWork && codes.negotiationCode ? <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.headerCode}>{codes.negotiationCode}</Text> : null}
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={styles.headerStatus}>{statusLabel}</Text>
        </ScrollView>
        <IconButton name="home-outline" label="Ir al inicio del trabajo" disabled={locked} onPress={workHome} />
        <IconButton name="refresh-outline" label="Actualizar asignación y evidencias" disabled={locked} onPress={refresh} />
      </View>
      {heroCard}
      <View style={styles.detailNavigation}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.grow} contentContainerStyle={styles.tabs} accessibilityRole="tablist" accessibilityLabel="Secciones del trabajo">
          {tabs.map(item => <Pressable key={item.id} accessibilityRole="tab" accessibilityState={{ selected: tab === item.id, disabled: locked }} accessibilityLabel={item.label} disabled={locked} onPress={() => navigateTab(item.id)} style={[styles.tab, tab === item.id && styles.activeTab]}>
            <Ionicons name={item.icon} size={18} color={tab === item.id ? palette.primary : palette.textSecondary} accessible={false} /><Text style={[styles.tabText, tab === item.id && styles.activeTabText]} numberOfLines={1}>{item.label}</Text>
          </Pressable>)}
        </ScrollView>
        <IconButton name="ellipsis-horizontal" label="Más secciones del trabajo" disabled={locked} onPress={() => setSectionsOpen(true)} />
      </View>
      {work.status === "delivered" || work.status === "completed" ? <View style={styles.closedBanner} testID="work-closed-banner">
        <Ionicons name={work.status === "delivered" ? "checkmark-circle" : "lock-closed"} size={22} color={palette.primary} accessible={false} />
        <Text style={styles.label}>{work.status === "delivered" ? "Trabajo entregado" : "Trabajo finalizado"}</Text>
      </View> : null}
      {checklistVisited.current ? <View style={tab === "checklist" ? styles.screen : styles.hidden} accessibilityElementsHidden={tab !== "checklist"} importantForAccessibility={tab === "checklist" ? "auto" : "no-hide-descendants"}><ChecklistTab active={tab === "checklist"} backHandler={tab === "checklist" ? childBack : undefined} initialChecklistId={initialChecklistId} work={evidenceWork} draft={draft.data} maintenance={maintenance} disabled={disabled || tab !== "checklist"} readOnly={readOnly} mode={mode} storageKey={identity} onRefresh={onRefresh} savingStep={savingStep} isAnswerQueued={(step, answer) => {
            // "Registrada en el teléfono" solo mientras falte confirmarla: aplicada por el servidor ya no está en cola.
            const id = String(step.stepId);
            const marker = queuedAnswers[id];
            const forStep = answerOperations.filter((operation) => operation.stepId === id);
            const latest = forStep.reduce<PendingAnswer | undefined>((current, operation) => !current || operation.createdAt >= current.createdAt ? operation : current, undefined);
            const markerApplied = marker !== undefined && forStep.some((operation) => operation.id === marker.operationId && operation.status === "applied");
            if (latest?.status === "applied" && (marker === undefined || markerApplied)) return false;
            return registeredAnswerKey(answerOperations, step, marker) === answerKey(step, answer);
          }} pendingEvidenceCount={(id) => allPendingDocuments.filter((operation) => operation.stepId === id).length} onChange={draft.store.setAnswer} onDiscard={draft.store.discardAnswer} onSave={saveStep} renderStepFiles={renderStepFiles} onEvidence={(id) => { if (!running.current && !parentBusy.current) setTarget(id); }} stepFiles={tab === "checklist" && target !== undefined ? workspaceContent : null} stepFilesBack={stepFilesBack} onCloseStepFiles={() => setTarget(undefined)} notices={checklistNotices} catalogHeader={
        props.onLoadChecklistOptions && props.onAttachChecklist ? <ChecklistAssociationPanel storageKey={storageKey} group={group} work={work} mode={mode} online={online} busy={locked} pendingLocalWork={localWork} readOnly={staleReadOnly || props.offline?.authBlocked} offlineReady={offlineReady} pending={checklistOperations} loadOptions={props.onLoadChecklistOptions} attach={props.onAttachChecklist} onAttached={async () => { await callbacks.current.onRefresh(); }} /> : null
      } /></View> : null}
      {tab === "evidence" ? evidenceContent : tab === "checklist" ? null : tab === "comments" && chat ? <ChatThread key={`${group.id}:${work.id}`} embedded api={chat} title="Comentarios del trabajo" subtitle={codes.workCode ?? undefined} readOnly={disabled}
          draftKey={`${storageKey}:${group.id}:${work.id}`}
          // Sin señal: el texto va a la cola de comentarios del trabajo y se envía solo después.
          onOfflineSend={async (text) => { try { await callbacks.current.onAddComment(text); } catch (failure) { if (!isOfflineQueuedError(failure)) throw failure; } }} /> : <FadeIn key={tab} style={styles.screen}><ScrollView ref={detailScroll} onScroll={event => { scrollPositions.current[tab] = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={100} onContentSizeChange={() => detailScroll.current?.scrollTo({ y: scrollPositions.current[tab] ?? 0, animated: false })} style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={action === "refresh"} onRefresh={refresh} enabled={!locked} tintColor={palette.primary} colors={[palette.primary]} progressBackgroundColor={palette.surface} />}>
          {mode === "demo" ? <Notice message="Modo demostración · los cambios y confirmaciones son locales, no se envían a Qualitzer." /> : null}
          {props.workEditor && !readOnly && tab !== "work" ? <Button title="Editar trabajo" icon="create-outline" variant="secondary" disabled={locked || !online || hasPendingOperations} onPress={() => void openEditor()} /> : null}
          {operationError ? <Notice message={operationError} tone="error" onDismiss={() => setOperationError(null)} /> : null}
          {exitWarning ? <Card style={styles.stack}>
            <Notice message="No se pudo proteger el borrador en el almacenamiento. Si vuelves ahora, los cambios quedarán solo en esta sesión y podrían perderse al cerrar la aplicación." tone="warning" />
            <Button title="Seguir aquí y conservar los cambios" variant="secondary" disabled={locked} onPress={() => setExitWarning(false)} />
            <Button title="Volver sin copia duradera" variant="danger" disabled={locked} onPress={onBack} />
          </Card> : null}
          {message ? <Notice message={message} tone={props.offline !== undefined ? "info" : "success"} onDismiss={() => setMessage(null)} /> : null}
          {rejectedCompletion ? <Card style={styles.stack}>
            <Notice message={syncUserError(rejectedCompletion.receipt?.error ?? rejectedCompletion.lastError) || "Qualitzer no aceptó la entrega."} tone="warning" />
            {props.onDiscardOperation ? <Button title="Corregir y volver a entregar" icon="refresh-outline" variant="secondary" disabled={locked}
              onPress={() => { void runAction("discard", async () => { await callbacks.current.onDiscardOperation?.(rejectedCompletion.id); if (mounted.current) setMessage("Se descartó la entrega anterior. Corrige lo que falte y vuelve a entregar."); }); }} /> : null}
          </Card> : null}
          {readOnly && !rejectedCompletion ? <Notice message={queuedCompletion ? queuedCompletion.status === "applied" ? "Entrega confirmada. Actualizando ficha." : "Entrega guardada en este dispositivo · pendiente de sincronización." : localWork ? "Trabajo guardado en este dispositivo, pendiente de sincronizar. Puedes añadir archivos y comentarios. La ejecución se habilitará solo después de la confirmación y autorización del servidor." : staleReadOnly ? "La ficha actual aún no está verificada. Actualiza para confirmar los datos y permisos del trabajo antes de ejecutar o responder; los borradores se conservan. Esto no indica que la OT esté cerrada." : "Trabajo entregado o finalizado. La ejecución y las respuestas son de solo lectura; puedes consultar o agregar archivos y comentarios autorizados."} /> : null}
          {pendingTimer && operationNeedsAttention(pendingTimer) ? <Notice message={syncUserError(pendingTimer.lastError) || timerPendingLabel(pendingTimer)} tone="error" /> : null}
          {!compactDetail ? <>
          {tab === "work" ? <View style={[styles.detailSection, styles.filesSection]} testID="work-files-section">
          <View style={styles.sectionHeading}><Ionicons name="folder-open-outline" size={20} color={palette.primary} accessible={false} /><Text accessibilityRole="header" style={styles.sectionTitleInline}>Archivos</Text><View style={styles.headingBadge}><Badge label={String(savedFiles?.length ?? 0)} /></View></View>
          <View style={styles.photoStrip} testID="work-photo-strip">
            {heroPhotos.map(file => <Pressable key={String(file.id)} accessibilityRole="imagebutton" accessibilityLabel={`Foto ${file.name}`} disabled={locked} onPress={() => navigateTab("evidence")} style={styles.photoThumb}>
              <Image source={{ uri: file.thumbnailUrl || file.url }} style={styles.photoImage} accessible={false} />
            </Pressable>)}
            <Pressable accessibilityRole="button" accessibilityLabel={`Archivos del trabajo, ${savedFiles?.length ?? 0}`} disabled={locked} onPress={() => navigateTab("evidence")} style={({ pressed }) => [styles.photoAdd, pressed && styles.checklistLinkPressed]}>
              <Ionicons name="camera-outline" size={18} color={palette.text} accessible={false} />
              <Text style={styles.photoAddText}>{`+ Lista (${savedFiles?.length ?? 0})`}</Text>
            </Pressable>
          </View>
          </View> : null}
            {!work.canExecute ? <Notice message="La ejecución no está habilitada por Qualitzer. Puedes revisar los requisitos y guardar la información pendiente." tone="warning" /> : null}
            {work.missingRequiredInfo.length > 0 ? <BodyText>Revisa la información requerida en la ficha antes de confirmar la entrega.</BodyText> : null}
          {draft.error || !draft.hydrated || draft.saving ? <View style={styles.tight}>
            {draft.error || !draft.hydrated || draft.saving ? <Text accessibilityLiveRegion="polite" style={styles.caption}>{draft.error ? "El borrador aún no está protegido" : storageMessage}</Text> : null}
            {draft.error ? <View style={styles.tight}><Notice message={userErrorText(draft.error)} tone="error" /><Button title="Reintentar almacenamiento local" variant="secondary" disabled={locked} onPress={() => { void runAction("draft", draft.store.retry); }} /></View> : null}
          </View> : null}
          </> : null}
          {tab === "work" && props.maintenancePauta && isPreventiveMaintenance(group) && !localWork ? <MaintenancePautaPanel group={group} work={work} actions={props.maintenancePauta} online={online} disabled={locked || Boolean(staleReadOnly)} /> : null}
          {tab === "work" && work.workedDates?.length ? <View style={styles.tight}>
            <Text style={styles.label}>Días trabajados registrados</Text>
            <BodyText>{work.workedDates.map(day => new Intl.DateTimeFormat("es", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`))).join(" · ")}</BodyText>
          </View> : null}
          {tab === "work" ? <View onLayout={event => { workTabOffset.current = event.nativeEvent.layout.y; }}><WorkTab group={group} work={work} report={draft.data.report} savedReport={reportOperation?.status === "applied" ? draft.data.report.trim() : draft.data.savedReport} pendingReport={Boolean(reportOperation && reportOperation.status !== "applied")} disabled={disabled || !offlineReady || localWork || staleReadOnly} readOnly={readOnly} submitting={action === "report"} mode={mode} onReportChange={draft.store.setReport} onReportSubmit={saveReport} onAttachments={readOnly ? undefined : () => navigateTab("evidence")} onChecklist={id => navigateTab("checklist", undefined, id)} activitiesPanel={<WorkActivities
            canContinueWrite={() => executionGates.current.online && !executionGates.current.readOnly && callbacks.current.offline?.connection?.foreground !== false}
            onPanelChange={setActivityPanelOpen}
            onCreated={() => { scrollPositions.current.work = workTabOffset.current; detailScroll.current?.scrollTo({ y: workTabOffset.current, animated: true }); }} backHandler={childBack} key={activityDraftKey} scopeKey={`${storageKey}:${activityDraftKey}`} readKey={resourceKey} mode={mode} activities={work.activities ?? []} operations={props.offline == null ? undefined : scopedOperations.filter(operation => operation.kind === "activity")} actions={props.activityActions} disabled={disabled || !online || localWork || staleReadOnly} createDisabled={locked || !draft.hydrated || !offlineReady || staleReadOnly || Boolean(queuedCompletion) || props.offline?.connection?.foreground === false} readOnly={readOnlyWork(group, work)} />} /></View> : null}
            {tab === "comments" ? <CommentsTab scopeKey={`${storageKey}:work:${draftGroupId}:${draftWorkId}:comments`} resourceKey={resourceKey} mode={mode} busy={locked || staleReadOnly} pending={props.offline !== undefined ? pendingComments : undefined} offlineReady={offlineReady} onLoad={props.onLoadComments} onSubmit={props.onAddComment} /> : null}
          {tab === "equipment" ? <EquipmentTab group={group} work={work} locationPort={props.equipmentLocation} identity={identity} disabled={locked || readOnly || hasPendingOperations} online={online} onAssociate={props.workEditor && !readOnly ? () => void openEditor() : undefined} /> : null}
          {!compactDetail ? <Text style={styles.lastLoaded}>Última carga: {loadedAt}</Text> : null}
        </ScrollView></FadeIn>}
        {tab !== "checklist" && tab !== "evidence" && !activityPanelOpen ? <View style={styles.executionFooter} testID="work-execution-footer">
          <View style={styles.executionButtons}>
            {!readOnly && (desiredStatus === "in_progress" ? <Button title="Pausar trabajo" accessibilityLabel="Pausar trabajo" variant="secondary" icon="pause-outline" style={styles.executionButton} textStyle={styles.executionButtonText} disabled={disabled || timerNeedsAttention || !withinRange(selectedDate, range)} onPress={() => updateStatus({ status: "paused", executionDates: [selectedDate] })} /> : timerEnabled && (desiredStatus === "pending" || desiredStatus === "paused") ? <Button title={desiredStatus === "paused" ? "Reanudar trabajo" : "Iniciar trabajo"} icon="play-outline" style={styles.executionButton} textStyle={styles.executionButtonText} disabled={disabled || timerNeedsAttention || !work.canExecute || !withinRange(selectedDate, range)} onPress={() => updateStatus({ status: "in_progress", executionDates: [selectedDate] })} /> : null)}
            <Button title={queuedCompletion ? "Entrega pendiente" : work.status === "delivered" || work.status === "completed" ? "Revisar entrega" : "Entregar trabajo"} icon="checkmark-circle-outline" variant="secondary" style={styles.executionButton} textStyle={styles.executionButtonText} disabled={!canReviewDelivery} onPress={openDeliveryReview} />
            {work.status === "delivered" && props.onReopen ? <Button title={reopened ? "Reabierto · actualizando" : "Reabrir trabajo"} icon="refresh-outline" variant="secondary" style={styles.executionButton} textStyle={styles.executionButtonText} disabled={reopened || disabled || !online || staleReadOnly || hasPendingOperations} onPress={() => setReopening(true)} /> : null}
          </View>
          {busy || action === "status" || timerPending ? <Text accessibilityLiveRegion="polite" style={styles.caption}>{timerPending ? timerPendingLabel(pendingTimer) : "Guardando cambio…"}</Text> : null}
        </View> : null}
      </KeyboardAvoidingView>
      {sectionsOpen ? <PrivateModal visible transparent animationType="fade" onRequestClose={() => setSectionsOpen(false)}>
        <View style={styles.modalOverlay}><View style={styles.modalCard} accessibilityViewIsModal>
          <ScrollView contentContainerStyle={styles.modalContent}>
            <View style={styles.between}><SectionTitle title="Secciones del trabajo" /><IconButton name="close-outline" label="Cerrar secciones" onPress={() => setSectionsOpen(false)} /></View>
            {tabs.map(item => <Button key={item.id} title={item.label} icon={item.icon} variant={tab === item.id ? "primary" : "secondary"} disabled={locked} onPress={() => { setSectionsOpen(false); navigateTab(item.id); }} />)}
            {props.onLocationHistory ? <Button title="Mi historial de ubicación" icon="location-outline" variant="secondary" disabled={locked} onPress={() => { setSectionsOpen(false); props.onLocationHistory?.(); }} /> : null}
            {/* Eliminar lo que el técnico creó y sigue pendiente; el servidor revisa si se puede y explica por qué no. */}
            {deletion ? <Button title="Eliminar trabajo" icon="trash-outline" variant="secondary" iconColor={palette.danger} textStyle={{ color: palette.danger }} disabled={locked || !online}
              onPress={() => { setSectionsOpen(false); setDeleting(true); }} /> : null}
            <Button title="Volver a mis asignaciones" icon="list-outline" variant="ghost" disabled={locked} onPress={() => { setSectionsOpen(false); leaveDetails(); }} />
          </ScrollView>
        </View></View>
      </PrivateModal> : null}
      <CameraPermissionGuide guide={cameraGuide} />
      {deleting && deletion ? <DeleteRecordDialog port={deletion.port} scope={deletion.scope} kind="work" name={plainText(work.title)} pendingCount={pendingRecordChanges(props.offline?.operations, group.id, work.id)}
        onClose={() => setDeleting(false)} onDeleted={() => { setDeleting(false); props.onDeleted?.(); }} /> : null}
      {editing && props.workEditor ? <PrivateModal visible animationType="slide" onRequestClose={() => editorBack.current?.()}>
        <CreationScreen editing={editing} backHandler={editorBack} user={props.workEditor.user} tenant={props.tenant} storageKey={storageKey} busy={busy} online={online && !hasPendingOperations}
          onBack={() => setEditing(null)} onLoadOptions={props.workEditor.options} onSave={props.workEditor.save} onSaved={async result => { await callbacks.current.workEditor?.saved(result); if (mounted.current) { setEditing(null); setMessage("Trabajo actualizado."); } }} />
      </PrivateModal> : null}
      {reopening ? <PrivateModal visible transparent animationType="fade" onRequestClose={() => { if (!locked) setReopening(false); }}><View style={styles.modalOverlay}><View style={[styles.modalCard, styles.modalContent]}>
        <SectionTitle title="¿Reabrir trabajo?" />
        <BodyText>Se conservarán las actividades, respuestas, archivos y horas ya registradas. Podrás continuar el trabajo y entregarlo nuevamente.</BodyText>
        <Button title="Confirmar reapertura" icon="refresh-outline" loading={locked} disabled={disabled || !online || staleReadOnly || hasPendingOperations || work.status !== "delivered"} onPress={() => void runAction("reopen", async () => {
          await draft.store.flush();
          if (reopened || callbacks.current.busy || !executionGates.current.online || executionGates.current.hasPendingOperations || callbacks.current.work.status !== "delivered" || callbacks.current.staleReadOnly || callbacks.current.offline === null || callbacks.current.offline?.authBlocked || callbacks.current.offline?.connection?.foreground === false || !(securityRef.current?.isUnlocked() ?? true) || !callbacks.current.onReopen) return;
          await callbacks.current.onReopen();
          if (mounted.current) { setReopened(true); setReopening(false); setMessage("Trabajo reabierto. Las horas anteriores se conservaron."); }
        })} />
        <Button title="Cancelar" variant="ghost" disabled={locked} onPress={() => setReopening(false)} />
        {operationError ? <Notice message={operationError} tone="error" /> : null}
      </View></View></PrivateModal> : null}
      {deliverySuccess}
      {completionDialog}
    </SafeAreaView>
  );
}