/* ============================================================================
   La Stoppa — Sincronizzazione Serverless Firebase Firestore & Gestione Stanze
   - Zero backend custom, nessun login/password
   - Codici stanza STOP-XXXX (senza 0, O, 1, I)
   - Riconnessione automatica via localStorage
   - Link diretto ?room=STOP-XXXX + navigator.share con doppio fallback
   - Listener onSnapshot con anti-echo + transazioni atomiche runTransaction
   ============================================================================ */
(function (global) {
  'use strict';

  /* --------------------------------------------------------------------------
     CONFIGURAZIONE FIREBASE — Sostituisci i placeholder con i valori reali
     della tua Firebase Console (vedi guida in FIREBASE_SETUP.md)
     -------------------------------------------------------------------------- */
  const firebaseConfig = {
    apiKey: 'AIzaSyDQLHn0xoJ8kEH6DsF1q9kzgYqE75-oicw',
    authDomain: 'giocostoppagiulio.firebaseapp.com',
    projectId: 'giocostoppagiulio',
    storageBucket: 'giocostoppagiulio.firebasestorage.app',
    messagingSenderId: '160492296078',
    appId: '1:160492296078:web:790dd411eada005d5d76df'
  };

  const ROOM_PREFIX = 'STOP-';
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // esclusi 0, O, 1, I
  const ROOM_CODE_REGEX = /^STOP-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{4}$/;

  const LS_PLAYER_ID = 'stoppa_player_id';
  const LS_NICKNAME = 'stoppa_nickname';
  const LS_ROOM_CODE = 'stoppa_room_code';

  let appInstance = null;
  let db = null;
  let activeUnsubscribe = null;
  let isApplyingRemoteUpdate = false;
  let lastAppliedVersion = 0;
  let lastConfirmedVersion = 0;
  let lastAppliedUpdatedBy = '';
  let lastAppliedUpdatedAtMs = 0;
  let latestRoomState = null;
  let latestPresence = {};
  let activeRoomCode = '';
  let activeOnUpdate = null;
  let activeOnPresence = null;
  let lastRefreshAtMs = 0;
  let connectionStatus = 'offline';
  let connectionListeners = [];
  let localMode = false;
  let localRoomState = null;
  let localOnUpdate = null;

  function isFirebaseConfigured() {
    return (
      firebaseConfig &&
      typeof firebaseConfig.apiKey === 'string' &&
      firebaseConfig.apiKey.length > 0 &&
      !firebaseConfig.apiKey.startsWith('YOUR_') &&
      typeof firebaseConfig.projectId === 'string' &&
      firebaseConfig.projectId.length > 0 &&
      !firebaseConfig.projectId.startsWith('YOUR_')
    );
  }

  function ensureDb() {
    if (!isFirebaseConfigured()) {
      throw new Error('Firebase non configurato. Inserisci firebaseConfig in firebase-sync.js (vedi FIREBASE_SETUP.md).');
    }
    if (!global.firebase) {
      throw new Error('SDK Firebase non caricato. Controlla la connessione Internet.');
    }
    if (!appInstance) {
      if (global.firebase.apps && global.firebase.apps.length > 0) {
        appInstance = global.firebase.apps[0];
      } else {
        appInstance = global.firebase.initializeApp(firebaseConfig);
      }
      db = global.firebase.firestore();
      try {
        db.settings({
          experimentalAutoDetectLongPolling: true,
          merge: true
        });
      } catch (e) {}
    }
    return db;
  }

  function setConnectionStatus(status) {
    if (connectionStatus === status) return;
    connectionStatus = status;
    for (const cb of connectionListeners) {
      try { cb(status); } catch (e) {}
    }
  }

  function onConnectionStatusChange(cb) {
    connectionListeners.push(cb);
    cb(connectionStatus);
    return () => {
      connectionListeners = connectionListeners.filter((fn) => fn !== cb);
    };
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      if (isFirebaseConfigured()) setConnectionStatus('syncing');
    });
    window.addEventListener('offline', () => setConnectionStatus('offline'));
  }

  /* ---- Identità locale persistente ---- */
  function getOrCreatePlayerId() {
    try {
      let id = localStorage.getItem(LS_PLAYER_ID);
      if (!id || !id.startsWith('plr_')) {
        id = 'plr_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
        localStorage.setItem(LS_PLAYER_ID, id);
      }
      return id;
    } catch (e) {
      return 'plr_' + Math.random().toString(36).slice(2, 10);
    }
  }

  function getSavedNickname() {
    try { return localStorage.getItem(LS_NICKNAME) || ''; } catch (e) { return ''; }
  }

  function saveNickname(name) {
    const clean = String(name || '').trim().slice(0, 20);
    try { localStorage.setItem(LS_NICKNAME, clean); } catch (e) {}
    return clean;
  }

  function getSavedRoomCode() {
    try {
      const raw = localStorage.getItem(LS_ROOM_CODE) || '';
      const clean = sanitizeRoomCode(raw);
      return isValidRoomCode(clean) ? clean : '';
    } catch (e) {
      return '';
    }
  }

  function saveRoomCode(code) {
    try {
      if (!code) localStorage.removeItem(LS_ROOM_CODE);
      else localStorage.setItem(LS_ROOM_CODE, sanitizeRoomCode(code));
    } catch (e) {}
  }

  /* ---- Codici stanza e Link diretto ---- */
  function generateRoomCode() {
    let suffix = '';
    for (let i = 0; i < 4; i++) {
      const idx = Math.floor(Math.random() * CODE_ALPHABET.length);
      suffix += CODE_ALPHABET[idx];
    }
    return ROOM_PREFIX + suffix;
  }

  function sanitizeRoomCode(raw) {
    if (!raw) return '';
    let clean = String(raw).toUpperCase().replace(/[^A-Z0-9-]/g, '');
    if (clean.startsWith('STOP') && !clean.startsWith('STOP-')) {
      clean = 'STOP-' + clean.slice(4);
    }
    if (!clean.startsWith('STOP-') && clean.length === 4) {
      clean = 'STOP-' + clean;
    }
    return clean.slice(0, 9);
  }

  function isValidRoomCode(code) {
    return ROOM_CODE_REGEX.test(String(code || ''));
  }

  function getRoomCodeFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const raw = params.get('room');
      if (!raw) return '';
      const clean = sanitizeRoomCode(raw);
      return isValidRoomCode(clean) ? clean : '';
    } catch (e) {
      return '';
    }
  }

  function updateUrlRoomParam(code) {
    try {
      const url = new URL(window.location.href);
      if (code && isValidRoomCode(code)) url.searchParams.set('room', code);
      else url.searchParams.delete('room');
      window.history.replaceState({}, '', url.toString());
    } catch (e) {}
  }

  function buildAppUrl() {
    try {
      if (window.location.protocol === 'file:') {
        return 'https://nico-ta-34.github.io/stoppa_game/';
      }
      return window.location.origin + window.location.pathname;
    } catch (e) {
      return 'https://nico-ta-34.github.io/stoppa_game/';
    }
  }

  function buildShareUrl(roomCode) {
    const code = sanitizeRoomCode(roomCode);
    return buildAppUrl() + '?room=' + encodeURIComponent(code);
  }

  function fallbackCopyText(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  async function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return { ok: true, method: 'clipboard' };
      } catch (e) {}
    }
    const copied = fallbackCopyText(text);
    return { ok: copied, method: copied ? 'fallback' : 'error' };
  }

  async function shareUrl(title, text, url) {
    if (navigator.share) {
      try {
        await navigator.share({ title: title, text: text, url: url });
        return { ok: true, method: 'share', url };
      } catch (err) {
        if (err && err.name === 'AbortError') {
          return { ok: false, method: 'cancelled', url };
        }
      }
    }
    const res = await copyText(url);
    return { ok: res.ok, method: res.method, url };
  }

  async function shareAppLink() {
    const url = buildAppUrl();
    return shareUrl('La Stoppa', 'Gioca a La Stoppa online con gli amici!', url);
  }

  async function shareRoomLink(roomCode) {
    const code = sanitizeRoomCode(roomCode);
    const url = buildShareUrl(code);
    const text = `Unisciti alla mia partita a La Stoppa! Codice stanza: ${code}`;
    return shareUrl('La Stoppa', text, url);
  }

  /* ---- Operazioni Firestore (stanze) ---- */
  function getRoomRef(roomCode) {
    const firestore = ensureDb();
    return firestore.collection('rooms').doc(roomCode);
  }

  async function createRoom(nickname) {
    const cleanName = saveNickname(nickname);
    if (!cleanName) throw new Error('Inserisci un nickname.');
    const playerId = getOrCreatePlayerId();
    const firestore = ensureDb();

    setConnectionStatus('syncing');

    let roomCode = '';
    for (let attempt = 0; attempt < 8; attempt++) {
      const candidate = generateRoomCode();
      const ref = firestore.collection('rooms').doc(candidate);
      const snap = await ref.get();
      if (!snap.exists) {
        roomCode = candidate;
        break;
      }
    }
    if (!roomCode) {
      setConnectionStatus('online');
      throw new Error('Impossibile generare un codice stanza unico. Riprova.');
    }

    const state = global.StoppaGame.createRoomState(roomCode, {
      id: playerId,
      name: cleanName
    });
    state.presence = { [playerId]: Date.now() };
    const payload = Object.assign({}, state, {
      updatedAt: global.firebase.firestore.FieldValue.serverTimestamp(),
      updatedAtMs: Date.now(),
      updatedBy: playerId
    });

    await firestore.collection('rooms').doc(roomCode).set(payload);
    latestRoomState = global.StoppaGame.clone(state);
    latestPresence = Object.assign({}, state.presence);
    saveRoomCode(roomCode);
    updateUrlRoomParam(roomCode);
    setConnectionStatus('online');
    return { roomCode, state };
  }

  async function joinRoom(rawCode, nickname) {
    const roomCode = sanitizeRoomCode(rawCode);
    if (!isValidRoomCode(roomCode)) {
      throw new Error('Codice stanza non valido (formato es. STOP-4K9P).');
    }
    const cleanName = saveNickname(nickname) || 'Giocatore';
    const playerId = getOrCreatePlayerId();
    const firestore = ensureDb();
    const ref = firestore.collection('rooms').doc(roomCode);

    setConnectionStatus('syncing');

    let joinedState = null;
    await firestore.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw new Error(`Stanza ${roomCode} non trovata.`);
      }
      const data = snap.data();
      const existing = (data.players || []).find((p) => p.id === playerId);

      if (existing) {
        // Riconnessione automatica alla propria mano/posto (ripristina controllo umano se era subentrato un Bot)
        let changed = false;
        if (global.StoppaGame && typeof global.StoppaGame.reclaimBotReplacedPlayer === 'function') {
          const reclaimRes = global.StoppaGame.reclaimBotReplacedPlayer(data, playerId, cleanName);
          if (reclaimRes && reclaimRes.reclaimed) {
            changed = true;
          }
        } else if (existing.abandoned || existing.disconnected || existing.botReplaced) {
          existing.isBot = false;
          existing.botReplaced = false;
          existing.abandoned = false;
          existing.disconnected = false;
          existing.name = existing.originalName || cleanName;
          changed = true;
        }
        if (data.status === 'lobby' && existing.name !== cleanName) {
          existing.name = cleanName;
          changed = true;
        }
        const now = Date.now();
        data.presence = Object.assign({}, data.presence || {}, { [playerId]: now });
        if (changed) {
          data.version = (data.version || 1) + 1;
          data.updatedAt = global.firebase.firestore.FieldValue.serverTimestamp();
          data.updatedAtMs = now;
          data.updatedBy = playerId;
          tx.set(ref, data);
        } else {
          tx.update(ref, { ['presence.' + playerId]: now });
        }
        joinedState = data;
        return;
      }

      if (data.status !== 'lobby') {
        throw new Error('Questa partita è già iniziata. Puoi rientrare solo se eri già presente.');
      }
      if ((data.players || []).length >= 6) {
        throw new Error('La stanza è al completo (massimo 6 giocatori).');
      }

      const nextSeat = data.players.length;
      data.players.push({
        id: playerId,
        name: cleanName,
        isBot: false,
        seatIndex: nextSeat,
        chips: (data.settings && data.settings.startingChips) || 100,
        eliminated: false
      });

      // Ricalcola suddivisione piatto se in lobby per mantenere la somma esatta
      if (global.StoppaGame && data.players.length >= 3) {
        const split = global.StoppaGame.computeDefaultPotSplit(
          data.settings.misera,
          data.players.length
        );
        data.settings.smallPotValue = split.smallPotValue;
        data.settings.bigPotValue = split.bigPotValue;
      }

      data.presence = Object.assign({}, data.presence || {}, { [playerId]: Date.now() });
      data.version = (data.version || 1) + 1;
      data.updatedAt = global.firebase.firestore.FieldValue.serverTimestamp();
      data.updatedAtMs = Date.now();
      data.updatedBy = playerId;
      tx.set(ref, data);
      joinedState = data;
    });

    if (joinedState) {
      const cleanJoined = global.StoppaGame.clone(joinedState);
      delete cleanJoined.updatedAt;
      latestRoomState = cleanJoined;
      latestPresence = Object.assign({}, cleanJoined.presence || {});
    }
    saveRoomCode(roomCode);
    updateUrlRoomParam(roomCode);
    setConnectionStatus('online');
    return { roomCode, state: joinedState };
  }

  /* ---- Modalità Locale Offline (prova con Bot senza Firebase) ---- */
  function createLocalRoom(nickname, initialBotCount) {
    const cleanName = saveNickname(nickname) || 'Giocatore';
    const playerId = getOrCreatePlayerId();
    const roomCode = 'LOCAL-BOT';
    const botNames = ['Bot Beppe', 'Bot Carla', 'Bot Gino', 'Bot Marta', 'Bot Nino'];
    const botCount = Math.max(0, Math.min(5, Number(initialBotCount == null ? 3 : initialBotCount)));

    const state = global.StoppaGame.createRoomState(roomCode, {
      id: playerId,
      name: cleanName
    });
    state.isLocal = true;

    const chosenBots = botNames.slice(0, botCount);
    chosenBots.forEach((bName, i) => {
      state.players.push({
        id: 'bot_' + Math.random().toString(36).slice(2, 9) + '_' + i,
        name: bName,
        isBot: true,
        seatIndex: state.players.length,
        chips: state.settings.startingChips || 100,
        eliminated: false
      });
    });

    if (state.players.length >= 3) {
      const split = global.StoppaGame.computeDefaultPotSplit(
        state.settings.misera,
        state.players.length
      );
      state.settings.smallPotValue = split.smallPotValue;
      state.settings.bigPotValue = split.bigPotValue;
    }

    localMode = true;
    localRoomState = global.StoppaGame.clone(state);
    setConnectionStatus('local');
    return { roomCode, state: global.StoppaGame.clone(localRoomState) };
  }

  function unsubscribeRoom() {
    if (activeUnsubscribe) {
      try { activeUnsubscribe(); } catch (e) {}
      activeUnsubscribe = null;
    }
    lastAppliedVersion = 0;
    lastConfirmedVersion = 0;
    lastAppliedUpdatedBy = '';
    lastAppliedUpdatedAtMs = 0;
    latestRoomState = null;
    latestPresence = {};
    activeRoomCode = '';
    activeOnUpdate = null;
    activeOnPresence = null;
    lastRefreshAtMs = 0;
    localMode = false;
    localRoomState = null;
    localOnUpdate = null;
    if (!isFirebaseConfigured() || !navigator.onLine) {
      setConnectionStatus('offline');
    }
  }

  function applyIncomingRoomData(data, meta, onUpdate) {
    const incomingVersion = Number(data.version || 0);
    const incomingBy = String(data.updatedBy || '');
    const incomingAtMs = Number(data.updatedAtMs || 0);
    const fromCache = !!(meta && meta.fromCache);
    const hasPendingWrites = !!(meta && meta.hasPendingWrites);
    const forceApply = !!(meta && meta.forceApply);

    if (!fromCache && !hasPendingWrites && incomingVersion > lastConfirmedVersion) {
      lastConfirmedVersion = incomingVersion;
    }

    // Aggiorna sempre la mappa di presenza anche quando il ping non incrementa version
    if (data && data.presence && typeof data.presence === 'object') {
      const nextPresence = Object.assign({}, latestPresence);
      for (const pid of Object.keys(data.presence)) {
        const val = Number(data.presence[pid]);
        if (Number.isFinite(val)) {
          nextPresence[pid] = val;
        }
      }
      latestPresence = nextPresence;
      if (latestRoomState) {
        latestRoomState.presence = Object.assign({}, latestPresence);
      }
      if (activeOnPresence) {
        try { activeOnPresence(Object.assign({}, latestPresence), data); } catch (e) {}
      }
    }

    // Anti-echo / anti-loop / anti-duplicate metadata snapshot guard
    if (!forceApply) {
      if (isApplyingRemoteUpdate) return;
      if (incomingVersion > 0 && incomingVersion < lastAppliedVersion) return;
      if (
        incomingVersion === lastAppliedVersion &&
        incomingBy === lastAppliedUpdatedBy &&
        incomingAtMs === lastAppliedUpdatedAtMs
      ) {
        return;
      }
    }

    isApplyingRemoteUpdate = true;
    try {
      lastAppliedVersion = incomingVersion;
      lastAppliedUpdatedBy = incomingBy;
      lastAppliedUpdatedAtMs = incomingAtMs;
      const cleanCopy = global.StoppaGame.clone(data);
      delete cleanCopy.updatedAt;
      latestRoomState = cleanCopy;
      if (onUpdate) onUpdate(data, { fromCache, hasPendingWrites });
    } finally {
      isApplyingRemoteUpdate = false;
    }
  }

  function subscribeRoom(roomCode, onUpdate, onError, onPresence) {
    if (roomCode === 'LOCAL-BOT' && localMode && localRoomState) {
      if (activeUnsubscribe) {
        try { activeUnsubscribe(); } catch (e) {}
        activeUnsubscribe = null;
      }
      localOnUpdate = onUpdate;
      setConnectionStatus('local');
      Promise.resolve().then(() => {
        if (localMode && localOnUpdate === onUpdate && localRoomState) {
          onUpdate(global.StoppaGame.clone(localRoomState), { fromCache: false });
        }
      });
      return;
    }

    unsubscribeRoom();
    activeRoomCode = roomCode;
    activeOnUpdate = onUpdate;
    activeOnPresence = onPresence || null;
    const ref = getRoomRef(roomCode);
    setConnectionStatus('syncing');

    activeUnsubscribe = ref.onSnapshot(
      { includeMetadataChanges: true },
      (snap) => {
        if (snap.metadata && snap.metadata.fromCache && !navigator.onLine) {
          setConnectionStatus('offline');
        } else {
          setConnectionStatus('online');
        }

        if (!snap.exists) {
          if (onError) onError(new Error('La stanza non esiste più.'));
          return;
        }

        applyIncomingRoomData(snap.data(), snap.metadata || {}, onUpdate);
      },
      (err) => {
        setConnectionStatus('offline');
        if (onError) onError(err);
      }
    );
  }

  async function refreshRoom(roomCode, options) {
    if (localMode || !roomCode || roomCode === 'LOCAL-BOT' || !isFirebaseConfigured()) {
      return null;
    }
    const force = !!(options && options.force);
    const now = Date.now();
    if (!force && now - lastRefreshAtMs < 1500) {
      return null;
    }
    lastRefreshAtMs = now;

    try {
      const ref = getRoomRef(roomCode);
      let snap = null;
      try {
        snap = await ref.get({ source: 'server' });
      } catch (e) {
        snap = await ref.get();
      }
      if (snap && snap.exists) {
        setConnectionStatus('online');
        const data = snap.data();
        if (activeRoomCode === roomCode && activeOnUpdate) {
          applyIncomingRoomData(
            data,
            {
              fromCache: false,
              hasPendingWrites: false,
              forceApply: !!(options && options.forceApply)
            },
            activeOnUpdate
          );
        }
        return data;
      }
    } catch (err) {
      if (!navigator.onLine) setConnectionStatus('offline');
    }
    return null;
  }

  async function sendPresenceHeartbeat(roomCode, playerId, value) {
    if (localMode || !roomCode || roomCode === 'LOCAL-BOT' || !isFirebaseConfigured()) {
      return false;
    }
    if (value !== 0 && typeof navigator !== 'undefined' && !navigator.onLine) {
      return false;
    }
    try {
      const pid = playerId || getOrCreatePlayerId();
      const ts = value === 0 ? 0 : (Number(value) || Date.now());
      latestPresence[pid] = ts;
      if (latestRoomState) {
        latestRoomState.presence = Object.assign({}, latestRoomState.presence || {}, { [pid]: ts });
      }
      const ref = getRoomRef(roomCode);
      await ref.update({ ['presence.' + pid]: ts });
      return true;
    } catch (err) {
      return false;
    }
  }

  async function mutateRoom(roomCode, mutatorFn, options) {
    if (localMode && roomCode === 'LOCAL-BOT' && localRoomState) {
      const current = global.StoppaGame.clone(localRoomState);
      const next = mutatorFn(current);
      if (next === false || next === null) return null;
      const finalState = next || current;
      finalState.version = Number(localRoomState.version || 0) + 1;
      finalState.updatedAtMs = Date.now();
      finalState.updatedBy = getOrCreatePlayerId();
      localRoomState = global.StoppaGame.clone(finalState);
      if (localOnUpdate) {
        localOnUpdate(global.StoppaGame.clone(localRoomState), { fromCache: false });
      }
      return global.StoppaGame.clone(localRoomState);
    }

    const firestore = ensureDb();
    const ref = firestore.collection('rooms').doc(roomCode);
    const localId = getOrCreatePlayerId();

    // Percorso veloce ottimistico (singolo scrittore di turno / bot / host)
    if (options && options.fast) {
      const base = options.baseState || latestRoomState;
      if (base) {
        const current = global.StoppaGame.clone(base);
        delete current.updatedAt;

        const next = mutatorFn(current);
        if (next === false || next === null) return null;

        const finalState = next || current;
        finalState.presence = Object.assign({}, latestPresence, finalState.presence || {});
        finalState.version = Number(base.version || 0) + 1;
        finalState.updatedAtMs = Date.now();
        finalState.updatedBy = localId;

        const payload = Object.assign({}, finalState, {
          updatedAt: global.firebase.firestore.FieldValue.serverTimestamp()
        });

        setConnectionStatus('syncing');
        try {
          await ref.set(payload);
          const cleanCopy = global.StoppaGame.clone(finalState);
          delete cleanCopy.updatedAt;
          latestRoomState = cleanCopy;
          setConnectionStatus('online');
          return finalState;
        } catch (err) {
          // Rollback anti-echo guard per non scartare lo snapshot di ripristino del server
          lastAppliedVersion = lastConfirmedVersion;
          lastAppliedUpdatedBy = '';
          lastAppliedUpdatedAtMs = 0;
          if (navigator.onLine) {
            refreshRoom(roomCode, { force: true, forceApply: true }).catch(() => {});
            setConnectionStatus('online');
          } else {
            setConnectionStatus('offline');
          }
          throw err;
        }
      }
    }

    setConnectionStatus('syncing');

    let resultData = null;
    try {
      await firestore.runTransaction(async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists) throw new Error('Stanza non trovata.');
        const current = global.StoppaGame.clone(snap.data());
        // Rimuovi timestamp Firestore server prima di mutare se presente
        delete current.updatedAt;

        const next = mutatorFn(current);
        if (next === false || next === null) {
          resultData = null;
          return;
        }
        const finalState = next || current;
        finalState.version = (Number(snap.data().version || 0)) + 1;
        finalState.updatedAt = global.firebase.firestore.FieldValue.serverTimestamp();
        finalState.updatedAtMs = Date.now();
        finalState.updatedBy = localId;

        tx.set(ref, finalState);
        resultData = finalState;
      });
      if (resultData) {
        const cleanCopy = global.StoppaGame.clone(resultData);
        delete cleanCopy.updatedAt;
        latestRoomState = cleanCopy;
      }
      setConnectionStatus('online');
      return resultData;
    } catch (err) {
      if (!navigator.onLine) setConnectionStatus('offline');
      else setConnectionStatus('online');
      throw err;
    }
  }

  global.StoppaSync = {
    firebaseConfig,
    isFirebaseConfigured,
    onConnectionStatusChange,
    getConnectionStatus: () => connectionStatus,
    getOrCreatePlayerId,
    getSavedNickname,
    saveNickname,
    getSavedRoomCode,
    saveRoomCode,
    generateRoomCode,
    sanitizeRoomCode,
    isValidRoomCode,
    getRoomCodeFromUrl,
    updateUrlRoomParam,
    buildAppUrl,
    buildShareUrl,
    copyText,
    shareAppLink,
    shareRoomLink,
    createRoom,
    createLocalRoom,
    isLocalMode: () => localMode,
    joinRoom,
    subscribeRoom,
    unsubscribeRoom,
    refreshRoom,
    sendPresenceHeartbeat,
    getLatestPresence: () => Object.assign({}, latestPresence),
    mutateRoom
  };
})(typeof window !== 'undefined' ? window : globalThis);
