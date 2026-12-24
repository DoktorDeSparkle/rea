import { z } from "zod";

import { hexWord } from "../../kernel/hexWord.js";
import type { AnalysisParameterLimit } from "../analysisSettings.js";
import { artifactReportSourceSchema } from "../artifactReportSource.js";
import { coverageStatusSchema } from "../coverage.js";
import { absoluteLocalPathStringSchema } from "../localPath.js";
import {
  decodeMipsR3000,
  isMipsStackFramePrologue,
  mipsCallTarget,
} from "./mipsR3000.js";
import {
  PSX_CODE_FLOOR,
  PSX_RAM_END,
  psxAddressInputSchema,
  psxAddressSchema,
  psxImageWord,
} from "./psxMemoryMap.js";

export const MIN_PSX_OVERLAY_FILE_BYTES = 8;
export const DEFAULT_PSX_OVERLAY_FILE_BYTES = PSX_RAM_END - PSX_CODE_FLOOR;
export const MAX_PSX_OVERLAY_FILE_BYTES = PSX_RAM_END - PSX_CODE_FLOOR;

export const DEFAULT_PSX_OVERLAY_FUNCTIONS = 64;
export const DEFAULT_PSX_OVERLAY_EXTERNAL_TARGETS = 32;
export const MAX_PSX_OVERLAY_LISTED = 4096;
export const MAX_PSX_OVERLAY_LISTING_INSTRUCTIONS = 1024;

export const PSX_OVERLAY_BUDGETS = {
  max_file_bytes: {
    minimum: MIN_PSX_OVERLAY_FILE_BYTES,
    maximum: MAX_PSX_OVERLAY_FILE_BYTES,
    default_value: DEFAULT_PSX_OVERLAY_FILE_BYTES,
  },
} as const;

export const psxOverlayBudgetLimit = (
  parameter: keyof typeof PSX_OVERLAY_BUDGETS,
  effectiveValue: number,
  requiredValue?: number,
): AnalysisParameterLimit => ({
  control_kind: "parameter",
  parameter,
  effective_value: effectiveValue,
  ...(requiredValue === undefined ? {} : { required_value: requiredValue }),
  unit: "bytes",
  ...PSX_OVERLAY_BUDGETS[parameter],
  applies_at: "next_call",
});

export const psxMaxFileBytesSchema = z
  .number()
  .int()
  .min(MIN_PSX_OVERLAY_FILE_BYTES)
  .max(MAX_PSX_OVERLAY_FILE_BYTES)
  .default(DEFAULT_PSX_OVERLAY_FILE_BYTES)
  .describe(
    "Whole-file admission ceiling in bytes (default and maximum 2031616, the PlayStation main RAM above 0x80010000).",
  );

export const inspectPsxOverlayInputSchema = z.strictObject({
  path: absoluteLocalPathStringSchema.describe(
    "Absolute local path to a headerless PlayStation code image: a stage overlay file, or text.bin extracted from a PS-X EXE.",
  ),
  base_address: psxAddressInputSchema
    .optional()
    .describe(
      "RAM address of file offset 0, when known. Omit it to infer the base from call targets that land on function prologues.",
    ),
  max_file_bytes: psxMaxFileBytesSchema,
  max_functions: z
    .number()
    .int()
    .min(0)
    .max(MAX_PSX_OVERLAY_LISTED)
    .default(DEFAULT_PSX_OVERLAY_FUNCTIONS)
    .describe(
      "Function starts listed, lowest address first, beginning at functions_from (default 64).",
    ),
  functions_from: psxAddressInputSchema
    .optional()
    .describe(
      "Lowest function address to list. Pass the address after the last listed function to read the next page.",
    ),
  max_external_targets: z
    .number()
    .int()
    .min(0)
    .max(MAX_PSX_OVERLAY_LISTED)
    .default(DEFAULT_PSX_OVERLAY_EXTERNAL_TARGETS)
    .describe(
      "Call targets outside the image listed, most-called first (default 32).",
    ),
  listing_address: psxAddressInputSchema
    .optional()
    .describe(
      "RAM address at which to disassemble listing_instructions MIPS R3000A instructions. Needs a resolved base.",
    ),
  listing_instructions: z
    .number()
    .int()
    .min(1)
    .max(MAX_PSX_OVERLAY_LISTING_INSTRUCTIONS)
    .default(64)
    .describe("Instructions disassembled at listing_address (default 64)."),
});
export type InspectPsxOverlayInput = z.infer<
  typeof inspectPsxOverlayInputSchema
>;

const count = z.number().int().min(0);

