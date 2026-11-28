import { Ionicons } from "@expo/vector-icons";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import type { CustomerAccess, CustomerEquipment, CustomerEquipmentList } from "../../domain/models";
import { CUSTOMER_ROLE_LABEL } from "../../domain/customerAccount";
import { PrivateModal as Modal } from "../../security/DeviceSecurityContext";
import { Badge, Brand, Button, EmptyState, type BadgeTone } from "../../ui/components";
import { palette, radius, theme, typography } from "../../ui/theme";
import type { Tenant } from "../../domain/models";

/**
 * Pantallas de las personas de un cliente (Plan-mantenimientos-cliente.md, etapa 9): elegir cliente al entrar (si
 * trabaja con varios), cambiarlo desde el encabezado y la pantalla «Equipos».
 */

function CustomerRow({ access, active, onPress, disabled }: { access: CustomerAccess; active: boolean; onPress: () => void; disabled?: boolean }) {
  const initials = access.customerName.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]?.toUpperCase() ?? "").join("") || "C";
  return <Pressable accessibilityRole="button" accessibilityLabel={`Trabajar con ${access.customerName}, ${CUSTOMER_ROLE_LABEL[access.role]}`}
    accessibilityState={{ selected: active, disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => [styles.option, active && styles.optionActive, pressed && styles.pressed]}>
    <View style={styles.initials}><Text style={styles.initialsText}>{initials}</Text></View>
    <View style={styles.rowText}>
      <Text style={styles.optionName} numberOfLines={2}>{access.customerName}</Text>
      <View style={styles.roleRow}>
        <Ionicons name={access.role === "ADMIN" ? "shield-checkmark-outline" : "construct-outline"} size={13} color={palette.textSecondary} accessible={false} />
        <Text style={styles.caption}>{CUSTOMER_ROLE_LABEL[access.role]}</Text>
      </View>
    </View>
    <Ionicons name={active ? "checkmark-circle" : "chevron-forward"} size={active ? 22 : 18} color={active ? palette.primary : palette.textMuted} accessible={false} />
  </Pressable>;
}

/** Al entrar, si la persona trabaja con varios clientes, elige con cuál. */
export function CustomerPickerScreen({ tenant, name, access, busy, onSelect, onLogout }: {
  tenant: Tenant; name: string; access: CustomerAccess[]; busy: boolean; onSelect: (customerId: number) => void; onLogout: () => void;
}) {
  return <ScrollView contentContainerStyle={styles.pickerContent}>
    <Brand tenant={tenant} compact />
    <View style={styles.pickerHeader}>
      <Text style={styles.overline}>HOLA, {name.toUpperCase()}</Text>
      <Text accessibilityRole="header" style={styles.pickerTitle}>¿Con qué cliente vas a trabajar?</Text>
      <Text style={styles.body}>Verás solo los mantenimientos y equipos de ese cliente. Puedes cambiarlo cuando quieras desde el encabezado.</Text>
    </View>
    {access.length === 0
      ? <EmptyState icon="business-outline" title="Sin clientes activos" message="Tu acceso no está vigente en ningún cliente. Pídele a la empresa que lo revise." />
      : <View style={styles.list}>{access.map((item) => <CustomerRow key={item.customerId} access={item} active={false} disabled={busy} onPress={() => onSelect(item.customerId)} />)}</View>}
    <Button title="Cerrar sesión" icon="log-out-outline" variant="ghost" disabled={busy} onPress={onLogout} />
  </ScrollView>;
}

