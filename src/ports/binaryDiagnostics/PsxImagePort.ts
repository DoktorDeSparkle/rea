import type {
  ExecutionOptions,
  ProviderIdentity,
} from "../AnalysisProvider.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import type {
  EmulatePsxFunctionInput,
  PsxFunctionEmulation,
} from "../../domain/psx/psxFunctionEmulation.js";
import type {
  InspectPsxOverlayInput,
  PsxOverlay,
} from "../../domain/psx/psxOverlay.js";
import type { Result } from "../../domain/result.js";

export interface PsxImagePort<Input, Report> {
  readonly identity: ProviderIdentity;
  close?(): Promise<void>;
  inspect(
    input: Input,
    options?: ExecutionOptions,
  ): Promise<Result<Report, AnalysisError>>;
}

export type PsxOverlayPort = PsxImagePort<InspectPsxOverlayInput, PsxOverlay>;
export type PsxFunctionEmulationPort = PsxImagePort<
  EmulatePsxFunctionInput,
  PsxFunctionEmulation
>;
