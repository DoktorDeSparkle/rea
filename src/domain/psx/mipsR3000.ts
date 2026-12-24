import { hexWord } from "../../kernel/hexWord.js";

export const MIPS_REGISTER_NAMES = [
  "zero",
  "at",
  "v0",
  "v1",
  "a0",
  "a1",
  "a2",
  "a3",
  "t0",
  "t1",
  "t2",
  "t3",
  "t4",
  "t5",
  "t6",
  "t7",
  "s0",
  "s1",
  "s2",
  "s3",
  "s4",
  "s5",
  "s6",
  "s7",
  "t8",
  "t9",
  "k0",
  "k1",
  "gp",
  "sp",
  "fp",
  "ra",
] as const;

export const MIPS_REGISTER = {
  zero: 0,
  v0: 2,
  v1: 3,
  a0: 4,
  sp: 29,
  ra: 31,
} as const;

export const MIPS_OPERATIONS = [
  "sll",
  "srl",
  "sra",
  "sllv",
  "srlv",
  "srav",
  "jr",
  "jalr",
  "syscall",
  "break",
  "mfhi",
  "mthi",
  "mflo",
  "mtlo",
  "mult",
  "multu",
  "div",
  "divu",
  "add",
  "addu",
  "sub",
  "subu",
  "and",
  "or",
  "xor",
  "nor",
  "slt",
  "sltu",
  "bltz",
  "bgez",
  "bltzal",
  "bgezal",
  "j",
  "jal",
  "beq",
  "bne",
  "blez",
  "bgtz",
  "addi",
  "addiu",
  "slti",
  "sltiu",
  "andi",
  "ori",
  "xori",
  "lui",
  "mfc0",
  "mtc0",
  "rfe",
  "mfc2",
  "cfc2",
  "mtc2",
  "ctc2",
  "cop2",
  "lb",
  "lh",
  "lwl",
  "lw",
  "lbu",
  "lhu",
  "lwr",
  "sb",
  "sh",
  "swl",
  "sw",
  "swr",
  "lwc2",
  "swc2",
  "reserved",
] as const;
export type MipsOperation = (typeof MIPS_OPERATIONS)[number];

export interface MipsInstruction {
  readonly address: number;
  readonly word: number;
  readonly operation: MipsOperation;
  readonly rs: number;
  readonly rt: number;
  readonly rd: number;
  readonly shift: number;
  readonly immediate: number;
  readonly signedImmediate: number;
  readonly target: number | null;
  readonly text: string;
}

const SPECIAL: Readonly<Record<number, MipsOperation>> = {
  0: "sll",
  2: "srl",
  3: "sra",
  4: "sllv",
  6: "srlv",
  7: "srav",
  8: "jr",
  9: "jalr",
  12: "syscall",
  13: "break",
  16: "mfhi",
  17: "mthi",
  18: "mflo",
  19: "mtlo",
  24: "mult",
  25: "multu",
  26: "div",
  27: "divu",
  32: "add",
  33: "addu",
  34: "sub",
  35: "subu",
  36: "and",
  37: "or",
  38: "xor",
  39: "nor",
  42: "slt",
  43: "sltu",
};

const REGIMM: Readonly<Record<number, MipsOperation>> = {
  0: "bltz",
  1: "bgez",
  16: "bltzal",
  17: "bgezal",
};

const PRIMARY: Readonly<Record<number, MipsOperation>> = {
  2: "j",
  3: "jal",
  4: "beq",
  5: "bne",
  6: "blez",
  7: "bgtz",
  8: "addi",
  9: "addiu",
  10: "slti",
  11: "sltiu",
  12: "andi",
  13: "ori",
  14: "xori",
  15: "lui",
  32: "lb",
  33: "lh",
  34: "lwl",
  35: "lw",
  36: "lbu",
  37: "lhu",
  38: "lwr",
  40: "sb",
  41: "sh",
  42: "swl",
  43: "sw",
  46: "swr",
  50: "lwc2",
  58: "swc2",
};

const COPROCESSOR_MOVES: Readonly<
  Record<number, Readonly<Record<number, MipsOperation>>>
> = {
  16: { 0: "mfc0", 4: "mtc0" },
  18: { 0: "mfc2", 2: "cfc2", 4: "mtc2", 6: "ctc2" },
};

const RFE_WORD = 0x42000010;
const GTE_COMMAND_FLAG = 0x02000000;
const GTE_COMMAND_MASK = 0x01ffffff;

export const MIPS_NOP_WORD = 0;

const operationOf = (word: number): MipsOperation => {
  const opcode = word >>> 26;
  if (opcode === 0) return SPECIAL[word & 0x3f] ?? "reserved";
  if (opcode === 1) return REGIMM[(word >>> 16) & 0x1f] ?? "reserved";
  if (opcode === 16 || opcode === 18) {
    if (word === RFE_WORD) return "rfe";
    if (opcode === 18 && (word & GTE_COMMAND_FLAG) !== 0) return "cop2";
    const move = COPROCESSOR_MOVES[opcode]?.[(word >>> 21) & 0x1f];
    return move !== undefined && (word & 0x7ff) === 0 ? move : "reserved";
  }
  return PRIMARY[opcode] ?? "reserved";
};

const registerName = (index: number): string =>
  MIPS_REGISTER_NAMES[index] ?? `r${String(index)}`;

const signed = (value: number): string =>
  value < 0 ? `-0x${(-value).toString(16)}` : `0x${value.toString(16)}`;

