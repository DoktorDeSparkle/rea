import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, onTestFinished } from "vitest";
import { advertisedMcpToolSchemas } from "../../fixtures/advertisedMcpTool.js";
import { createTestBinarySession } from "../../fixtures/binarySession.js";
import { createTestTempDirectory } from "../../fixtures/temporaryDirectory.js";
import { mcpTest } from "../../support/mcp/mcpFixture.js";
import { createCli } from "../../../src/cli.js";
import {
  createPsxFunctionEmulationService,
  createPsxOverlayService,
} from "../../../src/composition/binaryDiagnostics/psxImage.js";
import { toolContract } from "../../../src/contracts/toolContracts.js";
import type { Evidence } from "../../../src/domain/evidence.js";
import { psxOverlayFixture } from "../../../src/domain/psx/psxOverlay.fixture.js";
import { silentLogger } from "../../../src/logger.js";
import { EvidenceMcpServer } from "../../../src/server/EvidenceMcpServer.js";
import { registerServiceTools } from "../../../src/server/serviceToolBindings.js";
import { createToolResultDelivery } from "../../../src/server/toolResult.js";

const createPsxMcpServer = (
  session: ReturnType<typeof createTestBinarySession>,
) => {
  const psxOverlay = createPsxOverlayService();
  const psxFunctionEmulation = createPsxFunctionEmulationService();
  onTestFinished(() => psxOverlay.close());
  onTestFinished(() => psxFunctionEmulation.close());
  const record = (evidence: Evidence) => session.recordEvidence(evidence);
  const lookup = (id: string) => session.evidenceById(id);
  const server = new EvidenceMcpServer(
    { name: "psx-image-boundary", version: "1" },
    {},
    record,
    createToolResultDelivery(undefined),
  );
  registerServiceTools(
    server,
    { psxOverlay, psxFunctionEmulation },
    { logger: silentLogger, recordEvidence: record, evidenceById: lookup },
  );
  return server;
};

const overlayFile = async (): Promise<string> => {
  const dir = await createTestTempDirectory("rea-psx-image-");
  const path = join(dir, "s00a.bin");
  await writeFile(path, psxOverlayFixture());
  return path;
};

const runCli = async (argv: string[]): Promise<unknown> => {
  let stdout = "";
  let exitCode = 0;
  await createCli({}).serve(argv, {
    env: {},
    exit: (code) => {
      exitCode = code;
    },
    stdout: (chunk) => {
      stdout += chunk;
    },
  });
  expect(exitCode, stdout).toBe(0);
  return JSON.parse(stdout);
};

const noDeepProvider = () =>
  createTestBinarySession(() => {
    throw new Error("PlayStation image tools must not start a deep provider");
  });

mcpTest(
  "executes inspect_psx_overlay with CLI and advertised MCP parity",
  async ({ mcp }) => {
    const client = await mcp.connect(createPsxMcpServer(noDeepProvider()));
    const schemas = await advertisedMcpToolSchemas(
      client,
      "inspect_psx_overlay",
    );
    const path = await overlayFile();
    const response = await client.callTool(
      {
        name: "inspect_psx_overlay",
        arguments: {
          path,
          listing_address: "0x800c3248",
          listing_instructions: 2,
        },
      },
      { toolDefinition: schemas.toolDefinition },
    );
    expect(response.isError, JSON.stringify(response)).not.toBe(true);
    const contract = toolContract("inspect_psx_overlay");
    const mcpEvidence = contract.outputSchema.parse(response.structuredContent);
    expect(mcpEvidence.parameters).toEqual({
      path,
      listing_address: "0x800c3248",
      listing_instructions: 2,
    });
    expect(mcpEvidence.confidence).toBe("inferred");
    expect(mcpEvidence.normalized_result).toMatchObject({
      status: "base_inferred",
      base: { address: "0x800c3208", basis: "call-target-census" },
      chara_table: {
        entries: [{ class_id: "0x1234" }, { class_id: "0x5678" }],
      },
      listing: {
        instructions: [{ text: "jr ra" }, { text: "addu v0,a0,a1" }],
      },
      open_binary_arguments: {
        format: "raw-binary",
        architecture: "mipsel",
        base_address: "0x800c3208",
        entry_point: "0x800c3220",
      },
    });

    const cliEvidence = contract.outputSchema.parse(
      await runCli([
        "inspect-psx-overlay",
        path,
        "--listing-address",
        "0x800c3248",
        "--listing-instructions",
        "2",
        "--json",
      ]),
    );
    expect(cliEvidence.parameters).toEqual(mcpEvidence.parameters);
    expect(cliEvidence.normalized_result).toEqual(
      mcpEvidence.normalized_result,
    );

    const refused = await client.callTool(
      { name: "inspect_psx_overlay", arguments: { path, max_file_bytes: 32 } },
      { toolDefinition: schemas.toolDefinition },
    );
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused)).toContain("max_file_bytes");
  },
);

