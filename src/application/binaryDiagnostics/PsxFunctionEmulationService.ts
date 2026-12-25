import { BinaryDiagnosticService } from "./BinaryDiagnosticService.js";
import type { ExecutionOptions } from "../../ports/AnalysisProvider.js";
import type { PsxFunctionEmulationPort } from "../../ports/binaryDiagnostics/PsxImagePort.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import {
  emulatePsxFunctionInputSchema,
  psxFunctionEmulationSchema,
  type EmulatePsxFunctionInput,
  type PsxFunctionEmulation,
} from "../../domain/psx/psxFunctionEmulation.js";
import type { Result } from "../../domain/result.js";
import { callerAnalysisParameters } from "../AnalysisInput.js";
import * as inspection from "../ArtifactInspectionExecution.js";

const OPERATION = "emulate_psx_function";

const validReport = (
  report: PsxFunctionEmulation,
  input: EmulatePsxFunctionInput,
): boolean =>
  report.artifact.bytes <= input.max_file_bytes &&
  report.steps <= input.max_steps &&
  report.trace.length <= input.trace_instructions &&
  (report.status === "returned") === (report.return_values !== null);

export class PsxFunctionEmulationService extends BinaryDiagnosticService<PsxFunctionEmulationPort> {
  inspect(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    const selectedParameters = callerAnalysisParameters(rawInput);
    return inspection.executeArtifactInspection(
      {
        operation: OPERATION,
        inputSchema: emulatePsxFunctionInputSchema,
        outputSchema: psxFunctionEmulationSchema,
        provider: this.provider,
        retainCompletedReport: true,
        invalidOutputMessage:
          "PlayStation function interpreter returned malformed output or changed artifact identity.",
        validateReport: inspection.reportAtPath(validReport),
        buildEvidence: (value, identity, parameters) =>
          createEvidence(
            {
              path: value.artifact.path,
              format: "file",
              sha256: value.artifact.sha256,
            },
            identity,
            {
              operation: OPERATION,
              parameters: selectedParameters(parameters),
              result: value,
              confidence: "derived",
              limitations: value.limitations,
              locations: [
                { kind: "artifact-path" as const, path: value.artifact.path },
              ],
            },
          ),
      },
      rawInput,
      options,
    );
  }
}
