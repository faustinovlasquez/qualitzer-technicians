/**
 * Historial de versiones que se muestra en Ajustes → Versiones. Va dentro de la app, así se ve también sin conexión.
 * Al publicar una versión nueva se agrega su entrada al inicio (una prueba exige que exista la de app.json).
 * Los textos son los mismos de las notas de Google Play (docs/ACTUALIZACION-x.md).
 */
export interface AppVersionEntry {
  version: string;
  /** Fecha de publicación (AAAA-MM-DD). */
  date: string;
  notes: string[];
}

export const VERSION_HISTORY: readonly AppVersionEntry[] = [
  { version: "1.0.164", date: "2026-12-03", notes: ["Corrección: la jornada vuelve a cargar cuando tienes muchos mantenimientos asignados."] },
  { version: "1.0.163", date: "2026-11-30", notes: [
    "Al entregar un mantenimiento, el cliente puede firmar junto con el técnico.",
    "Ve, descarga o comparte el informe PDF de la orden de trabajo desde el botón Más de la tarjeta del mantenimiento.",
    "Los avisos de mantenimientos y solicitudes llegan a tus notificaciones.",
    "Nueva sección Versiones en Ajustes y aviso cuando hay una versión nueva para actualizar desde la app.",
  ] },
  { version: "1.0.162", date: "2026-11-30", notes: ["Mejoras visuales al crear un mantenimiento y correcciones menores."] },
  { version: "1.0.161", date: "2026-11-28", notes: ["Corrección: las personas de un cliente ya no ven un aviso de error al abrir la app."] },
  { version: "1.0.160", date: "2026-11-28", notes: [
    "Las personas de tus clientes pueden trabajar sus mantenimientos desde la app.",
    "Nueva pantalla Equipos para las personas de un cliente.",
    "Cada trabajo muestra quién lo hizo.",
  ] },
  { version: "1.0.159", date: "2026-11-25", notes: [
    "Ve y edita la información del mantenimiento: análisis de la falla y otros activos afectados.",
    "Agrega productos al mantenimiento desde la app.",
    "Clasifica cada trabajo con tipo de trabajo, acción y motivo de intervención.",
    "Correcciones: una OT de la que te quitaste ya no queda en tu jornada.",
  ] },
  { version: "1.0.158", date: "2026-11-19", notes: [
    "Crea mantenimientos preventivos, rutinarios y de checklist desde la app.",
    "En un preventivo, agrega los ítems de la pauta del equipo como trabajos.",
    "Ahora puedes quitar a un técnico de un trabajo aunque sea responsable de toda la mantención.",
  ] },
  { version: "1.0.156", date: "2026-11-16", notes: [
    "El checklist es más rápido: guardar respuestas y fotos ya no detiene la pantalla.",
    "Toma y administra las fotos de cada paso sin salir del paso.",
    "Ahora puedes volver a agregar un checklist que se había quitado del trabajo.",
  ] },
  { version: "1.0.155", date: "2026-11-14", notes: [
    "Las respuestas confirmadas del checklist ya no quedan como borrador y puedes entregar el trabajo sin problemas.",
  ] },
  { version: "1.0.153", date: "2026-11-12", notes: ["Las fotos ocupan menos espacio y se suben más rápido."] },
];

/** Compara versiones "1.2.3": negativo si a es anterior, 0 si son iguales, positivo si a es posterior. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Versiones hasta la instalada (las posteriores aún no las tiene este teléfono), de la más nueva a la más antigua. */
export function installedHistory(current: string | null | undefined): AppVersionEntry[] {
  return VERSION_HISTORY.filter(entry => !current || compareVersions(entry.version, current) <= 0);
}
