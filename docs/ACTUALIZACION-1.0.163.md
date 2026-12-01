# Actualización 1.0.163 (gateway 1.0.57)

Mantiene todo lo de la [1.0.162](ACTUALIZACION-1.0.162.md) y agrega:

- **Firma del cliente al entregar un mantenimiento.** Debajo de la firma del técnico hay un recuadro opcional con el nombre de
  quien recibe y su firma. Van juntos: si se llena uno solo, la app avisa. Se guarda como firma del cliente (igual que la
  entrega desde la web). La app solo muestra el recuadro con la pasarela 1.0.56 o posterior.
- **Informe PDF de la OT.** El botón "Más" al final de la tarjeta del mantenimiento (Mi jornada) y el ícono del detalle abren
  un menú con "Ver PDF" (visor del teléfono), "Descargar PDF" (elige la carpeta, por ejemplo Descargas) y "Compartir PDF".
  Es el mismo informe de la web; a una cuenta del cliente, sin costos ni notas internas. Necesita conexión. Usa
  `expo-intent-launcher` (módulo nativo nuevo).
- **Ajustes → Versiones.** Versión instalada, botón "Buscar actualizaciones" (Google Play y ajustes por internet) e
  historial de novedades.
- **Aviso de versión nueva.** Al iniciar sesión, si Google Play tiene una versión más nueva, aparece "Hay una versión nueva"
  con "Actualizar ahora" (actualización de Google Play sin salir de la app) o "Más tarde" (pospone un día al reabrir).
  Solo con la app instalada desde Google Play. Usa `expo-in-app-updates` 0.12.0 (módulo nativo nuevo).
- **Avisos del gestor de notificaciones.** La bandeja muestra los avisos genéricos (título y texto) y abre la OT de destino
  si la tienen. Requiere la pasarela 1.0.57.

## Servidor

1. Backend con la firma del cliente en `technician-delivery`, el PDF del mantenimiento (`/maintenances/:id/pdf`) y el
   gestor de notificaciones (con su migración `20261208100000`, si aún no está aplicada).
2. Pasarela 1.0.57 (ver [EMBEDDED-GATEWAY.md](EMBEDDED-GATEWAY.md)).
3. APK 1.0.163 / AAB para Play Console.

Con la pasarela 1.0.55 la app funciona igual, pero sin el recuadro de la firma del cliente, el PDF ni los avisos genéricos.

## Notas de la versión para Google Play

<es-419>
Al entregar un mantenimiento, el cliente puede firmar junto con el técnico.
Ve, descarga o comparte el informe PDF de la orden de trabajo desde el botón Más de la tarjeta del mantenimiento.
Los avisos de mantenimientos y solicitudes llegan a tus notificaciones.
Nueva sección Versiones en Ajustes y aviso cuando hay una versión nueva para actualizar desde la app.
</es-419>
