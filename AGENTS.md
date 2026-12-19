# Instrucciones para agentes y colaboradores IA

Normas editoriales, de diseño y técnicas para trabajar en **PoliSocioLAB Reservas** (`web/`, `supabase/`, `tests/`).

## 1. Copy editorial y anti-AI-slop

- **Sin subtítulos ni textos de relleno:** no pongas subtítulos debajo de encabezados, pestañas, tarjetas o selectores que solo repitan o parafraseen lo que el título o los propios controles ya dejan claro. Si un texto no aporta un dato práctico, una restricción real (p. ej. acceso `@go.ugr.es`, ubicación de aula, distinción entre laboratorios) o un comportamiento no obvio, no se pone.
- **Sin aclaraciones fijas de horario ni aforo genérico:** no escribas avisos como `L–V, 08:00–21:00`, `de 08:00 a 21:00` ni `Hasta 10 plazas por franja`. Los horarios pueden variar según el día y la disponibilidad real ya se muestra directamente en cada franja.
- **Vocabulario:** usa siempre **«reserva» / «reservas»** en la interfaz y los textos visibles. Nunca uses **«turno» / «turnos»** en `web/` (validado por pruebas).
- **Sin punto medio (`·`):** no uses `·`, `&middot;` ni `&#183;` en `web/` ni en `supabase/` (validado por pruebas).
- **Sin chips de respuestas prefabricadas:** en el panel de gestión, deja limpios los campos de notas y motivos (sin botones de frases predeterminadas).
- **Tono operativo neutro:** los avisos internos para el personal (caducadas recientes, solicitudes retiradas, errores de correo) deben ser claros y discretos, nunca en tono de regañina ni pasivo-agresivo.

## 2. Calendario y operación

- **Solo días laborables (lunes a viernes):** la facultad no abre sábados ni domingos. Todas las vistas, tiras semanales, calendarios y selectores de fecha son de 5 columnas (L–V) y normalizan cualquier fecha de fin de semana al siguiente día laborable.
- **Botón `Hoy`:** no usar etiquetas como `Próx. lunes`. En el portal y los selectores de fecha se oculta en fin de semana; en `calendario.html` mantiene siempre la etiqueta `Hoy`.
- **Retirada de pendientes sin ruido de correo:** cuando un usuario retira su propia solicitud pendiente, no se envía correo adicional al personal; se refleja de forma sobria en el panel.
- **Correos UGR en gestión:** mostrar y copiar por defecto el correo institucional, permitiendo alternar al correo `@go.ugr.es` y escribir por `mailto` a ambos cuando existan.

## 3. Diseño visual («Plano de Aulario»)

- Consulta `DESIGN.md` antes de modificar interfaz o estilos.
- Prioriza practicidad y claridad sobre ornamentación: superficies planas sin sombras en reposo, sin tarjetas anidadas, sin franjas de KPIs innecesarias y sin texto redundante.
- Usa `.visually-hidden` para texto solo accesible a lectores de pantalla (no existe `.sr-only`).

## 4. Restricciones técnicas y verificación

- **Stack estático sin build:** HTML, CSS y ES Modules vanilla en `web/`, desplegado directamente en GitHub Pages al hacer push a `main`.
- **CSP estricta (`require-trusted-types-for 'script'`):** prohibido `innerHTML`, `style="..."` inline, CDNs externos, `window.prompt` y `window.confirm`. Construye el DOM siempre con APIs seguras (`createElement`, `textContent`, `replaceChildren`).
- **Verificación obligatoria antes de publicar:**
  - Comprobar sintaxis con `node --check` en los `.js` editados.
  - Ejecutar la batería completa con `node --test tests/*.test.mjs`.
