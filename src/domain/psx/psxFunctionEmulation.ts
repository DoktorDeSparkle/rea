import { z } from "zod";

import { byteToHex } from "../../kernel/byteToHex.js";
import { hexWord } from "../../kernel/hexWord.js";
import { artifactReportSourceSchema } from "../artifactReportSource.js";
import { boundedList } from "../boundedList.js";
import { absoluteLocalPathStringSchema } from "../localPath.js";
import {
  MIPS_REGISTER,
  MIPS_REGISTER_NAMES,
  decodeMipsR3000,
  type MipsInstruction,
} from "./mipsR3000.js";
import {
  PSX_CODE_FLOOR,
  PSX_RAM_END,
  PSX_RAM_START,
  psxAddressInputSchema,
  psxAddressSchema,
} from "./psxMemoryMap.js";
import {
  MAX_PSX_OVERLAY_FILE_BYTES,
  psxListingInstructionSchema,
  psxMaxFileBytesSchema,
  type PsxOverlayArtifact,
} from "./psxOverlay.js";

export const DEFAULT_PSX_EMULATION_STEPS = 100_000;
export const MAX_PSX_EMULATION_STEPS = 5_000_000;
export const DEFAULT_PSX_EMULATION_TRACE = 64;
export const MAX_PSX_EMULATION_TRACE = 4096;
const MAX_PRELOAD_BYTES = 65_536;
const MAX_LISTED_CALLS = 64;
const MAX_LISTED_ADDRESSES = 32;
const MAX_LISTED_WRITTEN_BYTES = 1024;

export const PSX_EMULATION_STACK_POINTER = 0x801ff000;
const STACK_FLOOR = PSX_EMULATION_STACK_POINTER - 0x10000;
const STACK_CEILING = PSX_EMULATION_STACK_POINTER + 0x100;
export const PSX_EMULATION_RETURN_ADDRESS = 0xdead0000;

const SETTABLE_REGISTERS = MIPS_REGISTER_NAMES.filter(
  (name) => name !== "zero",
);

const wordInput = psxAddressInputSchema;

export const emulatePsxFunctionInputSchema = z.strictObject({
  path: absoluteLocalPathStringSchema.describe(
    "Absolute local path to a headerless PlayStation code image: a stage overlay file, or text.bin extracted from a PS-X EXE.",
  ),
  base_address: psxAddressInputSchema.describe(
    "RAM address of file offset 0, as inspect_psx_overlay reports it.",
  ),
  function_address: psxAddressInputSchema.describe(
    "RAM address of the function's first instruction, inside the image.",
  ),
  arguments: z
    .array(wordInput)
    .max(4)
    .default([])
    .describe("Values for a0 through a3, in order."),
  stack_arguments: z
    .array(wordInput)
    .max(16)
    .default([])
    .describe(
      "Fifth and later arguments, written as words from 16(sp) upward.",
    ),
  registers: z
    .array(
      z.strictObject({ name: z.enum(SETTABLE_REGISTERS), value: wordInput }),
    )
    .max(31)
    .default([])
    .describe(
      "Other initial register values, such as gp. A value for a0 through a3 here overrides arguments.",
    ),
  memory: z
    .array(
      z.strictObject({
        address: psxAddressInputSchema,
        bytes_hex: z
          .string()
          .regex(/^(?:[0-9A-Fa-f]{2})+$/u)
          .max(MAX_PRELOAD_BYTES * 2),
      }),
    )
    .max(32)
    .default([])
    .describe(
      "Bytes to place in memory before the run, for example a structure an argument points to. A range over the image replaces those image bytes for this run only.",
    ),
  call_returns: z
    .array(z.strictObject({ address: psxAddressInputSchema, value: wordInput }))
    .max(64)
    .default([])
    .describe(
      "Values a call to code outside the image leaves in v0, by target address. A target not named returns 0.",
    ),
  max_steps: z
    .number()
    .int()
    .min(1)
    .max(MAX_PSX_EMULATION_STEPS)
    .default(DEFAULT_PSX_EMULATION_STEPS)
    .describe(
      "Instructions interpreted before the run stops (default 100000).",
    ),
  trace_instructions: z
    .number()
    .int()
    .min(0)
    .max(MAX_PSX_EMULATION_TRACE)
    .default(DEFAULT_PSX_EMULATION_TRACE)
    .describe(
      "Executed instructions listed with their effects, starting at trace_from_step (default 64).",
    ),
  trace_from_step: z
    .number()
    .int()
    .min(0)
    .max(MAX_PSX_EMULATION_STEPS)
    .default(0)
    .describe("First step number listed in the trace (default 0)."),
  max_file_bytes: psxMaxFileBytesSchema,
});
export type EmulatePsxFunctionInput = z.infer<
  typeof emulatePsxFunctionInputSchema
