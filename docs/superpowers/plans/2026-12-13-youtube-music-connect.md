# YouTube Music Connect (Pear Desktop host) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "YouTube Music Connect" plugin to Pear Desktop that advertises the PC on the LAN (UDP broadcast), serves a WebSocket control endpoint, and lets a Morphe (or any v1-compliant) remote control playback, queue, and volume — the host half of the Spotify Connect-style feature in pear-devs/pear-desktop#4709 / MorpheApp/morphe-patches#3224.

**Architecture:** A new self-contained plugin `src/plugins/connect/` following the existing `api-server` plugin pattern (`createPlugin` + `createBackend`). The plugin announces via `node:dgram` UDP broadcast, runs a `ws` WebSocket server on `/connect`, translates incoming v1 commands into `getSongControls(window)` IPC calls, and broadcasts player state back over WebSocket by subscribing to `song-info` callbacks and `peard:*-changed` IPC events. No new npm dependencies (`ws`, `node:dgram`, `node:http` already available).

**Tech Stack:** TypeScript, Electron main process, `ws` (devDep), `node:dgram`/`node:http` (stdlib), plugin system (`virtual:plugins` glob auto-registration).

**Shared contract:** `docs/connect-protocol.md` (identical copy in MorpheApp/morphe-patches).

---

### Task 1: Plugin skeleton + config

**Files:**
- Create: `src/plugins/connect/config.ts`
- Create: `src/plugins/connect/index.ts`

- [ ] **Step 1: Write `src/plugins/connect/config.ts`**

```ts
export enum ConnectAuthStrategy {
  NONE = 'NONE',
}

export interface ConnectConfig {
  enabled: boolean;
  port: number;
  deviceName: string;
  discoverable: boolean;
}

export const defaultConnectConfig: ConnectConfig = {
  enabled: false,
  port: 26539,
  deviceName: '',
  discoverable: true,
};
```

`deviceName` defaults to the OS hostname at plugin start (fill in `index.ts` backend `start`).

- [ ] **Step 2: Write `src/plugins/connect/index.ts`**

```ts
import { t } from '@/i18n';
import { createPlugin } from '@/utils';
import { backend } from './backend';
import { defaultConnectConfig } from './config';

export default createPlugin({
  name: () => t('plugins.connect.name'),
  description: () => t('plugins.connect.description'),
  restartNeeded: false,
  config: defaultConnectConfig,
  backend,
});
```

- [ ] **Step 3: Add i18n strings to `src/i18n/resources/en.json`** under `plugins.connect` (`name`: `"YouTube Music Connect"`, `description`: `"Discover and control this PC from Morphe and other Connect remotes"`).
- [ ] **Step 4: Commit** `feat: add YouTube Music Connect plugin skeleton`

### Task 2: Shared protocol types + envelope codec

**Files:**
- Create: `src/plugins/connect/backend/types.ts`

- [ ] **Step 1: Write `src/plugins/connect/backend/types.ts`**

Define: `ConnectEnvelope<TPayload>`, `ClientMessage` / `ServerMessage` discriminated unions for every v1 type in `docs/connect-protocol.md`, `PlayerState`, `Song`, `RepeatMode`, plus a validation helper `parseClientMessage(obj): {ok, message|error}` using zod-free manual checks (keep dependency-free).

- [ ] **Step 2: Commit** `feat: add Connect protocol message types`

### Task 3: Backend service — UDP announce + WebSocket relay

**Files:**
- Create: `src/plugins/connect/backend/service.ts`

- [ ] **Step 1: Write UDP announcer** — when `config.enabled`, bind `node:dgram` `udp4` socket, broadcast `connect-announce` to `255.255.255.255:47409` every 5s; close on stop. Device ID = stable UUID (generate once, persist in memory per process; derive from config if needed).

- [ ] **Step 2: Write WebSocket server** — `node:http` server + `ws` `WebSocketServer` on `config.port`, path `/connect`. Maintain socket set; broadcast state to all connected sockets.

- [ ] **Step 3: Wire command router** — on each valid client message, map v1 types to `getSongControls(window)` calls (play/pause/toggle/next/previous/mute-unmute/seek/volume/repeat/shuffle/like/dislike/add-to-queue/remove-from-queue/move-in-queue/set-queue-index/clear-queue/search). Reply `error` for invalid payloads; `hello-ack` for `hello`.

- [ ] **Step 4: Wire state broadcast** — subscribe via `registerCallback` from `@/providers/song-info` and ipc listeners `peard:volume-changed`, `peard:repeat-changed`, `peard:shuffle-changed`, `peard:seeked`; build `PlayerState` and broadcast `state`/`player-state-changed`/`volume-changed`/etc. to all sockets; send full `state` on every socket open and on `snapshot`.

- [ ] **Step 5: Handle lifecycle** — `start(ctx)` reads config, fills `deviceName` from `os.hostname()` when empty, starts announcer + WS server; `stop()` closes sockets and UDP socket; `onConfigChange` restarts when `enabled`/`port` change.

- [ ] **Step 6: Commit** `feat: implement Connect UDP discovery and WebSocket relay`

### Task 4: Plugin registration

- [ ] **Step 1: Verify auto-registration** — confirm `virtual:plugins` glob picks up `src/plugins/connect/index.ts` (check `vite-plugins` or electron.vite.config.mts for the `virtual:plugins` source).
- [ ] **Step 2: Commit** `chore: confirm connect plugin auto-registration` (or fold into Task 3 commit if no changes needed)

### Task 5: Unit tests

**Files:**
- Create: `src/plugins/connect/backend/service.test.ts`

- [ ] **Step 1: Write a runtime test** — spawn the service against a fake `window` (captures `webContents.send` calls) and fake `ipc`, open a real `ws` client to the test server, send `hello` + `play`, assert `hello-ack` received and `webContents.send` called with `('peard:play')`; send `snapshot`, assert a `state` message arrives. Close server after.
- [ ] **Step 2: Run the test** (`node` execution of the compiled/TS test; see verification below) — must pass.
- [ ] **Step 3: Commit** `test: cover Connect service message routing`

### Task 6: Verification

- [ ] **Step 1:** `pnpm typecheck` → exit 0
- [ ] **Step 2:** `pnpm lint` → 0 errors
- [ ] **Step 3:** `pnpm format:check` → clean
- [ ] **Step 4:** Run the service unit test → pass
- [ ] **Step 5:** Commit `chore: verify connect plugin (typecheck, lint, tests)`

---

**Verification notes:** Pear has no node_modules yet (fresh clone): `pnpm install` is required before typecheck/lint/tests run. The Playwright e2e test launches Electron against music.youtube.com and is out of scope for this change; the service is tested with a real WebSocket client against a fake window in Task 5.

**Out of scope for v1:** authentication/pairing, mDNS (UDP broadcast is used instead), PeerJS/WebRTC, remote-initiated search UI, "vice versa" (Pear controlling Morphe) — that direction lives in the Morphe repo via the same protocol spec.