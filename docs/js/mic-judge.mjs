const centsBetween = (first, second) => Math.abs(1200 * Math.log2(first / second));

/** Pure microphone state machine. Times are monotonic milliseconds. */
export function createMicJudge({hold = 120, conf = 0.22, minRms = 0.0035} = {}) {
  let candidate = null;
  let lastAccepted = null;
  let previousRms = 0;
  let lastVoicedAt = -Infinity;
  let mutedUntil = -Infinity;
  let silenceSince = null;

  function reset() {
    candidate = null;
    lastAccepted = null;
    previousRms = 0;
    lastVoicedAt = -Infinity;
    mutedUntil = -Infinity;
    silenceSince = null;
  }

  return {
    feed(now, detection) {
      if (now < mutedUntil) return null;
      const {f = -1, rms = 0, conf: confidence = 0} = detection || {};
      const voiced = Number.isFinite(f) && f > 0 && confidence >= conf && rms >= minRms;
      if (!voiced) {
        candidate = null;
        // Only silence actually observed counts; muted time is never counted as a gap.
        if (silenceSince === null) silenceSince = now;
        // One detection dropout must not create a fictitious new attack.
        if (now - silenceSince >= 120) previousRms = Math.max(minRms, rms);
        // A real gap (key released and sound gone) ends the previous note, so the
        // same pitch played again afterwards counts as a new answer.
        if (now - silenceSince >= 200) lastAccepted = null;
        return null;
      }

      const attack = previousRms >= minRms && rms >= previousRms * 1.8 - 1e-12;
      previousRms = rms;
      lastVoicedAt = now;
      silenceSince = null;
      if (!candidate || centsBetween(f, candidate.freq) > 50 || attack) {
        candidate = {since: now, freq: f, attack, frames: 1};
      } else {
        candidate.frames++;
      }
      if (now - candidate.since < hold || candidate.frames < 3) return null;

      const repeated = lastAccepted && centsBetween(f, lastAccepted.freq) <= 50;
      // The same pitch without a gap or a new attack is the old note ringing on (pedal, long hold).
      if (repeated && !candidate.attack) return null;

      const result = {midi: Math.round(69 + 12 * Math.log2(f / 440)), freq: f, rms};
      lastAccepted = {freq: f, at: now};
      candidate = null;
      return result;
    },

    muteUntil(time) {
      mutedUntil = Math.max(mutedUntil, time);
      candidate = null;
      silenceSince = null;
      previousRms = 0;
    },

    configure(config = {}) {
      if (Number.isFinite(config.hold) && config.hold >= 0) hold = config.hold;
      if (Number.isFinite(config.conf) && config.conf >= 0) conf = config.conf;
      if (Number.isFinite(config.minRms) && config.minRms > 0) minRms = config.minRms;
      candidate = null;
    },

    reset
  };
}
