# PlayStation code overlays

A PlayStation game larger than main RAM keeps part of its code in separate
files and copies one of them into memory when it is needed. Such an overlay has
no header: it is little-endian MIPS R3000A code and data, linked to run at one
fixed RAM address that the file does not record. Metal Gear Solid loads one per
stage.

Three tools cover the work:

| Step                                | CLI                         | MCP tool                |
| ----------------------------------- | --------------------------- | ----------------------- |
| Find the base, table, and functions | `rea inspect-psx-overlay`   | `inspect_psx_overlay`   |
| Decompile with Ghidra               | `rea function … raw-binary` | `open_binary` and peers |
| Run one function on chosen inputs   | `rea emulate-psx-function`  | `emulate_psx_function`  |

The first and last are built in. They read the file, start no provider, and
execute nothing on the host.

## Find the base and the functions

```bash
rea inspect-psx-overlay ./s00a.bin --json
rea inspect-psx-overlay ./s00a.bin --base-address 0x800c3208 --max-functions 256 --json
rea inspect-psx-overlay ./s00a.bin --listing-address 0x800c3248 --listing-instructions 32 --json
```

```json
{
  "name": "inspect_psx_overlay",
  "arguments": { "path": "/absolute/path/to/s00a.bin" }
}
```

`status` says where the base came from:

- `base_supplied`: the caller passed `base_address`.
- `base_inferred`: every `jal` target and every table constructor was tried
  against each word-aligned base from `0x80010000` up. A base gets one vote for
  each distinct target that lands on a stack-frame prologue
  (`addiu sp,sp,-N`). The winner needs at least three votes and twice the
  runner-up. `base_census.candidates` lists the leaders with their votes.
- `base_unresolved`: no base met that margin. The function list and listing are
  then omitted; find the address in the loader of the main executable and pass
  it as `base_address`.

`call_agreement` counts the calls that stay inside the image and how many of
them land on a prologue, which is the check on a supplied base: a wrong base
leaves few or none.

`functions.listed` gives each start with its `file_offset`, the number of
`call_sites`, why it was accepted (`prologue`, `chara_constructor`,
`follows_return`) and `bytes`, the length up to the `jr ra`, `j` or
unconditional branch that no earlier forward branch passes. Page with
`functions_from` set to `functions.next_from`.

`external_calls` lists the targets outside the image, most called first. Those
are in the main executable or the BIOS. `open_binary_arguments` is the raw
selection for the next step.

### The Metal Gear Solid stage table

A Metal Gear Solid stage overlay starts with a table of 8-byte entries, each a
16-bit class id, 16 zero bits and the address of the constructor for that
class, ended by a zero entry. When offset 0 has that shape, `chara_table`
lists the entries and each constructor becomes a function start and a vote for
the base. The class id is the game's hash of the name the stage script uses;
the name itself is not in the overlay.

The match is by shape. Another game's leading data could look the same, and
`chara_table` is `null` when offset 0 does not fit.

For this game the base is also the end of the main executable's BSS, since the
loader copies the overlay there. If you have that executable's symbol or map
file, the two should agree.

## Decompile with Ghidra

Open the overlay as `raw-binary` with `architecture: "mipsel"`, the base, and
any function start as the entry:

```bash
rea function ./s00a.bin 0x800c3248 --target-format raw-binary --architecture mipsel --base-address 0x800c3208 --entry-point 0x800c3248 --provider ghidra --json
```

```json
{
  "name": "open_binary",
  "arguments": {
    "path": "/absolute/path/to/s00a.bin",
    "format": "raw-binary",
    "architecture": "mipsel",
    "base_address": "0x800c3208",
    "entry_point": "0x800c3248",
    "provider_id": "ghidra"
  }
}
```

Ghidra seeds only the entry, and an overlay's constructors are reached through
the table rather than by a call, so most of them are not found by
auto-analysis. Seed every start the inspector found before opening:

```bash
rea inspect-psx-overlay ./s00a.bin --max-functions 4096 --json \
  | jq -r '.normalized_result.functions.listed[] | "\(.address)\tfunction"' > s00a.seeds.tsv
REA_GHIDRA_SEED_FILE=$PWD/s00a.seeds.tsv rea function ./s00a.bin 0x800c33f0 \
  --target-format raw-binary --architecture mipsel --base-address 0x800c3208 --entry-point 0x800c3248 --provider ghidra --json
```