const baseCandidateSchema = z.strictObject({
  address: psxAddressSchema,
  votes: count,
});

export const PSX_CHARA_TABLE_LAYOUT = "mgs-chara-table";
const CHARA_ENTRY_BYTES = 8;
const MAX_CHARA_ENTRIES = 1024;

const charaEntrySchema = z.strictObject({
  class_id: z.string().regex(/^0x[0-9a-f]{4}$/u),
  constructor: psxAddressSchema,
  inside_image: z.boolean().nullable(),
});

export const psxListingInstructionSchema = z.strictObject({
  address: psxAddressSchema,
  word: psxAddressSchema,
  text: z.string().min(1),
});

export const psxOverlaySchema = z.strictObject({
  artifact: artifactReportSourceSchema(
    z.number().int().min(0).max(MAX_PSX_OVERLAY_FILE_BYTES),
  ),
  status: z.enum(["base_supplied", "base_inferred", "base_unresolved"]),
  base: z
    .strictObject({
      address: psxAddressSchema,
      end: psxAddressSchema,
      basis: z.enum(["caller", "call-target-census"]),
    })
    .nullable(),
  base_census: z.strictObject({
    call_targets: count,
    prologues: count,
    candidates: z.array(baseCandidateSchema),
  }),
  call_agreement: z
    .strictObject({
      targets_inside_image: count,
      targets_on_prologue: count,
    })
    .nullable(),
  chara_table: z
    .strictObject({
      layout: z.literal(PSX_CHARA_TABLE_LAYOUT),
      file_offset: z.literal(0),
      bytes: count,
      entries: z.array(charaEntrySchema),
    })
    .nullable(),
  functions: z
    .strictObject({
      total: count,
      listed: z.array(
        z.strictObject({
          address: psxAddressSchema,
          file_offset: count,
          call_sites: count,
          prologue: z.boolean(),
          chara_constructor: z.boolean(),
          follows_return: z.boolean(),
          bytes: count.nullable(),
        }),
      ),
      next_from: psxAddressSchema.nullable(),
    })
    .nullable(),
  external_calls: z
    .strictObject({
      call_sites: count,
      distinct_targets: count,
      lowest_target: psxAddressSchema.nullable(),
      highest_target: psxAddressSchema.nullable(),
      listed: z.array(
        z.strictObject({ address: psxAddressSchema, call_sites: count }),
      ),
      omitted_targets: count,
    })
    .nullable(),
  listing: z
    .strictObject({
      address: psxAddressSchema,
      instructions: z.array(psxListingInstructionSchema),
      ends_at_image_end: z.boolean(),
    })
    .nullable(),
  open_binary_arguments: z
    .strictObject({
      format: z.literal("raw-binary"),
      architecture: z.literal("mipsel"),
      base_address: psxAddressSchema,
      entry_point: psxAddressSchema,
    })
    .nullable(),
  coverage: z.strictObject({
    total_bytes: count,
    examined_bytes: count,
    status: coverageStatusSchema,
  }),
  limitations: z.array(z.string().min(1)),
});
export type PsxOverlay = z.infer<typeof psxOverlaySchema>;

const WORD = 4;
const MAX_REPORTED_CANDIDATES = 3;
const MIN_INFERRED_VOTES = 3;
const RUNNER_UP_MARGIN = 2;

interface ImageScan {
  readonly prologueOffsets: readonly number[];
  readonly callWords: readonly { readonly offset: number }[];
}

const scanImage = (bytes: Uint8Array): ImageScan => {
  const prologueOffsets: number[] = [];
  const callWords: { offset: number }[] = [];
  for (let offset = 0; offset + WORD <= bytes.length; offset += WORD) {
    const word = psxImageWord(bytes, offset);
    if (isMipsStackFramePrologue(word)) prologueOffsets.push(offset);
    else if (word >>> 26 === 3) callWords.push({ offset });
  }
  return { prologueOffsets, callWords };
};

const insideRam = (address: number): boolean =>
  address >= PSX_CODE_FLOOR && address < PSX_RAM_END;

const readCharaTable = (
  bytes: Uint8Array,
): {
  readonly entries: readonly [number, number][];
  readonly bytes: number;
} | null => {
  const entries: [number, number][] = [];
  for (let index = 0; index < MAX_CHARA_ENTRIES; index += 1) {
    const offset = index * CHARA_ENTRY_BYTES;
    if (offset + CHARA_ENTRY_BYTES > bytes.length) return null;
    const idWord = psxImageWord(bytes, offset);
    const constructor = psxImageWord(bytes, offset + WORD);
    if (constructor === 0)
      return idWord === 0 && entries.length > 0
        ? { entries, bytes: offset + CHARA_ENTRY_BYTES }
        : null;
    if (
      idWord === 0 ||
      idWord > 0xffff ||
      constructor % WORD !== 0 ||
      !insideRam(constructor)
    )
      return null;
    entries.push([idWord, constructor]);
  }
  return null;
};

