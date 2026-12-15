import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pino } from 'pino';
import { WhatsAppConnection } from '../../src/modules/whatsapp/connection.js';
import type { ConnectionDeps } from '../../src/modules/whatsapp/connection.js';
import type { LoadedAuth } from '../../src/modules/whatsapp/auth-store.js';

/**
 * The connection's state machine, against a fake library.
 *
 * Nothing here touches WhatsApp or the database. The library is replaced by a
 * socket that does what these tests tell it to — open, drop, get replaced — so each
 * case can ask the one question that matters: given *this* thing happening, what
 * does the manager do next? That is where a connection earns or loses the shop's
 * trust, and none of it can be exercised against the real service on demand.
 */

class FakeSocket {
  handlers = new Map<string, (payload: unknown) => void>();
  ev = { on: (event: string, handler: (payload: unknown) => void) => void this.handlers.set(event, handler) };
  user: { id: string } | undefined;
  /** Ended by either side. As with the library, a closed socket cannot send a logout. */
  closed = false;
  end = vi.fn(() => {
    this.closed = true;
  });
  logout = vi.fn(async () => {
    if (this.closed) throw new Error('Connection Closed');
    // As the library does: tells WhatsApp, then ends the socket with a logged-out close.
    this.close(401);
  });

  emit(event: string, payload?: unknown): void {
    this.handlers.get(event)?.(payload);
  }
  open(id = '923001234567:12@s.whatsapp.net'): void {
    this.user = { id };
    this.emit('connection.update', { connection: 'open' });
  }
  /** `data` is what the library attaches to a stream error: its reason node. */
  close(statusCode?: number, data?: unknown): void {
    this.closed = true;
    this.emit('connection.update', {
      connection: 'close',
      lastDisconnect: { error: { output: { statusCode }, data } },
    });
  }
}

interface Rig {
  conn: WhatsAppConnection;
  sockets: FakeSocket[];
  configs: Record<string, unknown>[];
  deps: ConnectionDeps;
  auth: LoadedAuth;
  lease: { acquire: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> };
  clearAuth: ReturnType<typeof vi.fn>;
  loadLibrary: ReturnType<typeof vi.fn>;
  library: {
    makeWASocket: ReturnType<typeof vi.fn>;
    fetchLatestBaileysVersion: ReturnType<typeof vi.fn>;
    fetchLatestWaWebVersion: ReturnType<typeof vi.fn>;
  };
}

function rig({ linked = true, enabled = true }: { linked?: boolean; enabled?: boolean } = {}): Rig {
  const sockets: FakeSocket[] = [];
  const configs: Record<string, unknown>[] = [];

  const library = {
    makeWASocket: vi.fn((config: Record<string, unknown>) => {
      configs.push(config);
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    }),
    makeCacheableSignalKeyStore: (keys: unknown) => keys,
    // The library's repository, which has lagged behind what WhatsApp accepts…
    fetchLatestBaileysVersion: vi.fn(async () => ({ version: [2, 3000, 1] as [number, number, number], isLatest: true })),
    // …and WhatsApp Web itself. Both answer "not latest" with the built-in version when they cannot read it.
    fetchLatestWaWebVersion: vi.fn(async () => ({ version: [2, 3000, 9] as [number, number, number], isLatest: true })),
  };

  const auth: LoadedAuth = {
    state: { creds: { me: linked ? { id: '923001234567:12@s.whatsapp.net' } : undefined }, keys: {} } as never,
    saveCreds: vi.fn(async () => undefined),
    linked,
  };
  const lease = { acquire: vi.fn(async () => true), release: vi.fn(async () => undefined) };
  const clearAuth = vi.fn(async () => undefined);
  const loadLibrary = vi.fn(async () => library as never);

  const deps: ConnectionDeps = {
    enabled,
    loadLibrary,
    loadAuth: vi.fn(async () => auth),
    clearAuth,
    lease,
    logger: pino({ level: 'silent' }) as never,
    renderQr: async (raw) => `data:image/png;base64,${raw}`,
  };

  return { conn: new WhatsAppConnection(deps), sockets, configs, deps, auth, lease, clearAuth, loadLibrary, library };
}

