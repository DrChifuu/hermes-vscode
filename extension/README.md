# 🦀 Hermes Agent Teams for VS Code (`hermes-vscode`)

Extensión liviana y portable para **Visual Studio Code** (Linux, macOS y Windows) que conecta directamente con **`hermes-teamsd`** (Rust) y **`hermes-webui`** mediante túnel SSH automático o URL directa — sin instalar `vscode-server` en la Orange Pi (**0 MB extra de RAM en el servidor**).

## Características principales

- **Monitor y control en tiempo real de Agent Teams (SSE):**
  - Vista lateral en el Activity Bar (**Equipos Activos**, **Workspaces & Sync**, **Herramientas Hermes**) y barra de estado en vivo.
  - **Dashboard interactivo (Webview)** con las 16 mascotas **Ferris**, grafo **DAG SVG** de dependencias de tareas, barra de progreso segmentada, acciones de plan (**Aprobar / Detener / Reanudar / Eliminar**), stream de actividad e **Inbox P2P** con envío de mensajes.
- **Sincronización bidireccional PC / Notebook ↔ Orange Pi:**
  - Edición local a velocidad nativa + `rsync` seguro sobre SSH (`shell: false`), respetando `.gitignore` y bloqueando de forma inmutable secretos y artefactos pesados (`.env*`, `auth.json`, `*.key`, `*.pem`, `*.jks`, `.git/`, `node_modules/`, `target/`, `.venv/`, `dist/`).
  - Vista previa **Dry-Run**, **Push / Pull** en 1 clic, **Auto-Sync al guardar** (opcional con debounce) y **Terminal SSH** directo al workspace remoto.
  - Acelerador opcional en **Rust** (`crates/hermes-vscode-sync`, ~1.2 MB) con fallback automático a TypeScript puro para funcionar en cualquier equipo nuevo sin compilar nada.
- **Portable entre PC y Notebook:**
  - Cero IPs, rutas o tokens hardcodeados.
  - **Asistente de Conexión** que autodetecta tus hosts de `~/.ssh/config`.
  - **Exportar / Importar Perfil Portable (JSON sin secretos)** + soporte de `SecretStorage` para `X-Hermes-Sidecar-Token`.

---

## Instalación rápida (PC o Notebook)

### Opción 1 — Desde GitHub Release (1 comando, sin compilar)
Descarga el `.vsix` desde [Releases](https://github.com/DrChifuu/hermes-vscode/releases) y ejecuta:

```bash
code --install-extension hermes-vscode-0.1.0.vsix --force
```

### Opción 2 — Desde el repositorio
**Linux / macOS:**
```bash
git clone https://github.com/DrChifuu/hermes-vscode.git
cd hermes-vscode
chmod +x scripts/install-vsix.sh scripts/build-all.sh
./scripts/install-vsix.sh
```

**Windows (PowerShell):**
```powershell
git clone https://github.com/DrChifuu/hermes-vscode.git
cd hermes-vscode
.\scripts\install-vsix.ps1
```

---

## Configuración inicial (30 segundos)

1. Abre VS Code y ejecuta en la paleta de comandos (`Ctrl+Shift+P`):
   - **`Hermes: Asistente de Conexión (PC / Notebook)`**
2. Selecciona **Túnel SSH Automático (Recomendado)** y elige tu alias de `~/.ssh/config` (o escribe `usuario@host`).
3. Para llevar tu misma configuración a tu **notebook**, ejecuta **`Hermes: Exportar Perfil Portable (JSON)`** en tu PC e impórtalo con **`Hermes: Importar Perfil Portable (JSON)`** en el notebook (o activa **VS Code Settings Sync**).

---

## Desarrollo y verificación

```bash
./scripts/build-all.sh
```

## Licencia

MIT
