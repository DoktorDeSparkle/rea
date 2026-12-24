import { describe, expect, it } from "vitest";

import { stating } from "../../../tests/support/statingFacts.js";
import {
  PSX_FIXTURE_DRIVER,
  mips,
  psxOverlayFixture,
  psxWordBytes,
} from "./psxOverlay.fixture.js";
import {
  emulatePsxFunction,
  emulatePsxFunctionInputSchema,
  psxFunctionEmulationSchema,
} from "./psxFunctionEmulation.js";

const BASE = "0x800c3208";

const run = (bytes: Uint8Array, input: Record<string, unknown>, base = BASE) =>
  psxFunctionEmulationSchema.parse(
    emulatePsxFunction(
      bytes,
      {
        path: "/artifacts/s00a.bin",
        sha256: "a".repeat(64),
        bytes: bytes.length,
      },
      emulatePsxFunctionInputSchema.parse({
        path: "/artifacts/s00a.bin",
        base_address: base,
        ...input,
      }),
    ),
  );

const program = (...words: number[]): Uint8Array =>
  Uint8Array.from(words.flatMap(psxWordBytes));

const runProgram = (words: number[], input: Record<string, unknown> = {}) =>
  run(
    program(...words),
    { function_address: "0x80100000", ...input },
    "0x80100000",
  );

