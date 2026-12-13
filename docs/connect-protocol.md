# YouTube Music Connect — Protocol Specification v1

**Problem:** Pear Desktop (PC) and Morphe (Android) are third-party YouTube Music clients with no way to control playback across devices. This spec defines a LAN-first "YouTube Music Connect" protocol so Morphe can discover and remotely control a Pear Desktop instance (play/pause, skip, volume, queue, seek, like/dislike, repeat, shuffle) — a Spotify Connect equivalent for the open-source YT Music ecosystem.

## Roles

- **Host:** Pear Desktop. Plays music, advertises itself on the LAN, serves a WebSocket control endpoint, and applies control commands to its local player.
- **Remote:** Morphe. Discovers hosts on the LAN, connects over WebSocket, sends control commands, and displays playback state.

## Discovery (LAN, zero-config)

The host binds a UDP IPv4 socket and broadcasts every 5 seconds to `255.255.255.255:47409`:

```json
{
  "type": "connect-announce",
  "version": 1,
  "deviceId": "<stable per-install UUID>",
  "name": "<configured device name, e.g. 'Living Room PC'>",
  "port": <WebSocket port, default 26539>
}
```

The remote listens on UDP port 47409, keeps one entry per `deviceId` with a 30-second TTL, and presents announced devices in its device picker. Announcements are LAN-only (broadcast, not routable).

## Control channel (WebSocket)

- **Server:** Pear Desktop, path `/connect`, e.g. `ws://192.168.0.42:26539/connect`.
- **Client:** Morphe opens one WebSocket per controlled host.
- **Frame:** JSON text messages, envelope:

```json
{
  "id": "<UUID v4, echoes in responses>",
  "type": "<message type>",
  "payload": { ... },
  "ts": <epoch milliseconds>
}
```

### Remote → Host (commands)

| Type | Payload | Effect |
| :--- | :--- | :--- |
| `hello` | `{ clientId, clientName, version }` | Identify the remote; host replies `hello-ack` |
| `ping` | `{}` | Keep-alive; host replies `pong` with same `id` |
| `snapshot` | `{}` | Host replies with full `state` |
| `play` | `{}` | Resume playback |
| `pause` | `{}` | Pause playback |
| `toggle-play` | `{}` | Play/pause toggle |
| `next` | `{}` | Next track |
| `previous` | `{}` | Previous track |
| `mute-unmute` | `{}` | Toggle mute |
| `seek` | `{ seconds: number }` | Seek to absolute time in current track |
| `volume` | `{ volume: number }` | Set volume 0–100 |
| `repeat` | `{ mode: 'NONE' \| 'ONE' \| 'ALL' }` | Set repeat mode |
| `shuffle` | `{ enabled: boolean }` | Set shuffle |
| `like` | `{}` | Like current track |
| `dislike` | `{}` | Dislike current track |
| `add-to-queue` | `{ videoId, insertPosition?: 'after-current' \| 'end' }` | Queue a YouTube video |
| `remove-from-queue` | `{ index: number }` | Remove queue item at index |
| `move-in-queue` | `{ fromIndex, toIndex }` | Reorder queue item |
| `set-queue-index` | `{ index: number }` | Jump to queue item and play |
| `clear-queue` | `{}` | Clear the queue |
| `search` | `{ query, params?, continuation? }` | Search YouTube Music; results return via `search-results` |

### Host → Remote (state & events)

| Type | Payload |
| :--- | :--- |
| `hello-ack` | `{ deviceId, name, version }` |
| `pong` | `{ id }` |
| `state` | `{ song, isPlaying, position, volume, muted, repeat, shuffle, duration? }` — full snapshot, sent on connect and after every mutating command |
| `player-state-changed` | `{ isPlaying, position }` |
| `position-changed` | `{ position: number }` — periodic playback progress |
| `volume-changed` | `{ volume: number, muted: boolean }` |
| `repeat-changed` | `{ mode: 'NONE' \| 'ONE' \| 'ALL' }` |
| `shuffle-changed` | `{ enabled: boolean }` |
| `queue-changed` | `{ items: [...] }` — full queue after any queue mutation |
| `video-changed` | `{ song }` — track changed locally on the host |
| `search-results` | `{ id, results }` — reply to `search` |
| `error` | `{ code: string, message: string }` |

### State model

```ts
type Song = { videoId: string; title?: string; artist?: string; thumbnail?: string; duration?: number };
type RepeatMode = 'NONE' | 'ONE' | 'ALL';
type PlayerState = {
  song?: Song;
  isPlaying: boolean;
  position: number;   // seconds elapsed
  volume: number;     // 0–100
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
};
```

## Security

- LAN-only by design: UDP broadcast + a WebSocket server bound to `0.0.0.0` on a high port. No internet connectivity required.
- No authentication in v1 (trusted LAN). The host shows an in-app indicator when Connect is active and a toggle to disable it. Pairing token authorization is a v2 consideration.

## Why not PeerJS / WebRTC

Pear Desktop already runs PeerJS for the "music together" plugin, but its TURN servers are dead and WebRTC adds latency and STUN/TURN complexity. For LAN device synchronization, UDP broadcast discovery + a plain WebSocket is smaller, dependency-free on the remote side, and works without any public server — matching the mDNS/local-server option suggested in pear-devs/pear-desktop#4709.

## Cross-repo

This spec lives in both `pear-devs/pear-desktop` (host implementation) and `MorpheApp/morphe-patches` (remote implementation). The message schema above is the shared contract; either side may be implemented independently as long as it speaks this protocol.