const BRANCH_TWO_REGISTERS = new Set<MipsOperation>(["beq", "bne"]);
const BRANCH_ONE_REGISTER = new Set<MipsOperation>([
  "blez",
  "bgtz",
  "bltz",
  "bgez",
  "bltzal",
  "bgezal",
]);
const SHIFT_IMMEDIATE = new Set<MipsOperation>(["sll", "srl", "sra"]);
const SHIFT_VARIABLE = new Set<MipsOperation>(["sllv", "srlv", "srav"]);
const THREE_REGISTERS = new Set<MipsOperation>([
  "add",
  "addu",
  "sub",
  "subu",
  "and",
  "or",
  "xor",
  "nor",
  "slt",
  "sltu",
]);
const MULTIPLY_DIVIDE = new Set<MipsOperation>([
  "mult",
  "multu",
  "div",
  "divu",
]);
const SIGNED_IMMEDIATE = new Set<MipsOperation>([
  "addi",
  "addiu",
  "slti",
  "sltiu",
]);
const UNSIGNED_IMMEDIATE = new Set<MipsOperation>(["andi", "ori", "xori"]);
const MEMORY = new Set<MipsOperation>([
  "lb",
  "lh",
  "lwl",
  "lw",
  "lbu",
  "lhu",
  "lwr",
  "sb",
  "sh",
  "swl",
  "sw",
  "swr",
]);
const COPROCESSOR_MEMORY = new Set<MipsOperation>(["lwc2", "swc2"]);
const COPROCESSOR_REGISTER = new Set<MipsOperation>([
  "mfc0",
  "mtc0",
  "mfc2",
  "cfc2",
  "mtc2",
  "ctc2",
]);

export const isMipsBranch = (operation: MipsOperation): boolean =>
  BRANCH_TWO_REGISTERS.has(operation) || BRANCH_ONE_REGISTER.has(operation);

const operandsOf = (
  operation: MipsOperation,
  fields: Omit<MipsInstruction, "text" | "operation">,
): string => {
  const rs = registerName(fields.rs);
  const rt = registerName(fields.rt);
  const rd = registerName(fields.rd);
  const target = fields.target === null ? "" : hexWord(fields.target);
  if (operation === "reserved") return hexWord(fields.word);
  if (operation === "j" || operation === "jal") return target;
  if (BRANCH_TWO_REGISTERS.has(operation)) return `${rs},${rt},${target}`;
  if (BRANCH_ONE_REGISTER.has(operation)) return `${rs},${target}`;
  if (SHIFT_IMMEDIATE.has(operation))
    return `${rd},${rt},${String(fields.shift)}`;
  if (SHIFT_VARIABLE.has(operation)) return `${rd},${rt},${rs}`;
  if (THREE_REGISTERS.has(operation)) return `${rd},${rs},${rt}`;
  if (MULTIPLY_DIVIDE.has(operation)) return `${rs},${rt}`;
  if (SIGNED_IMMEDIATE.has(operation))
    return `${rt},${rs},${signed(fields.signedImmediate)}`;
  if (UNSIGNED_IMMEDIATE.has(operation))
    return `${rt},${rs},0x${fields.immediate.toString(16)}`;
  if (MEMORY.has(operation))
    return `${rt},${signed(fields.signedImmediate)}(${rs})`;
  if (COPROCESSOR_MEMORY.has(operation))
    return `${String(fields.rt)},${signed(fields.signedImmediate)}(${rs})`;
  if (COPROCESSOR_REGISTER.has(operation)) return `${rt},${String(fields.rd)}`;
  switch (operation) {
    case "lui":
      return `${rt},0x${fields.immediate.toString(16)}`;
    case "jr":
    case "mthi":
    case "mtlo":
      return rs;
    case "jalr":
      return `${rd},${rs}`;
    case "mfhi":
    case "mflo":
      return rd;
    case "syscall":
    case "break":
      return `0x${((fields.word >>> 6) & 0xfffff).toString(16)}`;
    case "cop2":
      return `0x${(fields.word & GTE_COMMAND_MASK).toString(16)}`;
    default:
      return "";
  }
};

export const decodeMipsR3000 = (
  word: number,
  address: number,
): MipsInstruction => {
  const operation = operationOf(word);
  const immediate = word & 0xffff;
  const signedImmediate = (immediate << 16) >> 16;
  const next = (address + 4) >>> 0;
  const target =
    operation === "j" || operation === "jal"
      ? ((next & 0xf0000000) | ((word & 0x03ffffff) << 2)) >>> 0
      : isMipsBranch(operation)
        ? (next + (signedImmediate << 2)) >>> 0
        : null;
  const fields = {
    address,
    word,
    rs: (word >>> 21) & 0x1f,
    rt: (word >>> 16) & 0x1f,
    rd: (word >>> 11) & 0x1f,
    shift: (word >>> 6) & 0x1f,
    immediate,
    signedImmediate,
    target,
  };
  if (word === MIPS_NOP_WORD) return { ...fields, operation, text: "nop" };
  const operands = operandsOf(operation, fields);
  const mnemonic = operation === "reserved" ? ".word" : operation;
  return {
    ...fields,
    operation,
    text: operands === "" ? mnemonic : `${mnemonic} ${operands}`,
  };
};

const STACK_ADJUST_MASK = 0xffff0000;
const STACK_ADJUST_WORD = 0x27bd0000;

export const isMipsStackFramePrologue = (word: number): boolean =>
  (word & STACK_ADJUST_MASK) >>> 0 === STACK_ADJUST_WORD &&
  (word & 0x8000) !== 0 &&
  (word & 0x7) === 0;

const JAL_OPCODE = 3;

export const mipsCallTarget = (word: number, address: number): number | null =>
  word >>> 26 === JAL_OPCODE
    ? ((((address + 4) >>> 0) & 0xf0000000) | ((word & 0x03ffffff) << 2)) >>> 0
    : null;
