import { useEffect, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { Badge, BodyText, Button, Card, SectionTitle } from "../ui/components";
import { palette } from "../ui/theme";
import { Notice } from "../screens/workDetail/DetailUi";
import { appUpdateService, type AppUpdateService, type StoreCheck } from "./appUpdates";
import { installedHistory } from "./versionHistory";

type OtaState = "idle" | "checking" | "ready" | "none" | "failed";

function formatDate(value: string | Date): string {
  const date = typeof value === "string" ? new Date(`${value}T12:00:00`) : value;
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("es-CL", { day: "numeric", month: "short", year: "numeric" });
}

/** Ajustes → Versiones: la versión instalada, buscar una nueva (Google Play o ajuste por internet) y el historial. */
export function VersionsPanel({ disabled, service = appUpdateService }: { disabled?: boolean; service?: AppUpdateService }) {
  const version = service.installedVersion();
  const code = service.installedVersionCode();
  const ota = service.otaInfo();
  const [store, setStore] = useState<StoreCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const [otaState, setOtaState] = useState<OtaState>("idle");
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const active = useRef(true);
  useEffect(() => () => { active.current = false; }, []);
  const web = Platform.OS === "web";

  async function check(): Promise<void> {
    if (checking) return;
    setChecking(true); setMessage(null); setOtaState(ota.enabled ? "checking" : "idle");
    const [storeResult, otaResult] = await Promise.all([
      service.checkStore(),
      ota.enabled ? service.fetchOta().then(ready => ready ? "ready" as const : "none" as const).catch(() => "failed" as const) : Promise.resolve("idle" as const),
    ]);
    if (!active.current) return;
    setStore(storeResult); setOtaState(otaResult); setChecking(false);
  }

  async function update(): Promise<void> {
    setStarting(true); setMessage(null);
    const started = await service.startStoreUpdate();
    if (!active.current) return;
    setStarting(false);
    if (!started) setMessage("Google Play no abrió la actualización. Puedes actualizar desde la ficha de la app.");
  }

  const available = store?.status === "checked" && (store.info.available || store.info.inProgress) ? store.info : null;
  const upToDate = store?.status === "checked" && !available;
  return <View style={styles.stack}>
    <Card style={styles.stack}>
      <SectionTitle title="Versión instalada" />
      <View style={styles.versionRow}>
        <View style={styles.versionText}>
          <Text style={styles.versionNumber}>{version ? `Versión ${version}` : "Versión no disponible"}</Text>
          {code ? <Text style={styles.caption}>Compilación {code}</Text> : null}
          {ota.updateId && ota.createdAt ? <Text style={styles.caption}>Con ajuste por internet del {formatDate(ota.createdAt)}</Text> : null}
        </View>
        {available ? <Badge label="Versión nueva" tone="warning" /> : upToDate ? <Badge label="Al día" tone="success" /> : null}
      </View>
      {web ? <BodyText>En el navegador siempre se usa la versión más reciente.</BodyText> : <>
        <Button title="Buscar actualizaciones" icon="refresh-outline" variant="secondary" loading={checking} disabled={disabled || starting} onPress={() => { void check(); }} />
        {available ? <View style={styles.stack}>
          <Notice tone="warning" message={available.inProgress ? "La actualización ya está en curso. Continúa para terminar de instalarla." : "Hay una versión nueva en Google Play."} />
          {available.inAppAllowed ? <Button title="Actualizar desde la app" icon="download-outline" loading={starting} disabled={disabled} onPress={() => { void update(); }} /> : null}
          <Button title="Abrir Google Play" icon="logo-google-playstore" variant={available.inAppAllowed ? "ghost" : "primary"} disabled={disabled || starting} onPress={() => { void service.openStore().catch(() => undefined); }} />
        </View> : null}
        {upToDate ? <Notice tone="success" message="Tienes la última versión publicada en Google Play." /> : null}
        {store?.status === "unsupported" ? <View style={styles.stack}>
          <BodyText>Esta instalación no se revisa con Google Play (por ejemplo, si se instaló con el código QR). Abre Google Play para ver si hay una versión nueva.</BodyText>
          <Button title="Abrir Google Play" icon="logo-google-playstore" variant="ghost" disabled={disabled} onPress={() => { void service.openStore().catch(() => undefined); }} />
        </View> : null}
        {store?.status === "failed" ? <Notice tone="error" message={`No se pudo consultar Google Play. Revisa tu conexión e inténtalo de nuevo. (${store.message})`} /> : null}
        {otaState === "ready" ? <View style={styles.stack}>
          <Notice tone="success" message="Se descargó un ajuste de esta versión. Reinicia la app para aplicarlo; no se pierden tus pendientes." />
          <Button title="Reiniciar y aplicar" icon="reload-outline" disabled={disabled} onPress={() => { void service.applyOta().catch(() => setMessage("No se pudo reiniciar. Cierra y vuelve a abrir la app.")); }} />
        </View> : null}
        {otaState === "failed" ? <Text style={styles.caption}>No se pudieron revisar los ajustes por internet.</Text> : null}
        {message ? <Text accessibilityRole="alert" style={styles.error}>{message}</Text> : null}
      </>}
    </Card>
    <Card style={styles.stack}>
      <SectionTitle title="Historial de versiones" subtitle="Novedades de cada versión publicada." />
      {installedHistory(version).map(entry => <View key={entry.version} style={styles.entry}>
        <View style={styles.entryHeader}>
          <Text style={styles.entryVersion}>Versión {entry.version}</Text>
          {entry.version === version ? <Badge label="Instalada" tone="teal" /> : null}
          <Text style={styles.entryDate}>{formatDate(entry.date)}</Text>
        </View>
        {entry.notes.map(note => <View key={note} style={styles.note}><Text style={styles.bullet}>•</Text><Text style={styles.noteText}>{note}</Text></View>)}
      </View>)}
    </Card>
  </View>;
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  versionRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  versionText: { flex: 1, minWidth: 0, gap: 2 },
  versionNumber: { fontSize: 20, lineHeight: 26, fontWeight: "800", color: palette.heading },
  caption: { fontSize: 13, lineHeight: 18, color: palette.textSecondary },
  error: { color: palette.danger, lineHeight: 22 },
  entry: { gap: 6, paddingTop: 10, borderTopWidth: 1, borderTopColor: palette.border },
  entryHeader: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  entryVersion: { fontSize: 15, lineHeight: 20, fontWeight: "800", color: palette.text },
  entryDate: { marginLeft: "auto", fontSize: 12, color: palette.textMuted },
  note: { flexDirection: "row", gap: 8, paddingRight: 4 },
  bullet: { color: palette.primary, fontWeight: "800", lineHeight: 20 },
  noteText: { flex: 1, minWidth: 0, fontSize: 14, lineHeight: 20, color: palette.textSecondary },
});