>;

const count = z.number().int().min(0);
const wordSchema = psxAddressSchema;

export const psxFunctionEmulationSchema = z.strictObject({
  artifact: artifactReportSourceSchema(
    z.number().int().min(0).max(MAX_PSX_OVERLAY_FILE_BYTES),
  ),
  base_address: psxAddressSchema,
  function_address: psxAddressSchema,
  status: z.enum(["returned", "step_limit", "fault", "trap", "not_started"]),
  stop: z.strictObject({
    address: psxAddressSchema.nullable(),
    reason: z.string().min(1),
  }),
  steps: count,
  return_values: z.strictObject({ v0: wordSchema, v1: wordSchema }).nullable(),
  registers: z.record(z.string(), wordSchema),
  calls: z.strictObject({
    total: count,
    listed: z.array(
      z.strictObject({
        step: count,
        from: psxAddressSchema,
        target: wordSchema,
        inside_image: z.boolean(),
        arguments: z.array(wordSchema).length(4),
        returned: wordSchema.nullable(),
        bios_function: z
          .strictObject({
            vector: z.enum(["A0", "B0", "C0"]),
            number: z.number().int().min(0).max(0xff),
          })
          .optional(),
      }),
    ),
    omitted: count,
  }),
  memory_writes: z.strictObject({
    stack_bytes: count,
    other_bytes: count,
    listed: z.array(
      z.strictObject({ address: psxAddressSchema, bytes_hex: z.string() }),
    ),
    omitted_bytes: count,
  }),
  uninitialized_reads: z.strictObject({
    total: count,
    listed: z.array(psxAddressSchema),
    omitted: count,
  }),
  unmodeled_operations: z.strictObject({
    total: count,
    listed: z.array(
      z.strictObject({ address: psxAddressSchema, text: z.string().min(1) }),
    ),
    omitted: count,
  }),
  trace: z.array(
    psxListingInstructionSchema.extend({
      step: count,
      effects: z.array(z.string().min(1)),
    }),
  ),
  limitations: z.array(z.string().min(1)),
});
export type PsxFunctionEmulation = z.infer<typeof psxFunctionEmulationSchema>;

const PAGE_BITS = 12;
const PAGE_BYTES = 1 << PAGE_BITS;
const PAGE_MASK = PAGE_BYTES - 1;
const INITIALIZED = 1;
const WRITTEN = 2;
const RAM_MIRROR_BYTES = 0x00800000;
const RAM_MASK = 0x001fffff;

const canonicalAddress = (address: number): number => {
  const physical = address & 0x1fffffff;
  return physical < RAM_MIRROR_BYTES
    ? (PSX_RAM_START | (physical & RAM_MASK)) >>> 0
    : address >>> 0;
};

interface Page {
  readonly data: Uint8Array;
  readonly state: Uint8Array;
}

class SparseMemory {
  readonly #pages = new Map<number, Page>();
  readonly uninitializedReads = new Set<number>();

