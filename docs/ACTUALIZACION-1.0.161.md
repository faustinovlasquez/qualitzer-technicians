# Actualización 1.0.161 (gateway 1.0.55, sin cambios)

Misma app que la [1.0.160](ACTUALIZACION-1.0.160.md), con una corrección para las personas de un cliente:

- Al abrir la app con una cuenta de cliente ya no aparece «No se pudo actualizar la jornada…
  (CUSTOMER_ACCOUNT_FORBIDDEN)». Al preparar la semana sin conexión la app pedía las opciones para crear trabajos y
  mantenimientos, que estas cuentas no tienen; ahora no las pide y, si el servidor las niega, no se toma como error.

La pasarela sigue en la 1.0.55: no hay que volver a empaquetarla ni actualizar el backend por esta versión.

## Notas de la versión para Google Play

<es-419>
Corrección: las personas de un cliente ya no ven un aviso de error al abrir la app.
</es-419>

## Orden para publicar

1. Backend y web con lo de la 1.0.160 (pasarela 1.0.55).
2. APK 1.0.161.
