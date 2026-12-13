// Samples are generated on the transfer queue using a monotonic clock.
function transferStats(previous, sample) {
  const { bytes, total, elapsed } = sample;
  if (
    !Number.isFinite(bytes) ||
    !Number.isFinite(total) ||
    !Number.isFinite(elapsed) ||
    total < 0 ||
    bytes < 0 ||
    bytes > total ||
    elapsed < 0 ||
    (previous && (elapsed < previous.elapsed || bytes < previous.bytes))
  )
    return previous;
  const dt = elapsed - (previous?.elapsed ?? 0);
  const delta = bytes - (previous?.bytes ?? 0);
  let rate = previous?.rate ?? 0;
  if (dt > 0 && delta > 0) {
    const instant = delta / dt;
    const weight = rate ? 1 - Math.exp(-dt / 1.5) : 1;
    rate += weight * (instant - rate);
  }
  const percent = total ? Math.floor((100 * bytes) / total) : 0;
  return {
    bytes,
    total,
    elapsed,
    percent,
    rate,
    seconds: rate ? Math.ceil((total - bytes) / rate) : null,
  };
}

function duration(seconds) {
  if (seconds == null) return "Estimating…";
  if (seconds === 0) return "Finishing…";
  if (seconds < 60) return seconds + "s left";
  if (seconds < 3600)
    return Math.floor(seconds / 60) + "m " + (seconds % 60) + "s left";
  return (
    Math.floor(seconds / 3600) +
    "h " +
    Math.floor((seconds % 3600) / 60) +
    "m left"
  );
}
module.exports = { transferStats, duration };