/** Lets queued promise callbacks run: the manager handles socket events in the background. */
const settle = () => vi.advanceTimersByTimeAsync(1);

beforeEach(() => {
  vi.useFakeTimers();
  // Jitter is ±20%; pinning the dice makes the back-off exact.
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('when WhatsApp is switched off', () => {
  it('stays disabled and never loads the library', async () => {
    const r = rig({ enabled: false });

    await r.conn.start();

    expect(r.conn.getStatus()).toMatchObject({ enabled: false, state: 'DISABLED', qr: null });
    expect(r.loadLibrary).not.toHaveBeenCalled();
    expect(r.lease.acquire).not.toHaveBeenCalled();
    expect(r.sockets).toHaveLength(0);
  });

  it('refuses to be told to link or unlink, in words', async () => {
    const r = rig({ enabled: false });
    await r.conn.start();

    await expect(r.conn.startLinking()).rejects.toThrow(/switched off/i);
    await expect(r.conn.unlink()).rejects.toThrow(/switched off/i);
    expect(() => r.conn.requireConnected()).toThrow(/switched off/i);
  });
});

describe('starting up', () => {
  it('waits when another copy holds the connection, and says so', async () => {
    const r = rig();
    r.lease.acquire.mockResolvedValue(false);

    await r.conn.start();

    expect(r.conn.getStatus().state).toBe('STANDBY');
    expect(r.conn.getStatus().message).toMatch(/another running copy/i);
    expect(r.loadLibrary).not.toHaveBeenCalled();
    expect(r.sockets).toHaveLength(0);
  });

  it('takes over from a copy that stopped renewing', async () => {
    const r = rig();
    r.lease.acquire.mockResolvedValueOnce(false).mockResolvedValue(true);
    await r.conn.start();
    expect(r.conn.getStatus().state).toBe('STANDBY');

    await vi.advanceTimersByTimeAsync(30_000);

    expect(r.conn.getStatus().state).toBe('CONNECTING');
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('treats an unreachable database as "not mine yet" rather than crashing', async () => {
    const r = rig();
    r.lease.acquire.mockRejectedValue(new Error('connect ECONNREFUSED'));

    await expect(r.conn.start()).resolves.toBeUndefined();

    expect(r.conn.getStatus().state).toBe('STANDBY');
    await r.conn.stop();
  });

  it('idles on a QR-less "not linked" state when no account has been linked', async () => {
    const r = rig({ linked: false });

    await r.conn.start();

    expect(r.conn.getStatus()).toMatchObject({ state: 'NOT_LINKED', qr: null });
    // No socket until someone asks to link: a QR socket left running times out and
    // would be one more thing to reconnect for no reason.
    expect(r.sockets).toHaveLength(0);
    await r.conn.stop();
  });

  it('reconnects by itself when an account is already linked', async () => {
    const r = rig();

    await r.conn.start();
    r.sockets[0]!.open();
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'CONNECTED', phone: '+92 ••••••4567' });
    expect(r.conn.isConnected()).toBe(true);
    expect(r.conn.requireConnected()).toBe(r.sockets[0]);
    await r.conn.stop();
  });

  it('reports a login it cannot decrypt instead of retrying forever', async () => {
    const r = rig();
    (r.deps.loadAuth as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('The stored WhatsApp login could not be decrypted.'));

    await r.conn.start();

    expect(r.conn.getStatus()).toMatchObject({ state: 'ERROR' });
    expect(r.conn.getStatus().message).toMatch(/could not be decrypted/i);
    expect(r.sockets).toHaveLength(0);
    await r.conn.stop();
  });

  it('can recover from that by linking again, which clears the unreadable login', async () => {
    const r = rig();
    (r.deps.loadAuth as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('could not be decrypted'));
    await r.conn.start();
    expect(r.conn.getStatus().state).toBe('ERROR');
    (r.deps.loadAuth as ReturnType<typeof vi.fn>).mockResolvedValue({ ...r.auth, linked: false });

    await r.conn.startLinking();

    expect(r.clearAuth).toHaveBeenCalled();
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });
});

describe('what the socket is configured to do', () => {
  it('only sends: no history, no presence, no previews, nothing remembered', async () => {
    const r = rig();

    await r.conn.start();

    expect(r.configs[0]).toMatchObject({
      syncFullHistory: false,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
    });
    const config = r.configs[0] as { shouldSyncHistoryMessage: () => boolean; getMessage: () => Promise<unknown> };
    expect(config.shouldSyncHistoryMessage()).toBe(false);
    await expect(config.getMessage()).resolves.toBeUndefined();
    await r.conn.stop();
  });

  it('listens to two events only — in particular, never to incoming messages', async () => {
    const r = rig();

    await r.conn.start();

    expect([...r.sockets[0]!.handlers.keys()].sort()).toEqual(['connection.update', 'creds.update']);
    await r.conn.stop();
  });

  it('saves the login whenever the library updates it', async () => {
    const r = rig();
    await r.conn.start();

    r.sockets[0]!.emit('creds.update', {});
    r.sockets[0]!.emit('creds.update', {});
    await settle();

    expect(r.auth.saveCreds).toHaveBeenCalledTimes(2);
    await r.conn.stop();
  });

  it('presents the version WhatsApp Web itself serves, since WhatsApp turns an outdated one away (405)', async () => {
    const r = rig();

    await r.conn.start();

    expect(r.configs[0]).toMatchObject({ version: [2, 3000, 9] });
    await r.conn.stop();
  });

  it('falls back to the library’s repository when WhatsApp Web cannot be read', async () => {
    const r = rig();
    // How the lookup answers when it fails: the built-in version, flagged as not the latest.
    r.library.fetchLatestWaWebVersion.mockResolvedValue({ version: [2, 3000, 5], isLatest: false });

    await r.conn.start();

    expect(r.configs[0]).toMatchObject({ version: [2, 3000, 1] });
    await r.conn.stop();
  });

  it('falls back to the library’s own protocol version if both lookups fail', async () => {
    const r = rig();
    r.library.fetchLatestWaWebVersion.mockRejectedValue(new Error('offline'));
    r.library.fetchLatestBaileysVersion.mockRejectedValue(new Error('offline'));

    await r.conn.start();

    expect(r.configs[0]).not.toHaveProperty('version');
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('asks again after WhatsApp turns the version away, rather than presenting it for six more hours', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    expect(r.library.fetchLatestWaWebVersion).toHaveBeenCalledTimes(1);

    r.sockets[0]!.close(405);
    await settle();
    await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);

    expect(r.sockets).toHaveLength(2);
    expect(r.library.fetchLatestWaWebVersion).toHaveBeenCalledTimes(2);
    await r.conn.stop();
  });
});

describe('linking an account', () => {
  it('shows the QR code, and only while it is waiting to be scanned', async () => {
    const r = rig({ linked: false });
    await r.conn.start();

    await r.conn.startLinking();
    r.sockets[0]!.emit('connection.update', { connection: 'connecting' });
    r.sockets[0]!.emit('connection.update', { qr: 'qr-payload-1' });
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'WAITING_FOR_SCAN', qr: 'data:image/png;base64,qr-payload-1' });
    expect(r.conn.getStatus().message).toMatch(/Linked devices/i);
    await r.conn.stop();
  });

  it('swaps in each fresh QR code as WhatsApp rotates it', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();

    r.sockets[0]!.emit('connection.update', { qr: 'first' });
    await settle();
    r.sockets[0]!.emit('connection.update', { qr: 'second' });
    await settle();

    expect(r.conn.getStatus().qr).toBe('data:image/png;base64,second');
    await r.conn.stop();
  });

  it('clears any half-finished login first, so a link always begins from nothing', async () => {
    const r = rig({ linked: false });
    await r.conn.start();

    await r.conn.startLinking();

    expect(r.clearAuth).toHaveBeenCalledOnce();
    await r.conn.stop();
  });

  it('completes the link by reconnecting at once when WhatsApp asks for a restart', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();
    r.sockets[0]!.emit('connection.update', { qr: 'qr' });
    await settle();
    // Scanned: the library has stored the new identity and WhatsApp asks to restart.
    r.auth.state.creds.me = { id: '923001234567:12@s.whatsapp.net' } as never;

    r.sockets[0]!.close(515);
    await settle();

    // Not an error, not delayed, and the old QR is gone.
    expect(r.sockets).toHaveLength(2);
    expect(r.conn.getStatus()).toMatchObject({ state: 'CONNECTING', qr: null, message: null });

    r.sockets[1]!.open();
    await settle();
    expect(r.conn.getStatus().state).toBe('CONNECTED');
    await r.conn.stop();
  });

  it('says the QR code expired, rather than retrying a connection that was never made', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();
    r.sockets[0]!.emit('connection.update', { qr: 'qr' });
    await settle();

    r.sockets[0]!.close(408);
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'NOT_LINKED', qr: null });
    expect(r.conn.getStatus().message).toMatch(/expired/i);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('stops at "not linked" when WhatsApp cannot be reached for a code, instead of retrying an account that is not there', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();

    r.sockets[0]!.close(428);
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'NOT_LINKED', qr: null, attempts: null, retryInSeconds: null });
    expect(r.conn.getStatus().message).toMatch(/internet connection, then press Link WhatsApp/i);
    // WhatsApp's own code is named, so whoever helps the shop can tell a blocked network from a refused version.
    expect(r.conn.getStatus().message).toContain('428');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('says WhatsApp turned the app’s version away (405), not that the internet is down', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();

    r.sockets[0]!.close(405);
    await settle();

    const status = r.conn.getStatus();
    expect(status.state).toBe('NOT_LINKED');
    expect(status.message).toMatch(/did not accept the version of WhatsApp Web/i);
    expect(status.message).toContain('405');
    expect(status.message).not.toMatch(/internet/i);
    await r.conn.stop();
  });

  it('stops at "not linked" when the connection drops while a code is showing', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();
    r.sockets[0]!.emit('connection.update', { qr: 'qr' });
    await settle();

    r.sockets[0]!.close(500);
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'NOT_LINKED', qr: null });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('keeps retrying a link that was just scanned, while it completes', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();
    r.sockets[0]!.emit('connection.update', { qr: 'qr' });
    await settle();
    // Scanned: the library holds the new identity, and WhatsApp asks to restart.
    r.auth.state.creds.me = { id: '923001234567:12@s.whatsapp.net' } as never;
    r.sockets[0]!.close(515);
    await settle();

    r.sockets[1]!.close(428);
    await settle();

    expect(r.conn.getStatus().state).toBe('RECONNECTING');
    await r.conn.stop();
  });

  it('will not link over an account that is already linked', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();

    await expect(r.conn.startLinking()).rejects.toThrow(/already linked/i);
    await r.conn.stop();
  });

  it('survives the QR image failing to draw', async () => {
    const r = rig({ linked: false });
    r.deps.renderQr = async () => {
      throw new Error('canvas exploded');
    };
    const conn = new WhatsAppConnection(r.deps);
    await conn.start();
    await conn.startLinking();

    r.sockets[0]!.emit('connection.update', { qr: 'qr' });
    await settle();

    expect(conn.getStatus().qr).toBeNull();
    await conn.stop();
  });
});

