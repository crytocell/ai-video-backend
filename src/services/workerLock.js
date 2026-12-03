
'use strict';

const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-worker-locks';

const LOCK_TTL_MS = 3 * 60 * 1000;
const LOCK_HEARTBEAT_MS = 45 * 1000;

const LOCK_PREFIX = 'locks/';

let storeInstance = null;

function getLockStore() {
  if (!storeInstance) {
    storeInstance = getStore({
      name: STORE_NAME
    });
  }

  return storeInstance;
}

function normalizeLockName(name) {
  const normalized = String(name || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  if (!normalized) {
    throw new Error('A valid lock name is required.');
  }

  return normalized;
}

function getLockKey(name) {
  return `${LOCK_PREFIX}${normalizeLockName(name)}.json`;
}

function createOwnerToken() {
  return crypto.randomUUID();
}

function isValidLock(lock) {
  return Boolean(
    lock &&
    typeof lock === 'object' &&
    lock.name &&
    lock.key &&
    lock.ownerToken
  );
}

function isExpired(lock) {
  return (
    !lock ||
    !Number.isFinite(Number(lock.expiresAt)) ||
    Number(lock.expiresAt) <= Date.now()
  );
}

async function readLock(key) {
  const store = getLockStore();

  const entry = await store.getWithMetadata(key, {
    type: 'json',
    consistency: 'strong'
  });

  if (!entry) {
    return null;
  }

  return {
    data: entry.data,
    etag: entry.etag
  };
}

function validateConditionalWrite(result) {
  if (
    !result ||
    result.modified !== true ||
    !result.etag
  ) {
    return false;
  }

  return true;
}

async function acquireLock(name) {
  const normalizedName = normalizeLockName(name);
  const key = getLockKey(normalizedName);

  const store = getLockStore();

  const now = Date.now();

  const lock = {
    name: normalizedName,
    key,
    ownerToken: createOwnerToken(),
    createdAt: now,
    updatedAt: now,
    expiresAt: now + LOCK_TTL_MS
  };

  // First try to create the lock only if it does not exist.
  const created = await store.setJSON(
    key,
    lock,
    {
      onlyIfNew: true
    }
  );

  if (validateConditionalWrite(created)) {
    lock.etag = created.etag;

    return {
      acquired: true,
      lock
    };
  }

  // An existing lock may be expired. Read its current ETag.
  const existing = await readLock(key);

  if (!existing || !existing.data || !existing.etag) {
    return {
      acquired: false,
      reason: 'LOCK_ALREADY_HELD'
    };
  }

  if (!isExpired(existing.data)) {
    return {
      acquired: false,
      reason: 'LOCK_ALREADY_HELD',
      expiresAt: existing.data.expiresAt
    };
  }

  // Replace an expired lock only if its ETag has not changed.
  const replaced = await store.setJSON(
    key,
    lock,
    {
      onlyIfMatch: existing.etag
    }
  );

  if (!validateConditionalWrite(replaced)) {
    return {
      acquired: false,
      reason: 'LOCK_ACQUISITION_CONFLICT'
    };
  }

  lock.etag = replaced.etag;

  return {
    acquired: true,
    lock
  };
}

async function renewLock(lock) {
  if (!isValidLock(lock)) {
    return false;
  }

  const store = getLockStore();

  try {
    const current = await readLock(lock.key);

    if (!current || !current.data || !current.etag) {
      return false;
    }

    if (
      current.data.ownerToken !== lock.ownerToken ||
      current.data.name !== lock.name
    ) {
      return false;
    }

    if (isExpired(current.data)) {
      return false;
    }

    const now = Date.now();

    const renewed = {
      ...current.data,
      updatedAt: now,
      expiresAt: now + LOCK_TTL_MS
    };

    const result = await store.setJSON(
      lock.key,
      renewed,
      {
        onlyIfMatch: current.etag
      }
    );

    if (!validateConditionalWrite(result)) {
      return false;
    }

    lock.etag = result.etag;
    lock.expiresAt = renewed.expiresAt;
    lock.updatedAt = renewed.updatedAt;

    return true;
  } catch (error) {
    return false;
  }
}

async function releaseLock(lock) {
  if (!isValidLock(lock)) {
    return false;
  }

  const store = getLockStore();

  try {
    const current = await readLock(lock.key);

    if (!current || !current.data || !current.etag) {
      return false;
    }

    if (
      current.data.ownerToken !== lock.ownerToken ||
      current.data.name !== lock.name
    ) {
      return false;
    }

    // Use a conditional expired tombstone instead of delete().
    // This prevents deleting a newer owner's lock after a race.
    const now = Date.now();

    const released = {
      name: lock.name,
      ownerToken: '',
      createdAt: now,
      updatedAt: now,
      expiresAt: 0,
      released: true
    };

    const result = await store.setJSON(
      lock.key,
      released,
      {
        onlyIfMatch: current.etag
      }
    );

    return validateConditionalWrite(result);
  } catch (error) {
    return false;
  }
}

async function withLock(name, task) {
  if (typeof task !== 'function') {
    throw new Error('Lock task must be a function.');
  }

  const acquisition = await acquireLock(name);

  if (!acquisition.acquired) {
    return {
      acquired: false,
      reason: acquisition.reason || 'LOCK_ALREADY_HELD'
    };
  }

  const lock = acquisition.lock;

  let lockLost = false;
  let heartbeatRunning = false;
  let heartbeatPromise = Promise.resolve();

  const isLockLost = () => lockLost;

  const heartbeat = async () => {
    if (heartbeatRunning || lockLost) {
      return;
    }

    heartbeatRunning = true;

    heartbeatPromise = (async () => {
      try {
        const renewed = await renewLock(lock);

        if (!renewed) {
          lockLost = true;
        }
      } catch (error) {
        lockLost = true;
      } finally {
        heartbeatRunning = false;
      }
    })();

    await heartbeatPromise;
  };

  const timer = setInterval(() => {
    heartbeat().catch(() => {
      lockLost = true;
    });
  }, LOCK_HEARTBEAT_MS);

  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  let result;
  let taskError = null;

  try {
    result = await task({
      lock,
      isLockLost
    });

    if (lockLost) {
      throw new Error(
        `Lock was lost while executing task: ${lock.name}`
      );
    }

    return {
      acquired: true,
      lockLost: false,
      result
    };
  } catch (error) {
    taskError = error;
    throw error;
  } finally {
    clearInterval(timer);

    // Do not release while a heartbeat renewal is still running.
    await heartbeatPromise;

    if (!lockLost) {
      const released = await releaseLock(lock);

      if (!released) {
        lockLost = true;
      }
    }

    if (taskError) {
      // Preserve the original task error.
    }
  }
}

module.exports = {
  STORE_NAME,
  LOCK_TTL_MS,
  LOCK_HEARTBEAT_MS,
  normalizeLockName,
  getLockKey,
  acquireLock,
  renewLock,
  releaseLock,
  withLock
};
