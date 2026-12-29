import { joinRoom } from 'trystero';
import mqtt from 'mqtt';

const APP_ID = 'torchlight-coop-cave-v03';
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
 * Resilient 2-player room sync combining 3 layers (zero backend server required):
 *  1) Trystero WebRTC P2P (signaled over verified WSS MQTT brokers)
 *  2) Direct WSS MQTT pub/sub fallback (works through Symmetric NAT & Brave WebRTC blocks)
 *  3) Same-origin BroadcastChannel (instant same-browser 2-tab playtesting)
 */
export function createRoomConnection(roomCode, callbacks) {
  const selfId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const normalizedRoom = roomCode.trim().toUpperCase();
  const topic = `${APP_ID}/room/${normalizedRoom}`;

  const activePeers = new Map(); // senderId -> { lastSeen, transport }
  const seenEventIds = new Set();
  let eventCounter = 0;
  let p2pPeerCount = 0;
  let relayReady = false;
  let destroyed = false;

  function currentTransportLabel() {
    for (const info of activePeers.values()) {
      if (info.transport === 'WebRTC P2P') return 'WebRTC P2P';
    }
    for (const info of activePeers.values()) {
      if (info.transport === 'Local Tabs') return 'Local Tabs';
    }
    for (const info of activePeers.values()) {
      if (info.transport === 'WSS Relay') return 'WSS Relay';
    }
    return relayReady ? 'Relay ready' : 'Connecting relay...';
  }

  function notifyStatus() {
    callbacks.onConnectionChange?.(activePeers.size > 0, currentTransportLabel(), relayReady);
  }

  function markPeer(id, transport) {
    const prev = activePeers.get(id);
    const wasEmpty = activePeers.size === 0;
    const transportChanged = prev && prev.transport !== transport;
    activePeers.set(id, { lastSeen: performance.now(), transport });
    if (wasEmpty || transportChanged) {
      notifyStatus();
    }
  }

  function removePeer(id) {
    if (activePeers.delete(id) && activePeers.size === 0) {
      notifyStatus();
    }
  }

  function dispatchEventOnce(evt, senderId, transport) {
    if (!evt || senderId === selfId) return;
    if (evt.eid) {
      if (seenEventIds.has(evt.eid)) return;
      seenEventIds.add(evt.eid);
      if (seenEventIds.size > 400) {
        // Keep bounded memory
        const first = seenEventIds.values().next().value;
        seenEventIds.delete(first);
      }
    }
    markPeer(senderId, transport);
    callbacks.onGameEvent?.(evt);
  }

  // --- Layer 1: Trystero WebRTC P2P over MQTT signaling ---
  let room = null;
  let sendStateP2P = null;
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
    const [txSeed, rxSeed] = room.makeAction('seed');
    const [txHello, rxHello] = room.makeAction('hello');
    const [txEvent, rxEvent] = room.makeAction('evt');
    sendStateP2P = txState;
    sendSeedP2P = txSeed;
    sendHelloP2P = txHello;
    sendEventP2P = txEvent;

    rxState((payload, peerId) => {
      if (!payload || payload.id === selfId) return;
      markPeer(payload.id || peerId, 'WebRTC P2P');
      callbacks.onRemoteState?.(payload);
    });

    rxSeed((payload, peerId) => {
      if (!payload || payload.id === selfId) return;
      markPeer(payload.id || peerId, 'WebRTC P2P');
      callbacks.onSeedSync?.(payload.seedNum);
    });

    rxHello((payload, peerId) => {
      if (!payload || payload.id === selfId) return;
      markPeer(payload.id || peerId, 'WebRTC P2P');
      callbacks.onPeerHello?.(payload);
    });

    rxEvent((payload, peerId) => {
      if (!payload) return;
      dispatchEventOnce(payload, payload.id || peerId, 'WebRTC P2P');
    });

    const onJoin = room.onPeerJoin || room.onUserJoin;
    const onLeave = room.onPeerLeave || room.onUserLeave;

    if (typeof onJoin === 'function') {
      onJoin(() => {
        p2pPeerCount++;
        callbacks.onPeerJoinedRaw?.();
      });
    }
    if (typeof onLeave === 'function') {
      onLeave(() => {
        p2pPeerCount = Math.max(0, p2pPeerCount - 1);
      });
    }
  } catch (err) {
    console.warn('Trystero WebRTC init skipped, using WSS relay fallback:', err);
  }

  // --- Layer 2: Direct WSS MQTT Relay Fallback ---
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
      clean: true,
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
        markPeer(msg.id, label);
        callbacks.onRemoteState?.(msg.d);
      } else if (msg.t === 'h') {
        markPeer(msg.id, label);
        callbacks.onPeerHello?.({ id: msg.id, seedNum: msg.n });
      } else if (msg.t === 'c') {
        markPeer(msg.id, label);
        callbacks.onSeedSync?.(msg.n);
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
        mqttClient.publish(topic, JSON.stringify(obj), { qos: 0 });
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
        markPeer(msg.id, 'Local Tabs');
        callbacks.onRemoteState?.(msg.payload);
      } else if (msg.type === 'seed') {
        markPeer(msg.id, 'Local Tabs');
        callbacks.onSeedSync?.(msg.seedNum);
      } else if (msg.type === 'hello') {
        markPeer(msg.id, 'Local Tabs');
        callbacks.onPeerHello?.(msg);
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

  function isP2PActive() {
    if (p2pPeerCount > 0) return true;
    for (const info of activePeers.values()) {
      if (info.transport === 'WebRTC P2P') return true;
    }
    return false;
  }

  function sendState(state) {
    const packet = { id: selfId, ...state };
    try {
      sendStateP2P?.(packet);
    } catch {
      // Ignore
    }
    if (!isP2PActive()) {
      publishMqtt({ t: 's', id: selfId, d: state });
    }
    bc?.postMessage({ type: 'state', id: selfId, payload: packet });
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
    // Always mirror discrete game events (throws, pickups, explosions) over WSS too for reliability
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

  function sendHello(seedNum) {
    const packet = { id: selfId, seedNum };
    try {
      sendHelloP2P?.(packet);
    } catch {
      // Ignore
    }
    publishMqtt({ t: 'h', id: selfId, n: seedNum });
    bc?.postMessage({ type: 'hello', id: selfId, seedNum });
  }

  function destroy() {
    destroyed = true;
    clearInterval(pruneTimer);
    clearTimeout(failoverTimer);
    publishMqtt({ t: 'b', id: selfId });
    try {
      mqttClient?.end(true);
    } catch {
      // Ignore
    }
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
    publishMqtt({ t: 'b', id: selfId });
    try {
      bc?.postMessage({ type: 'bye', id: selfId });
    } catch {
      // Ignore
    }
  });

  notifyStatus();

  return {
    selfId,
    roomCode: normalizedRoom,
    isP2PActive,
    sendState,
    sendEvent,
    sendSeed,
    sendHello,
    destroy,
  };
}
