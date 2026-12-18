import { createSocket as createDgramSocket } from 'node:dgram';
import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';

import { WebSocketServer } from 'ws';

import { getSongControls } from '@/providers/song-controls';
import {
  registerCallback,
  type SongInfo,
  SongInfoEvent,
} from '@/providers/song-info';
import { createBackend } from '@/utils';

import {
  parseClientMessage,
  isObject,
  type PlayerState,
  type ServerMessage,
} from './types';

import { type ConnectConfig } from '../config';

import type { BackendContext } from '@/types/contexts';
import type {
  VolumeState,
  RepeatMode as DatahostRepeatMode,
} from '@/types/datahost-get-state';

const ANNOUNCE_INTERVAL_MS = 5_000;
const ANNOUNCE_PORT = 47409;
const ANNOUNCE_ADDRESS = '255.255.255.255';
const PROTOCOL_VERSION = 1;

function broadcastTargets(): string[] {
  const targets = new Set<string>([ANNOUNCE_ADDRESS]);
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family === 'IPv4' && !iface.internal && iface.netmask) {
        const ip = iface.address.split('.').map(Number);
        const mask = iface.netmask.split('.').map(Number);
        const broadcast = ip
          .map((octet, i) => octet | (~mask[i] & 0xff))
          .join('.');
        targets.add(broadcast);
      }
    }
  }
  return [...targets];
}

function getAnnounceHosts(): string[] {
  const hosts = new Set<string>();
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (
        iface.family === 'IPv4' &&
        !iface.internal &&
        iface.address &&
        !iface.address.startsWith('127.') &&
        !iface.address.startsWith('169.254.')
      ) {
        hosts.add(iface.address);
      }
    }
  }
  return [...hosts];
}

let deviceId: string | null = null;

type ConnectedClient = {
  clientId?: string;
  clientName?: string;
  clientVersion?: string;
  isConnectClient: boolean;
};
const connectedClients = new Map<import('ws').WebSocket, ConnectedClient>();

function stableDeviceId(): string {
  if (deviceId) return deviceId;
  deviceId =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return deviceId;
}

function playerStateToConnect(
  songInfo: SongInfo | undefined,
  volumeState: VolumeState | undefined,
  repeat: DatahostRepeatMode | undefined,
  shuffle: boolean | undefined,
): PlayerState {
  return {
    song: songInfo
      ? {
          videoId: songInfo.videoId,
          title: songInfo.title,
          artist: songInfo.artist,
          thumbnail: songInfo.imageSrc ?? undefined,
          duration: songInfo.songDuration,
        }
      : undefined,
    isPlaying: songInfo ? !songInfo.isPaused : false,
    position: songInfo?.elapsedSeconds ?? 0,
    volume: volumeState?.state ?? 100,
    muted: volumeState?.isMuted ?? false,
    repeat: repeat ?? 'NONE',
    shuffle: !!shuffle,
  };
}

export const backend = createBackend<
  {
    server?: WebSocketServer | null;
    dgramSocket?: ReturnType<typeof createDgramSocket> | null;
    announceTimer?: ReturnType<typeof setInterval> | null;
    sockets?: Set<import('ws').WebSocket>;
    httpServer?: ReturnType<typeof createHttpServer> | null;
    songInfo?: SongInfo;
    volumeState?: VolumeState;
    repeat?: DatahostRepeatMode;
    shuffle?: boolean;
    controls?: ReturnType<typeof getSongControls>;
    ctx?: BackendContext<ConnectConfig>;
    start: (ctx: BackendContext<ConnectConfig>) => void | Promise<void>;
    stop: () => void;
    onConfigChange: (config: ConnectConfig) => void;
  },
  ConnectConfig