/** Encabezado: cliente activo; si hay más de uno, permite cambiarlo. */
export function CustomerSwitcher({ access, customerId, busy, onSelect }: { access: CustomerAccess[]; customerId: number | null; busy: boolean; onSelect: (customerId: number) => void }) {
  const [open, setOpen] = useState(false);
  const current = access.find((item) => item.customerId === customerId) ?? null;
  const many = access.length > 1;
  return <>
    <Pressable testID="customer-switcher" accessibilityRole="button" accessibilityLabel={`Cliente: ${current?.customerName ?? "sin elegir"}${many ? ". Cambiar cliente" : ""}`}
      disabled={busy} hitSlop={4} onPress={() => setOpen(true)} style={({ pressed }) => [styles.trigger, pressed && styles.pressed]}>
      <Ionicons name="business" size={16} color={palette.primary} accessible={false} />
      <View style={styles.triggerText}>
        <Text style={styles.triggerName} numberOfLines={1}>{current?.customerName ?? "Elegir cliente"}</Text>
        {current ? <Text style={styles.triggerRole} numberOfLines={1}>{CUSTOMER_ROLE_LABEL[current.role]}</Text> : null}
      </View>
      {many ? <Ionicons name="chevron-down" size={14} color={palette.textSecondary} accessible={false} /> : null}
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel="Cerrar" onPress={() => setOpen(false)} />
        <View style={styles.dialog} accessibilityViewIsModal>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>Cliente</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Cerrar" hitSlop={8} onPress={() => setOpen(false)}><Ionicons name="close" size={22} color={palette.textSecondary} /></Pressable>
          </View>
          <Text style={styles.caption}>{many ? "Elige con qué cliente trabajar. Se muestran sus mantenimientos y equipos." : "Trabajas con este cliente."}</Text>
          <ScrollView style={styles.dialogList}>
            {access.map((item) => <CustomerRow key={item.customerId} access={item} active={item.customerId === customerId} disabled={busy}
              onPress={() => { if (item.customerId !== customerId) onSelect(item.customerId); setOpen(false); }} />)}
          </ScrollView>
        </View>
      </View>
    </Modal>
  </>;
}

const STATUS: Record<CustomerEquipment["status"], { label: string; tone: BadgeTone }> = {
  ACTIVE: { label: "Arrendado", tone: "success" },
  SUSPENDED: { label: "Suspendido", tone: "warning" },
  APPROVED: { label: "Por entregar", tone: "info" },
  FINISHED: { label: "Devuelto", tone: "neutral" },
};

const number = (value: number): string => new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 }).format(value);
const shortDate = (value: string | null): string | null => {
  if (!value) return null;
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", year: "numeric" }).format(date);
};

function readingText(item: CustomerEquipment): string | null {
  const reading = item.lastReading;
  if (!reading) return null;
  const parts = [reading.hourmeter != null ? `${number(reading.hourmeter)} h` : null, reading.odometer != null ? `${number(reading.odometer)} km` : null].filter(Boolean);
  if (parts.length === 0) return null;
  const date = shortDate(reading.date);
  return `${parts.join(" · ")}${date ? ` · ${date}` : ""}`;
}

function EquipmentCard({ item, expanded, onToggle }: { item: CustomerEquipment; expanded: boolean; onToggle: () => void }) {
  const [imageFailed, setImageFailed] = useState(false);
  const status = STATUS[item.status];
  const model = [item.typeName, item.manufacturerName, item.modelName].filter(Boolean).join(" · ");
  const reading = readingText(item);
  return <Pressable accessibilityRole="button" accessibilityLabel={`${item.label}. ${status.label}. ${expanded ? "Ocultar ficha" : "Ver ficha"}`} accessibilityState={{ expanded }}
    onPress={onToggle} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
    <View style={styles.cardTop}>
      {item.imageUrl && !imageFailed
        ? <Image source={{ uri: item.imageUrl }} style={styles.photo} resizeMode="cover" onError={() => setImageFailed(true)} accessible={false} />
        : <View style={[styles.photo, styles.photoEmpty]}><Ionicons name="construct-outline" size={24} color={palette.textMuted} accessible={false} /></View>}
      <View style={styles.rowText}>
        <Text style={styles.cardTitle} numberOfLines={1}>{item.label}</Text>
        {model ? <Text style={styles.caption} numberOfLines={2}>{model}</Text> : null}
        <View style={styles.badges}><Badge label={status.label} tone={status.tone} />{item.reference ? <Text style={styles.reference}>{item.reference}</Text> : null}</View>
      </View>
      <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={18} color={palette.textMuted} accessible={false} />
    </View>
    {item.worksiteName ? <View style={styles.line}><Ionicons name="location-outline" size={14} color={palette.textSecondary} accessible={false} /><Text style={styles.lineText} numberOfLines={expanded ? 3 : 1}>{item.worksiteName}</Text></View> : null}
    {reading ? <View style={styles.line}><Ionicons name="speedometer-outline" size={14} color={palette.textSecondary} accessible={false} /><Text style={styles.lineText}>{reading}</Text></View> : null}
    {expanded ? <View style={styles.details}>
      {item.worksiteAddress ? <Detail label="Dirección de la faena" value={item.worksiteAddress} /> : null}
      {item.identification ? <Detail label="Patente / identificación" value={item.identification} /> : null}
      {item.internalNumber ? <Detail label="N° interno" value={item.internalNumber} /> : null}
      {shortDate(item.since) ? <Detail label={item.status === "APPROVED" ? "Aprobado" : "Desde"} value={shortDate(item.since) ?? ""} /> : null}
      {item.implements.length > 0 ? <Detail label="Implementos" value={item.implements.join(", ")} /> : null}
    </View> : null}
  </Pressable>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <View style={styles.detail}><Text style={styles.detailLabel}>{label}</Text><Text style={styles.detailValue}>{value}</Text></View>;
}

