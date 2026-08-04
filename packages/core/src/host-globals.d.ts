/**
 * The host platform APIs `@lockviz/core` relies on.
 *
 * Core is compiled without the DOM lib on purpose, so that a stray
 * `document.querySelector` cannot creep into parsing code. But it does need two
 * things from its host, and both exist in every environment core targets —
 * browsers, Web Workers, Node 18+, Deno and Bun.
 *
 * Declaring them here instead of pulling in `lib.dom` makes the dependency
 * explicit: this file is the complete list of what core assumes about the
 * outside world. If it grows, that should be a deliberate decision.
 */

export {};

declare global {
  /** Used to decode lockfile bytes into text, BOM included. */
  class TextDecoder {
    constructor(
      label?: string,
      options?: { fatal?: boolean; ignoreBOM?: boolean },
    );
    readonly encoding: string;
    decode(input?: ArrayBufferView | ArrayBuffer): string;
  }

  /** Used only for `provenance.sourceHash`, where a real digest is required. */
  const crypto: {
    readonly subtle: {
      digest(
        algorithm: string,
        data: ArrayBufferView | ArrayBuffer,
      ): Promise<ArrayBuffer>;
    };
  };
}
