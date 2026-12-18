# Schematic editor

In the **Schematic** tab you place parts and wire them. **Sync to Netlist & Layout** writes the circuit out as a SPICE
netlist and builds the gate-array layout from it.

![The schematic editor](../images/en/app-inv2.png)

The screen has three columns: the library, the canvas and the properties.

## Place parts

Drag a part from the library onto the canvas, or click it to drop it in an empty area. Parts snap to the grid.

| Group | Part | Default | In the netlist |
|---|---|---|---|
| Passive | Resistor / Capacitor / Inductor | `1k` / `1u` / `1m` | `R1 a b 1k` etc. |
| Sources | V source (DC) | `1` | `V1 a b dc 1` |
| | V source (sin) | `sin(0 1 1k)` | `V1 a b sin(0 1 1k)` |
| | V source (pulse) | `PULSE(0 1.8 0 1n 1n 0.5u 1u)` | `V1 a b PULSE(...)` |
| | V source (AC) | `ac 1` | `V1 a b ac 1` |
| | I source (DC) | `dc 1m` | `I1 a b dc 1m` |
| Digital (GA) | Inverter / NAND2 / NOR2 | | `XU1 in out VDD 0 INV` etc. (placed on the gate array) |
| | NMOS / PMOS / MOS Cap | | a single transistor or MOS capacitor in a base cell |
| | GA Base Cell | | `Z__GABASECELL` used directly (placed on the gate array) |
| Other | Ground | | net `0` |
| | VDD | `1.8` | net `VDD` and the source `VVDD VDD 0 dc 1.8` |
| | Net label | `net1` | names a net |
| | Input / Output | pad `0` | `* GA_IO IN 0 <net>` / `* GA_IO OUT 0 <net>` |

If the schematic has any Digital (GA) part, the netlist starts with the base cell's subcircuit definitions and
transistor models. See [Netlist](netlist.md#preamble).

## Wire

1. Click a pin to start a wire (no need to hold the button).
2. Click the target pin or an existing wire to connect. Clicking empty space keeps the wire going.
3. To stop, press Esc, right-click or double-click.

Wire paths are chosen automatically: they avoid other nets, and junctions get a dot.

## Net names

- **Net label**, **Ground** and **VDD** name the net they are connected to. Ground is `0` and VDD is `VDD`.
- **Symbols with the same name are the same net, even without a wire between them.** All `VDD` symbols, and all net
  labels with the same name, are connected.
- Net names are case-insensitive for ASCII letters. Sync reports an error when different labels name a directly connected net.
- Nets without a name get automatic names: `n10`, `n11`, …

## Measuring current

Place a **Current probe** in series with the branch. Its arrow shows the positive direction. The reading appears in the signal list as `I(IP1)`, for example. Simulation uses a 0 V source, and the layout joins the probe’s two terminals into one net.

## Properties

Select a part to see its settings on the right.

| Field | For | Meaning |
|---|---|---|
| Ref | all parts | The reference name (`R1`, `V1`, `U1`, …). Digital (GA) parts get an `X` in front in the netlist (`U1` → `XU1`) |
| Value | passives and sources | The value, written as in SPICE (`10k`, `PULSE(...)`, …) |
| Voltage (V) | VDD | The supply voltage |
| Subckt / SPICE | Digital (GA) | The subcircuit name, and a preview of the line written out |
| Net name | Net label | The name of the net |
| Show waveform by default | Net label | Show the waveform when a simulation finishes (on by default). Labels on the same net share this setting |
| Rotation | all parts | 0°, 90°, 180°, or 270° clockwise |
| Mirror | all parts | Flip horizontally before applying rotation |
| Pad (ga_in / ga_out) | Input / Output | The I/O pad number (0–12) |
| Delete | all parts | Delete the part |

Rotating or mirroring moves the symbol and its pins together. Wires follow the same terminals, and the orientation is saved in the schematic file.

With nothing selected, the panel shows the circuit's settings:

| Field | Meaning |
|---|---|
| File name | The name without the extension appears in the header and becomes the netlist title |
| Description | Multiline notes saved with the schematic and written as comments below the netlist title |
| Analysis | Choose Transient (`.tran`), AC (`.ac`), Operating point (`.op`), or **Direct input** to write SPICE analysis commands |
| SPICE additions | Add a test load or a directive such as `.meas`. These lines appear in the netlist’s `SPICE appendix` section |

## Select, delete, undo

| Action | How |
|---|---|
| Select | click the part away from its pins (clicking a pin starts a wire) |
| Delete | select, then Delete or Backspace, or **Delete** in the properties |
| Undo | Ctrl+Z (⌘Z on macOS) |
| Redo | Ctrl+Y or Ctrl+Shift+Z (⌘⇧Z on macOS) |
| Zoom, fit | mouse wheel, or the buttons at the bottom left |

Consecutive edits of the same kind (such as typing in a property, one character at a time) undo as one step.

## Save locally and import

In the Schematic tab, click **Save locally**, enter a file name and click **Save** to download a `.json` file. The file includes component types, positions, properties, wire connections, the circuit description, analysis settings, and **SPICE additions**. You can save unfinished diagrams before syncing. The location follows your browser’s download settings. To choose a folder, enable the browser option to ask where to save downloads.

Click **Load file** and select a saved file to replace the current schematic and fit it in view. Undo (Ctrl+Z / ⌘Z) restores the previous diagram. Unsupported or damaged files display an error and leave the current diagram unchanged.

If the circuit has unsaved changes, **Load file** and **Open sample circuit** show the save prompt before the picker opens. **New circuit** shows the same **Save**, **Continue without saving**, and **Cancel** options.

After importing, click **Sync to Netlist & Layout** to update the netlist and layout. Saved schematic files exclude changes made in the full netlist editor, simulation results and generated GDS files.

## Keeping the schematic and netlist in step

You can edit either the schematic or the netlist.

| When you | What happens |
|---|---|
| edit the schematic | **modified** appears above the canvas and **unsynced** on the Netlist tab |
| edit the schematic and press **Run simulation** | the netlist is rebuilt and used for the simulation |
| press **Sync to Netlist & Layout** | the netlist is rebuilt from the schematic, then the layout is synced |
| add lines in **SPICE additions** | the netlist places these lines before the analysis in `SPICE appendix` |
| change the netlist in **Edit** mode | the schematic updates and keeps the position, rotation and mirror setting of components with the same reference and type |
| click **Open sample circuit** | the selected sample’s schematic and netlist open |
| click **New circuit** | a blank schematic opens |

!!! warning "Syncing replaces full netlist edits"
    Generating a netlist from the schematic replaces changes entered in the full netlist editor. Put lines you want to carry over in the schematic’s **Analysis** or **SPICE additions** fields.
