import type { LockfileFormat, NormalizedDependencyGraph } from "@lockviz/core";
import type {
  AnalysisBundle,
  WorkerRequest,
  WorkerResponse,
} from "./protocol.js";

export interface WorkerError extends Error {
  kind: "ambiguous" | "unsupported" | "binary-lockfile" | "parse-error";
  detection?: Extract<WorkerResponse, { type: "failed" }>["detection"];
  conversionCommand?: string;
}

/**
 * Safety limits, enforced before a single byte is parsed.
 *
 * A lockfile is untrusted input: it arrives by drag and drop from anywhere. A
 * 500 MB file, whether hostile or merely a mistake, must be refused with a
 * message rather than allowed to exhaust the tab's memory.
 */
export const LIMITS = {
  /** Comfortably above the largest real monorepo lockfiles, far below trouble. */
  maxBytes: 128 * 1024 * 1024,
  /** A parse that has not finished by now is not going to be useful. */
  maxMilliseconds: 60_000,
} as const;

/**
 * The main thread's handle on the worker.
 *
 * Owns job ids and cancellation. Starting a new job abandons the previous one,
 * which is what stops a slow first file from overwriting the results of a fast
 * second one the user actually wants to see.
 */
export class AnalysisClient {
  private worker: Worker | null = null;
  private nextJobId = 1;
  private activeJobId: number | null = null;

  private ensureWorker(): Worker {
    if (this.worker === null) {
      this.worker = new Worker(new URL("./parse.worker.ts", import.meta.url), {
        type: "module",
        name: "lockviz-analysis",
      });
    }
    return this.worker;
  }

  /** Abandons whatever is running. Safe to call when nothing is. */
  cancel(): void {
    if (this.activeJobId === null || this.worker === null) return;
    this.worker.postMessage({
      type: "cancel",
      jobId: this.activeJobId,
    } satisfies WorkerRequest);
    this.activeJobId = null;
  }

  /** Tears the worker down entirely, for when the page is done with it. */
  dispose(): void {
    this.cancel();
    this.worker?.terminate();
    this.worker = null;
  }

  async parse(
    bytes: Uint8Array,
    filename: string,
    format?: LockfileFormat,
  ): Promise<AnalysisBundle> {
    if (bytes.byteLength > LIMITS.maxBytes) {
      throw asWorkerError(
        `That file is ${formatBytes(bytes.byteLength)}, larger than the ${formatBytes(LIMITS.maxBytes)} lockviz will read. Nothing was parsed.`,
        "parse-error",
      );
    }

    // The buffer is transferred rather than copied, so a large lockfile does not
    // exist twice in memory. The caller's view is detached afterwards, which is
    // why this copies first.
    const buffer = bytes.slice().buffer;

    const response = await this.send(
      (jobId) => ({
        type: "parse",
        jobId,
        bytes: buffer,
        filename,
        ...(format ? { format } : {}),
      }),
      [buffer],
    );

    if (response.type === "parsed") return response.bundle;
    if (response.type === "failed") throw fromFailure(response);
    throw asWorkerError(
      "The worker replied to a parse request with something else.",
      "parse-error",
    );
  }

  async diff(
    before: NormalizedDependencyGraph,
    after: NormalizedDependencyGraph,
  ) {
    const response = await this.send((jobId) => ({
      type: "diff",
      jobId,
      before,
      after,
    }));

    if (response.type === "diffed") return response.diff;
    if (response.type === "failed") throw fromFailure(response);
    throw asWorkerError(
      "The worker replied to a diff request with something else.",
      "parse-error",
    );
  }

  private send(
    build: (jobId: number) => WorkerRequest,
    transfer: Transferable[] = [],
  ): Promise<WorkerResponse> {
    this.cancel();

    const worker = this.ensureWorker();
    const jobId = this.nextJobId++;
    this.activeJobId = jobId;

    return new Promise<WorkerResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        this.cancel();
        reject(
          asWorkerError(
            `Parsing did not finish within ${LIMITS.maxMilliseconds / 1000} seconds and was stopped. The file may be far larger or more deeply nested than expected.`,
            "parse-error",
          ),
        );
      }, LIMITS.maxMilliseconds);

      const onMessage = (event: MessageEvent<WorkerResponse>) => {
        // Replies from an abandoned job arrive after a new one has started.
        if (event.data.jobId !== jobId) return;
        cleanup();
        resolve(event.data);
      };

      const onError = (event: ErrorEvent) => {
        cleanup();
        reject(asWorkerError(event.message, "parse-error"));
      };

      const cleanup = () => {
        clearTimeout(timer);
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
        if (this.activeJobId === jobId) this.activeJobId = null;
      };

      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
      worker.postMessage(build(jobId), transfer);
    });
  }
}

function fromFailure(
  response: Extract<WorkerResponse, { type: "failed" }>,
): WorkerError {
  const error = asWorkerError(response.message, response.kind);
  if (response.detection) error.detection = response.detection;
  if (response.conversionCommand) {
    error.conversionCommand = response.conversionCommand;
  }
  return error;
}

function asWorkerError(
  message: string,
  kind: WorkerError["kind"],
): WorkerError {
  const error = new Error(message) as WorkerError;
  error.kind = kind;
  return error;
}

export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} kB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