/** «Equipos»: lista simple de los equipos del cliente elegido, con su ficha básica. */
export function CustomerEquipmentScreen({ port, customerId, customerName, online }: {
  port: { customerEquipment?: (customerId: number) => Promise<CustomerEquipmentList> } | null | undefined;
  customerId: number; customerName: string | null; online: boolean;
}) {
  const [items, setItems] = useState<CustomerEquipment[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);
  // Cliente de la última consulta: si se cambia de cliente mientras carga, la respuesta anterior se descarta.
  const current = useRef(customerId);
  current.current = customerId;
  const load = useCallback(async () => {
    if (!port?.customerEquipment) { setItems([]); return; }
    const requested = customerId;
    setLoading(true); setError(null);
    try {
      const list = (await port.customerEquipment(requested)).items;
      if (current.current === requested) setItems(list);
    } catch {
      if (current.current === requested) setError(online ? "No se pudieron cargar los equipos. Desliza hacia abajo para intentar de nuevo." : "Sin conexión: los equipos se cargan cuando vuelvas a tener señal.");
    } finally { if (current.current === requested) setLoading(false); }
  }, [port, customerId, online]);
  useEffect(() => { setItems(null); void load(); }, [customerId]);
  const visible = useMemo(() => {
    const text = query.trim().toLowerCase();
    const list = items ?? [];
    if (!text) return list;
    return list.filter((item) => [item.label, item.typeName, item.manufacturerName, item.modelName, item.worksiteName, item.reference]
      .some((value) => (value ?? "").toLowerCase().includes(text)));
  }, [items, query]);
  const counts = useMemo(() => ({ active: (items ?? []).filter((item) => item.status === "ACTIVE" || item.status === "SUSPENDED").length,
    pending: (items ?? []).filter((item) => item.status === "APPROVED").length }), [items]);
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"
    refreshControl={<RefreshControl refreshing={loading && items !== null} onRefresh={() => void load()} tintColor={palette.primary} colors={[palette.primary]} progressBackgroundColor={palette.surface} />}>
    <View style={styles.screenHeader}>
      <Text style={styles.overline}>{(customerName ?? "Cliente").toUpperCase()}</Text>
      <Text accessibilityRole="header" style={styles.screenTitle}>Equipos</Text>
      {items ? <Text style={styles.caption}>{`${counts.active} arrendado${counts.active === 1 ? "" : "s"}${counts.pending > 0 ? ` · ${counts.pending} por entregar` : ""}`}</Text> : null}
    </View>
    {items && items.length > 3 ? <View style={styles.search}>
      <Ionicons name="search-outline" size={18} color={palette.textMuted} accessible={false} />
      <TextInput accessibilityLabel="Buscar equipo" placeholder="Buscar por equipo, modelo o faena" placeholderTextColor={palette.textMuted} value={query} onChangeText={setQuery}
        autoCapitalize="none" autoCorrect={false} style={styles.searchInput} selectionColor={palette.primary} />
    </View> : null}
    {error ? <View style={styles.notice}><Ionicons name="alert-circle-outline" size={18} color={palette.amber} accessible={false} /><Text style={styles.noticeText}>{error}</Text></View> : null}
    {items === null ? <ActivityIndicator style={styles.loader} color={palette.primary} />
      : visible.length === 0 ? <EmptyState icon="construct-outline" title={query ? "Sin resultados" : "Sin equipos"} message={query ? "Ningún equipo coincide con la búsqueda." : "Este cliente aún no tiene equipos arrendados o por entregar dentro de tu acceso."} />
      : visible.map((item) => <EquipmentCard key={`${item.equipmentId}-${item.reference ?? ""}`} item={item} expanded={expanded === item.equipmentId}
        onToggle={() => setExpanded(expanded === item.equipmentId ? null : item.equipmentId)} />)}
  </ScrollView>;
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.8 },
  rowText: { flex: 1, minWidth: 0 },
  caption: { ...typography.caption, color: palette.textSecondary },
  body: { ...typography.body, color: palette.textSecondary },
  overline: { ...typography.overline, fontSize: 10, color: palette.primary },
  pickerContent: { flexGrow: 1, gap: 20, padding: 24, paddingTop: 40, backgroundColor: palette.background },
  pickerHeader: { gap: 8 },
  pickerTitle: { ...typography.title, color: palette.heading },
  list: { gap: 10 },
  option: { flexDirection: "row", alignItems: "center", gap: 12, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface },
  optionActive: { borderColor: palette.primaryBorder, backgroundColor: palette.primarySoft },
  optionName: { fontSize: 16, lineHeight: 21, fontWeight: "800", color: palette.text },
  roleRow: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 },
  initials: { width: 42, height: 42, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: palette.navy },
  initialsText: { color: palette.white, fontWeight: "800", fontSize: 15 },
  trigger: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: 190, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: palette.primarySoft, borderWidth: 1, borderColor: palette.primaryBorder },
  triggerText: { flexShrink: 1, minWidth: 0 },
  triggerName: { fontSize: 13, lineHeight: 16, fontWeight: "800", color: palette.text },
  triggerRole: { fontSize: 10, lineHeight: 13, fontWeight: "600", color: palette.textSecondary },
  overlay: { flex: 1, backgroundColor: "rgba(18,44,58,0.55)", justifyContent: "center", padding: 20 },
  dialog: { width: "100%", maxWidth: 440, maxHeight: "85%", alignSelf: "center", gap: 12, padding: 18, borderRadius: radius.lg, backgroundColor: palette.surface, ...theme.shadow },
  dialogList: { flexGrow: 0 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { ...typography.heading, color: palette.text },
  content: { gap: 12, padding: 16, paddingBottom: 32 },
  screenHeader: { gap: 2, marginBottom: 4 },
  screenTitle: { ...typography.title, color: palette.heading },
  search: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12, borderRadius: radius.md, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface },
  searchInput: { flex: 1, minHeight: 44, fontSize: 15, color: palette.text },
  loader: { marginTop: 32 },
  card: { gap: 8, padding: 14, borderRadius: radius.md, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface },
  cardTop: { flexDirection: "row", alignItems: "center", gap: 12 },
  cardTitle: { fontSize: 16, lineHeight: 21, fontWeight: "800", color: palette.text },
  photo: { width: 56, height: 56, borderRadius: 12, backgroundColor: palette.track },
  photoEmpty: { alignItems: "center", justifyContent: "center" },
  badges: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 6, marginTop: 4 },
  reference: { ...typography.caption, color: palette.textMuted, fontVariant: ["tabular-nums"] },
  line: { flexDirection: "row", alignItems: "center", gap: 6 },
  lineText: { flex: 1, ...typography.caption, color: palette.textSecondary },
  details: { gap: 8, paddingTop: 8, borderTopWidth: 1, borderColor: palette.border },
  detail: { gap: 1 },
  detailLabel: { fontSize: 11, lineHeight: 14, fontWeight: "700", color: palette.textMuted, textTransform: "uppercase", letterSpacing: 0.6 },
  detailValue: { fontSize: 14, lineHeight: 20, fontWeight: "600", color: palette.text },
  notice: { flexDirection: "row", gap: 8, padding: 10, borderRadius: radius.sm, backgroundColor: palette.amberSoft },
  noticeText: { flex: 1, ...typography.caption, color: palette.amber, fontWeight: "600" },
});
