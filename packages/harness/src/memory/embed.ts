/**
 * Embedders for the harness memory layer.
 *
 * `TestEmbedder` is a deterministic, dependency-free stand-in used in tests
 * and in any environment where the local model is unavailable. `LocalEmbedder`
 * wraps @huggingface/transformers (verified offline: Xenova/all-MiniLM-L6-v2,
 * feature-extraction with mean pooling + normalization => 384-dim vectors).
 * The transformer package is loaded via dynamic import so suites that only
 * use `TestEmbedder` never pull it in.
 */

export interface Embedder {
  embed(text: string): Promise<number[]>;
}

export const EMBED_DIM = 384;

/**
 * FNV-1a 32-bit hash over the input text.
 */
function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Mulberry32 PRNG seeded from the FNV-1a hash; produces a deterministic
 * sequence of floats in [0, 1) for a given input text.
 */
function hashRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministic 384-dim, L2-normalized embedder (tests / fallback). No deps:
 * FNV-1a over the text seeds a PRNG that generates EMBED_DIM values.
 */
export class TestEmbedder implements Embedder {
  async embed(text: string): Promise<number[]> {
    const next = hashRng(fnv1a(text));
    const v = new Array<number>(EMBED_DIM);
    let sum = 0;
    for (let i = 0; i < EMBED_DIM; i++) {
      const x = next() * 2 - 1; // [-1, 1)
      v[i] = x;
      sum += x * x;
    }
    const norm = Math.sqrt(sum);
    for (let i = 0; i < EMBED_DIM; i++) v[i] /= norm;
    return v;
  }
}

/**
 * Local 384-dim embedder backed by @huggingface/transformers +
 * Xenova/all-MiniLM-L6-v2. First call downloads the model, afterwards it is
 * served from the local HF cache (HF_HOME), keeping runtime offline.
 */
export class LocalEmbedder implements Embedder {
  private cached: Promise<any> | null = null;

  private async pipeline(): Promise<any> {
    if (!this.cached) {
      this.cached = (async () => {
        const { pipeline } = await import("@huggingface/transformers");
        return pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2");
      })();
    }
    return this.cached;
  }

  async embed(text: string): Promise<number[]> {
    const p = await this.pipeline();
    const out = await p(text, { pooling: "mean", normalize: true });
    return Array.from(out.data as Float32Array);
  }
}