  #page(address: number): Page {
    const index = address >>> PAGE_BITS;
    let page = this.#pages.get(index);
    if (page === undefined) {
      page = {
        data: new Uint8Array(PAGE_BYTES),
        state: new Uint8Array(PAGE_BYTES),
      };
      this.#pages.set(index, page);
    }
    return page;
  }

  load(address: number, bytes: Uint8Array): void {
    for (let index = 0; index < bytes.length; index += 1) {
      const at = canonicalAddress(address + index);
      const page = this.#page(at);
      page.data[at & PAGE_MASK] = bytes[index] ?? 0;
      page.state[at & PAGE_MASK] = INITIALIZED;
    }
  }

  peek(address: number): number {
    const at = canonicalAddress(address);
    return this.#pages.get(at >>> PAGE_BITS)?.data[at & PAGE_MASK] ?? 0;
  }

  read(address: number, size: number): number {
    let value = 0;
    let initialized = true;
    for (let index = 0; index < size; index += 1) {
      const at = canonicalAddress(address + index);
      const page = this.#pages.get(at >>> PAGE_BITS);
      if (((page?.state[at & PAGE_MASK] ?? 0) & INITIALIZED) === 0)
        initialized = false;
      value |= (page?.data[at & PAGE_MASK] ?? 0) << (8 * index);
    }
    if (!initialized) this.uninitializedReads.add(canonicalAddress(address));
    return value >>> 0;
  }

  write(address: number, size: number, value: number): void {
    for (let index = 0; index < size; index += 1) {
      const at = canonicalAddress(address + index);
      const page = this.#page(at);
      page.data[at & PAGE_MASK] = (value >>> (8 * index)) & 0xff;
      page.state[at & PAGE_MASK] = INITIALIZED | WRITTEN;
    }
  }

  writtenRuns(): { readonly address: number; readonly bytes: number[] }[] {
    const runs: { address: number; bytes: number[] }[] = [];
    for (const index of [...this.#pages.keys()].sort((a, b) => a - b)) {
      const page = this.#pages.get(index);
      if (page === undefined) continue;
      for (let offset = 0; offset < PAGE_BYTES; offset += 1) {
        if (((page.state[offset] ?? 0) & WRITTEN) === 0) continue;
        const address = index * PAGE_BYTES + offset;
        const last = runs[runs.length - 1];
        if (last !== undefined && last.address + last.bytes.length === address)
          last.bytes.push(page.data[offset] ?? 0);
        else runs.push({ address, bytes: [page.data[offset] ?? 0] });
      }
    }
    return runs;
  }
}

const BIOS_VECTORS: Readonly<Record<number, "A0" | "B0" | "C0">> = {
  0xa0: "A0",
  0xb0: "B0",
  0xc0: "C0",
};

const LIMITATIONS = [
  "The function was interpreted instruction by instruction in REA; no PlayStation code ran on this computer and no emulator, BIOS or disc was used.",
  "A call that leaves the image is not followed. It is recorded with a0 through a3, v0 is set to the caller-named value or 0, and no other register or memory changes, so a result that depends on what the callee does is not reproduced.",
  "Only the image, the caller's memory ranges and the stack exist. Other memory reads as zero and is listed under uninitialized_reads; hardware registers, interrupts, the load delay slot and timing are not modeled.",
  "Coprocessor 0 reads return zero, and GTE (coprocessor 2) registers hold the values moved into them while GTE commands compute nothing. Each is listed under unmodeled_operations.",
];

const parseWord = (value: string): number => Number(BigInt(value)) >>> 0;

const hexBytes = (bytes: readonly number[]): string =>
  bytes.map(byteToHex).join("");

class EmulationStop extends Error {
  constructor(
    readonly status: "fault" | "trap",
    readonly reason: string,
  ) {
    super(reason);
  }
}

const fault: (reason: string) => never = (reason) => {
  throw new EmulationStop("fault", reason);
};

interface Transfer {
  readonly from: number;
  readonly link: boolean;
}

