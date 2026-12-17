import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';

import { parseClientMessage, isObject, type ClientMessage, type ServerMessage } from './types';

// --- parseClientMessage validation ---

describe('parseClientMessage', () => {
  it('accepts hello', () => {
    const r = parseClientMessage({ type: 'hello', payload: { clientName: 'Morphe' } });
    assert.strictEqual(r.ok, true);
    const m = (r as { message: ClientMessage }).message;
    assert.strictEqual(m.type, 'hello');
  });

  it('rejects missing type', () => {
    const r = parseClientMessage({ payload: {} });
    assert.strictEqual(r.ok, false);
  });

  it('accepts play/pause/toggle/next/previous/mute/like/dislike', () => {
    for (const t of [
      'play', 'pause', 'toggle-play', 'next', 'previous', 'mute-unmute', 'like', 'dislike',
    ] as const) {
      const r = parseClientMessage({ type: t });
      assert.ok(r.ok, `${t}: ${(r as { error: string }).error}`);
    }
  });

  it('accepts seek/volume/repeat/shuffle', () => {
    assert.ok(parseClientMessage({ type: 'seek', payload: { seconds: 30 } }).ok);
    assert.ok(parseClientMessage({ type: 'volume', payload: { volume: 50 } }).ok);
    assert.strictEqual(
      parseClientMessage({ type: 'volume', payload: { volume: 150 } }).ok,
      false,
    );
    assert.ok(parseClientMessage({ type: 'repeat', payload: { mode: 'ALL' } }).ok);
    assert.ok(parseClientMessage({ type: 'shuffle', payload: { enabled: true } }).ok);
  });

  it('accepts queue commands', () => {
    assert.ok(
      parseClientMessage({ type: 'add-to-queue', payload: { videoId: 'abc', insertPosition: 'end' } })
        .ok,
    );
    assert.ok(parseClientMessage({ type: 'remove-from-queue', payload: { index: 2 } }).ok);
    assert.ok(
      parseClientMessage({ type: 'move-in-queue', payload: { fromIndex: 0, toIndex: 3 } }).ok,
    );
    assert.ok(parseClientMessage({ type: 'set-queue-index', payload: { index: 1 } }).ok);
    assert.ok(parseClientMessage({ type: 'clear-queue' }).ok);
  });

  it('accepts search', () => {
    const r = parseClientMessage({ type: 'search', payload: { query: 'bohemian rhapsody' } });
    assert.strictEqual(r.ok, true);
    const m = (r as { message: ClientMessage }).message;
    assert.strictEqual(m.type, 'search');
    assert.strictEqual((m.payload as { query: string }).query, 'bohemian rhapsody');
  });

  it('rejects unknown type', () => {
    const r = parseClientMessage({ type: 'bogus' });
    assert.strictEqual(r.ok, false);
  });
});

// --- isObject ---

describe('isObject', () => {
  it('accepts plain objects', () => assert.ok(isObject({ a: 1 })));
  it('rejects null, arrays, strings, numbers', () => {
    assert.strictEqual(isObject(null), false);
    assert.strictEqual(isObject([]), false);
    assert.strictEqual(isObject('x'), false);
    assert.strictEqual(isObject(5), false);
  });
});

// --- ServerMessage shape ---

describe('ServerMessage', () => {
  it('hello-ack payload shape', () => {
    const msg: ServerMessage = {
      type: 'hello-ack',
      payload: { deviceId: 'abc', name: 'PC', version: '1.0.0' },
    };
    assert.strictEqual(msg.type, 'hello-ack');
    assert.strictEqual(msg.payload.deviceId, 'abc');
  });

  it('state payload shape', () => {
    const msg: ServerMessage = {
      type: 'state',
      payload: {
        song: { videoId: 'v1', title: 'T', artist: 'A', thumbnail: 't', duration: 200 },
        isPlaying: true,
        position: 10,
        volume: 70,
        muted: false,
        repeat: 'ALL',
        shuffle: false,
      },
    };
    assert.strictEqual(msg.type, 'state');
    assert.strictEqual(msg.payload.song?.videoId, 'v1');
  });
});

// --- broadcastTargets ---

describe('broadcastTargets', () => {
  it('includes the limited broadcast and directed broadcast per adapter', async () => {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const os = require('node:os');
    const original = os.networkInterfaces;
    os.networkInterfaces = () => ({
      eth0: [
        { family: 'IPv4', address: '192.168.0.42', netmask: '255.255.255.0', internal: false },
        { family: 'IPv6', address: '::1', netmask: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', internal: false },
      ],
      'vEthernet (WSL)': [
        { family: 'IPv4', address: '192.168.0.42', netmask: '255.255.252.0', internal: false },
      ],
      lo: [
        { family: 'IPv4', address: '127.0.0.1', netmask: '255.0.0.0', internal: true },
      ],
    });
    try {
      // service is imported after patching node:os so it sees the mock
      const { broadcastTargets } = await import('./service');
      const targets = broadcastTargets();

      assert.ok(targets.includes('255.255.255.255'));
      assert.ok(targets.includes('192.168.0.255'), `/24 broadcast missing`);
      assert.ok(targets.includes('192.168.3.255'), `/22 broadcast missing`);
      assert.ok(!targets.includes('127.255.255.255'), 'internal adapter leaked');
    } finally {
      os.networkInterfaces = original;
    }
  });

  it('deduplicates targets', async () => {
    const { createRequire } = await import('node:module');
    const require = createRequire(import.meta.url);
    const os = require('node:os');
    const original = os.networkInterfaces;
    os.networkInterfaces = () => ({
      eth0: [
        { family: 'IPv4', address: '192.168.0.42', netmask: '255.255.255.0', internal: false },
        { family: 'IPv4', address: '192.168.0.43', netmask: '255.255.255.0', internal: false },
      ],
    });
    try {
      const { broadcastTargets } = await import('./service');
      const targets = broadcastTargets();
      assert.strictEqual(new Set(targets).size, targets.length);
      assert.ok(targets.includes('192.168.0.255'));
    } finally {
      os.networkInterfaces = original;
    }
  });
});
