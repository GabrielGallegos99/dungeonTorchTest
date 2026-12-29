import { joinRoom } from 'trystero';

const APP_ID = 'torchlight-coop-cave-v01';

/**
 * Generates an easy-to-read 4-character room code (excludes confusing 0/O/1/I/L).
 */
export function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return code;
}

/**
 * Minimal 2-player room sync combining:
 *  1) Trystero WebRTC P2P (distributed Nostr signaling) for zero-server internet play
 *  2) Local BroadcastChannel bridge for instant same-browser 2-tab playtesting (works even offline)
 */
export function createRoomConnection(roomCode, callbacks) {
  const selfId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const normalizedRoom = roomCode.trim().toUpperCase();
  const activePeers = new Map(); // senderId -> lastSeenMs
  let modeLabel = 'P2P';

  // --- 1. Trystero WebRTC P2P ---
  let room = null;
  let sendStateP2P = null;
  let sendSeedP2P = null;
  let sendHelloP2P = null;

  try {
    room = joinRoom(
      {
        appId: APP_ID,
        rtcConfig: {
          iceServers: [
            { urls: 'stun:stun.l.google.com:19302' },
            { urls: 'stun:stun1.l.google.com:19302' },
            { urls: 'stun:stun.cloudflare.com:3478' },
          ],
        },
      },
      normalizedRoom
    );

    const [txState, rxState] = room.makeAction('state');
    const [txSeed, rxSeed] = room.makeAction('seed');
    const [txHello, rxHello] = room.makeAction('hello');
    sendStateP2P = txState;
    sendSeedP2P = txSeed;
    sendHelloP2P = txHello;

    rxState((payload, peerId) => {
      if (!payload || payload.id === selfId) return;
      modeLabel = 'WebRTC P2P';
      markPeer(payload.id || peerId);
      callbacks.onRemoteState?.(payload);
    });

    rxSeed((payload) => {
      if (!payload || payload.id === selfId) return;
      markPeer(payload.id);
      callbacks.onSeedSync?.(payload.seedNum);
    });

    rxHello((payload, peerId) => {
      if (!payload || payload.id === selfId) return;
      modeLabel = 'WebRTC P2P';
      markPeer(payload.id || peerId);
      callbacks.onPeerHello?.(payload);
    });

    const onJoin = room.onPeerJoin || room.onUserJoin;
    const onLeave = room.onPeerLeave || room.onUserLeave;

    if (typeof onJoin === 'function') {
      onJoin(() => {
        // Announce our current seed/state to the newly joined peer
        callbacks.onPeerJoinedRaw?.();
      });
    }
    if (typeof onLeave === 'function') {
      onLeave(() => {
        // Stale-peer cleanup handles disconnects cleanly even across hybrid channels
      });
    }
  } catch (err) {
    console.warn('Trystero P2P initialization failed; continuing with local channel:', err);
  }

  // --- 2. Same-origin BroadcastChannel (instant local 2-tab playtesting) ---
  let bc = null;
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(`${APP_ID}:${normalizedRoom}`);
    bc.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.id === selfId) return;

      if (msg.type === 'state') {
        if (modeLabel === 'P2P') modeLabel = 'Local Tabs';
        markPeer(msg.id);
        callbacks.onRemoteState?.(msg.payload);
      } else if (msg.type === 'seed') {
        markPeer(msg.id);
        callbacks.onSeedSync?.(msg.seedNum);
      } else if (msg.type === 'hello') {
        if (modeLabel === 'P2P') modeLabel = 'Local Tabs';
        markPeer(msg.id);
        callbacks.onPeerHello?.(msg);
      } else if (msg.type === 'bye') {
        removePeer(msg.id);
      }
    };
  }

  function markPeer(id) {
    const wasEmpty = activePeers.size === 0;
    activePeers.set(id, performance.now());
    if (wasEmpty) {
      callbacks.onConnectionChange?.(true, modeLabel);
    }
  }

  function removePeer(id) {
    if (activePeers.delete(id) && activePeers.size === 0) {
      callbacks.onConnectionChange?.(false, modeLabel);
    }
  }

  // Expire peer if silent for >4 seconds (tab closed or dropped)
  const pruneTimer = setInterval(() => {
    const now = performance.now();
    for (const [id, lastSeen] of activePeers.entries()) {
      if (now - lastSeen > 4000) {
        removePeer(id);
      }
    }
  }, 1500);

  function sendState(state) {
    const packet = { id: selfId, ...state };
    try {
      sendStateP2P?.(packet);
    } catch {
      // Ignore transient WebRTC send errors
    }
    bc?.postMessage({ type: 'state', id: selfId, payload: packet });
  }

  function sendSeed(seedNum) {
    const packet = { id: selfId, seedNum };
    try {
      sendSeedP2P?.(packet);
    } catch {
      // Ignore
    }
    bc?.postMessage({ type: 'seed', id: selfId, seedNum });
  }

  function sendHello(seedNum) {
    const packet = { id: selfId, seedNum };
    try {
      sendHelloP2P?.(packet);
    } catch {
      // Ignore
    }
    bc?.postMessage({ type: 'hello', id: selfId, seedNum });
  }

  function destroy() {
    clearInterval(pruneTimer);
    try {
      bc?.postMessage({ type: 'bye', id: selfId });
      bc?.close();
    } catch {
      // Ignore
    }
    try {
      room?.leave();
    } catch {
      // Ignore
    }
    activePeers.clear();
  }

  window.addEventListener('beforeunload', () => {
    try {
      bc?.postMessage({ type: 'bye', id: selfId });
    } catch {
      // Ignore
    }
  });

  return {
    selfId,
    roomCode: normalizedRoom,
    sendState,
    sendSeed,
    sendHello,
    destroy,
  };
}
