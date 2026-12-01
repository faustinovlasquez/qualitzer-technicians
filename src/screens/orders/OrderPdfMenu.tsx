import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { OrderPdfAction, OrderPdfResult } from "../../domain/TechnicianRepository";
import { PrivateModal as Modal } from "../../security/DeviceSecurityContext";
import type { IconName } from "../../ui/components";
import { palette, radius, typography } from "../../ui/theme";

export interface OrderPdfMenuProps {
  /** Código de la orden que se muestra en el título (por ejemplo OT-PRE-0364). */
  code: string;
  /** Sin conexión no se puede generar el PDF: las opciones quedan desactivadas con el aviso. */
  online: boolean;
  onAction: (action: OrderPdfAction) => Promise<OrderPdfResult>;
  onClose: () => void;
}

const OPTIONS: Array<{ action: OrderPdfAction; icon: IconName; label: string; detail: string; busy: string }> = [
  { action: "view", icon: "eye-outline", label: "Ver PDF", detail: "Abre el informe en el visor del teléfono", busy: "Generando el PDF…" },
  { action: "save", icon: "download-outline", label: "Descargar PDF", detail: "Guárdalo en una carpeta del teléfono, por ejemplo Descargas", busy: "Descargando el PDF…" },
  { action: "share", icon: "share-social-outline", label: "Compartir PDF", detail: "Envíalo por WhatsApp, correo u otra aplicación", busy: "Preparando el PDF…" },
];

function message(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "No se pudo obtener el PDF. Inténtalo de nuevo.";
}

/** Menú inferior con el informe PDF de la orden: verlo, descargarlo o compartirlo. */
export function OrderPdfMenu({ code, online, onAction, onClose }: OrderPdfMenuProps) {
  const [running, setRunning] = useState<OrderPdfAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);

  function run(action: OrderPdfAction): void {
    if (running || !online) return;
    setRunning(action); setError(null); setSaved(false);
    void onAction(action).then((result) => {
      if (!mounted.current) return;
      setRunning(null);
      if (result === "cancelled") return;
      if (action === "save") setSaved(true); else onClose();
    }, (failure: unknown) => {
      if (!mounted.current) return;
      setRunning(null); setError(message(failure));
    });
  }

  const close = () => { if (!running) onClose(); };
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <View style={styles.overlay}>
      <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Cerrar" onPress={close} />
      <View style={styles.sheet} accessibilityViewIsModal testID="order-pdf-menu">
        <View style={styles.handle} />
        <View style={styles.head}>
          <View style={styles.grow}>
            <Text style={styles.title} accessibilityRole="header">Informe PDF</Text>
            <Text style={styles.subtitle} numberOfLines={1}>{code}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" hitSlop={10} disabled={Boolean(running)} onPress={close} style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
            <Ionicons name="close" size={20} color={palette.textSecondary} accessible={false} />
          </Pressable>
        </View>
        {!online ? <View style={[styles.notice, styles.noticeWarning]}>
          <Ionicons name="cloud-offline-outline" size={18} color={palette.amber} accessible={false} />
          <Text style={[styles.noticeText, { color: palette.amber }]}>Necesitas conexión a internet para generar el PDF.</Text>
        </View> : null}
        {OPTIONS.map((option) => {
          const active = running === option.action;
          const disabled = !online || (running !== null && !active);
          return <Pressable key={option.action} accessibilityRole="button" accessibilityLabel={option.label} accessibilityState={{ disabled, busy: active }}
            disabled={disabled || active} onPress={() => run(option.action)} testID={`order-pdf-${option.action}`}
            style={({ pressed }) => [styles.option, pressed && styles.pressed, disabled && styles.disabled]}>
            <View style={styles.icon}>
              {active ? <ActivityIndicator size="small" color={palette.primary} /> : <Ionicons name={option.icon} size={20} color={palette.primary} accessible={false} />}
            </View>
            <View style={styles.grow}>
              <Text style={styles.label}>{option.label}</Text>
              <Text style={styles.detail}>{active ? option.busy : option.detail}</Text>
            </View>
          </Pressable>;
        })}
        {saved ? <View style={[styles.notice, styles.noticeSuccess]} accessibilityLiveRegion="polite">
          <Ionicons name="checkmark-circle" size={18} color={palette.success} accessible={false} />
          <Text style={[styles.noticeText, { color: palette.success }]}>PDF guardado en la carpeta que elegiste.</Text>
        </View> : null}
        {error ? <View style={[styles.notice, styles.noticeError]} accessibilityLiveRegion="polite">
          <Ionicons name="alert-circle" size={18} color={palette.danger} accessible={false} />
          <Text style={[styles.noticeText, { color: palette.danger }]}>{error}</Text>
        </View> : null}
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(15,23,42,0.5)" },
  sheet: { gap: 4, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 24, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, backgroundColor: palette.surface },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: palette.border, marginBottom: 6 },
  head: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 },
  title: { fontSize: 17, fontWeight: "800", color: palette.heading },
  subtitle: { ...typography.caption, color: palette.textSecondary, fontWeight: "700" },
  close: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: palette.track },
  option: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10, paddingHorizontal: 4, borderRadius: radius.md },
  icon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: palette.primarySoft },
  label: { fontSize: 15, fontWeight: "700", color: palette.heading },
  detail: { ...typography.caption, color: palette.textSecondary },
  notice: { flexDirection: "row", alignItems: "flex-start", gap: 8, padding: 10, borderRadius: radius.sm, marginTop: 4 },
  noticeWarning: { backgroundColor: palette.amberSoft },
  noticeSuccess: { backgroundColor: palette.successSoft },
  noticeError: { backgroundColor: palette.dangerSoft },
  noticeText: { ...typography.caption, flex: 1 },
  grow: { flex: 1, minWidth: 0 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.45 },
});