describe('when the connection drops', () => {
  async function connected() {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    return r;
  }

  it('retries with growing delays, capped, and says how long until the next try', async () => {
    const r = await connected();
    const delays: number[] = [];

    for (let drop = 0; drop < 8; drop += 1) {
      r.sockets.at(-1)!.close(428);
      await settle();
      const status = r.conn.getStatus();
      expect(status.state).toBe('RECONNECTING');
      delays.push(status.retryInSeconds!);
      await vi.advanceTimersByTimeAsync(status.retryInSeconds! * 1000);
    }

    // 2s, 4s, 8s, 16s, 32s, then held at the 60s ceiling.
    expect(delays).toEqual([2, 4, 8, 16, 32, 60, 60, 60]);
    await r.conn.stop();
  });

  it('starts the back-off over once it has been connected again', async () => {
    const r = await connected();
    for (let drop = 0; drop < 3; drop += 1) {
      r.sockets.at(-1)!.close(428);
      await settle();
      await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
    }
    r.sockets.at(-1)!.open();
    await settle();

    r.sockets.at(-1)!.close(428);
    await settle();

    expect(r.conn.getStatus().retryInSeconds).toBe(2);
    await r.conn.stop();
  });

  it('keeps the number visible while reconnecting, but drops it once the link is gone', async () => {
    const r = await connected();

    r.sockets[0]!.close(428);
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'RECONNECTING', phone: '+92 ••••••4567', connectedAt: null });
    expect(r.conn.isConnected()).toBe(false);
    await r.conn.stop();
  });

  it('keeps going after the library throws while opening a socket', async () => {
    const r = await connected();
    r.library.makeWASocket.mockImplementationOnce(() => {
      throw new Error('boom');
    });

    r.sockets[0]!.close(428);
    await settle();
    await vi.advanceTimersByTimeAsync(2_000);

    // The failed attempt scheduled another rather than leaving the manager stuck.
    expect(r.conn.getStatus().state).toBe('RECONNECTING');
    await vi.advanceTimersByTimeAsync(4_000);
    expect(r.sockets.length).toBeGreaterThanOrEqual(2);
    await r.conn.stop();
  });

  it('ignores a replaced socket that is still winding down', async () => {
    const r = await connected();
    r.sockets[0]!.close(428);
    await settle();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(r.sockets).toHaveLength(2);
    r.sockets[1]!.open();
    await settle();

    // The old socket reports a late close. It must not drag the new one down.
    r.sockets[0]!.close(401);
    await settle();

    expect(r.conn.getStatus().state).toBe('CONNECTED');
    expect(r.clearAuth).not.toHaveBeenCalled();
    await r.conn.stop();
  });

  it('counts the tries, and after five says to check the internet or link again', async () => {
    const r = await connected();
    expect(r.conn.getStatus().attempts).toBeNull();

    r.sockets.at(-1)!.close(428);
    await settle();
    expect(r.conn.getStatus()).toMatchObject({ attempts: 1, message: expect.stringMatching(/lost/i) });

    for (let drop = 1; drop < 5; drop += 1) {
      await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
      r.sockets.at(-1)!.close(428);
      await settle();
    }

    const status = r.conn.getStatus();
    expect(status.attempts).toBe(5);
    expect(status.message).toMatch(/not reconnected after 5 tries/i);
    expect(status.message).toMatch(/unlink and link again/i);
    // The last of WhatsApp's own codes, so whoever helps the shop can tell why it keeps failing.
    expect(status.message).toContain('WhatsApp code 428');
    await r.conn.stop();
  });

  it('after five refusals of its version, says so rather than blaming the internet', async () => {
    const r = await connected();

    for (let drop = 0; drop < 5; drop += 1) {
      if (drop > 0) await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
      r.sockets.at(-1)!.close(405);
      await settle();
    }

    const status = r.conn.getStatus();
    expect(status.attempts).toBe(5);
    expect(status.message).toMatch(/did not accept the version of WhatsApp Web/i);
    expect(status.message).not.toMatch(/internet/i);
    await r.conn.stop();
  });

  it('tries again at once when asked, without waiting out the delay', async () => {
    const r = await connected();
    r.sockets[0]!.close(428);
    await settle();
    expect(r.conn.getStatus().retryInSeconds).toBe(2);

    await r.conn.retryNow();

    expect(r.sockets).toHaveLength(2);
    expect(r.conn.getStatus().state).toBe('CONNECTING');
    // The waiting retry was called off, not left to open a third socket.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(r.sockets).toHaveLength(2);
    await r.conn.stop();
  });

  it('refuses to "try now" when it is not waiting to reconnect', async () => {
    const r = await connected();

    await expect(r.conn.retryNow()).rejects.toThrow(/not waiting to reconnect/i);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  // Neither retries on its own, but the login is still good: once the other copy is closed,
  // or the phone sorted out, the person can reconnect with it rather than linking afresh.
  for (const [code, state] of [
    [440, 'REPLACED'],
    [403, 'REJECTED'],
  ] as const) {
    it(`reconnects on request after ${state === 'REPLACED' ? 'a takeover' : 'a refusal'}, with the same login`, async () => {
      const r = await connected();
      r.sockets[0]!.close(code);
      await settle();
      expect(r.conn.getStatus().state).toBe(state);

      await r.conn.retryNow();

      expect(r.sockets).toHaveLength(2);
      expect(r.clearAuth).not.toHaveBeenCalled();
      await r.conn.stop();
    });
  }
});

