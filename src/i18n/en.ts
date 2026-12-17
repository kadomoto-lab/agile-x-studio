import type { Messages } from './types'

/** English translation of ja.ts (source of truth is Japanese). */
const en: Messages = {
  locale: 'en',
  htmlLang: 'en',

  app: {
    runSimulation: 'Run simulation',
    stopSimulation: 'Stop simulation',
    waveform: 'Waveform',
    waveformPts: (points, signals) =>
      `${signals} signals · ${points.toLocaleString('en-US')} points`,
    console: 'Console',
    logSimStart: '> Starting simulation…',
    logSimCancelled: '> Simulation stopped',
    logSimComplete: (traces, points, dataType) =>
      `> Done: ${traces} traces, ${points} points (${dataType})`,
    logEngineLoading: '> Checking the server-side simulator…',
    logEngineReady: (version) => `> Simulator ready (server: ${version})`,
    logEngineInitFailed: (detail) =>
      `ERROR: Server-side simulator unavailable — ${detail}`,
    logSchematicSynced: '> Synced schematic to netlist & layout',
    openSampleCircuit: 'Open sample circuit',
    newCircuit: 'New circuit',
    untitledCircuit: 'Untitled',
    sampleRing31: '31-stage ring oscillator',
    sampleInv2Pulse: '2× INV + pulse input',
    sampleAdder4: '4-bit adder (36× NAND2, 2 rows)',
    logSampleLoaded: (name) => `> Loaded sample: ${name}`,
    languageToggle: 'Display language',
  },

  design: {
    tabSchematic: 'Schematic',
    tabNetlist: 'Netlist',
    tabLayout: 'Layout',
    badgeUnsynced: 'unsynced',
    modified: 'modified',
    syncToNetlistAndLayout: 'Sync to Netlist & Layout',
    syncLayout: 'Sync Layout',
    layoutEmpty: 'Sync the layout to display it here.',
    saveSchematic: 'Save locally',
    fileName: 'File name',
    cancel: 'Cancel',
    confirmSave: 'Save',
    unsavedCircuit: 'Save unsaved changes?',
    discardChanges: 'Continue without saving',
    netlistExcludedFromSave: 'Handwritten netlist edits are excluded from schematic files.',
    netlistMode: 'Netlist mode',
    netlistView: 'View',
    netlistEdit: 'Edit',
    openNetlist: 'Open netlist',
    saveNetlist: 'Save netlist',
    logNetlistLoaded: (name) => `> Loaded netlist: ${name}`,
    netlistFileInvalid: 'Choose a text file with content.',
    netlistImportFailed: 'Could not open the netlist.',
    netlistExportFailed: 'Could not save the netlist.',
    netlistNoSchematic: 'No elements could be drawn in the schematic. Simulation uses the imported netlist.',
    netlistPartialSchematic: (count) => `Element lines omitted from the schematic: ${count}. Simulation uses the full netlist.`,
    spiceAppendixEndError: 'Remove .end from the user edits section. The netlist already ends with .end.',
    analysisEndError: 'Remove .end from the analysis field. The netlist already ends with .end.',
    importSchematic: 'Load file',
    importSchematicHint: 'Load a saved schematic, then use the sync button to update the netlist and layout. Undo restores the previous schematic.',
    schematicFileInvalid: 'This schematic file is unsupported or damaged.',
    schematicExportFailed: 'Could not save the schematic.',
    schematicImportFailed: 'Could not read the schematic file.',
    wiringHint: 'Click a pin or wire to connect · Esc / right-click / double-click to cancel',
    conflictingLabels: (first, second) => `The same net has labels “${first}” and “${second}”.`,
    invalidCurrentProbeRef: (ref) => `Choose a unique reference for current probe “${ref}”. Start with a letter and use letters, digits or underscores.`,
    openCurrentProbe: (ref) => `Connect both terminals of current probe ${ref}.`,
    shortedCurrentProbe: (ref) => `Another path connects both terminals of current probe ${ref}.`,
  },

  library: {
    title: 'Library',
    hint: 'Drag or click to place',
    categoryPassive: 'Passive',
    categorySource: 'Sources',
    categoryDigital: 'Digital (GA)',
    categoryOther: 'Other',
  },

  properties: {
    title: 'Properties',
    circuitDescription: 'Description',
    analysis: 'Analysis',
    analysisTran: 'Transient (.tran)',
    analysisAc: 'AC (.ac)',
    analysisOp: 'Operating point (.op)',
    analysisDirect: 'Direct input',
    spiceAppendix: 'SPICE additions',
    selectBlock: 'Select a block to edit parameters',
    fieldRef: 'Ref',
    fieldValue: 'Value',
    fieldParallelCount: 'Parallel count',
    currentProbeHint: 'Place in series with the branch. The arrow shows the positive direction.',
    fieldVoltage: 'Voltage (V)',
    fieldSubckt: 'Subckt',
    fieldSpice: 'SPICE',
    fieldNetName: 'Net name',
    showWaveform: 'Show waveform by default',
    fieldRotation: 'Rotation',
    fieldFlip: 'Mirror',
    fieldPad: (direction) => `Pad (ga_${direction})`,
    voltagePolarityHint:
      'SPICE: V{ref} n+ n− … — the + side is n+, the opposite side is n−',
    delete: 'Delete',
  },

  waveform: {
    resetView: 'Reset view',
    downloadCsv: 'Download CSV',
    downloadFailed: 'Could not download the waveform CSV.',
    emptyTitle: 'Waveforms appear here',
    emptyHint: 'Edit the circuit, then press “Run simulation”',
    simulating: 'Simulation running…',
    axisTime: 'Time (s)',
    axisFrequency: 'Frequency (Hz)',
    yAmplitude: 'Amplitude',
    linearFrequency: 'Linear',
    logFrequency: 'Log',
    phase: 'Phase',
    resizePlot: (name) => `Resize ${name} plot`,
    yValue: 'Value',
    selectSignals: 'Select a signal to display.',
    showHiddenSignals: (count) => `Show hidden waveforms (${count})`,
    hideHiddenSignals: 'Hide hidden waveforms',
    reorderSignal: 'Drag or press Shift+Left/Right to reorder',
    noSignals: 'The result contains no signals to display.',
    unconnectedSignal: (name) => `${name} is unconnected.`,
    missingSignal: (name) => `${name} is absent from the analysis result.`,
  },

  console: {
    placeholder: 'Simulation log…',
  },

  gds: {
    downloadGds: 'Download GDS',
    downloadTitle: 'Download combined GDS (base + overlay)',
    downloadFab: 'Download fab data',
    downloadFabTitle: 'Download combined GDS (base_forfab + overlay)',
    missingCombinedForFab:
      'combined_forfab.gds is missing. Sync the layout first',
    print: 'Print',
    printTitle: 'Print the current layout view',
    openInNewTab: 'Open in new tab',
    openInNewTabTitle: 'Open the current view as a high-resolution image in a new tab',
    missingCombined:
      'combined.gds is missing. Sync the layout first',
    imageFailed: 'Failed to capture the layout image',
    popupBlocked: 'Popup blocked. Please allow popups',
    printDocumentTitle: 'Agile-X Studio - Layout',
    printHeading: 'Agile-X Studio — Layout (base.gds + overlay)',
    canvasLabel: 'Layout (drag to pan, wheel to zoom, double-click to fit)',
    viewLoading: 'Loading layout…',
    viewFailed: (detail) =>
      `Cannot show the layout (${detail}). Make sure the API server is running.`,
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fit: 'Fit',
    layers: 'Layers',
  },

  simulation: {
    connectFailed: (detail) =>
      `Cannot reach the simulation API (${detail}). ` +
      'Make sure the API server is running (`npm run dev`).',
    requestFailed: (status, body) =>
      `Simulation failed (HTTP ${status}): ${body}`,
    noResult: (reason) => `Simulation produced no result: ${reason}`,
  },

  layoutApi: {
    connectFailed: (detail) =>
      `Cannot reach the layout API (${detail}). ` +
      'Make sure the API server is running (`npm run dev`).',
    syncFailed: (status, body) =>
      `Layout sync failed (HTTP ${status}): ${body}`,
  },

  loadLayout: {
    gzipUnsupported:
      'Layout is gzip-compressed, but this browser lacks DecompressionStream',
    fetchFailed: (detail, url) =>
      `Failed to fetch layout (${detail}). URL: ${url}`,
    notFound: (status, url) =>
      `Layout not found (HTTP ${status}). URL: ${url}`,
  },
}

export default en