>({
  async start(backendCtx) {
    this.ctx = backendCtx;
    const config = await backendCtx.getConfig();
    if (!config.enabled) return;

    const controls = getSongControls(backendCtx.window);
    this.controls = controls;
    this.sockets = new Set();

    // --- UDP announce socket ---
    const dgramSocket = createDgramSocket('udp4');
    this.dgramSocket = dgramSocket;
    let socketBound = false;

    dgramSocket.on('error', (err) => {
      console.error('[connect] announce socket error', err);
    });

    const announce = () => {
      if (!socketBound) return;
      const hosts = getAnnounceHosts();
      const payload = JSON.stringify({
        type: 'connect-announce',
        version: PROTOCOL_VERSION,
        deviceId: stableDeviceId(),
        name: config.deviceName || 'Pear Desktop',
        port: config.port,
        host: hosts[0] ?? '',
        hosts,
      });
      const buf = Buffer.from(payload, 'utf8');
      for (const target of broadcastTargets()) {
        dgramSocket.send(buf, 0, buf.length, ANNOUNCE_PORT, target, (err) => {
          if (err) console.error('[connect] announce failed', target, err);
        });
      }
    };

    dgramSocket.on('listening', () => {
      socketBound = true;
      try {
        dgramSocket.setBroadcast(true);
      } catch {
        // broadcast permission not available; announce may still work on some LANs
      }
      announce(); // socket is bound now; send() won't implicitly bind
    });

    dgramSocket.bind(0);
    this.announceTimer = setInterval(announce, ANNOUNCE_INTERVAL_MS);

    // --- WebSocket server ---
    const httpServer = createHttpServer();
    this.httpServer = httpServer;
    const wss = new WebSocketServer({ server: httpServer, path: '/connect' });
    this.server = wss;

    const sendTo = (ws: import('ws').WebSocket, msg: ServerMessage) => {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // swallow send errors
      }
    };

    const broadcast = (msg: ServerMessage) => {
      const text = JSON.stringify(msg);
      for (const ws of this.sockets ?? []) {
        try {
          ws.send(text);
        } catch {
          // swallow
        }
      }
    };

    wss.on('connection', (ws, request) => {
      const protocol = request.headers['sec-websocket-protocol'] as string | undefined;
      const origin = request.headers['origin'] as string | undefined;
      const isConnectClient =
        protocol?.split(',').map(p => p.trim()).includes('ytm-connect') ||
        origin === 'morphe://ytm-connect';
      connectedClients.set(ws, { isConnectClient });
      this.sockets?.add(ws);
      if (isConnectClient) {
        console.log('[connect] Morphe Connect client connected');
      } else {
        console.log('[connect] WebSocket client connected');
      }

      sendTo(ws, {
        type: 'hello-ack',
        payload: {
          deviceId: stableDeviceId(),
          name: config.deviceName || 'Pear Desktop',
          version: '1.0.0',
        },
      });
      sendTo(ws, {
        type: 'state',
        payload: playerStateToConnect(
          this.songInfo,
          this.volumeState,
          this.repeat,
          this.shuffle,
        ),
      });

      ws.on('message', (raw: string | Buffer) => {
        let text: string;
        if (typeof raw === 'string') {
          text = raw;
        } else {
          text = raw.toString('utf8');
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          sendTo(ws, {
            type: 'error',
            payload: {
              code: 'invalid_json',
              message: 'Could not parse message',
            },
          });
          return;
        }

        let envelopeId: string | undefined;
        if (isObject(parsed) && typeof parsed.id === 'string')
          envelopeId = parsed.id;

        const result = parseClientMessage(parsed);
        if (!result.ok) {
          sendTo(ws, {
            type: 'error',
            payload: { code: 'invalid_message', message: result.error },
          });
          return;
        }
        const msg = result.message;

        if (msg.type === 'hello') {
          const client = connectedClients.get(ws);
          if (client) {
            client.clientId = msg.payload.clientId;
            client.clientName = msg.payload.clientName;
            client.clientVersion = msg.payload.version;
          }
          console.log(
            `[connect] Hello from ${client?.clientName ?? 'unknown'}${
              client?.clientId ? ` (${client.clientId})` : ''
            }`,
          );
          sendTo(ws, {
            type: 'hello-ack',
            payload: {
              deviceId: stableDeviceId(),
              name: config.deviceName || 'Pear Desktop',
              version: '1.0.0',
            },
          });
          return;
        }
        if (msg.type === 'ping') {
          sendTo(ws, { type: 'pong', payload: { id: envelopeId ?? '' } });
          return;
        }
        if (msg.type === 'snapshot') {
          sendTo(ws, {
            type: 'state',
            payload: playerStateToConnect(
              this.songInfo,
              this.volumeState,
              this.repeat,
              this.shuffle,
            ),
          });
          return;
        }

        // mutating commands -> local player controls
        try {
          switch (msg.type) {
            case 'play':
              console.log('[connect] executing play');
              controls.play();
              break;
            case 'pause':
              console.log('[connect] executing pause');
              controls.pause();
              break;
            case 'toggle-play':
              console.log('[connect] executing toggle-play');
              controls.playPause();
              break;
            case 'next':
              console.log('[connect] executing next');
              controls.next();
              break;
            case 'previous':
              console.log('[connect] executing previous');
              controls.previous();
              break;
            case 'mute-unmute':
              console.log('[connect] executing mute-unmute');
              controls.muteUnmute();
              break;
            case 'seek':
              console.log(`[connect] executing seek to ${msg.payload.seconds}`);
              controls.seekTo(msg.payload.seconds);
              break;
            case 'volume':
              console.log(`[connect] executing volume to ${msg.payload.volume}`);
              controls.setVolume(msg.payload.volume);
              break;
            case 'repeat':
              console.log(`[connect] executing repeat`);
              controls.switchRepeat();
              break;
            case 'shuffle':
              console.log(`[connect] executing shuffle`);
              controls.shuffle();
              break;
            case 'like':
              console.log('[connect] executing like');
              controls.like();
              break;
            case 'dislike':
              console.log('[connect] executing dislike');
              controls.dislike();
              break;
            case 'add-to-queue':
              console.log(`[connect] executing add-to-queue`);
              controls.addSongToQueue(
                msg.payload.videoId,
                msg.payload.insertPosition ?? 'end',
              );
              break;
            case 'remove-from-queue':
              console.log(`[connect] executing remove-from-queue`);
              controls.removeSongFromQueue(msg.payload.index);
              break;
            case 'move-in-queue':
              console.log(`[connect] executing move-in-queue`);
              controls.moveSongInQueue(
                msg.payload.fromIndex,
                msg.payload.toIndex,
              );
              break;
            case 'set-queue-index':
              console.log(`[connect] executing set-queue-index`);
              controls.setQueueIndex(msg.payload.index);
              break;
            case 'clear-queue':
              console.log('[connect] executing clear-queue');
              controls.clearQueue();
              break;
            case 'search': {
              const query = msg.payload.query;
              console.log(`[connect] executing search`);
              controls
                .search(query)
                .then((results) => {
                  sendTo(ws, {
                    type: 'search-results',
                    payload: { id: envelopeId, results },
                  });
                })
                .catch(() => {
                  sendTo(ws, {
                    type: 'error',
                    payload: { code: 'search_failed', message: 'Search failed' },
                  });
                });
              break;
            }
            default:
              break;
          }
        } catch (err) {
          console.error('[connect] command failed', msg.type, err);
          sendTo(ws, {
            type: 'error',
            payload: {
              code: 'command_failed',
              message: err instanceof Error ? err.message : String(err),
            },
          });
          return;
        }

        console.log(`[connect] command ${msg.type} completed, broadcasting state`);
        broadcast({
          type: 'state',
          payload: playerStateToConnect(
            this.songInfo,
            this.volumeState,
            this.repeat,
            this.shuffle,
          ),
        });
      });

      ws.on('close', () => {
        this.sockets?.delete(ws);
        connectedClients.delete(ws);
      });
    });

    httpServer.listen(config.port, '0.0.0.0', () => {
      const addr = httpServer.address() as AddressInfo;
      console.log(`[connect] WebSocket server listening on :${addr.port}`);
    });

    // --- state broadcast subscriptions ---
    registerCallback((songInfo, event) => {
      this.songInfo = songInfo;
      if (event === SongInfoEvent.VideoSrcChanged) {
        broadcast({
          type: 'video-changed',
          payload: {
            song: songInfo
              ? {
                  videoId: songInfo.videoId,
                  title: songInfo.title,
                  artist: songInfo.artist,
                  thumbnail: songInfo.imageSrc ?? undefined,
                  duration: songInfo.songDuration,
                }
              : undefined,
          },
        });
      }
      if (event === SongInfoEvent.PlayOrPaused) {
        broadcast({
          type: 'player-state-changed',
          payload: {
            isPlaying: !(songInfo.isPaused ?? true),
            position: songInfo.elapsedSeconds ?? 0,
          },
        });
      }
      if (event === SongInfoEvent.TimeChanged) {
        broadcast({
          type: 'position-changed',
          payload: { position: songInfo.elapsedSeconds ?? 0 },
        });
      }
      broadcast({
        type: 'state',
        payload: playerStateToConnect(
          songInfo,
          this.volumeState,
          this.repeat,
          this.shuffle,
        ),
      });
    });

    backendCtx.ipc.on(
      'peard:volume-changed',
      (_evt: unknown, newVolumeState: VolumeState) => {
        this.volumeState = newVolumeState;
        broadcast({
          type: 'volume-changed',
          payload: {
            volume: newVolumeState.state,
            muted: newVolumeState.isMuted,
          },
        });
        broadcast({
          type: 'state',
          payload: playerStateToConnect(
            this.songInfo,
            this.volumeState,
            this.repeat,
            this.shuffle,
          ),
        });
      },
    );

    backendCtx.ipc.on(
      'peard:repeat-changed',
      (_evt: unknown, mode: DatahostRepeatMode) => {
        this.repeat = mode;
        broadcast({ type: 'repeat-changed', payload: { mode } });
        broadcast({
          type: 'state',
          payload: playerStateToConnect(
            this.songInfo,
            this.volumeState,
            this.repeat,
            this.shuffle,
          ),
        });
      },
    );

    backendCtx.ipc.on(
      'peard:shuffle-changed',
      (_evt: unknown, newShuffle: boolean) => {
        this.shuffle = newShuffle;
        broadcast({
          type: 'shuffle-changed',
          payload: { enabled: newShuffle },
        });
        broadcast({
          type: 'state',
          payload: playerStateToConnect(
            this.songInfo,
            this.volumeState,
            this.repeat,
            this.shuffle,
          ),
        });
      },
    );

    backendCtx.ipc.on('peard:seeked', (_evt: unknown, t: number) => {
      broadcast({ type: 'position-changed', payload: { position: t } });
      broadcast({
        type: 'state',
        payload: playerStateToConnect(
          this.songInfo,
          this.volumeState,
          this.repeat,
          this.shuffle,
        ),
      });
    });
  },
  stop() {
    if (this.announceTimer) {
      clearInterval(this.announceTimer);
      this.announceTimer = null;
    }
    if (this.dgramSocket) {
      try {
        this.dgramSocket.close();
      } catch {}
      this.dgramSocket = null;
    }
    if (this.server) {
      try {
        this.server.close();
      } catch {}
      this.server = null;
    }
    if (this.httpServer) {
      try {
        this.httpServer.close();
      } catch {}
      this.httpServer = null;
    }
    if (this.sockets) {
      for (const ws of this.sockets) {
        try {
          ws.close();
        } catch {}
      }
      this.sockets.clear();
    }
  },
  onConfigChange(_config: ConnectConfig) {
    if (this.ctx) {
      this.stop();
      this.start(this.ctx);
    }
  },
});

export { stableDeviceId, broadcastTargets };
