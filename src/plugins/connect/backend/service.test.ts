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
