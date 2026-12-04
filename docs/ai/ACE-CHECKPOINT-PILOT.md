# ACE compact checkpoint — pilot only

Snapshot of eebf0b2a0b999bdc0f08fb5bb19a3c9acab78321. Historical evidence, not current live status. AGENTS.md and original documents remain authoritative; verify live state before acting.

# FORNEXA — Technical handoff

This file is the portable source of truth for resuming FORNEXA work. Verify live GitHub, CI, Supabase, Vercel and Slack state before acting. Historical detail remains available in Git history, `docs/pending-log.md`, verification notes and the public Memorandum.


## 2026-11-26 — Reconciliación de pendientes de despliegue

- Base `28407d7`, confirmada en GitHub main, CI verde y Vercel Production READY en fornexasc.com. Se registra el cierre de despliegue de soporte #159/#160, la integración de auditoría #150 y el cambio de flujo CI de C3 #142. Permanecen pendientes la recepción real del correo, las pruebas de soporte y C3 con sesión y la nueva captura de auditoría.
- Consulta de solo lectura: las tablas E2 siguen ausentes en producción y Supabase muestra la rama histórica en `MIGRATIONS_FAILED`. #145, #148 y #156 conservan sus dependencias y revisiones. #81 se conserva para la validación compartida de CMR porque main ya cubre el formulario vacío, pero mantiene validaciones separadas.
- Rama `codex/reconcile-release-backlog`. Reconciliación exclusivamente documental; no aplica SQL, activa funcionalidades ni modifica controles de emisión.


## Open work (verbatim from pending register)

### 2026-11-26 — Soporte: verificación autenticada

- Con el buzón nuevo ya desplegado, falta crear un ticket con una sesión real y confirmar que el aviso de Resend llega con número, título, hora de Madrid y archivos. Comprobar también la lectura y descarga por solicitante y soporte y la denegación a usuarios sin acceso.

### 2026-11-26 — Almacenes: activación E2

- El runtime apagado se integró en #152 (`2941a80`). La candidata #145 sigue en borrador y el SQL de E2 queda pendiente. Supabase Production carece de `replenishment_rules` y `wms_proposals`.
- Antes de activar, queda pendiente ensayar las migraciones en Supabase aislado y verificar copia, recuperación ante HUs incompatibles, restauración C3 y recorrido autenticado. Supabase solo muestra su rama histórica en `MIGRATIONS_FAILED`.

### 2026-11-26 — A2: reconciliación del historial de migraciones

- #156 y #148 siguen en borrador. #156 tiene abierto MUST-156-1: el recibo marca como reproducida la cadena productiva completa cuando el ensayo cubrió 14 migraciones. El resultado de CI acredita ese subconjunto. Corregir y volver a verificar el recibo en la candidata que se someta a revisión. #150 ya está integrado y la nueva captura productiva queda pendiente de su revisión y autorización específicas.

### 2026-11-26 — CMR: validación compartida de emisión

- El formulario real ya comienza vacío y el ejemplo se carga en modo simulación. #81 sigue en borrador para la validación compartida entre formulario y API, incluidos los requisitos operativos y ADR. Evaluar el delta sobre main actual y obtener los dictámenes independientes requeridos por la PR antes de integrar.

### 2026-11-26 — Verificación funcional de WMS C3 y DeCA

- WMS C3 está desplegado. Quedan el POST 400 con sesión operativa, aislamiento y recorrido de controles de carga. Las deudas de revisión S3/S11, S7/S8/S10, S13 y S15 siguen abiertas en las notas históricas de C3.
- DeCA está desplegado y queda pendiente el E2E HTTP con una sesión OWNER/ADMIN legítima y un fixture CMR sintético completo.


## Source references
- docs/ai/HANDOFF.md at snapshot SHA above
- docs/pending-log.md at snapshot SHA above
- PR #166: ACE prototype; tests and independent review pending.