const baseCensus = (
  size: number,
  prologueOffsets: readonly number[],
  targets: Iterable<number>,
): { address: number; votes: number }[] => {
  const highest = PSX_RAM_END - size;
  if (highest < PSX_CODE_FLOOR) return [];
  const votes = new Uint32Array(((highest - PSX_CODE_FLOOR) >>> 2) + 1);
  for (const target of targets)
    for (const offset of prologueOffsets) {
      const base = target - offset;
      if (base >= PSX_CODE_FLOOR && base <= highest)
        votes[(base - PSX_CODE_FLOOR) >>> 2] =
          (votes[(base - PSX_CODE_FLOOR) >>> 2] ?? 0) + 1;
    }
  const best: { address: number; votes: number }[] = [];
  for (let slot = 0; slot < votes.length; slot += 1) {
    const tally = votes[slot] ?? 0;
    if (tally === 0) continue;
    const last = best[best.length - 1];
    if (best.length === MAX_REPORTED_CANDIDATES && last && tally <= last.votes)
      continue;
    best.push({ address: PSX_CODE_FLOOR + slot * WORD, votes: tally });
    best.sort((a, b) => b.votes - a.votes || a.address - b.address);
    best.length = Math.min(best.length, MAX_REPORTED_CANDIDATES);
  }
  return best;
};

const BASE_ASSUMPTIONS =
  "Addresses assume the retail memory map: 2 MiB of main RAM seen through KSEG0 (0x80000000..0x801fffff), a word-aligned base at or above 0x80010000, and little-endian MIPS R3000A code.";
const LEAF_FUNCTIONS =
  "Function starts are call targets inside the image, constructors named by a recognized table, stack-frame prologues (addiu sp,sp,-N), and the instruction after a function's end (follows_return). A function is walked to the jr ra, j or unconditional branch that no earlier forward branch passes; bytes is null when the walk met a reserved word or the image end. A data word that looks like a call or a prologue is counted, and a jump table dispatched through jr can end a walk early.";
const CHARA_CONVENTION =
  "The table at offset 0 matches the Metal Gear Solid stage-overlay layout: 8-byte entries of a 16-bit class id, 16 zero bits and a constructor address, ended by a zero entry. The match is structural; another game's data could take the same shape.";

