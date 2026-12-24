import { BinaryDiagnosticService } from "./BinaryDiagnosticService.js";
import type { ExecutionOptions } from "../../ports/AnalysisProvider.js";
import type { PsxOverlayPort } from "../../ports/binaryDiagnostics/PsxImagePort.js";
import type { AnalysisError } from "../../domain/analysisErrorBase.js";
import { createEvidence, type Evidence } from "../../domain/evidence.js";
import {
  inspectPsxOverlayInputSchema,
  psxOverlaySchema,
  type InspectPsxOverlayInput,
  type PsxOverlay,
} from "../../domain/psx/psxOverlay.js";
import type { Result } from "../../domain/result.js";
import { callerAnalysisParameters } from "../AnalysisInput.js";
import * as inspection from "../ArtifactInspectionExecution.js";
import { fileOffsetRangeLocation } from "./artifactRange.js";

const OPERATION = "inspect_psx_overlay";

const validReport = (
  report: PsxOverlay,
  input: InspectPsxOverlayInput,
): boolean =>
  report.artifact.bytes <= input.max_file_bytes &&
  report.coverage.total_bytes === report.artifact.bytes &&
  report.coverage.examined_bytes <= report.artifact.bytes &&
  (report.status === "base_unresolved") === (report.base === null) &&
  (report.functions?.listed.length ?? 0) <= input.max_functions &&
  (report.external_calls?.listed.length ?? 0) <= input.max_external_targets;

export class PsxOverlayService extends BinaryDiagnosticService<PsxOverlayPort> {
  inspect(
    rawInput: unknown,
    options?: ExecutionOptions,
  ): Promise<Result<Evidence, AnalysisError>> {
    const selectedParameters = callerAnalysisParameters(rawInput);
    return inspection.executeArtifactInspection(
      {
        operation: OPERATION,
        inputSchema: inspectPsxOverlayInputSchema,
        outputSchema: psxOverlaySchema,
        provider: this.provider,
        retainCompletedReport: true,
        invalidOutputMessage:
          "PlayStation overlay inspector returned malformed output or changed artifact identity.",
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
              confidence:
                value.status === "base_inferred" ? "inferred" : "derived",
              limitations: value.limitations,
              locations: [
                { kind: "artifact-path" as const, path: value.artifact.path },
                ...(value.chara_table === null
                  ? []
                  : [fileOffsetRangeLocation(0, value.chara_table.bytes)]),
              ],
            },
          ),
      },
      rawInput,
      options,
    );
  }
}