mcpTest(
  "executes emulate_psx_function with CLI and advertised MCP parity",
  async ({ mcp }) => {
    const client = await mcp.connect(createPsxMcpServer(noDeepProvider()));
    const schemas = await advertisedMcpToolSchemas(
      client,
      "emulate_psx_function",
    );
    const path = await overlayFile();
    const input = {
      path,
      base_address: "0x800c3208",
      function_address: "0x800c3220",
      arguments: ["0x4", "0x10"],
      call_returns: [{ address: "0x80015000", value: "0xcafe" }],
      trace_instructions: 1,
    };
    const response = await client.callTool(
      { name: "emulate_psx_function", arguments: input },
      { toolDefinition: schemas.toolDefinition },
    );
    expect(response.isError, JSON.stringify(response)).not.toBe(true);
    const contract = toolContract("emulate_psx_function");
    const mcpEvidence = contract.outputSchema.parse(response.structuredContent);
    expect(mcpEvidence.parameters).toEqual(input);
    expect(mcpEvidence.normalized_result).toMatchObject({
      status: "returned",
      return_values: { v0: "0x0000cafe" },
      calls: {
        total: 2,
        listed: [
          { target: "0x800c3248", inside_image: true },
          { target: "0x80015000", inside_image: false, returned: "0x0000cafe" },
        ],
      },
      trace: [{ step: 0, text: "addiu sp,sp,-0x18" }],
    });

    const cliEvidence = contract.outputSchema.parse(
      await runCli([
        "emulate-psx-function",
        path,
        "--base-address",
        "0x800c3208",
        "--function-address",
        "0x800c3220",
        "--argument",
        "0x4",
        "--argument",
        "0x10",
        "--call-returns",
        JSON.stringify(input.call_returns),
        "--trace-instructions",
        "1",
        "--json",
      ]),
    );
    expect(cliEvidence.parameters).toEqual(mcpEvidence.parameters);
    expect(cliEvidence.normalized_result).toEqual(
      mcpEvidence.normalized_result,
    );
  },
);

it("returns typed resource and cancellation failures for PlayStation images", async () => {
  const path = await overlayFile();
  for (const [service, input] of [
    [createPsxOverlayService(), { path }],
    [
      createPsxFunctionEmulationService(),
      { path, base_address: "0x800c3208", function_address: "0x800c3248" },
    ],
  ] as const) {
    onTestFinished(() => service.close());
    const tooSmall = await service.inspect({ ...input, max_file_bytes: 32 });
    expect(tooSmall.ok).toBe(false);
    if (tooSmall.ok) return;
    expect(tooSmall.error).toMatchObject({
      _tag: "AnalysisResourceConstraintError",
      limit: {
        control_kind: "parameter",
        parameter: "max_file_bytes",
        effective_value: 32,
        required_value: 360,
        applies_at: "next_call",
      },
    });
    const cancelled = await service.inspect(input, {
      signal: AbortSignal.abort("stop-psx"),
    });
    expect(cancelled.ok).toBe(false);
    if (cancelled.ok) return;
    expect(cancelled.error._tag).toBe("AnalysisCancelledError");
    expect(cancelled.error.cause).toBe("stop-psx");
  }
});