describe('when WhatsApp ends the session', () => {
  async function connected() {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    return r;
  }

  it('forgets the login and asks for a new link when removed from the phone', async () => {
    const r = await connected();

    r.sockets[0]!.close(401);
    await settle();

    expect(r.conn.getStatus().state).toBe('LOGGED_OUT');
    expect(r.conn.getStatus().message).toMatch(/unlinked from the phone/i);
    expect(r.clearAuth).toHaveBeenCalledOnce();
    // And it does not hammer a login that can never work again.
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('treats being removed from the phone as an unlink, though WhatsApp words it as a conflict', async () => {
    const r = await connected();

    // The stream error WhatsApp sends when the phone logs this device out; the library calls it a takeover.
    r.sockets[0]!.close(440, { tag: 'conflict', attrs: { type: 'device_removed' } });
    await settle();

    expect(r.conn.getStatus().state).toBe('LOGGED_OUT');
    expect(r.conn.getStatus().message).toMatch(/unlinked from the phone/i);
    expect(r.clearAuth).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('can be linked again straight after being logged out', async () => {
    const r = await connected();
    r.sockets[0]!.close(401);
    await settle();
    (r.deps.loadAuth as ReturnType<typeof vi.fn>).mockResolvedValue({ ...r.auth, linked: false });

    await r.conn.startLinking();

    expect(r.sockets).toHaveLength(2);
    await r.conn.stop();
  });

  it('stands down, without fighting, when another device takes the session', async () => {
    const r = await connected();

    r.sockets[0]!.close(440);
    await settle();

    expect(r.conn.getStatus().state).toBe('REPLACED');
    expect(r.conn.getStatus().message).toMatch(/took over/i);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    // Replaced is not logged out: the login is still good once the other side lets go.
    expect(r.clearAuth).not.toHaveBeenCalled();
    await r.conn.stop();
  });

  it('stops and says so when WhatsApp refuses the connection', async () => {
    const r = await connected();

    r.sockets[0]!.close(403);
    await settle();

    expect(r.conn.getStatus().state).toBe('REJECTED');
    expect(r.conn.getStatus().message).toMatch(/refused/i);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  // 411 is WhatsApp telling the app the account no longer works with this kind of login.
  it('stops retrying a login WhatsApp calls a mismatch (411) three times in a row, and asks for a new link', async () => {
    const r = await connected();

    for (let close = 0; close < 3; close += 1) {
      if (close > 0) await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
      r.sockets.at(-1)!.close(411);
      await settle();
    }

    expect(r.conn.getStatus().state).toBe('LOGGED_OUT');
    expect(r.conn.getStatus().message).toMatch(/saved WhatsApp login stopped working/i);
    expect(r.clearAuth).toHaveBeenCalledOnce();
    const sockets = r.sockets.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(sockets);
    await r.conn.stop();
  });

  it('retries a single mismatch (411) like any other drop, in case it passes', async () => {
    const r = await connected();

    r.sockets[0]!.close(411);
    await settle();
    expect(r.conn.getStatus().state).toBe('RECONNECTING');
    await vi.advanceTimersByTimeAsync(2_000);
    r.sockets[1]!.open();
    await settle();

    // Connected again in between, so these two do not add up to "three in a row".
    for (let close = 0; close < 2; close += 1) {
      if (close > 0) await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
      r.sockets.at(-1)!.close(411);
      await settle();
    }

    expect(r.conn.getStatus().state).toBe('RECONNECTING');
    expect(r.clearAuth).not.toHaveBeenCalled();
    await r.conn.stop();
  });

  // The library documents 500 as a server-side error: "the session is not known to be bad".
  // A WhatsApp outage can return it for as long as it lasts, and a login deleted during one
  // cannot be got back without the phone, so it is retried like a dropped connection.
  it('keeps the saved login through any run of server errors (500), retrying with back-off', async () => {
    const r = await connected();

    for (let close = 0; close < 8; close += 1) {
      if (close > 0) await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
      r.sockets.at(-1)!.close(500);
      await settle();
    }

    const status = r.conn.getStatus();
    expect(status.state).toBe('RECONNECTING');
    expect(status.attempts).toBe(8);
    expect(r.clearAuth).not.toHaveBeenCalled();
    // The way out stays in view and names the code, so whoever helps the shop can see why.
    expect(status.message).toContain('WhatsApp code 500');
    expect(status.message).toMatch(/unlink and link again/i);
    // And it is still trying: the next retry is already waiting, and opens another socket.
    expect(r.sockets).toHaveLength(8);
    await vi.advanceTimersByTimeAsync(status.retryInSeconds! * 1000);
    expect(r.sockets).toHaveLength(9);
    await r.conn.stop();
  });

  it('recovers by itself when the server errors (500) stop', async () => {
    const r = await connected();

    for (let close = 0; close < 4; close += 1) {
      if (close > 0) await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
      r.sockets.at(-1)!.close(500);
      await settle();
    }
    await vi.advanceTimersByTimeAsync(r.conn.getStatus().retryInSeconds! * 1000);
    r.sockets.at(-1)!.open();
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'CONNECTED', attempts: null });
    expect(r.clearAuth).not.toHaveBeenCalled();
    await r.conn.stop();
  });
});

describe('unlinking and linking again in one step', () => {
  async function stuck(code: number) {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    r.sockets[0]!.close(code);
    await settle();
    // What the next load finds once the old login has been cleared: fresh keys, no identity.
    (r.deps.loadAuth as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...r.auth,
      linked: false,
      state: { creds: {}, keys: {} } as never,
    });
    return r;
  }

  it('from reconnecting: forgets the saved login, stops retrying it and shows a fresh QR code', async () => {
    const r = await stuck(428);
    expect(r.conn.getStatus().state).toBe('RECONNECTING');

    await r.conn.relink();
    r.sockets.at(-1)!.emit('connection.update', { qr: 'fresh-code' });
    await settle();

    expect(r.clearAuth).toHaveBeenCalled();
    expect(r.conn.getStatus()).toMatchObject({ state: 'WAITING_FOR_SCAN', qr: 'data:image/png;base64,fresh-code' });
    // The retry that was waiting for the old login never fires.
    const sockets = r.sockets.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(sockets);
    await r.conn.stop();
  });

  it('from taken over: links afresh rather than leaving the shop with no way back', async () => {
    const r = await stuck(440);
    expect(r.conn.getStatus().state).toBe('REPLACED');

    await r.conn.relink();
    r.sockets.at(-1)!.emit('connection.update', { qr: 'fresh-code' });
    await settle();

    expect(r.conn.getStatus().state).toBe('WAITING_FOR_SCAN');
    await r.conn.stop();
  });

  it('ends on "not linked" with a way to link, never on reconnecting, when WhatsApp cannot be reached for a code', async () => {
    const r = await stuck(428);

    await r.conn.relink();
    r.sockets.at(-1)!.close(428);
    await settle();

    expect(r.conn.getStatus()).toMatchObject({ state: 'NOT_LINKED', attempts: null });
    const sockets = r.sockets.length;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(sockets);
    await r.conn.stop();
  });

  it('is refused while another running copy holds the connection', async () => {
    const r = rig();
    r.lease.acquire.mockResolvedValue(false);
    await r.conn.start();

    await expect(r.conn.relink()).rejects.toThrow(/another running copy/i);
    expect(r.clearAuth).not.toHaveBeenCalled();
    await r.conn.stop();
  });
});

describe('the single-holder lease', () => {
  it('renews the lease while it runs', async () => {
    const r = rig();
    await r.conn.start();
    r.lease.acquire.mockClear();

    await vi.advanceTimersByTimeAsync(15_000 * 3);

    expect(r.lease.acquire).toHaveBeenCalledTimes(3);
    await r.conn.stop();
  });

  it('closes its socket and stands down the moment it loses the lease', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    // Someone else now holds it: the renewal, and the attempt to re-take it, both fail.
    r.lease.acquire.mockResolvedValue(false);

    await vi.advanceTimersByTimeAsync(15_000);

    expect(r.sockets[0]!.end).toHaveBeenCalled();
    expect(r.conn.getStatus().state).toBe('STANDBY');
    expect(r.conn.isConnected()).toBe(false);
    await r.conn.stop();
  });

  it('does not stand down over a database that merely did not answer', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    r.lease.acquire.mockRejectedValue(new Error('timeout'));

    await vi.advanceTimersByTimeAsync(15_000);

    expect(r.conn.getStatus().state).toBe('CONNECTED');
    await r.conn.stop();
  });
});

describe('shutting down and unlinking', () => {
  it('closes the socket without logging out, so the phone stays linked', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();

    await r.conn.stop();

    expect(r.sockets[0]!.end).toHaveBeenCalled();
    expect(r.sockets[0]!.logout).not.toHaveBeenCalled();
    expect(r.clearAuth).not.toHaveBeenCalled();
    expect(r.lease.release).toHaveBeenCalledOnce();
  });

  it('does not reconnect after it has been stopped', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    r.sockets[0]!.close(428);
    await settle();

    await r.conn.stop();
    await vi.advanceTimersByTimeAsync(5 * 60_000);

    expect(r.sockets).toHaveLength(1);
  });

  it('unlinks for good on request: tells WhatsApp, so the phone drops this device, then forgets the login', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();

    await r.conn.unlink();

    expect(r.sockets[0]!.logout).toHaveBeenCalledOnce();
    // Sent while the connection was still open: a logout sent down a closed socket never arrives.
    await expect(r.sockets[0]!.logout.mock.results[0]!.value).resolves.toBeUndefined();
    expect(r.clearAuth).toHaveBeenCalledOnce();
    expect(r.conn.getStatus()).toMatchObject({ state: 'NOT_LINKED', phone: null, qr: null });
    expect(r.conn.isConnected()).toBe(false);
    // The logout makes the socket report a close; that must not trigger a reconnect.
    r.sockets[0]!.close(401);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(r.sockets).toHaveLength(1);
    await r.conn.stop();
  });

  it('still forgets the login when logging out fails because it was already unlinked', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open();
    await settle();
    r.sockets[0]!.logout.mockRejectedValue(new Error('not connected'));

    await expect(r.conn.unlink()).resolves.toBeUndefined();

    expect(r.clearAuth).toHaveBeenCalledOnce();
    await r.conn.stop();
  });
});

describe('what the status will and will not say', () => {
  it('withholds the QR code outside the one state that shows it', async () => {
    const r = rig({ linked: false });
    await r.conn.start();
    await r.conn.startLinking();
    r.sockets[0]!.emit('connection.update', { qr: 'qr' });
    await settle();
    expect(r.conn.getStatus().qr).not.toBeNull();

    r.sockets[0]!.close(408);
    await settle();

    expect(r.conn.getStatus().qr).toBeNull();
    await r.conn.stop();
  });

  it('hides all but the last four digits of the linked number', async () => {
    const r = rig();
    await r.conn.start();
    r.sockets[0]!.open('923335551234:7@s.whatsapp.net');
    await settle();

    const { phone } = r.conn.getStatus();

    expect(phone).toBe('+92 ••••••1234');
    expect(phone).not.toContain('3335');
    await r.conn.stop();
  });
});
