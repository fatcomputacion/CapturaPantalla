# CapturaPantalla

Aplicación de escritorio para Windows, al estilo de **Recortes**, pensada para armar **pantallas de explicación de procedimientos**:

- 📷 **Captura de imagen**: de un recorte (arrastrando con el mouse) o de la pantalla completa.
- 🎥 **Grabación de video sin sonido**: de un recuadro elegido o de toda la pantalla. Se guarda en **MP4** (o WebM si el equipo no soporta MP4).
- 🔢 **Numeración de pasos**: cada clic coloca el 1, el 2, el 3… y en el panel lateral escribís qué es cada paso. Los pasos se pueden reordenar y la numeración se actualiza sola.
- ➡️ **Flechas**, ▭ **recuadros**, 🖍️ **resaltador** de texto y **texto libre** sobre la imagen.
- 🔒 **Difuminado (pixelado)** de datos privados.
- 💾 **Exportación a PNG con leyenda**: la imagen anotada con un título opcional y, debajo, la lista de pasos con sus explicaciones. También se puede **copiar al portapapeles** para pegar en Word, correo, etc.

## Requisitos

- Windows 10 (2004) o superior / Windows 11.
- [Node.js](https://nodejs.org/) 20 o superior (solo para desarrollar o compilar).

## Uso en desarrollo

```powershell
npm install
npm start
```

## Generar el instalador / ejecutable portable

```powershell
npm run dist
```

Los archivos quedan en la carpeta `dist/` (instalador NSIS y versión portable).

El instalador crea un acceso directo en el **escritorio** y en el **menú Inicio**, y se instala para el usuario actual (no requiere permisos de administrador). Se desinstala desde *Configuración → Aplicaciones*.

## Cómo se usa

1. En la ventana principal elegí **Recorte**, **Pantalla completa**, **Grabar recuadro** o **Grabar pantalla**. Con **Retraso** podés esperar unos segundos (útil para abrir un menú antes de capturar).
2. Para recortes y grabaciones de recuadro, arrastrá sobre la pantalla para elegir el área, en cualquiera de los monitores. `Esc` o clic derecho cancelan.
3. **Imagen** → se abre el editor:

   | Herramienta | Tecla | Uso |
   |---|---|---|
   | Mover | `V` | Seleccionar, mover y redimensionar anotaciones |
   | Número | `N` | Clic para agregar el siguiente paso (1, 2, 3…) |
   | Flecha | `A` | Arrastrar desde el origen hasta la punta |
   | Recuadro | `R` | Arrastrar para resaltar una zona |
   | Resaltador | `H` | Arrastrar sobre un texto para pintarle un fondo de color (amarillo por defecto, se elige en la paleta) |
   | Texto | `T` | Clic y escribir (`Enter` confirma, `Shift+Enter` nueva línea) |
   | Difuminar | `B` | Arrastrar sobre los datos a ocultar |

   Otros atajos: `Ctrl+Z` / `Ctrl+Y` deshacer y rehacer, `Supr` eliminar, `Ctrl+S` guardar PNG, `Ctrl+Shift+C` copiar, `Ctrl+rueda` zoom.

4. **Video** → aparece una barra flotante con el tiempo de grabación y el botón **Detener**. El marco punteado y la barra **no salen en el video**. Al detener, se pide dónde guardar el archivo.

## Privacidad

- Todo se procesa localmente; la aplicación no envía nada a internet.
- El difuminado se aplica como pixelado sobre la imagen exportada: los datos originales de esa zona no quedan en el PNG.

## Estructura

```
src/
  main.js            Proceso principal (ventanas, captura, guardado)
  preload.js         Puente seguro entre las ventanas y el proceso principal
  renderer/
    home.*           Ventana principal
    overlay.*        Selección del área a capturar
    recorder.*       Barra de grabación (graba el video)
    frame.html       Marco que indica el área que se está grabando
    editor.*         Editor de anotaciones y exportación
```
