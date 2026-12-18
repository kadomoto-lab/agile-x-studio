# Netlist

The **Netlist** tab has **View** and **Edit** modes. The schematic’s **SPICE additions** go in the `*** SPICE appendix` section before the analysis. This section appears even when empty. In View mode, you can copy the full netlist. Switch to Edit to change any line.

When you open or edit a netlist, the schematic places labels for nets declared with `* GA_LABEL`. A trailing `off` hides the waveform initially. Undeclared nets retain their SPICE names and are connected by wires.

**Save netlist** downloads a `.cir` file with your edits included. **Open netlist** reads a text file with any extension. Supported elements appear in the schematic, and the console reports how many element lines were omitted. The simulation uses the full imported netlist.

To simulate an element that has no schematic symbol, put its SPICE line in **SPICE additions**. These lines carry
over when Studio regenerates the netlist from the schematic.

## Layout of a netlist

A netlist written out from the schematic has these parts, in order:

```spice
* 2-stage inverter (pulse input)          <- line 1: the title

* GA base cell library (z_gabasecell.sp)  <- preamble (subcircuits and models)
.SUBCKT Z__GABASECELL G1 G2 N1 N2 N3 P1 P2 P3 VDD VSS
...
.model PMOSMOD1 PMOS (LEVEL=1 ...)

* --- schematic instances ---             <- the parts
V1 n1 0 PULSE(0 1.8 0 1n 1n 50n 100n)
XU1 n1 n2 VDD 0 INV
XU2 n2 n3 VDD 0 INV

* --- chip I/O pads ---                   <- I/O pad assignments (if any)
* GA_IO IN 0 n1

* power supplies                          <- sources for VDD symbols
VVDD VDD 0 dc 1.8

* GA_LABEL n1 n1                          <- net label

*** SPICE appendix

*** End of SPICE appendix

*** Analysis
.tran 10p 500n
*** End of analysis
.end
```

As SPICE requires, **the first line is the title** and is not read as part of the circuit. When the schematic generates a
netlist, the **file name** without its extension becomes this title.

## The preamble { #preamble }

Gate-array parts need the base cell's definitions in the netlist. A netlist written from the schematic includes them;
when you write one by hand, copy them from a sample or from
[`public/spice/z_gabasecell.sp`](https://github.com/kadomoto-lab/agile-x-studio/blob/main/public/spice/z_gabasecell.sp).

| Subcircuit | Pins | On the gate array |
|---|---|---|
| `INV` | `IN OUT VDD VSS` | one base cell |
| `NAND2` | `A B OUT VDD VSS` | one base cell |
| `NOR2` | `A B OUT VDD VSS` | one base cell |
| `Z__GABASECELL` | `G1 G2 N1 N2 N3 P1 P2 P3 VDD VSS` | one base cell (pins connected directly) |
| `NMOS` | `D G S VSS` | one base cell |
| `PMOS` | `D G S VDD` | one base cell |
| `MOSCAP` | `PLUS MINUS VSS` | one base cell (`G1` at `PLUS`, `N1` and `N2` at `MINUS`) |

`INV`, `NAND2`, `NOR2`, `NMOS`, `PMOS` and `MOSCAP` each use one `Z__GABASECELL` with different pin connections. The transistors use the LEVEL=1
models `NMOSMOD1` and `PMOSMOD1` (L = 0.18 µm, NMOS W = 64 µm, PMOS W = 87.68 µm).

The base cell approximates capacitance with fixed 50 fF capacitors from `G1` to each of `N1`, `N2`, `P1` and `P2`,
and from `G2` to each of `N2`, `N3`, `P2` and `P3`. Each `N` and `P` terminal has 100 fF to ground (`0`).
`MOSCAP` connects `G1` to `PLUS` and ties `N1` and `N2` to `MINUS`.

In both simulation and layout, the unused `G2` connects directly to `VSS` for `NMOS` and `MOSCAP` and to `VDD` for `PMOS`.

## Lines placed on the gate array

A layout sync places only the lines that:

- are at the top level (outside `.SUBCKT` … `.ENDS`) and start with `X`;
- end with a subcircuit name from the table above;
- have as many nets as the subcircuit has pins.

Sources, R, C and L are used in simulation. The base cell's bulk connections are fixed to the supply rails in the
layout. The METAL5 router connects nets named `VDD`, `VSS` or `0` to those rails.

The NMOS and MOSCAP bulk terminals and the `VSS` terminal of `Z__GABASECELL` connect to ground (`0` or `VSS`). The PMOS bulk terminal
and the `VDD` terminal of `Z__GABASECELL` connect to `VDD`. Netlist generation automatically connects open terminals to the appropriate
rail (`0` for ground). Connecting a terminal to another net causes a layout sync error.

Layout sync matches ASCII letters in net names case-insensitively, including net names in `GA_IO` bindings.

## I/O pads { #ga-io }

To connect a net to a chip I/O pad, add a comment line of this form:

```spice
* GA_IO IN  <number> <net>
* GA_IO OUT <number> <net>
```

- There are 13 `IN` and 13 `OUT` pads, numbered `0`–`12`. Their positions are in
  [Gate array](../reference/gate-array.md#io-pads).
- ngspice treats these lines as comments.
- In the schematic, the **Input** / **Output** symbols write these lines.

Example: bring `a0` in through input pad 0 and `cout` out through output pad 4:

```spice
* GA_IO IN 0 a0
* GA_IO OUT 4 cout
```

## Analysis commands

The schematic offers `.tran`, `.ac` and `.op` presets. Choose **Direct input** to enter analysis commands such as `.dc` across multiple lines. When you open a netlist, the editor selects a matching preset if it can represent the whole analysis. Otherwise, it puts the commands in **Direct input**.

| You write | Waveforms | Console |
|---|---|---|
| `.tran 10p 50n` | over time | |
| `.ac dec 10 1 1meg` | magnitude and phase over frequency | |
| `.op` | operating-point voltages and measured currents shown as values | |
| `.tran` + `.meas` | over time | the measured values (e.g. `vmax = 9.93e-01 at= 5.00e-03`) |
| `.control` … `.endc` | whatever the block writes with `write <name>.raw` | ngspice's output |

See [Simulation](simulation.md).

## Example: an RC low-pass filter

Circuits without gate-array parts simulate as they are:

```spice
* RC low-pass filter
R1 in out 1k
C1 out 0 1u
V1 in 0 sin(0 1 1k)
.tran 10u 5m
.end
```

This circuit has no gate-array parts, so a layout sync adds no routes.
