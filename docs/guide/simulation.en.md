# Simulation

After you edit the schematic, **Run simulation** updates the Netlist tab and runs the generated netlist. When you
edit the netlist directly, the simulation uses that text. Layout sync is a separate action. The waveforms appear on
the right and ngspice's log in the console at the bottom.

## What happens

1. The browser sends the netlist to `POST /api/simulate`.
2. The API server creates a temporary directory and normally runs `ngspice -b -o log.txt -r out.raw netlist.cir`. ngspice's
   settings file (`.spiceinit`) is not read, so the machine's configuration does not change the result.
3. It reads the `.raw` file written, turns the last sweep (time for `.tran`, frequency for `.ac`) into JSON and
   returns it.
4. The browser draws the waveforms and prints the log in the console.

Click **Stop simulation** to cancel a running simulation. Layout sync is available once the simulation finishes or stops.

## Reading the waveforms

![Waveforms of the adder's inputs and outputs](../images/en/waveform-adder.png)

- Each signal has its own plot. All plots share the horizontal axis.
- Hover over a plot to show a vertical guide across all plots and the nearest data point's horizontal-axis and signal values at the top right of each plot.
- The signal list includes recorded voltages and currents measured with **Current probe**. Each new result shows measured currents and voltages whose labels have **Show waveform by default** enabled. The buttons toggle individual signals.
- Use **Show hidden waveforms** to list signals that are switched off. Drag the buttons for visible signals, or focus one and press Shift+Left/Right, to reorder the plots.
- Drag horizontally over a plot to zoom into that range; double-click to zoom back out.
- Drag the bottom edge of a plot up or down to resize that plot. Double-click the edge to restore its automatic height.
- For a descending `.dc` sweep of a single variable, the plot's horizontal axis is ascending and the CSV follows the sweep order.
- Constant signals appear as horizontal lines. A single `.op` result appears as a value.
- `.ac` plots show phase (°) below magnitude. By default, magnitude is in dB and the frequency axis is logarithmic. The controls next to **Download CSV** switch between magnitude (V or A) and dB, between linear and logarithmic frequency, and toggle phase for all signals. The dB reference is 1 V for voltage (dBV) and 1 A for current.
- **Reset view** restores the default signal selection, plot order, zoom, plot heights, and AC display settings.

## Download CSV

Click **Download CSV** in the waveform header to save the horizontal axis and the signals currently shown as `waveform.csv`. The export includes every point returned by the server, regardless of zoom. Column names include units. AC results preserve the real (`.real`) and imaginary (`.imag`) components in separate columns.

## Points and time limit

| Setting | Default | Change it with |
|---|---|---|
| Maximum points shown | 8000 | environment variable `AGILEX_SIM_MAX_POINTS` |
| Time limit | 120 s | environment variable `AGILEX_SIM_TIMEOUT` (seconds) |
| Netlist size | up to 2 MB | fixed |

When ngspice produces more points than the maximum, they are thinned out at even intervals. The `plot:` line in the
console shows the count before thinning. To see fine detail, simulate a shorter time range.

When the time limit is reached, ngspice is stopped and the console shows `simulation timed out after 120 s`.

## Measurements (`.meas`)

A netlist with `.meas` lines runs as it is, and the measured values appear in the console.

```spice
.tran 10u 5m
.meas tran vmax MAX v(out)
```

```text
vmax                =  9.932623e-01 at=  5.000000e-03
```

## `.control` blocks

A netlist with a `.control` … `.endc` block runs as an ngspice script (`quit` is added at the end). To get
waveforms, write a `.raw` file inside the block:

```spice
.control
tran 10u 5m
write out.raw
.endc
```

!!! warning "Commands that are refused"
    So that the server never runs arbitrary programs, `shell`, `exec` and `system` are not accepted inside
    `.control`. A netlist containing them is rejected with HTTP 400.

## When something goes wrong

ngspice's errors appear in the console as lines starting with `ERROR:`.

| Message | Common cause |
|---|---|
| `ERROR: unknown subckt: ...` | the preamble (subcircuit definitions) is missing, or a name is misspelled |
| `ERROR: Simulation returned no waveform data` | no analysis command, or a `.control` block that writes no `.raw` |
| `Cannot reach the simulation API` | the API server is not running |

For other symptoms, see [Troubleshooting](../troubleshooting.md).
