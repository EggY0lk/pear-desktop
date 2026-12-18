import { randomUUID } from 'node:crypto';
import { createSocket as createDgramSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';

import { type APIServerConfig } from '../config';

const ANNOUNCE_INTERVAL_MS = 5_000;
const ANNOUNCE_PORT = 47409;
const ANNOUNCE_ADDRESS = '255.255.255.255';
const PROTOCOL_VERSION = 1;
const ANNOUNCE_NAME = 'Pear Desktop';

let dgramSocket: ReturnType<typeof createDgramSocket> | null = null;
let announceTimer: ReturnType<typeof setInterval> | null = null;
let deviceId: string | null = null;

function stableDeviceId(): string {
  if (!deviceId) deviceId = randomUUID();
  return deviceId;
}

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

export function startAnnounce(config: APIServerConfig): void {
  if (!config.enabled) return;

  const socket = createDgramSocket('udp4');
  dgramSocket = socket;
  let socketBound = false;

  socket.on('error', (err) => {
    console.error('[api-server] announce socket error', err);
  });

  const announce = () => {
    if (!socketBound) return;
    const hosts = getAnnounceHosts();
    const payload = JSON.stringify({
      type: 'connect-announce',
      version: PROTOCOL_VERSION,
      deviceId: stableDeviceId(),
      name: ANNOUNCE_NAME,
      port: config.port,
      host: hosts[0] ?? '',
      hosts,
    });
    const buf = Buffer.from(payload, 'utf8');
    for (const target of broadcastTargets()) {
      socket.send(buf, 0, buf.length, ANNOUNCE_PORT, target, (err) => {
        if (err) console.error('[api-server] announce failed', target, err);
      });
    }
  };

  socket.on('listening', () => {
    socketBound = true;
    try {
      socket.setBroadcast(true);
    } catch {
      // broadcast permission not available; announce may still work on some LANs
    }
    announce(); // socket is bound now; send() won't implicitly bind
  });

  socket.bind(0);
  announceTimer = setInterval(announce, ANNOUNCE_INTERVAL_MS);
}

export function stopAnnounce(): void {
  if (announceTimer) {
    clearInterval(announceTimer);
    announceTimer = null;
  }
  if (dgramSocket) {
    try {
      dgramSocket.close();
    } catch {
      // ignore
    }
    dgramSocket = null;
  }
}
