export interface Sample {
  url: string;
  request?: AbortController;
  buffer?: AudioBuffer;
  retryAt?: number;
}

export function sampleLoader(ctx: AudioContext) {
  async function load(sample: Sample) {
    if (sample.buffer || sample.request || ctx.currentTime < (sample.retryAt ?? 0)) return;
    const request = sample.request = new AbortController();
    try {
      const response = await fetch(sample.url, { signal: request.signal });
      if (!response.ok) return;
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      if (!request.signal.aborted) sample.buffer = buffer;
    } catch {
      // Offline or unsupported codec: the remaining layers can still play.
    } finally {
      if (!sample.buffer && !request.signal.aborted) sample.retryAt = ctx.currentTime + 60;
      sample.request = undefined;
    }
  }

  function release(sample: Sample) {
    sample.request?.abort();
    sample.buffer = undefined;
  }

  return { load, release };
}