A third column names the function, which is how to carry names from a
decompilation project into the session. See
[headerless raw-binary analysis](../../providers/raw-binary.md) for the lane's
rules and limits.

Calls into the main executable decompile as calls to bare addresses, because
that code is not in the overlay. Open the main executable's text the same way
(see [PlayStation executables](psx-exe.md)) to read a callee. The raw lane does
not set `gp`, so `gp`-relative accesses are not resolved to addresses.

## Run one function

`emulate_psx_function` interprets one function from its first instruction until
it returns, and reports what it did:

```bash
rea emulate-psx-function ./s00a.bin --base-address 0x800c3208 --function-address 0x800c3248 \
  --argument 0x80180000 --argument 0x2 \
  --memory '[{"address":"0x80180000","bytes_hex":"0100000002000000"}]' \
  --call-returns '[{"address":"0x80015000","value":"0x1"}]' --json
```

```json
{
  "name": "emulate_psx_function",
  "arguments": {
    "path": "/absolute/path/to/s00a.bin",
    "base_address": "0x800c3208",
    "function_address": "0x800c3248",
    "arguments": ["0x80180000", "0x2"],
    "memory": [{ "address": "0x80180000", "bytes_hex": "0100000002000000" }],
    "call_returns": [{ "address": "0x80015000", "value": "0x1" }]
  }
}
```

- `arguments` fill `a0` through `a3`; `stack_arguments` are placed from
  `16(sp)`. `registers` sets any other register, such as `gp`.
- `memory` supplies bytes the function reads outside the image: a work
  structure, a table in the main executable, a string.
- A call inside the image is followed. A call that leaves it is not: it is
  recorded with its `a0` through `a3`, and `v0` becomes the value named for that
  address in `call_returns`, or 0.
- `status` is `returned`, `step_limit`, `fault`, `trap` or `not_started`, with
  the reason and address in `stop`.
- `return_values` holds `v0` and `v1`; `registers` holds the rest at the stop.
- `calls` lists outside calls in order. `memory_writes` lists the bytes stored
  outside the stack, merged into runs. `uninitialized_reads` lists addresses
  that were read without having been supplied or written, which is how to learn
  what `memory` a function needs.
- `trace` lists executed instructions with the registers and memory each one
  changed. `trace_from_step` moves the window.

Use it to check a reading of a function: predict the result for some inputs,
run them, and compare. It also answers which fields of a structure a function
reads and writes, and what it passes to the routines it calls.

The interpreter models the R3000A integer instruction set with branch delay
slots. It does not model hardware registers, interrupts, timing or the load
delay slot. GTE registers keep what is moved into them, but GTE commands compute
nothing; each such instruction is listed under `unmodeled_operations`, and a
result that depends on one is not reproduced. Nothing here replaces a full
emulator for behavior that depends on the BIOS, the GPU or the rest of the
game's state.

## Working with a matching-decompilation project

Projects such as the Metal Gear Solid decompilation keep each overlay as C
sources plus assembly for the functions not yet written, and check that the
rebuilt overlay is byte-identical to the original. Three of their conventions
map onto the output here:

- Functions are named with their address as a suffix, such as
  `name_800c3248`, so a function start from the inspector is also the key for
  finding that function in the project.
- A function that has no C yet is stored as one word per instruction with its
  address beside it. The same words are what `listing` disassembles and what
  the interpreter runs.
- Class ids in the stage table are hashes of script names. The project's own
  table of constructors pairs each id with a name; REA does not ship one.

A candidate C function is right when the project's build reproduces the bytes.
The decompiler output and interpreter runs are aids to writing it and do not
show a match.

## Verification scope

Covered by synthetic images assembled in the tests: base inference and its
refusal on ambiguous votes, a supplied base, the stage table and its absence,
function boundaries, paging, the listing, every interpreted instruction group,
delay slots, calls inside and outside the image, faults and the step limit.
An overlay compiled with GCC for `mipsel` at a known base was also checked:
the inferred base, all function starts and their sizes matched the linker's
symbol table, interpreter results matched the same C compiled natively, and
Ghidra 12.2 decompiled seeded functions through the raw lane. No commercial
game data was used.
