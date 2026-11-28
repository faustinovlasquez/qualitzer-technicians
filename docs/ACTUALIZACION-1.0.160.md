# Actualización 1.0.160 (gateway 1.0.55)

Misma app que la [1.0.159](ACTUALIZACION-1.0.159.md), más las personas de un cliente
(plan `Plan-mantenimientos-cliente.md`, etapas 9 a 11):

- **Personas de un cliente**: entran con el correo y la contraseña del portal. Si trabajan con varios clientes, eligen
  uno al entrar y lo cambian desde el encabezado.
- **Menú reducido**: Mantenimientos, Agenda y Equipos. Sin Crear, Materiales, Taller, Recursos, carpetas, chat interno,
  asociar listas ni ubicación.
- **Equipos** (pantalla nueva): equipos del cliente con foto, estado, faena, última lectura y ficha básica.
- El **administrador del cliente** ve todos los mantenimientos de su empresa; el operario, los asignados.
- **Entregar trabajo** y **Entregar OT** como el técnico; entregar un trabajo necesita conexión para estas cuentas.
- Cada trabajo y paso de lista muestra quién lo hizo.

Correcciones:

- Los trabajos ya terminados por la empresa no se pueden reabrir ni cambiar desde la app.

## Notas de la versión para Google Play

<es-419>
Las personas de tus clientes pueden trabajar sus mantenimientos desde la app.
Nueva pantalla Equipos para las personas de un cliente.
Cada trabajo muestra quién lo hizo.
</es-419>

## Orden para publicar

1. Respaldo de la base de datos.
2. Migraciones del backend (`20261203100000`, `20261203100100`, `20261204100000`, `20261204110000`,
   `20261204120000`, `20261205100000` y las de plantillas).
3. Backend con la pasarela 1.0.55 y la web.
4. APK 1.0.160.
