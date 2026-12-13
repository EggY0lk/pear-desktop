export type RepeatMode = 'NONE' | 'ONE' | 'ALL';

export type Song = {
  videoId: string;
  title?: string;
  artist?: string;
  thumbnail?: string;
  duration?: number;
};

export type PlayerState = {
  song?: Song;
  isPlaying: boolean;
  position: number;
  volume: number;
  muted: boolean;
  repeat: RepeatMode;
  shuffle: boolean;
};

export type ConnectEnvelope = {
  id: string;
  type: string;
  payload: unknown;
  ts: number;
};

// Client -> Host commands
export type ClientMessage =
  | {
      type: 'hello';
      payload: { clientId?: string; clientName?: string; version?: string };
    }
  | { type: 'ping'; payload: undefined }
  | { type: 'snapshot'; payload: undefined }
  | { type: 'play'; payload: undefined }
  | { type: 'pause'; payload: undefined }
  | { type: 'toggle-play'; payload: undefined }
  | { type: 'next'; payload: undefined }
  | { type: 'previous'; payload: undefined }
  | { type: 'mute-unmute'; payload: undefined }
  | { type: 'seek'; payload: { seconds: number } }
  | { type: 'volume'; payload: { volume: number } }
  | { type: 'repeat'; payload: { mode: RepeatMode } }
  | { type: 'shuffle'; payload: { enabled: boolean } }
  | { type: 'like'; payload: undefined }
  | { type: 'dislike'; payload: undefined }
  | {
      type: 'add-to-queue';
      payload: { videoId: string; insertPosition?: 'after-current' | 'end' };
    }
  | { type: 'remove-from-queue'; payload: { index: number } }
  | { type: 'move-in-queue'; payload: { fromIndex: number; toIndex: number } }
  | { type: 'set-queue-index'; payload: { index: number } }
  | { type: 'clear-queue'; payload: undefined }
  | {
      type: 'search';
      payload: { query: string; params?: string; continuation?: string };
    };

// Host -> Client messages
export type ServerMessage =
  | {
      type: 'hello-ack';
      payload: { deviceId: string; name: string; version: string };
    }
  | { type: 'pong'; payload: { id: string } }
  | { type: 'state'; payload: PlayerState }
  | {
      type: 'player-state-changed';
      payload: { isPlaying: boolean; position: number };
    }
  | { type: 'position-changed'; payload: { position: number } }
  | { type: 'volume-changed'; payload: { volume: number; muted: boolean } }
  | { type: 'repeat-changed'; payload: { mode: RepeatMode } }
  | { type: 'shuffle-changed'; payload: { enabled: boolean } }
  | { type: 'queue-changed'; payload: { items: Song[] } }
  | { type: 'video-changed'; payload: { song?: Song } }
  | { type: 'search-results'; payload: { id?: string; results: unknown } }
  | { type: 'error'; payload: { code: string; message: string } };

export function isObject(obj: unknown): obj is Record<string, unknown> {
  return typeof obj === 'object' && obj !== null && !Array.isArray(obj);
}

function isString(v: unknown): v is string {
  return typeof v === 'string';
}

function isNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function isBoolean(v: unknown): v is boolean {
  return typeof v === 'boolean';
}

export function parseClientMessage(
  obj: unknown,
): { ok: true; message: ClientMessage } | { ok: false; error: string } {
  if (!isObject(obj) || !isString(obj.type)) {
    return { ok: false, error: 'Invalid envelope: missing type' };
  }
  const { type, payload } = obj as { type: string; payload?: unknown };
  const pl = isObject(payload) ? payload : {};

  switch (type) {
    case 'hello':
      return { ok: true, message: { type, payload: pl } };
    case 'ping':
    case 'snapshot':
    case 'play':
    case 'pause':
    case 'toggle-play':
    case 'next':
    case 'previous':
    case 'mute-unmute':
    case 'like':
    case 'dislike':
    case 'clear-queue':
      return { ok: true, message: { type, payload: undefined } };
    case 'seek': {
      if (!isNumber(pl.seconds))
        return { ok: false, error: 'seek requires seconds' };
      return { ok: true, message: { type, payload: { seconds: pl.seconds } } };
    }
    case 'volume': {
      if (!isNumber(pl.volume) || pl.volume < 0 || pl.volume > 100) {
        return { ok: false, error: 'volume requires 0-100' };
      }
      return { ok: true, message: { type, payload: { volume: pl.volume } } };
    }
    case 'repeat': {
      if (pl.mode !== 'NONE' && pl.mode !== 'ONE' && pl.mode !== 'ALL') {
        return { ok: false, error: 'repeat requires mode NONE|ONE|ALL' };
      }
      return { ok: true, message: { type, payload: { mode: pl.mode } } };
    }
    case 'shuffle': {
      if (!isBoolean(pl.enabled))
        return { ok: false, error: 'shuffle requires enabled boolean' };
      return { ok: true, message: { type, payload: { enabled: pl.enabled } } };
    }
    case 'add-to-queue': {
      if (!isString(pl.videoId))
        return { ok: false, error: 'add-to-queue requires videoId' };
      const insertPosition =
        pl.insertPosition === 'after-current' || pl.insertPosition === 'end'
          ? pl.insertPosition
          : undefined;
      return {
        ok: true,
        message: { type, payload: { videoId: pl.videoId, insertPosition } },
      };
    }
    case 'remove-from-queue': {
      if (!isNumber(pl.index))
        return { ok: false, error: 'remove-from-queue requires index' };
      return { ok: true, message: { type, payload: { index: pl.index } } };
    }
    case 'move-in-queue': {
      if (!isNumber(pl.fromIndex) || !isNumber(pl.toIndex)) {
        return {
          ok: false,
          error: 'move-in-queue requires fromIndex and toIndex',
        };
      }
      return {
        ok: true,
        message: {
          type,
          payload: { fromIndex: pl.fromIndex, toIndex: pl.toIndex },
        },
      };
    }
    case 'set-queue-index': {
      if (!isNumber(pl.index))
        return { ok: false, error: 'set-queue-index requires index' };
      return { ok: true, message: { type, payload: { index: pl.index } } };
    }
    case 'search': {
      if (!isString(pl.query))
        return { ok: false, error: 'search requires query' };
      return {
        ok: true,
        message: {
          type,
          payload: {
            query: pl.query,
            params: typeof pl.params === 'string' ? pl.params : undefined,
            continuation:
              typeof pl.continuation === 'string' ? pl.continuation : undefined,
          },
        },
      };
    }
    default:
      return { ok: false, error: `Unknown message type: ${type}` };
  }
}