export interface PsxOverlayArtifact {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

const MAX_WALK_INSTRUCTIONS = 65_536;

const walkFunction = (
  bytes: Uint8Array,
  base: number,
  start: number,
  isStart: (address: number) => boolean,
): number | null => {
  const end = base + bytes.length;
  let furthest = start;
  let address = start;
  for (let steps = 0; steps < MAX_WALK_INSTRUCTIONS; steps += 1) {
    if (address + WORD > end) return null;
    if (address !== start && isStart(address)) return address - start;
    const instruction = decodeMipsR3000(
      psxImageWord(bytes, address - base),
      address,
    );
    if (instruction.operation === "reserved") return null;
    const target = instruction.target;
    const leaves =
      instruction.operation === "j" ||
      (instruction.operation === "jr" && instruction.rs === 31) ||
      (instruction.operation === "beq" && instruction.rs === instruction.rt);
    if (
      target !== null &&
      instruction.operation !== "jal" &&
      target > address &&
      target < end &&
      !isStart(target)
    )
      furthest = Math.max(furthest, target);
    if (leaves && furthest < address + 2 * WORD)
      return address + 2 * WORD <= end ? address + 2 * WORD - start : null;
    address += WORD;
  }
  return null;
};

const discoverFunctions = (
  bytes: Uint8Array,
  base: number,
  known: ReadonlySet<number>,
): {
  readonly sizes: ReadonlyMap<number, number | null>;
  readonly followsReturn: ReadonlySet<number>;
} => {
  const end = base + bytes.length;
  const sizes = new Map<number, number | null>();
  const followsReturn = new Set<number>();
  const isStart = (address: number): boolean =>
    known.has(address) || followsReturn.has(address);
  const queue = [...known].sort((a, b) => a - b);
  for (let index = 0; index < queue.length; index += 1) {
    const start = queue[index];
    if (start === undefined) break;
    const size = walkFunction(bytes, base, start, isStart);
    sizes.set(start, size);
    if (size === null) continue;
    let next = start + size;
    while (next + WORD <= end && psxImageWord(bytes, next - base) === 0)
      next += WORD;
    if (next + WORD > end || isStart(next) || sizes.has(next)) continue;
    if (walkFunction(bytes, base, next, isStart) === null) continue;
    followsReturn.add(next);
    const at = queue.findIndex((address) => address > next);
    queue.splice(at === -1 ? queue.length : at, 0, next);
  }
  return { sizes, followsReturn };
};

const parseAddress = (value: string | undefined): number | undefined =>
  value === undefined ? undefined : Number(BigInt(value));

export const inspectPsxOverlayImage = (
  bytes: Uint8Array,
  artifact: PsxOverlayArtifact,
  input: InspectPsxOverlayInput,
): PsxOverlay => {
  const limitations = [BASE_ASSUMPTIONS];
  const size = bytes.length;
  const scan = scanImage(bytes);
  const chara = readCharaTable(bytes);
  const provisionalBase = 0x80000000;
  const calls = scan.callWords
    .map(({ offset }) =>
      mipsCallTarget(psxImageWord(bytes, offset), provisionalBase + offset),
    )
    .filter((target): target is number => target !== null && insideRam(target));
  const callCounts = new Map<number, number>();
  for (const target of calls)
    callCounts.set(target, (callCounts.get(target) ?? 0) + 1);
  const voters = new Set<number>(callCounts.keys());
  for (const [, constructor] of chara?.entries ?? []) voters.add(constructor);
  const candidates = baseCensus(size, scan.prologueOffsets, voters);

  const supplied = parseAddress(input.base_address);
  let base: number | undefined;
  let status: PsxOverlay["status"] = "base_unresolved";
  if (supplied !== undefined) {
    if (supplied % WORD !== 0 || supplied < PSX_CODE_FLOOR)
      limitations.push(
        `The supplied base ${hexWord(supplied)} is not a word-aligned address at or above 0x80010000, so no address was derived from it.`,
      );
    else if (supplied + size > PSX_RAM_END)
      limitations.push(
        `The supplied base ${hexWord(supplied)} would end the ${String(size)}-byte image past 0x80200000, so no address was derived from it.`,
      );
    else {
      base = supplied;
      status = "base_supplied";
    }
  } else {
    const [first, second] = candidates;
    if (
      first !== undefined &&
      first.votes >= MIN_INFERRED_VOTES &&
      first.votes >= RUNNER_UP_MARGIN * (second?.votes ?? 0)
    ) {
      base = first.address;
      status = "base_inferred";
      limitations.push(
        `The base ${hexWord(first.address)} is inferred: ${String(first.votes)} distinct call targets or table constructors land on stack-frame prologues at that base, against ${String(second?.votes ?? 0)} for the next candidate. Confirm it against the loader in the main executable when the margin is small.`,
      );
    } else
      limitations.push(
        first === undefined
          ? "No base address places a call target on a stack-frame prologue, so the base is unresolved. Supply base_address from the loader in the main executable."
          : `The best base candidate ${hexWord(first.address)} has ${String(first.votes)} votes against ${String(second?.votes ?? 0)} for the next, which is below the acceptance rule of at least ${String(MIN_INFERRED_VOTES)} votes and ${String(RUNNER_UP_MARGIN)} times the runner-up. Supply base_address to use a candidate.`,
      );
  }
  if (size % WORD !== 0)
    limitations.push(
      `The file length ${String(size)} is not a multiple of 4; the last ${String(size % WORD)} bytes were not decoded as an instruction word.`,
    );
  if (chara !== null) limitations.push(CHARA_CONVENTION);

  const charaTable =
    chara === null
      ? null
      : ({
          layout: PSX_CHARA_TABLE_LAYOUT,
          file_offset: 0 as const,
          bytes: chara.bytes,
          entries: chara.entries.map(([id, constructor]) => ({
            class_id: `0x${id.toString(16).padStart(4, "0")}`,
            constructor: hexWord(constructor),
            inside_image:
              base === undefined
                ? null
                : constructor >= base && constructor < base + size,
          })),
        } satisfies NonNullable<PsxOverlay["chara_table"]>);

  const census = {
    call_targets: voters.size,
    prologues: scan.prologueOffsets.length,
    candidates: candidates.map(({ address, votes }) => ({
      address: hexWord(address),
      votes,
    })),
  };
  const coverage = {
    total_bytes: size,
    examined_bytes: size,
    status: "complete" as const,
  };
  if (base === undefined) {
    if (input.listing_address !== undefined)
      limitations.push(
        "No listing was produced because the base address is unresolved.",
      );
    return {
      artifact,
      status,
      base: null,
      base_census: census,
      call_agreement: null,
      chara_table: charaTable,
      functions: null,
      external_calls: null,
      listing: null,
      open_binary_arguments: null,
      coverage,
      limitations,
    };
  }

  const imageBase = base;
  const end = imageBase + size;
  const inside = (address: number): boolean =>
    address >= imageBase && address < end;
  const prologues = new Set(
    scan.prologueOffsets.map((offset) => imageBase + offset),
  );
  const constructors = new Set(
    (chara?.entries ?? []).map(([, constructor]) => constructor).filter(inside),
  );
  const internal = new Map<number, number>();
  const external = new Map<number, number>();
  for (const [target, sites] of callCounts)
    (inside(target) ? internal : external).set(target, sites);
  const discovered = discoverFunctions(
    bytes,
    imageBase,
    new Set([...internal.keys(), ...constructors, ...prologues]),
  );
  const starts = [...discovered.sizes.keys()].sort((a, b) => a - b);
  const from = parseAddress(input.functions_from) ?? 0;
  const page = starts.filter((address) => address >= from);
  const listedStarts = page.slice(0, input.max_functions);
  const nextStart = page[input.max_functions];
  limitations.push(LEAF_FUNCTIONS);

  const externalSites = [...external.values()].reduce((a, b) => a + b, 0);
  const externalTargets = [...external.keys()].sort((a, b) => a - b);
  const rankedExternal = [...external.entries()].sort(
    (a, b) => b[1] - a[1] || a[0] - b[0],
  );
  const lowestExternal = externalTargets[0];
  const highestExternal = externalTargets[externalTargets.length - 1];
  if (external.size > 0)
    limitations.push(
      "Calls that leave the image go to code this file does not hold, normally the main executable or the BIOS. Open the main executable to name those targets.",
    );

  let listing: PsxOverlay["listing"] = null;
  const listingAddress = parseAddress(input.listing_address);
  if (listingAddress !== undefined) {
    if (listingAddress % WORD !== 0 || !inside(listingAddress))
      limitations.push(
        `No listing was produced because ${hexWord(listingAddress)} is not a word-aligned address inside the image at ${hexWord(imageBase)}..${hexWord(end - 1)}.`,
      );
    else {
      const instructions: z.infer<typeof psxListingInstructionSchema>[] = [];
      let address = listingAddress;
      while (
        instructions.length < input.listing_instructions &&
        address + WORD <= end
      ) {
        const word = psxImageWord(bytes, address - imageBase);
        instructions.push({
          address: hexWord(address),
          word: hexWord(word),
          text: decodeMipsR3000(word, address).text,
        });
        address += WORD;
      }
      listing = {
        address: hexWord(listingAddress),
        instructions,
        ends_at_image_end: address + WORD > end,
      };
    }
  }

  const entry =
    [...constructors].sort((a, b) => a - b)[0] ??
    starts.find((address) => prologues.has(address)) ??
    starts[0];
  return {
    artifact,
    status,
    base: {
      address: hexWord(imageBase),
      end: hexWord(end - 1),
      basis: status === "base_supplied" ? "caller" : "call-target-census",
    },
    base_census: census,
    call_agreement: {
      targets_inside_image: internal.size,
      targets_on_prologue: [...internal.keys()].filter((target) =>
        prologues.has(target),
      ).length,
    },
    chara_table: charaTable,
    functions: {
      total: starts.length,
      listed: listedStarts.map((address) => ({
        address: hexWord(address),
        file_offset: address - imageBase,
        call_sites: internal.get(address) ?? 0,
        prologue: prologues.has(address),
        chara_constructor: constructors.has(address),
        follows_return: discovered.followsReturn.has(address),
        bytes: discovered.sizes.get(address) ?? null,
      })),
      next_from: nextStart === undefined ? null : hexWord(nextStart),
    },
    external_calls: {
      call_sites: externalSites,
      distinct_targets: external.size,
      lowest_target:
        lowestExternal === undefined ? null : hexWord(lowestExternal),
      highest_target:
        highestExternal === undefined ? null : hexWord(highestExternal),
      listed: rankedExternal
        .slice(0, input.max_external_targets)
        .map(([address, sites]) => ({
          address: hexWord(address),
          call_sites: sites,
        })),
      omitted_targets: Math.max(0, external.size - input.max_external_targets),
    },
    listing,
    open_binary_arguments:
      entry === undefined
        ? null
        : {
            format: "raw-binary",
            architecture: "mipsel",
            base_address: hexWord(imageBase),
            entry_point: hexWord(entry),
          },
    coverage,
    limitations,
  };
};
