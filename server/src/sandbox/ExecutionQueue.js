const { AppError } = require('../middleware/errorHandler');

class ExecutionQueue {
  constructor({ maxConcurrent = 4, maxQueue = 20, metrics = null } = {}) {
    this.maxConcurrent = maxConcurrent;
    this.maxQueue = maxQueue;
    this.metrics = metrics;
    this.active = 0;
    this.waiting = [];
  }

  _syncMetrics() {
    if (!this.metrics) return;
    this.metrics.set('sandbox_active_workers', this.active);
    this.metrics.set('sandbox_queued_jobs', this.waiting.length);
  }

  stats() {
    return {
      active: this.active,
      queued: this.waiting.length,
      maxConcurrent: this.maxConcurrent,
      maxQueue: this.maxQueue,
    };
  }

  async run(taskFn) {
    await this._acquire();
    try {
      return await taskFn();
    } finally {
      this._release();
    }
  }

  _acquire() {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      this._syncMetrics();
      return Promise.resolve();
    }

    if (this.waiting.length >= this.maxQueue) {
      if (this.metrics) this.metrics.inc('executions_rejected_total');
      return Promise.reject(
        new AppError(
          503,
          'SANDBOX_OVERLOADED',
          'Execution queue is saturated; please retry shortly',
          { retryAfterSec: 2, ...this.stats() },
        ),
      );
    }

    return new Promise((resolve) => {
      this.waiting.push(resolve);
      this._syncMetrics();
    });
  }

  _release() {
    if (this.waiting.length > 0) {
      const nextResolve = this.waiting.shift();
      this._syncMetrics();
      nextResolve();
      return;
    }

    this.active = Math.max(0, this.active - 1);
    this._syncMetrics();
  }
}

module.exports = { ExecutionQueue };
