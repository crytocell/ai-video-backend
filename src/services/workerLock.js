
'use strict';

const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-worker-locks';

const LOCK_TTL_MS = 3 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 45 * 1000;

let storeInstance = null;

function getLockStore() {
  if (!storeInstance) {
    storeInstance = getStore({
      name: STORE_NAME
    });
  }

  return storeInstance;
}

function normalizeName(name) {
  if (typeof name !== 'string' || !name.trim()) {
    throw new Error('Lock name is required.');
  }

  return name.trim().replace(/[^a-zA-Z0-9_-]/g, '-');
}

function getLockKey(name) {
  return `locks/${normalizeName(name)}.json`;
}

async function readLock(key) {
  const store = getLockStore();

  const lock = await store.get(key, {
    type: 'json'
  });

  return lock || null;
}

// ============================================
// ACQUIRE LOCK
// ============================================

async function acquireLock(name) {
  const key = getLockKey(name);
  const store = getLockStore();

  const existing = await readLock(key);
  const now = Date.now();

  if (
    existing &&
    existing.expiresAt &&
    existing.expiresAt > now
  ) {
    return {
      acquired: false,
      reason: 'LOCK_ALREADY_HELD',
      name
    };
  }

  const ownerToken = crypto.randomUUID();

  const lock = {
    name,
    key,
    ownerToken,
    acquiredAt: now,
    heartbeatAt: now,
    expiresAt: now + LOCK_TTL_MS
  };

  await store.set(key, JSON.stringify(lock), {
    metadata: {
      name,
      ownerToken
    }
  });

  return {
    acquired: true,
    name,
    key,
    ownerToken,
    etag: null
  };
}

// ============================================
// RENEW LOCK
// ============================================

async function renewLock(lock) {
  if (!lock || !lock.key || !lock.ownerToken) {
    return false;
  }

  const store = getLockStore();
  const existing = await readLock(lock.key);

  if (
    !existing ||
    existing.ownerToken !== lock.ownerToken
  ) {
    return false;
  }

  const now = Date.now();

  const renewed = {
    ...existing,
    heartbeatAt: now,
    expiresAt: now + LOCK_TTL_MS
  };

  await store.set(lock.key, JSON.stringify(renewed), {
    metadata: {
      name: lock.name,
      ownerToken: lock.ownerToken
    }
  });

  return true;
}

// ============================================
// RELEASE LOCK
// ============================================

async function releaseLock(lock) {
  if (!lock || !lock.key || !lock.ownerToken) {
    return false;
  }

  const store = getLockStore();
  const existing = await readLock(lock.key);

  if (
    !existing ||
    existing.ownerToken !== lock.ownerToken
  ) {
    return false;
  }

  await store.delete(lock.key);

  return true;
}

// ============================================
// RUN TASK WITH LOCK
// ============================================

async function withLock(name, task) {
  if (typeof task !== 'function') {
    throw new Error('Lock task must be a function.');
  }

  const lock = await acquireLock(name);

  if (!lock.acquired) {
    return {
      acquired: false,
      reason: lock.reason || 'LOCK_NOT_ACQUIRED'
    };
  }

  let lockLost = false;
  let renewing = false;

  const heartbeat = setInterval(async () => {
    if (renewing || lockLost) return;

    renewing = true;

    try {
      const renewed = await renewLock(lock);

      if (!renewed) {
        lockLost = true;
      }
    } catch (error) {
      console.error(
        '[WorkerLock] Heartbeat failed:',
        error.message
      );

      lockLost = true;
    } finally {
      renewing = false;
    }
  }, HEARTBEAT_INTERVAL_MS);

  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  let result;

  try {
    result = await task({
      lock,
      isLockLost: () => lockLost
    });

    return {
      acquired: true,
      lockLost,
      result
    };
  } finally {
    clearInterval(heartbeat);

    try {
      await releaseLock(lock);
    } catch (error) {
      console.error(
        '[WorkerLock] Release failed:',
        error.message
      );
    }
  }
}

// ============================================
// EXPORTS
// ============================================

module.exports = {
  STORE_NAME,
  LOCK_TTL_MS,
  HEARTBEAT_INTERVAL_MS,

  acquireLock,
  renewLock,
  releaseLock,
  withLock
};
