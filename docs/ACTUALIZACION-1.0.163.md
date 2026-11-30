# Actualización 1.0.163 (gateway 1.0.56)

Mantiene todo lo de la [1.0.162](ACTUALIZACION-1.0.162.md) y agrega:

- **Firma del cliente al entregar un mantenimiento.** Debajo de la firma del técnico hay un recuadro opcional con el nombre de
  quien recibe y su firma. Van juntos: si se llena uno solo, la app avisa. Se guarda como firma del cliente (igual que la
  entrega desde la web). La app solo muestra el recuadro con la pasarela 1.0.56.
- **Informe PDF de la OT.** Se descarga desde el detalle de la orden (el mismo informe de la web; a una cuenta del cliente,
  sin costos ni notas internas).
- **Ajustes → Versiones.** Versión instalada, botón "Buscar actualizaciones" (Google Play y ajustes por internet) e
  historial de novedades.
- **Aviso de versión nueva.** Al iniciar sesión, si Google Play tiene una versión más nueva, aparece "Hay una versión nueva"
  con "Actualizar ahora" (actualización de Google Play sin salir de la app) o "Más tarde" (pospone un día al reabrir).
  Solo con la app instalada desde Google Play. Usa `expo-in-app-updates` 0.12.0 (módulo nativo nuevo).

## Servidor

1. Backend con la firma del cliente en `technician-delivery` y el PDF del mantenimiento (`/maintenances/:id/pdf`).
   Sin migraciones.
2. Pasarela 1.0.56 (ver [EMBEDDED-GATEWAY.md](EMBEDDED-GATEWAY.md)).
3. APK 1.0.163 / AAB para Play Console.

Con la pasarela 1.0.55 la app funciona igual, pero sin el recuadro de la firma del cliente ni el PDF.

## Notas de la versión para Google Play

<es-419>
Al entregar un mantenimiento, el cliente puede firmar junto con el técnico.
Descarga el informe PDF de la orden de trabajo.
Nueva sección Versiones en Ajustes y aviso cuando hay una versión nueva para actualizar desde la app.
</es-419>