describe("PlayStation function interpretation", () => {
  it("returns a leaf function's result through the delay slot", () => {
    const report = run(psxOverlayFixture(), {
      function_address: "0x800c3248",
      arguments: ["0x2", "0x3"],
    });
    expect(report).toMatchObject({
      status: "returned",
      steps: 2,
      return_values: { v0: "0x00000005", v1: "0x00000000" },
      calls: { total: 0 },
      memory_writes: { stack_bytes: 0, other_bytes: 0 },
    });
    expect(report.trace).toEqual([
      {
        step: 0,
        address: "0x800c3248",
        word: "0x03e00008",
        text: "jr ra",
        effects: [],
      },
      {
        step: 1,
        address: "0x800c324c",
        word: "0x00851021",
        text: "addu v0,a0,a1",
        effects: ["v0=0x00000005"],
      },
    ]);
  });

  it("follows a call inside the image and lists the bytes it stores", () => {
    const report = run(psxOverlayFixture(), {
      function_address: "0x800c3250",
      arguments: ["0x7", "0x99"],
    });
    expect(report.status).toBe("returned");
    expect(report.calls).toEqual({
      total: 1,
      listed: [
        {
          step: 4,
          from: "0x800c3258",
          target: "0x800c3248",
          inside_image: true,
          arguments: ["0x00000007", "0x00000000", "0x00000000", "0x00000000"],
          returned: null,
        },
      ],
      omitted: 0,
    });
    expect(report.memory_writes).toEqual({
      stack_bytes: 4,
      other_bytes: 4,
      listed: [{ address: "0x800c3278", bytes_hex: "07000000" }],
      omitted_bytes: 0,
    });
    expect(report.registers["sp"]).toBe("0x801ff000");
  });

  it("stubs a call that leaves the image with the caller's return value", () => {
    const report = run(psxOverlayFixture(), {
      function_address: "0x800c3220",
      arguments: ["0x4", "0x10"],
      call_returns: [{ address: "0x80015000", value: "0xCAFE" }],
    });
    expect(report.status).toBe("returned");
    expect(report.return_values?.v0).toBe("0x0000cafe");
    expect(
      report.calls.listed.map((call) => [call.target, call.returned]),
    ).toEqual([
      ["0x800c3248", null],
      ["0x80015000", "0x0000cafe"],
    ]);
    expect(report.calls.listed[1]?.arguments[0]).toBe("0x00000005");
  });

  it("runs nested calls to completion", () => {
    const report = run(psxOverlayFixture(), {
      function_address: `0x${PSX_FIXTURE_DRIVER.toString(16)}`,
      trace_instructions: 0,
    });
    expect(report).toMatchObject({ status: "returned", trace: [] });
    expect(report.calls.total).toBe(14);
  });

  it("windows the trace by step", () => {
    const report = run(psxOverlayFixture(), {
      function_address: "0x800c3250",
      trace_from_step: 3,
      trace_instructions: 2,
    });
    expect(report.trace.map((entry) => [entry.step, entry.text])).toEqual([
      [3, "addu a1,zero,zero"],
      [4, "jr ra"],
    ]);
  });

  it("stops at the step limit inside a loop", () => {
    const report = runProgram([0x08040000, mips.nop], { max_steps: 10 });
    expect(report).toMatchObject({
      status: "step_limit",
      steps: 10,
      return_values: null,
      stop: { address: "0x80100000", reason: stating("max_steps", "10") },
    });
  });

  it.each([
    [[0xfc000000], "fault", "reserved instruction", "0x80100000"],
    [[0x0000000c], "trap", "syscall", "0x80100000"],
    [[0x8c820001], "fault", "unaligned", "0x80100000"],
    [
      [0x3c027fff, 0x3442ffff, 0x20420001],
      "fault",
      "integer overflow",
      "0x80100008",
    ],
    [[mips.nop], "fault", "ran past the image", "0x80100004"],
  ])("stops on %s with %s", (words, status, fact, address) => {
    expect(runProgram(words, { arguments: ["0x80100000"] })).toMatchObject({
      status,
      stop: { address, reason: stating(fact) },
    });
  });

  it.each([
    [{ function_address: "0x800c3204" }, "function_address"],
    [{ function_address: "0x800c3222" }, "function_address"],
    [
      { function_address: "0x800c3220", base_address: "0x801fff00" },
      "base_address",
    ],
  ])("does not start with %j", (input, fact) => {
    expect(run(psxOverlayFixture(), input)).toMatchObject({
      status: "not_started",
      steps: 0,
      stop: { address: null, reason: stating(fact) },
    });
  });

  it("reads caller memory, stack arguments and named registers", () => {
    const report = runProgram(
      [0x8c820000, 0x8fa30010, 0x00431021, mips.jrRa, 0x005c1021],
      {
        arguments: ["0x80180000"],
        stack_arguments: ["0x00000001", "0x00000100"],
        registers: [{ name: "gp", value: "0x00010000" }],
        memory: [{ address: "0x80180000", bytes_hex: "78563412" }],
      },
    );
    expect(report.return_values?.v0).toBe("0x12355679");
    expect(report.uninitialized_reads.total).toBe(0);
  });

  it("lists reads of memory nothing initialized", () => {
    const report = runProgram([0x8c820000, mips.jrRa, mips.nop], {
      arguments: ["0xA0180000"],
    });
    expect(report.return_values?.v0).toBe("0x00000000");
    expect(report.uninitialized_reads).toEqual({
      total: 1,
      listed: ["0x80180000"],
      omitted: 0,
    });
  });

  it("merges unaligned words the way lwl, lwr, swl and swr do", () => {
    const report = runProgram(
      [0x88820004, 0x98820001, 0xa8a20003, 0xb8a20000, mips.jrRa, mips.nop],
      {
        arguments: ["0x80180000", "0x80180011"],
        memory: [
          { address: "0x80180000", bytes_hex: "0011223344556677" },
          { address: "0x80180010", bytes_hex: "aaaaaaaaaaaaaaaa" },
        ],
      },
    );
    expect(report.return_values?.v0).toBe("0x44332211");
    expect(report.memory_writes.listed).toEqual([
      { address: "0x80180010", bytes_hex: "aa11223344aaaaaa" },
    ]);
  });

  it("computes products, quotients and their zero-divisor results", () => {
    const report = runProgram(
      [
        0x00850018,
        0x00001012,
        0x00001810,
        0x0085001a,
        0x00004012,
        0x00004810,
        0x0080001b,
        0x00005012,
        mips.jrRa,
        mips.nop,
      ],
      { arguments: ["0xFFFFFFF9", "0x2"] },
    );
    expect(report.registers).toMatchObject({
      v0: "0xfffffff2",
      v1: "0xffffffff",
      t0: "0xfffffffd",
      t1: "0xffffffff",
      t2: "0xffffffff",
    });
  });

  it("keeps GTE registers and names the commands it does not compute", () => {
    const report = runProgram(
      [0x48840000, 0x4a180001, 0x48020000, 0x40036000, mips.jrRa, mips.nop],
      { arguments: ["0x1234"] },
    );
    expect(report.return_values).toEqual({
      v0: "0x00001234",
      v1: "0x00000000",
    });
    expect(report.unmodeled_operations).toEqual({
      total: 2,
      listed: [
        { address: "0x80100004", text: "cop2 0x180001" },
        { address: "0x8010000c", text: "mfc0 v1,12" },
      ],
      omitted: 0,
    });
  });

  it("records a BIOS call made through its vector", () => {
    const report = runProgram([0x240a00a0, 0x01400008, 0x2409003f]);
    expect(report.status).toBe("returned");
    expect(report.calls.listed).toEqual([
      {
        step: 3,
        from: "0x80100004",
        target: "0x000000a0",
        inside_image: false,
        arguments: ["0x00000000", "0x00000000", "0x00000000", "0x00000000"],
        returned: "0x00000000",
        bios_function: { vector: "A0", number: 0x3f },
      },
    ]);
  });
});
