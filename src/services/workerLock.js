
'use strict';

const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-worker-locks';

// A lock expires if it is not renewed within three minutes.
const LOCK_TTL_MS = 3 * 60 * 1000;
const HEARTBEAT_INTERVAL_MS = 45 * 1000;

function getLockStore() {
  return getStore({
    name: STORE_NAME,
    consistency: 'strong'
  });
}

function createOwnerToken() {
  return crypto.randomUUID();
}

function lockKey(name) {
  return `locks/${String(name).replace(/[^a-zA-Z0-9_-]/g, '_')}.json`;
}

// ============================================
// ACQUIRE LOCK
// ============================================

async function acquireLock(name) {
  if (!name) {
    throw new Error('A lock name is required.');
  }

  const store = getLockStore();
  const key = lockKey(name);
  const ownerToken = createOwnerToken();
  const now = Date.now();

  const newLock = {
    name,
    ownerToken,
    acquiredAt: now,
    renewedAt: now,
    expiresAt: now + LOCK_TTL_MS
  };

  // First attempt: create a lock only if no lock exists.
  const created = await store.setJSON(key, newLock, {
    onlyIfNew: true
  });

  if (created.modified) {
    return {
      acquired: true,
      name,
      key,
      ownerToken,
      etag: created.etag
    };
  }

  // A lock already exists. Read it with strong consistency.
  const existing = await store.getWithMetadata(key, {
    consistency: 'strong',
    type: 'json'
  });

  if (!existing) {
    // Another worker may have released it between operations.
    return {
      acquired: false,
      name,
      reason: 'Lock changed while being acquired.'
    };
  }

  const currentLock = existing.data;

  if (
    currentLock &&
    Number(currentLock.expiresAt) > now
  ) {
    return {
      acquired: false,
      name,
      reason: 'Another worker currently owns this lock.'
    };
  }

  // Existing lock has expired. Replace it only if its ETag
  // still matches the version we just read.
  const reclaimed = await store.setJSON(key, newLock, {
    onlyIfMatch: existing.etag
  });

  if (!reclaimed.modified) {
    return {
      acquired: false,
      name,
      reason: 'Another worker reclaimed the expired lock.'
    };
  }

  return {
    acquired: true,
    name,
    key,
    ownerToken,
    etag: reclaimed.etag
  };
}

// ============================================
// RENEW LOCK
// ============================================

async function renewLock(lock) {
  if (!lock?.acquired || !lock.etag) {
    return false;
  }

  const store = getLockStore();

  const current = await store.getWithMetadata(lock.key, {
    consistency: 'strong',
    type: 'json'
  });

  if (!current || current.data?.ownerToken !== lock.ownerToken) {
    return false;
  }

  const now = Date.now();

  const renewed = await store.setJSON(
    lock.key,
    {
      ...current.data,
      renewedAt: now,
      expiresAt: now + LOCK_TTL_MS
    },
    {
      onlyIfMatch: current.etag
    }
  );

  if (!renewed.modified) {
    return false;
  }

  lock.etag = renewed.etag;

  return true;
}

// ============================================
// RELEASE LOCK
// ============================================

async function releaseLock(lock) {
  if (!lock?.acquired || !lock.etag) {
    return false;
  }

  const store = getLockStore();

  const current = await store.getWithMetadata(lock.key, {
    consistency: 'strong',
    type: 'json'
  });

  if (!current || current.data?.ownerToken !== lock.ownerToken) {
    return false;
  }

  // Do not delete the lock key. Expire it using a conditional
  // write so we cannot delete a newer worker's lock.
  const now = Date.now();

  const released = await store.setJSON(
    lock.key,
    {
      ...current.data,
      releasedAt: now,
      renewedAt: now,
      expiresAt: now
    },
    {
      onlyIfMatch: current.etag
    }
  );

  return released.modified;
}

// ============================================
// RUN TASK WITH LEASED LOCK
// ============================================

async function withLock(name, task) {
  if (typeof task !== 'function') {
    throw new Error('A lock task function is required.');
  }

  const lock = await acquireLock(name);

  if (!lock.acquired) {
    return {
      acquired: false,
      reason: lock.reason
    };
  }

  let heartbeatBusy = false;
  let lockLost = false;

  const heartbeat = setInterval(async () => {
    if (heartbeatBusy || lockLost) return;

    heartbeatBusy = true;

    try {
      const renewed = await renewLock(lock);

      if (!renewed) {
        lockLost = true;

        console.error(
          `[WorkerLock] Lock ownership lost: ${name}`
        );
      }
    } catch (error) {
      console.error(
        `[WorkerLock] Heartbeat failed for ${name}:`,
        error.message
      );
    } finally {
      heartbeatBusy = false;
    }
  }, HEARTBEAT_INTERVAL_MS);

  if (typeof heartbeat.unref === 'function') {
    heartbeat.unref();
  }

  try {
    const result = await task({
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
      const released = await releaseLock(lock);

      if (!released) {
        console.warn(
          `[WorkerLock] Lock was not released because ownership changed: ${name}`
        );
      }
    } catch (error) {
      console.error(
        `[WorkerLock] Release failed for ${name}:`,
        error.message
      );
    }
  }
}

module.exports = {
  acquireLock,
  renewLock,
  releaseLock,
  withLock
};
