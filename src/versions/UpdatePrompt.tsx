import { useEffect, useRef, useState } from "react";
import { Modal, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { Button } from "../ui/components";
import { palette } from "../ui/theme";
import { appUpdateService, type AppUpdateService, type StoreUpdateInfo } from "./appUpdates";
import { parseSnooze, shouldShowUpdatePrompt, SNOOZE_STORAGE_KEY, snoozeFor } from "./updateRules";

// Sesiones ya revisadas en esta ejecución de la app: no se consulta Google Play en cada cambio de pantalla.
const checkedSessions = new Set<string>();
// Se vio la pantalla de inicio de sesión: la próxima sesión viene de un login (no de abrir la app con la sesión guardada).
let signedOutSeen = false;

/** Va en la raíz de la app (se monta también sin sesión) para saber si la sesión nueva viene de iniciar sesión. */
export function useLoginTracking(sessionKey: string | null, restoring: boolean): void {
  useEffect(() => { if (sessionKey === null && !restoring) signedOutSeen = true; }, [sessionKey, restoring]);
}

/**
 * Aviso de versión nueva: al iniciar sesión (y al abrir la app con la sesión guardada) se consulta Google Play.
 * Si hay una versión más nueva se ofrece actualizar sin salir de la app o abrir Google Play.
 */
export function UpdatePrompt({ sessionKey, enabled, onVisibleChange, service = appUpdateService }: {
  /** Identifica la sesión actual (null sin sesión). */
  sessionKey: string | null;
  /** Solo con la sesión lista y sin otra pantalla encima. */
  enabled: boolean;
  onVisibleChange?: (visible: boolean) => void;
  service?: AppUpdateService;
}) {
  // Resultado de la revisión de la sesión actual; se muestra cuando la app queda libre (sin cargas ni otras pantallas).
  const [found, setFound] = useState<{ sessionKey: string; info: StoreUpdateInfo } | null>(null);
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const info = found && found.sessionKey === sessionKey ? found.info : null;
  const [shown, setShown] = useState(false);
  useEffect(() => { if (info && enabled) setShown(true); if (!info) setShown(false); }, [info, enabled]);
  const visible = info !== null && shown;
  useEffect(() => { onVisibleChange?.(visible); }, [visible]);

  useEffect(() => {
    if (!enabled || !sessionKey || checkedSessions.has(sessionKey)) return;
    checkedSessions.add(sessionKey);
    const fromLogin = signedOutSeen;
    signedOutSeen = false;
    void (async () => {
      const result = await service.checkStore();
      if (result.status !== "checked") return;
      const snooze = parseSnooze(await AsyncStorage.getItem(SNOOZE_STORAGE_KEY).catch(() => null));
      if (mounted.current && shouldShowUpdatePrompt(result.info, service.installedVersionCode(), snooze, Date.now(), fromLogin)) setFound({ sessionKey, info: result.info });
    })().catch(() => { /* Sin conexión con Google Play: se revisa en la próxima apertura. */ });
  }, [enabled, sessionKey]);

  if (!visible || !info) return null;
  const close = () => { setFound(null); setFailed(false); };

  const later = () => {
    if (starting) return;
    void AsyncStorage.setItem(SNOOZE_STORAGE_KEY, JSON.stringify(snoozeFor(info, Date.now()))).catch(() => undefined);
    close();
  };
  async function update(): Promise<void> {
    if (!info) return;
    setStarting(true); setFailed(false);
    const started = info.inAppAllowed ? await service.startStoreUpdate() : false;
    if (!mounted.current) return;
    setStarting(false);
    if (started) { close(); return; }
    setFailed(true);
  }

  return <Modal visible transparent animationType="fade" onRequestClose={later}>
    <View style={styles.overlay}>
      <View style={styles.card} accessibilityViewIsModal>
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.icon}><Ionicons name="rocket" size={30} color={palette.primary} /></View>
          <Text accessibilityRole="header" style={styles.title}>Hay una versión nueva</Text>
          <Text style={styles.text}>{info.inProgress ? "La actualización de Qualitzer operaciones quedó a medio instalar. Continúa para terminarla."
            : "Ya está disponible una versión nueva de Qualitzer operaciones en Google Play, con mejoras y correcciones."}</Text>
          <Text style={styles.hint}>{info.inAppAllowed ? "Se descarga e instala desde aquí; la app se vuelve a abrir sola. Tus pendientes no se pierden."
            : "Se abrirá Google Play para que la actualices."}</Text>
          {failed ? <Text accessibilityRole="alert" style={styles.error}>No se pudo iniciar la actualización desde la app. Ábrela en Google Play.</Text> : null}
          {info.inAppAllowed && !failed ? <Button title="Actualizar ahora" icon="download-outline" loading={starting} onPress={() => { void update(); }} />
            : <Button title="Abrir Google Play" icon="logo-google-playstore" onPress={() => { void service.openStore().catch(() => undefined); close(); }} />}
          <Button title="Más tarde" variant="ghost" disabled={starting} onPress={later} />
        </ScrollView>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: "rgba(15, 23, 42, 0.55)", justifyContent: "center", padding: 20 },
  card: { width: "100%", maxWidth: 480, maxHeight: "88%", alignSelf: "center", borderRadius: 20, backgroundColor: palette.surface, overflow: "hidden" },
  content: { padding: 22, gap: 14, alignItems: "stretch" },
  icon: { alignSelf: "center", width: 60, height: 60, borderRadius: 30, backgroundColor: palette.primarySoft, alignItems: "center", justifyContent: "center" },
  title: { color: palette.text, fontSize: 22, fontWeight: "800", textAlign: "center" },
  text: { color: palette.textSecondary, fontSize: 15, lineHeight: 21, textAlign: "center" },
  hint: { color: palette.textMuted, fontSize: 13, lineHeight: 18, textAlign: "center" },
  error: { color: palette.danger, lineHeight: 20, textAlign: "center" },
});
