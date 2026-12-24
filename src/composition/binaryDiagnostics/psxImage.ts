import { PsxFunctionEmulationService } from "../../application/binaryDiagnostics/PsxFunctionEmulationService.js";
import { PsxOverlayService } from "../../application/binaryDiagnostics/PsxOverlayService.js";
import {
  createPsxFunctionEmulationProvider,
  createPsxOverlayProvider,
} from "../../firmware/psx/PsxImageProvider.js";

export const createPsxOverlayService = (): PsxOverlayService =>
  new PsxOverlayService(createPsxOverlayProvider());

export const createPsxFunctionEmulationService =
  (): PsxFunctionEmulationService =>
    new PsxFunctionEmulationService(createPsxFunctionEmulationProvider());
