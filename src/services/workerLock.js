
'use strict';

const crypto = require('crypto');
const { getStore } = require('@netlify/blobs');

const STORE_NAME = 'flow-ai-media';

const LOCK_DURATION_MS = 5 * 60 * 1000;
const LOCK_HEARTBEAT_MS = 60 * 1000;

function getLockStore() {
  const siteID = String(
    process.env.NETLIFY_SITE_ID || ''
  ).trim();

  const token = String(
    process.env.NETLIFY_AUTH_TOKEN || ''
  ).trim();

  if (!siteID || !token) {
    throw new Error(
      'NETLIFY_SITE_ID and NETLIFY_AUTH_TOKEN must be configured.'
    );
  }

  return getStore({
    name: STORE_NAME,
    siteID,
    token,
    consistency: 'strong'
  });
}

function validateLockName(name) {
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    name.length > 500
  ) {
    throw new Error('A valid lock name is required.');
  }
}

function getLockKey(name) {
  validateLockName(name);

  const hash = crypto
    .createHash('sha256')
    .update(name)
    .digest('hex');

  return `worker-locks/${hash}.json`;
}

async function acquireLock(name) {
  validateLockName(name);

  const store = getLockStore();
  const key = getLockKey(name);

  const owner = crypto.randomUUID();
  const now = Date.now();

  const lock = {
    name,
    owner,
    expiresAt: now + LOCK_DURATION_MS,
    createdAt: new Date(now).toISOString(),
    updatedAt: new Date(now).toISOString()
  };

  const current = await store.getWithMetadata(
    key,
    {
      type: 'json',
      consistency: 'strong'
    }
  );

  if (!current) {
    const created = await store.setJSON(
      key,
      lock,
      {
        onlyIfNew: true
      }
    );

    if (!created.modified || !created.etag) {
      return {
        acquired: false,
        reason: 'LOCK_ALREADY_HELD'
      };
    }

    return {
      acquired: true,
      lock
    };
  }

  const currentLock = current.data;

  if (
    currentLock &&
    Number(currentLock.expiresAt) > Date.now()
  ) {
    return {
      acquired: false,
      reason: 'LOCK_ALREADY_HELD'
    };
  }

  const replaced = await store.setJSON(
    key,
    lock,
    {
      onlyIfMatch: current.etag
    }
  );

  if (!replaced.modified || !replaced.etag) {
    return {
      acquired: false,
      reason: 'LOCK_ACQUISITION_CONFLICT'
    };
  }

  return {
    acquired: true,
    lock
  };
}

async function renewLock(lock) {
  if (
    !lock ||
    !lock.name ||
    !lock.owner
  ) {
    return false;
  }

  const store = getLockStore();
  const key = getLockKey(lock.name);

  const current = await store.getWithMetadata(
    key,
    {
      type: 'json',
      consistency: 'strong'
    }
  );

  if (
    !current ||
    !current.data ||
    current.data.owner !== lock.owner ||
    Number(current.data.expiresAt) <= Date.now()
  ) {
    return false;
  }

  const now = Date.now();

  const updatedLock = {
    ...current.data,
    expiresAt: now + LOCK_DURATION_MS,
    updatedAt: new Date(now).toISOString()
  };

  const result = await store.setJSON(
    key,
    updatedLock,
    {
      onlyIfMatch: current.etag
    }
  );

  if (!result.modified || !result.etag) {
    return false;
  }

  lock.expiresAt = updatedLock.expiresAt;
  lock.updatedAt = updatedLock.updatedAt;

  return true;
}

async function releaseLock(lock) {
  if (
    !lock ||
    !lock.name ||
    !lock.owner
  ) {
    return false;
  }

  const store = getLockStore();
  const key = getLockKey(lock.name);

  const current = await store.getWithMetadata(
    key,
    {
      type: 'json',
      consistency: 'strong'
    }
  );

  if (
    !current ||
    !current.data ||
    current.data.owner !== lock.owner
  ) {
    return false;
  }

  const releasedLock = {
    ...current.data,
    expiresAt: 0,
    releasedAt: new Date().toISOString()
  };

  const result = await store.setJSON(
    key,
    releasedLock,
    {
      onlyIfMatch: current.etag
    }
  );

  return Boolean(
    result.modified && result.etag
  );
}

async function withLock(name, task) {
  validateLockName(name);

  if (typeof task !== 'function') {
    throw new Error('Lock task must be a function.');
  }

  const acquisition = await acquireLock(name);

  if (!acquisition.acquired) {
    return {
      acquired: false,
      skipped: true,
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

        console.error(
          '[WorkerLock] Heartbeat failed:',
          error.message
        );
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

  try {
    const result = await task({
      lock,
      isLockLost
    });

    if (lockLost) {
      throw new Error(
        `Lock was lost while executing task: ${lock.name}`
      );
    }

    return result;
  } finally {
    clearInterval(timer);

    await heartbeatPromise;

    if (!lockLost) {
      await releaseLock(lock);
    }
  }
}

module.exports = {
  LOCK_DURATION_MS,
  LOCK_HEARTBEAT_MS,
  acquireLock,
  renewLock,
  releaseLock,
  withLock
};
