import { decodeLimit } from "../../domain/parseFailure.js";
import { parseLimitConstraint } from "../../domain/parseFailureAnalysisError.js";
import {
  ArtifactResourceScope,
  artifactFilePrimaryFacts,
  assertArtifactReadActive,
  closeArtifactScope,
  projectStableArtifactFailure,
  withStableArtifactHandle,
} from "../../resources/index.js";
import type {
  ExecutionOptions,
  ProviderIdentity,
} from "../../ports/AnalysisProvider.js";
import type { PsxImagePort } from "../../ports/binaryDiagnostics/PsxImagePort.js";
import {
  PSX_FUNCTION_EMULATION_PROVIDER,
  PSX_OVERLAY_PROVIDER,
} from "../../domain/investigationProviders.js";
import {
  emulatePsxFunction,
  type EmulatePsxFunctionInput,
  type PsxFunctionEmulation,
} from "../../domain/psx/psxFunctionEmulation.js";
import {
  inspectPsxOverlayImage,
  psxOverlayBudgetLimit,
  type InspectPsxOverlayInput,
  type PsxOverlay,
  type PsxOverlayArtifact,
} from "../../domain/psx/psxOverlay.js";
import { err, ok } from "../../domain/result.js";
import { classifyProviderFailure } from "../../providers/classifyProviderFailure.js";
import { offlineArtifactFailureDialect } from "../../providers/offlineArtifactFailure.js";

interface PsxImageInput {
  readonly path: string;
  readonly max_file_bytes: number;
}

interface PsxImageOperation<Input extends PsxImageInput, Report> {
  readonly identity: ProviderIdentity;
  readonly operation: string;
  readonly fallbackMessage: string;
  readonly compute: (
    bytes: Uint8Array,
    artifact: PsxOverlayArtifact,
    input: Input,
  ) => Report;
}

const observedSafeBytes = (observed: bigint | undefined): number | undefined =>
  observed !== undefined && observed <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(observed)
    : undefined;

class PsxImageProvider<
  Input extends PsxImageInput,
  Report,
> implements PsxImagePort<Input, Report> {
  readonly identity: ProviderIdentity;
  readonly #resources = new ArtifactResourceScope();
  readonly #definition: PsxImageOperation<Input, Report>;

  constructor(definition: PsxImageOperation<Input, Report>) {
    this.#definition = definition;
    this.identity = definition.identity;
  }

  close(): Promise<void> {
    return closeArtifactScope(
      this.#resources,
      this.identity,
      this.#definition.operation,
    );
  }

  async inspect(input: Input, options?: ExecutionOptions) {
    let identity:
      | { readonly sha256: string; readonly bytes: number }
      | undefined;
    try {
      return await this.#resources.run(async () =>
        ok(
          await withStableArtifactHandle<Report>(
            input.path,
            input.max_file_bytes,
            {
              signal: options?.signal,
              resourceScope: this.#resources,
              retainBytes: (size) => size,
              onIdentity: (observed) => {
                identity = observed;
              },
            },
            (handle) => {
              assertArtifactReadActive(options?.signal);
              return Promise.resolve(
                this.#definition.compute(
                  handle.prefix,
                  {
                    path: input.path,
                    sha256: handle.sha256,
                    bytes: handle.size,
                  },
                  input,
                ),
              );
            },
          ),
        ),
      );
    } catch (cause) {
      return err(this.#failure(cause, input, identity));
    }
  }

  #failure(
    cause: unknown,
    input: Input,
    identity: { readonly sha256: string; readonly bytes: number } | undefined,
  ) {
    const { operation, fallbackMessage } = this.#definition;
    const facts = artifactFilePrimaryFacts(cause);
    const primary = classifyProviderFailure(
      facts.cause,
      offlineArtifactFailureDialect(facts, {
        providerId: this.identity.id,
        operation,
        path: input.path,
        description: "PlayStation code image",
        fallbackMessage,
        fileSize: (failure) =>
          parseLimitConstraint(
            operation,
            "file-size",
            decodeLimit(
              "psx-image",
              failure.message,
              {
                name: "max_file_bytes",
                maximum: input.max_file_bytes,
                ...(failure.observedBytes === undefined
                  ? {}
                  : { required: failure.observedBytes }),
              },
              { cause: failure },
            ),
            {
              retryable: false,
              limit: psxOverlayBudgetLimit(
                "max_file_bytes",
                input.max_file_bytes,
                observedSafeBytes(failure.observedBytes),
              ),
            },
          ),
      }),
    );
    return projectStableArtifactFailure(
      cause,
      primary,
      input.path,
      this.identity.id,
      operation,
      identity,
    );
  }
}

export const createPsxOverlayProvider = (): PsxImagePort<
  InspectPsxOverlayInput,
  PsxOverlay
> =>
  new PsxImageProvider({
    identity: PSX_OVERLAY_PROVIDER,
    operation: "inspect_psx_overlay",
    fallbackMessage: "PlayStation overlay inspection failed.",
    compute: inspectPsxOverlayImage,
  });

export const createPsxFunctionEmulationProvider = (): PsxImagePort<
  EmulatePsxFunctionInput,
  PsxFunctionEmulation
> =>
  new PsxImageProvider({
    identity: PSX_FUNCTION_EMULATION_PROVIDER,
    operation: "emulate_psx_function",
    fallbackMessage: "PlayStation function interpretation failed.",
    compute: emulatePsxFunction,
  });
