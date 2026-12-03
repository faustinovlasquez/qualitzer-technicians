# Actualización 1.0.164 (gateway 1.0.57, sin cambios)

Mantiene todo lo de la [1.0.163](ACTUALIZACION-1.0.163.md) y corrige:

- **"No se pudieron cargar tus tareas / OFFLINE_CACHE_ENTRY_TOO_LARGE".** La app guardaba cada trabajo tres veces en la copia
  local del día, y con muchos mantenimientos asignados pasaba el límite de 16 MB. Ahora lo guarda una sola vez.
- Si aun así un día no cabe, las tareas se muestran igual; ese día queda sin copia nueva para usar sin conexión.

Instalar sobre la versión anterior, sin desinstalar ni borrar datos: se conservan los pendientes por enviar.

## Servidor

Sin cambios: no requiere servidor, pasarela ni migraciones nuevas.

## Notas de la versión para Google Play

<es-419>
Corrección: la jornada vuelve a cargar cuando tienes muchos mantenimientos asignados.
</es-419>