export const emulatePsxFunction = (
  bytes: Uint8Array,
  artifact: PsxOverlayArtifact,
  input: EmulatePsxFunctionInput,
): PsxFunctionEmulation => {
  const base = parseWord(input.base_address);
  const entry = parseWord(input.function_address);
  const end = base + bytes.length;
  const empty = {
    artifact,
    base_address: hexWord(base),
    function_address: hexWord(entry),
    steps: 0,
    return_values: null,
    registers: {},
    calls: { total: 0, listed: [], omitted: 0 },
    memory_writes: {
      stack_bytes: 0,
      other_bytes: 0,
      listed: [],
      omitted_bytes: 0,
    },
    uninitialized_reads: { total: 0, listed: [], omitted: 0 },
    unmodeled_operations: { total: 0, listed: [], omitted: 0 },
    trace: [],
    limitations: LIMITATIONS,
  } satisfies Partial<PsxFunctionEmulation>;
  const notStarted = (reason: string): PsxFunctionEmulation => ({
    ...empty,
    status: "not_started",
    stop: { address: null, reason },
  });
  if (base % 4 !== 0 || base < PSX_CODE_FLOOR || end > PSX_RAM_END)
    return notStarted(
      `base_address ${hexWord(base)} must be word-aligned, at or above 0x80010000, and leave the ${String(bytes.length)}-byte image below 0x80200000.`,
    );
  if (entry % 4 !== 0 || entry < base || entry + 4 > end)
    return notStarted(
      `function_address ${hexWord(entry)} must be a word-aligned address inside the image at ${hexWord(base)}..${hexWord(end - 1)}.`,
    );

  const memory = new SparseMemory();
  memory.load(base, bytes);
  for (const range of input.memory)
    memory.load(
      parseWord(range.address),
      Uint8Array.from(Buffer.from(range.bytes_hex, "hex")),
    );
  const registers = new Int32Array(32);
  let hi = 0;
  let lo = 0;
  const gteData = new Int32Array(32);
  const gteControl = new Int32Array(32);
  registers[MIPS_REGISTER.sp] = PSX_EMULATION_STACK_POINTER;
  registers[MIPS_REGISTER.ra] = PSX_EMULATION_RETURN_ADDRESS;
  input.arguments.forEach((value, index) => {
    registers[MIPS_REGISTER.a0 + index] = parseWord(value);
  });
  for (const { name, value } of input.registers)
    registers[MIPS_REGISTER_NAMES.indexOf(name)] = parseWord(value);
  const stackPointer = registers[MIPS_REGISTER.sp] ?? 0;
  input.stack_arguments.forEach((value, index) => {
    memory.load(
      (stackPointer + 16 + 4 * index) >>> 0,
      Uint8Array.from(
        [0, 8, 16, 24].map((s) => (parseWord(value) >>> s) & 0xff),
      ),
    );
  });
  const callReturns = new Map(
    input.call_returns.map(({ address, value }) => [
      parseWord(address),
      parseWord(value),
    ]),
  );

  const calls: PsxFunctionEmulation["calls"]["listed"] = [];
  let callTotal = 0;
  const unmodeled = new Map<number, string>();
  let unmodeledTotal = 0;
  const trace: PsxFunctionEmulation["trace"] = [];
  let effects: string[] = [];
  const insideImage = (address: number): boolean =>
    address >= base && address < end;
  const reg = (index: number): number => registers[index] ?? 0;
  const setReg = (index: number, value: number): undefined => {
    if (index === 0) return undefined;
    registers[index] = value;
    effects.push(
      `${MIPS_REGISTER_NAMES[index] ?? "?"}=${hexWord(value >>> 0)}`,
    );
    return undefined;
  };
  const load = (address: number, size: number): number => {
    if (address % size !== 0)
      fault(`unaligned ${String(size)}-byte load at ${hexWord(address)}`);
    return memory.read(address, size);
  };
  const store = (address: number, size: number, value: number): undefined => {
    if (address % size !== 0)
      fault(`unaligned ${String(size)}-byte store at ${hexWord(address)}`);
    memory.write(address, size, value);
    effects.push(
      `[${hexWord(canonicalAddress(address))}]=0x${(size === 4 ? value >>> 0 : value & (size === 2 ? 0xffff : 0xff)).toString(16).padStart(size * 2, "0")}`,
    );
    return undefined;
  };
  const peekWord = (address: number): number =>
    (memory.peek(address) |
      (memory.peek(address + 1) << 8) |
      (memory.peek(address + 2) << 16) |
      (memory.peek(address + 3) << 24)) >>>
    0;
  const noteUnmodeled = (instruction: MipsInstruction): void => {
    unmodeledTotal += 1;
    if (!unmodeled.has(instruction.address))
      unmodeled.set(instruction.address, instruction.text);
  };
  const addChecked = (a: number, b: number): number => {
    const sum = a + b;
    if (sum > 0x7fffffff || sum < -0x80000000) fault("integer overflow");
    return sum | 0;
  };

  let pc = entry;
  let nextPc = (entry + 4) >>> 0;
  let pending: Transfer | undefined;
  let arriving: Transfer | undefined;
  let steps = 0;
  let status: PsxFunctionEmulation["status"] = "step_limit";
  let stop: PsxFunctionEmulation["stop"] = {
    address: null,
    reason: `The run reached max_steps ${String(input.max_steps)} before the function returned.`,
  };

  const execute = (ins: MipsInstruction): number | undefined => {
    const rs = reg(ins.rs);
    const rt = reg(ins.rt);
    const address = (rs + ins.signedImmediate) >>> 0;
    const link = (ins.address + 8) | 0;
    switch (ins.operation) {
      case "sll":
        return setReg(ins.rd, rt << ins.shift);
      case "srl":
        return setReg(ins.rd, rt >>> ins.shift);
      case "sra":
        return setReg(ins.rd, rt >> ins.shift);
      case "sllv":
        return setReg(ins.rd, rt << (rs & 31));
      case "srlv":
        return setReg(ins.rd, rt >>> (rs & 31));
      case "srav":
        return setReg(ins.rd, rt >> (rs & 31));
      case "jr":
        pending = { from: ins.address, link: false };
        return rs >>> 0;
      case "jalr":
        setReg(ins.rd, link);
        pending = { from: ins.address, link: true };
        return rs >>> 0;
      case "syscall":
      case "break":
        throw new EmulationStop("trap", `${ins.text} was reached.`);
      case "mfhi":
        return setReg(ins.rd, hi);
      case "mflo":
        return setReg(ins.rd, lo);
      case "mthi":
        hi = rs;
        return undefined;
      case "mtlo":
        lo = rs;
        return undefined;
      case "mult":
      case "multu": {
        const product =
          ins.operation === "mult"
            ? BigInt(rs) * BigInt(rt)
            : BigInt(rs >>> 0) * BigInt(rt >>> 0);
        lo = Number(BigInt.asIntN(32, product));
        hi = Number(BigInt.asIntN(32, product >> 32n));
        effects.push(`hi=${hexWord(hi >>> 0)}`, `lo=${hexWord(lo >>> 0)}`);
        return undefined;
      }
      case "div":
        if (rt === 0) {
          lo = rs >= 0 ? -1 : 1;
          hi = rs;
        } else if (rs === -0x80000000 && rt === -1) {
          lo = rs;
          hi = 0;
        } else {
          lo = Math.trunc(rs / rt) | 0;
          hi = (rs % rt) | 0;
        }
        effects.push(`hi=${hexWord(hi >>> 0)}`, `lo=${hexWord(lo >>> 0)}`);
        return undefined;
      case "divu":
        if (rt === 0) {
          lo = -1;
          hi = rs;
        } else {
          lo = Math.trunc((rs >>> 0) / (rt >>> 0)) | 0;
          hi = ((rs >>> 0) % (rt >>> 0)) | 0;
        }
        effects.push(`hi=${hexWord(hi >>> 0)}`, `lo=${hexWord(lo >>> 0)}`);
        return undefined;
      case "add":
        return setReg(ins.rd, addChecked(rs, rt));
      case "addu":
        return setReg(ins.rd, (rs + rt) | 0);
      case "sub":
        return setReg(ins.rd, addChecked(rs, -rt));
      case "subu":
        return setReg(ins.rd, (rs - rt) | 0);
      case "and":
        return setReg(ins.rd, rs & rt);
      case "or":
        return setReg(ins.rd, rs | rt);
      case "xor":
        return setReg(ins.rd, rs ^ rt);
      case "nor":
        return setReg(ins.rd, ~(rs | rt));
      case "slt":
        return setReg(ins.rd, rs < rt ? 1 : 0);
      case "sltu":
        return setReg(ins.rd, rs >>> 0 < rt >>> 0 ? 1 : 0);
      case "bltz":
        return rs < 0 ? (ins.target ?? undefined) : undefined;
      case "bgez":
        return rs >= 0 ? (ins.target ?? undefined) : undefined;
      case "bltzal":
        setReg(MIPS_REGISTER.ra, link);
        return rs < 0 ? (ins.target ?? undefined) : undefined;
      case "bgezal":
        setReg(MIPS_REGISTER.ra, link);
        return rs >= 0 ? (ins.target ?? undefined) : undefined;
      case "j":
        pending = { from: ins.address, link: false };
        return ins.target ?? undefined;
      case "jal":
        setReg(MIPS_REGISTER.ra, link);
        pending = { from: ins.address, link: true };
        return ins.target ?? undefined;
      case "beq":
        return rs === rt ? (ins.target ?? undefined) : undefined;
      case "bne":
        return rs !== rt ? (ins.target ?? undefined) : undefined;
      case "blez":
        return rs <= 0 ? (ins.target ?? undefined) : undefined;
      case "bgtz":
        return rs > 0 ? (ins.target ?? undefined) : undefined;
      case "addi":
        return setReg(ins.rt, addChecked(rs, ins.signedImmediate));
      case "addiu":
        return setReg(ins.rt, (rs + ins.signedImmediate) | 0);
      case "slti":
        return setReg(ins.rt, rs < ins.signedImmediate ? 1 : 0);
      case "sltiu":
        return setReg(ins.rt, rs >>> 0 < ins.signedImmediate >>> 0 ? 1 : 0);
      case "andi":
        return setReg(ins.rt, rs & ins.immediate);
      case "ori":
        return setReg(ins.rt, rs | ins.immediate);
      case "xori":
        return setReg(ins.rt, rs ^ ins.immediate);
      case "lui":
        return setReg(ins.rt, ins.immediate << 16);
      case "mfc0":
        noteUnmodeled(ins);
        return setReg(ins.rt, 0);
      case "mtc0":
      case "rfe":
      case "cop2":
        noteUnmodeled(ins);
        return undefined;
      case "mfc2":
        return setReg(ins.rt, gteData[ins.rd] ?? 0);
      case "cfc2":
        return setReg(ins.rt, gteControl[ins.rd] ?? 0);
      case "mtc2":
        gteData[ins.rd] = rt;
        return undefined;
      case "ctc2":
        gteControl[ins.rd] = rt;
        return undefined;
      case "lb":
        return setReg(ins.rt, (load(address, 1) << 24) >> 24);
      case "lbu":
        return setReg(ins.rt, load(address, 1));
      case "lh":
        return setReg(ins.rt, (load(address, 2) << 16) >> 16);
      case "lhu":
        return setReg(ins.rt, load(address, 2));
      case "lw":
        return setReg(ins.rt, load(address, 4) | 0);
      case "lwl": {
        const shift = (address & 3) * 8;
        const word = peekWord(address & ~3);
        return setReg(
          ins.rt,
          (rt & (0x00ffffff >>> shift)) | (word << (24 - shift)),
        );
      }
      case "lwr": {
        const shift = (address & 3) * 8;
        const word = peekWord(address & ~3);
        return setReg(
          ins.rt,
          (rt & (0xffffff00 << (24 - shift))) | (word >>> shift),
        );
      }
      case "sb":
        return store(address, 1, rt);
      case "sh":
        return store(address, 2, rt);
      case "sw":
        return store(address, 4, rt);
      case "swl": {
        const shift = (address & 3) * 8;
        const aligned = (address & ~3) >>> 0;
        return store(
          aligned,
          4,
          (peekWord(aligned) & (0xffffff00 << shift)) | (rt >>> (24 - shift)),
        );
      }
      case "swr": {
        const shift = (address & 3) * 8;
        const aligned = (address & ~3) >>> 0;
        return store(
          aligned,
          4,
          (peekWord(aligned) & (0x00ffffff >>> (24 - shift))) | (rt << shift),
        );
      }
      case "lwc2":
        gteData[ins.rt] = load(address, 4) | 0;
        return undefined;
      case "swc2":
        return store(address, 4, gteData[ins.rt] ?? 0);
      case "reserved":
        return fault(`reserved instruction word ${hexWord(ins.word)}`);
    }
  };

  const recordCall = (target: number, transfer: Transfer): void => {
    const inside = insideImage(target);
    callTotal += 1;
    if (calls.length >= MAX_LISTED_CALLS) return;
    const vector = BIOS_VECTORS[target];
    calls.push({
      step: steps,
      from: hexWord(transfer.from),
      target: hexWord(target),
      inside_image: inside,
      arguments: [4, 5, 6, 7].map((index) => hexWord(reg(index) >>> 0)),
      returned: inside ? null : hexWord(callReturns.get(target) ?? 0),
      ...(vector === undefined
        ? {}
        : { bios_function: { vector, number: reg(9) & 0xff } }),
    });
  };

  try {
    while (steps < input.max_steps) {
      const transfer = arriving;
      arriving = undefined;
      if (pc === PSX_EMULATION_RETURN_ADDRESS) {
        status = "returned";
        stop = {
          address: null,
          reason: "The function returned to its caller.",
        };
        break;
      }
      if (transfer !== undefined && (transfer.link || !insideImage(pc)))
        recordCall(pc, transfer);
      if (!insideImage(pc)) {
        if (transfer === undefined)
          fault(`execution ran past the image to ${hexWord(pc)}`);
        registers[MIPS_REGISTER.v0] = callReturns.get(pc) ?? 0;
        pc = reg(MIPS_REGISTER.ra) >>> 0;
        nextPc = (pc + 4) >>> 0;
        continue;
      }
      if (pc % 4 !== 0) fault(`unaligned program counter ${hexWord(pc)}`);
      const instruction = decodeMipsR3000(peekWord(pc), pc);
      effects = [];
      const delayed = pending;
      pending = undefined;
      const target = execute(instruction);
      arriving = delayed;
      if (
        steps >= input.trace_from_step &&
        trace.length < input.trace_instructions
      )
        trace.push({
          step: steps,
          address: hexWord(pc),
          word: hexWord(instruction.word),
          text: instruction.text,
          effects,
        });
      steps += 1;
      pc = nextPc;
      nextPc = target === undefined ? (nextPc + 4) >>> 0 : target >>> 0;
    }
    if (status === "step_limit") stop = { ...stop, address: hexWord(pc) };
  } catch (cause) {
    if (!(cause instanceof EmulationStop)) throw cause;
    status = cause.status;
    stop = { address: hexWord(pc), reason: cause.reason };
  }

  const runs = memory.writtenRuns();
  const isStack = (address: number): boolean =>
    address >= STACK_FLOOR && address < STACK_CEILING;
  let stackBytes = 0;
  let otherBytes = 0;
  let listedBytes = 0;
  const listedRuns: PsxFunctionEmulation["memory_writes"]["listed"] = [];
  for (const run of runs) {
    if (isStack(run.address)) {
      stackBytes += run.bytes.length;
      continue;
    }
    otherBytes += run.bytes.length;
    const room = MAX_LISTED_WRITTEN_BYTES - listedBytes;
    if (room <= 0) continue;
    const shown = run.bytes.slice(0, room);
    listedBytes += shown.length;
    listedRuns.push({
      address: hexWord(run.address),
      bytes_hex: hexBytes(shown),
    });
  }
  const uninitialized = [...memory.uninitializedReads].sort((a, b) => a - b);
  const unmodeledList = boundedList(
    [...unmodeled.entries()],
    MAX_LISTED_ADDRESSES,
  );
  const uninitializedList = boundedList(uninitialized, MAX_LISTED_ADDRESSES);
  const finalRegisters: Record<string, string> = {};
  MIPS_REGISTER_NAMES.forEach((name, index) => {
    if (index !== 0) finalRegisters[name] = hexWord(reg(index) >>> 0);
  });
  finalRegisters["hi"] = hexWord(hi >>> 0);
  finalRegisters["lo"] = hexWord(lo >>> 0);
  return {
    ...empty,
    status,
    stop,
    steps,
    return_values:
      status === "returned"
        ? {
            v0: hexWord(reg(MIPS_REGISTER.v0) >>> 0),
            v1: hexWord(reg(MIPS_REGISTER.v1) >>> 0),
          }
        : null,
    registers: finalRegisters,
    calls: {
      total: callTotal,
      listed: calls,
      omitted: callTotal - calls.length,
    },
    memory_writes: {
      stack_bytes: stackBytes,
      other_bytes: otherBytes,
      listed: listedRuns,
      omitted_bytes: otherBytes - listedBytes,
    },
    uninitialized_reads: {
      total: uninitialized.length,
      listed: uninitializedList.items.map(hexWord),
      omitted: uninitializedList.omitted,
    },
    unmodeled_operations: {
      total: unmodeledTotal,
      listed: unmodeledList.items.map(([address, text]) => ({
        address: hexWord(address),
        text,
      })),
      omitted: unmodeledList.omitted,
    },
    trace,
  };
};
