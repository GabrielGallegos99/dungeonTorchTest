import { joinRoom } from 'trystero';
import mqtt from 'mqtt';

const APP_ID = 'torchlight-coop-cave-v04';
export const MAX_PLAYERS = 4;
const MAX_REMOTE_PEERS = MAX_PLAYERS - 1;

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
];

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
 * Ephemeral 4-player room sync (zero persistent/retained server state):
 *  1) Trystero WebRTC P2P (signaled over verified WSS MQTT brokers)
 *  2) Direct WSS MQTT pub/sub fallback (explicitly retain: false, qos: 0 so abandoned caves leave 0 bytes on relays)
 *  3) Same-origin BroadcastChannel (instant same-browser multi-tab playtesting)
 *
 * When the last player leaves a cave, all subscriptions close immediately and zero cave state
 * remains stored on any server or broker.
 */
export function createRoomConnection(roomCode, callbacks) {
  const selfId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const normalizedRoom = roomCode.trim().toUpperCase();
  const topic = `${APP_ID}/room/${normalizedRoom}`;

  const activePeers = new Map(); // senderId -> { lastSeen, transport }
  const seenEventIds = new Set();
  const p2pPeerIds = new Set();
  let eventCounter = 0;
  let relayReady = false;
  let destroyed = false;
  let roomFullNotified = false;

  function currentTransportLabel() {
    if (activePeers.size === 0) {
      return relayReady ? 'Relay ready' : 'Connecting relay...';
    }
    let hasP2P = false;
    let hasLocal = false;
    for (const info of activePeers.values()) {
      if (info.transport === 'WebRTC P2P') hasP2P = true;
      else if (info.transport === 'Local Tabs') hasLocal = true;
    }
    if (hasP2P && activePeers.size === p2pPeerIds.size) return 'WebRTC P2P';
    if (hasLocal && !hasP2P) return 'Local Tabs';
    if (hasP2P) return 'Hybrid P2P/WSS';
    return 'WSS Relay';
  }

  function notifyStatus() {
    callbacks.onConnectionChange?.(activePeers.size, currentTransportLabel(), relayReady);
  }

  function markPeer(id, transport) {
    if (!id || id === selfId) return false;

    const existing = activePeers.get(id);
    if (!existing && activePeers.size >= MAX_REMOTE_PEERS) {
      // If we just joined an already-full 4-player cave, notify the UI once
      if (!roomFullNotified) {
        roomFullNotified = true;
        callbacks.onRoomFull?.();
      }
      return false;
    }

    const isNew = !existing;
    const transportChanged = existing && existing.transport !== transport;
    activePeers.set(id, { lastSeen: performance.now(), transport });
    if (isNew || transportChanged) {
      notifyStatus();
    }
    return true;
  }

  function removePeer(id) {
    if (activePeers.delete(id)) {
      p2pPeerIds.delete(id);
      callbacks.onPeerLeave?.(id);
      notifyStatus();
    }
  }

  function dispatchEventOnce(evt, senderId, transport) {
    if (!evt || !senderId || senderId === selfId) return;
    if (!markPeer(senderId, transport)) return;

    if (evt.eid) {
      if (seenEventIds.has(evt.eid)) return;
      seenEventIds.add(evt.eid);
      if (seenEventIds.size > 600) {
        const first = seenEventIds.values().next().value;
        seenEventIds.delete(first);
      }
    }
    callbacks.onGameEvent?.(evt, senderId);
  }

  // --- Layer 1: Trystero WebRTC P2P over MQTT signaling ---
  let room = null;
  let sendStateP2P = null;
  let sendEnemiesP2P = null;
  let sendSeedP2P = null;
  let sendHelloP2P = null;
  let sendEventP2P = null;

  try {
    room = joinRoom(
      {
        appId: APP_ID,
        relayUrls: MQTT_BROKERS,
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
    const [txEnemies, rxEnemies] = room.makeAction('enm');
    const [txSeed, rxSeed] = room.makeAction('seed');
    const [txHello, rxHello] = room.makeAction('hello');
    const [txEvent, rxEvent] = room.makeAction('evt');
    sendStateP2P = txState;
    sendEnemiesP2P = txEnemies;
    sendSeedP2P = txSeed;
    sendHelloP2P = txHello;
    sendEventP2P = txEvent;

    rxState((payload, peerId) => {
      const sid = payload?.id || peerId;
      if (!payload || sid === selfId) return;
      p2pPeerIds.add(sid);
      if (markPeer(sid, 'WebRTC P2P')) {
        callbacks.onRemoteState?.(sid, payload);
      }
    });

    rxEnemies((payload, peerId) => {
      const sid = payload?.id || peerId;
      if (!payload || sid === selfId) return;
      p2pPeerIds.add(sid);
      if (markPeer(sid, 'WebRTC P2P')) {
        callbacks.onEnemySync?.(sid, payload);
      }
    });

    rxSeed((payload, peerId) => {
      const sid = payload?.id || peerId;
      if (!payload || sid === selfId) return;
      p2pPeerIds.add(sid);
      if (markPeer(sid, 'WebRTC P2P')) {
        callbacks.onSeedSync?.(payload.seedNum);
      }
    });

    rxHello((payload, peerId) => {
      const sid = payload?.id || peerId;
      if (!payload || sid === selfId) return;
      p2pPeerIds.add(sid);
      if (markPeer(sid, 'WebRTC P2P')) {
        callbacks.onPeerHello?.(sid, payload);
      }
    });

    rxEvent((payload, peerId) => {
      const sid = payload?.id || peerId;
      if (!payload || sid === selfId) return;
      p2pPeerIds.add(sid);
      dispatchEventOnce(payload, sid, 'WebRTC P2P');
    });

    const onJoin = room.onPeerJoin || room.onUserJoin;
    const onLeave = room.onPeerLeave || room.onUserLeave;

    if (typeof onJoin === 'function') {
      onJoin(() => {
        callbacks.onPeerJoinedRaw?.();
      });
    }
    if (typeof onLeave === 'function') {
      onLeave(() => {
        // Explicit bye packets + 5s silence timeout handle multi-transport disconnects cleanly
      });
    }
  } catch (err) {
    console.warn('Trystero WebRTC init skipped, using WSS relay fallback:', err);
  }

  // --- Layer 2: Ephemeral Direct WSS MQTT Relay Fallback (retain: false, zero server persistence) ---
  let mqttClient = null;
  let brokerIndex = 0;
  let failoverTimer = null;

  function connectMqttBroker(index) {
    if (destroyed) return;
    brokerIndex = index % MQTT_BROKERS.length;
    const url = MQTT_BROKERS[brokerIndex];

    if (mqttClient) {
      try {
        mqttClient.end(true);
      } catch {
        // Ignore
      }
      mqttClient = null;
    }

    const client = mqtt.connect(url, {
      clientId: `tl_${selfId}_${Math.random().toString(36).slice(2, 5)}`,
      clean: true, // Clean ephemeral session: broker deletes session immediately on disconnect
      connectTimeout: 4500,
      reconnectPeriod: 0,
    });
    mqttClient = client;

    clearTimeout(failoverTimer);
    failoverTimer = setTimeout(() => {
      if (!destroyed && mqttClient === client && !client.connected) {
        connectMqttBroker(brokerIndex + 1);
      }
    }, 4500);

    client.on('connect', () => {
      if (destroyed || mqttClient !== client) return;
      clearTimeout(failoverTimer);
      relayReady = true;
      client.subscribe(topic, { qos: 0 }, () => {
        notifyStatus();
        callbacks.onPeerJoinedRaw?.();
      });
    });

    client.on('message', (_topic, buf) => {
      if (destroyed) return;
      let msg;
      try {
        msg = JSON.parse(buf.toString());
      } catch {
        return;
      }
      if (!msg || msg.id === selfId) return;

      const existing = activePeers.get(msg.id);
      const label = existing?.transport === 'WebRTC P2P' ? 'WebRTC P2P' : 'WSS Relay';

      if (msg.t === 's') {
        if (markPeer(msg.id, label)) callbacks.onRemoteState?.(msg.id, msg.d);
      } else if (msg.t === 'm') {
        if (markPeer(msg.id, label)) callbacks.onEnemySync?.(msg.id, msg.d);
      } else if (msg.t === 'h') {
        if (markPeer(msg.id, label)) callbacks.onPeerHello?.(msg.id, { id: msg.id, seedNum: msg.n, host: Boolean(msg.r) });
      } else if (msg.t === 'c') {
        if (markPeer(msg.id, label)) callbacks.onSeedSync?.(msg.n);
      } else if (msg.t === 'e') {
        dispatchEventOnce(msg.e, msg.id, label);
      } else if (msg.t === 'b') {
        removePeer(msg.id);
      }
    });

    client.on('error', () => {
      if (destroyed || mqttClient !== client) return;
      relayReady = false;
      notifyStatus();
    });

    client.on('close', () => {
      if (destroyed || mqttClient !== client) return;
      relayReady = false;
      notifyStatus();
      clearTimeout(failoverTimer);
      failoverTimer = setTimeout(() => {
        if (!destroyed) connectMqttBroker(brokerIndex + 1);
      }, 2000);
    });
  }

  connectMqttBroker(0);

  function publishMqtt(obj) {
    if (mqttClient && mqttClient.connected) {
      try {
        // Strictly ephemeral: retain: false & qos: 0 ensures zero lingering cave data on brokers
        mqttClient.publish(topic, JSON.stringify(obj), { qos: 0, retain: false });
      } catch {
        // Ignore
      }
    }
  }

  // --- Layer 3: Same-origin BroadcastChannel ---
  let bc = null;
  if (typeof BroadcastChannel !== 'undefined') {
    bc = new BroadcastChannel(`${APP_ID}:${normalizedRoom}`);
    bc.onmessage = (event) => {
      const msg = event.data;
      if (!msg || msg.id === selfId) return;

      if (msg.type === 'state') {
        if (markPeer(msg.id, 'Local Tabs')) callbacks.onRemoteState?.(msg.id, msg.payload);
      } else if (msg.type === 'enemies') {
        if (markPeer(msg.id, 'Local Tabs')) callbacks.onEnemySync?.(msg.id, msg.payload);
      } else if (msg.type === 'seed') {
        if (markPeer(msg.id, 'Local Tabs')) callbacks.onSeedSync?.(msg.seedNum);
      } else if (msg.type === 'hello') {
        if (markPeer(msg.id, 'Local Tabs')) callbacks.onPeerHello?.(msg.id, msg);
      } else if (msg.type === 'event') {
        dispatchEventOnce(msg.evt, msg.id, 'Local Tabs');
      } else if (msg.type === 'bye') {
        removePeer(msg.id);
      }
    };
  }

  const pruneTimer = setInterval(() => {
    const now = performance.now();
    for (const [id, info] of activePeers.entries()) {
      if (now - info.lastSeen > 5000) {
        removePeer(id);
      }
    }
  }, 1500);

  function isAllPeersP2P() {
    if (activePeers.size === 0) return false;
    for (const id of activePeers.keys()) {
      if (!p2pPeerIds.has(id)) return false;
    }
    return true;
  }

  function sendState(state) {
    const packet = { id: selfId, ...state };
    try {
      sendStateP2P?.(packet);
    } catch {
      // Ignore
    }
    if (!isAllPeersP2P()) {
      publishMqtt({ t: 's', id: selfId, d: state });
    }
    bc?.postMessage({ type: 'state', id: selfId, payload: packet });
  }

  function sendEnemies(payload) {
    const packet = { id: selfId, ...payload };
    try {
      sendEnemiesP2P?.(packet);
    } catch {
      // Ignore
    }
    if (!isAllPeersP2P()) {
      publishMqtt({ t: 'm', id: selfId, d: payload });
    }
    bc?.postMessage({ type: 'enemies', id: selfId, payload: packet });
  }

  function sendEvent(evt) {
    const enriched = {
      ...evt,
      id: selfId,
      eid: `${selfId}:${++eventCounter}`,
    };
    try {
      sendEventP2P?.(enriched);
    } catch {
      // Ignore
    }
    publishMqtt({ t: 'e', id: selfId, e: enriched });
    bc?.postMessage({ type: 'event', id: selfId, evt: enriched });
  }

  function sendSeed(seedNum) {
    const packet = { id: selfId, seedNum };
    try {
      sendSeedP2P?.(packet);
    } catch {
      // Ignore
    }
    publishMqtt({ t: 'c', id: selfId, n: seedNum });
    bc?.postMessage({ type: 'seed', id: selfId, seedNum });
  }

  function sendHello(seedNum, isCreator = false) {
    const packet = { id: selfId, seedNum, host: Boolean(isCreator) };
    try {
      sendHelloP2P?.(packet);
    } catch {
      // Ignore
    }
    publishMqtt({ t: 'h', id: selfId, n: seedNum, r: isCreator ? 1 : 0 });
    bc?.postMessage({ type: 'hello', id: selfId, seedNum, host: Boolean(isCreator) });
  }

  function handleUnload() {
    publishMqtt({ t: 'b', id: selfId });
    try {
      bc?.postMessage({ type: 'bye', id: selfId });
    } catch {
      // Ignore
    }
  }

  window.addEventListener('beforeunload', handleUnload);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    window.removeEventListener('beforeunload', handleUnload);
    clearInterval(pruneTimer);
    clearTimeout(failoverTimer);

    publishMqtt({ t: 'b', id: selfId });
    try {
      mqttClient?.unsubscribe(topic);
      mqttClient?.end(true);
    } catch {
      // Ignore
    }
    mqttClient = null;

    try {
      bc?.postMessage({ type: 'bye', id: selfId });
      bc?.close();
    } catch {
      // Ignore
    }
    bc = null;

    try {
      room?.leave();
    } catch {
      // Ignore
    }
    room = null;
    activePeers.clear();
    p2pPeerIds.clear();
    seenEventIds.clear();
  }

  notifyStatus();

  return {
    selfId,
    roomCode: normalizedRoom,
    getPeerCount: () => activePeers.size,
    getPeerIds: () => Array.from(activePeers.keys()),
    isP2PActive: isAllPeersP2P,
    sendState,
    sendEnemies,
    sendEvent,
    sendSeed,
    sendHello,
    destroy,
  };
}
