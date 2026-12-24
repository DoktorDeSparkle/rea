import { describe, expect, it } from "vitest";

import { stating } from "../../../tests/support/statingFacts.js";
import {
  PSX_FIXTURE_DRIVER,
  mips,
  psxFixtureHelper,
  psxOverlayFixture,
  psxWordBytes,
} from "./psxOverlay.fixture.js";
import {
  inspectPsxOverlayImage,
  inspectPsxOverlayInputSchema,
  psxOverlaySchema,
} from "./psxOverlay.js";

const artifact = (bytes: Uint8Array) => ({
  path: "/artifacts/s00a.bin",
  sha256: "a".repeat(64),
  bytes: bytes.length,
});

const inspect = (bytes: Uint8Array, input: Record<string, unknown> = {}) =>
  psxOverlaySchema.parse(
    inspectPsxOverlayImage(
      bytes,
      artifact(bytes),
      inspectPsxOverlayInputSchema.parse({
        path: "/artifacts/s00a.bin",
        ...input,
      }),
    ),
  );

describe("PlayStation overlay inspection", () => {
  it("infers the base from call targets that land on prologues", () => {
    const report = inspect(psxOverlayFixture());
    expect(report.status).toBe("base_inferred");
    expect(report.base).toEqual({
      address: "0x800c3208",
      end: "0x800c336f",
      basis: "call-target-census",
    });
    expect(report.base_census.candidates[0]).toEqual({
      address: "0x800c3208",
      votes: 6,
    });
    expect(report.base_census.candidates[1]?.votes).toBe(3);
    expect(report.call_agreement).toEqual({
      targets_inside_image: 5,
      targets_on_prologue: 4,
    });
    expect(report.open_binary_arguments).toEqual({
      format: "raw-binary",
      architecture: "mipsel",
      base_address: "0x800c3208",
      entry_point: "0x800c3220",
    });
    expect(report.coverage).toEqual({
      total_bytes: 360,
      examined_bytes: 360,
      status: "complete",
    });
  });

  it("reads the stage character table at offset 0", () => {
    expect(inspect(psxOverlayFixture()).chara_table).toEqual({
      layout: "mgs-chara-table",
      file_offset: 0,
      bytes: 24,
      entries: [
        { class_id: "0x1234", constructor: "0x800c3220", inside_image: true },
        { class_id: "0x5678", constructor: "0x800c3250", inside_image: true },
      ],
    });
  });

  it("lists function starts with their evidence and pages them", () => {
    const first = inspect(psxOverlayFixture(), { max_functions: 3 });
    expect(first.functions).toEqual({
      total: 8,
      listed: [
        {
          address: "0x800c3220",
          file_offset: 24,
          call_sites: 0,
          prologue: true,
          chara_constructor: true,
          follows_return: false,
          bytes: 40,
        },
        {
          address: "0x800c3248",
          file_offset: 64,
          call_sites: 3,
          prologue: false,
          chara_constructor: false,
          follows_return: false,
          bytes: 8,
        },
        {
          address: "0x800c3250",
          file_offset: 72,
          call_sites: 0,
          prologue: true,
          chara_constructor: true,
          follows_return: false,
          bytes: 40,
        },
      ],
      next_from: "0x800c3288",
    });
    const rest = inspect(psxOverlayFixture(), {
      functions_from: first.functions?.next_from,
    });
    expect(rest.functions?.listed.map((entry) => entry.address)).toEqual(
      [0, 1, 2, 3]
        .map(psxFixtureHelper)
        .concat(PSX_FIXTURE_DRIVER)
        .map((address) => `0x${address.toString(16)}`),
    );
    expect(rest.functions?.next_from).toBeNull();
  });

  it("walks function ends to find leaves nothing calls", () => {
    const words = [
      mips.frame(24),
      mips.jrRa,
      mips.unframe(24),
      mips.nop,
      0x10800003,
      mips.nop,
      mips.jrRa,
      0x24020001,
      mips.jrRa,
      0x24020002,
      mips.jrRa,
      0x00851021,
      0x24020003,
      0x1000fffe,
      mips.nop,
      mips.jrRa,
      mips.nop,
      0x61303073,
    ];
    const report = inspect(Uint8Array.from(words.flatMap(psxWordBytes)), {
      base_address: "0x80100000",
    });
    expect(
      report.functions?.listed.map((entry) => [
        entry.address,
        entry.bytes,
        entry.follows_return,
      ]),
    ).toEqual([
      ["0x80100000", 12, false],
      ["0x80100010", 24, true],
      ["0x80100028", 8, true],
      ["0x80100030", 12, true],
      ["0x8010003c", 8, true],
    ]);
  });

  it("separates calls that leave the image", () => {
    expect(inspect(psxOverlayFixture()).external_calls).toEqual({
      call_sites: 1,
      distinct_targets: 1,
      lowest_target: "0x80015000",
      highest_target: "0x80015000",
      listed: [{ address: "0x80015000", call_sites: 1 }],
      omitted_targets: 0,
    });
    expect(
      inspect(psxOverlayFixture(), { max_external_targets: 0 }).external_calls,
    ).toMatchObject({ listed: [], omitted_targets: 1 });
  });

  it("disassembles a listing inside the image", () => {
    const report = inspect(psxOverlayFixture(), {
      listing_address: "0x800C3248",
      listing_instructions: 3,
    });
    expect(report.listing).toEqual({
      address: "0x800c3248",
      instructions: [
        { address: "0x800c3248", word: "0x03e00008", text: "jr ra" },
        { address: "0x800c324c", word: "0x00851021", text: "addu v0,a0,a1" },
        {
          address: "0x800c3250",
          word: "0x27bdffe8",
          text: "addiu sp,sp,-0x18",
        },
      ],
      ends_at_image_end: false,
    });
    expect(
      inspect(psxOverlayFixture(), {
        listing_address: "0x800c336c",
        listing_instructions: 3,
      }).listing,
    ).toMatchObject({ ends_at_image_end: true, instructions: [{}] });
  });

  it("keeps a caller base and reports how well calls agree with it", () => {
    const report = inspect(psxOverlayFixture(), { base_address: "0x800c3228" });
    expect(report.status).toBe("base_supplied");
    expect(report.base?.basis).toBe("caller");
    expect(report.call_agreement?.targets_inside_image).toBe(5);
    expect(report.call_agreement?.targets_on_prologue).toBeLessThan(4);
    expect(report.chara_table?.entries[0]?.inside_image).toBe(false);
  });

  it.each([
    ["0x800c320a", "word-aligned"],
    ["0x8000f000", "word-aligned"],
    ["0x801fff00", "0x80200000"],
  ])("derives nothing from the unusable base %s", (base_address, fact) => {
    const report = inspect(psxOverlayFixture(), {
      base_address,
      listing_address: "0x800c3248",
    });
    expect(report).toMatchObject({
      status: "base_unresolved",
      base: null,
      functions: null,
      listing: null,
      open_binary_arguments: null,
    });
    expect(report.limitations).toContainEqual(stating(fact));
    expect(report.limitations).toContainEqual(stating("No listing"));
  });

  it("leaves the base unresolved when no call target lands on a prologue", () => {
    const report = inspect(new Uint8Array(64).fill(0x41));
    expect(report.status).toBe("base_unresolved");
    expect(report.base_census).toEqual({
      call_targets: 0,
      prologues: 0,
      candidates: [],
    });
    expect(report.chara_table).toBeNull();
    expect(report.limitations).toContainEqual(stating("base_address"));
  });

  it("refuses a table whose shape breaks before its terminator", () => {
    const bytes = psxOverlayFixture();
    bytes[2] = 1;
    expect(inspect(bytes).chara_table).toBeNull();
    const open = psxOverlayFixture().subarray(0, 16);
    expect(inspect(open).chara_table).toBeNull();
  });

  it("names a listing address outside the image", () => {
    const report = inspect(psxOverlayFixture(), {
      listing_address: "0x80015000",
    });
    expect(report.listing).toBeNull();
    expect(report.limitations).toContainEqual(
      stating("0x80015000", "0x800c3208..0x800c336f"),
    );
  });

  it("reports an undecoded tail", () => {
    const bytes = Uint8Array.from([...psxOverlayFixture(), 0, 0]);
    expect(inspect(bytes).limitations).toContainEqual(
      stating("362", "last 2 bytes"),
    );
  });
});
