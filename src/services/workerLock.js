
async function withLock(name, task) {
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
        if (!(await renewLock(lock))) {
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
