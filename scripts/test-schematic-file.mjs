import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

// テスト実行用の依存パッケージを追加せず、アプリと同じTypeScriptモジュールを読み込む。
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
})
let file, library, samples, converter, netlist, saveFile, waveform, netlistSignals, symbols, layout
try {
  file = await server.ssrLoadModule('/src/schematic/file.ts')
  library = await server.ssrLoadModule('/src/schematic/library.ts')
  samples = await server.ssrLoadModule('/src/samples/circuits.ts')
  converter = await server.ssrLoadModule('/src/schematic/netlistToSchematic.ts')
  netlist = await server.ssrLoadModule('/src/schematic/netlist.ts')
  saveFile = await server.ssrLoadModule('/src/schematic/saveFile.ts')
  waveform = await server.ssrLoadModule('/src/lib/waveform.ts')
  netlistSignals = await server.ssrLoadModule('/src/schematic/netlistSignals.ts')
  symbols = await server.ssrLoadModule('/src/schematic/symbols.ts')
  layout = await server.ssrLoadModule('/src/schematic/preserveNetlistLayout.ts')
} finally {
  await server.close()
}
const { serializeSchematic, parseSchematicFile, schematicFilename, SchematicFileError } = file

function document(includeProbe = false) {
  return {
    title: '保存テスト',
    analysis: { type: 'tran', params: '1n 10u' },
    nodes: library.COMPONENT_LIBRARY.filter((item) => includeProbe || item.kind !== 'current_probe').map((item, index) => ({
      id: `node-${index}`,
      type: item.kind,
      position: { x: index * 10 - 20, y: 30.5 },
      data: {
        kind: item.kind, ref: `U${index}`, value: item.defaultValue,
        ...(item.kind === 'net_label' ? { netName: '信号', flip: true } : {}),
        ...(item.kind.startsWith('ga_io_') ? { padIndex: 12 } : {}),
      },
    })),
    edges: [{ id: 'wire-1', type: 'wire', source: 'node-0', sourceHandle: 'a', target: 'node-1', targetHandle: 'b' }],
  }
}

test('round-trip preserves every component kind, positions, connections and settings', () => {
  const doc = { ...document(true), description: '動作確認用\n電源は 1.8 V' }
  const saved = serializeSchematic(doc)
  assert.equal(JSON.parse(saved).version, 3)
  assert.deepEqual(parseSchematicFile(saved), doc)
})

test('version 1 diagrams load as single instances and are saved as version 2', () => {
  const doc = document()
  const savedV1 = { format: 'agile-x-studio-schematic', version: 1, schematic: doc }
  const restored = parseSchematicFile(JSON.stringify(savedV1))
  assert.deepEqual(restored, doc)
  assert.doesNotMatch(netlist.schematicToNetlist(restored), /GA_PARALLEL/)
  assert.equal(JSON.parse(serializeSchematic(restored)).version, 2)

  savedV1.schematic.nodes[0].data.parallelCount = 2
  assert.throws(() => parseSchematicFile(JSON.stringify(savedV1)), SchematicFileError)
})

test('all eight probe orientations move the same pin IDs to the expected sides', () => {
  const turns = [
    [0, 60, 40, { x: 0, y: 20, dir: 'left' }, { x: 60, y: 20, dir: 'right' }],
    [90, 40, 60, { x: 20, y: 0, dir: 'top' }, { x: 20, y: 60, dir: 'bottom' }],
    [180, 60, 40, { x: 60, y: 20, dir: 'right' }, { x: 0, y: 20, dir: 'left' }],
    [270, 40, 60, { x: 20, y: 60, dir: 'bottom' }, { x: 20, y: 0, dir: 'top' }],
  ]
  const probe = { kind: 'current_probe', ref: 'IP1', value: '' }
  for (const [rotation, width, height, a, b] of turns) {
    assert.deepEqual(symbols.symbolGeom({ ...probe, rotation }), { width, height, pins: { a, b } })
    assert.deepEqual(symbols.symbolGeom({ ...probe, rotation, flip: true }), { width, height, pins: { a: b, b: a } })
  }
  assert.deepEqual(symbols.symbolGeom({ kind: 'nmos', ref: 'U1', value: '', rotation: 90, flip: true }).pins, {
    d: { x: 60, y: 20, dir: 'right' }, g: { x: 30, y: 60, dir: 'bottom' },
    s: { x: 0, y: 20, dir: 'left' }, bulk: { x: 30, y: 0, dir: 'top' },
  })
})

test('orientations round-trip in version 3 while old net-label mirroring keeps its meaning', () => {
  const doc = document()
  const legacy = parseSchematicFile(serializeSchematic(doc))
  const label = legacy.nodes.find(({ data }) => data.kind === 'net_label')
  assert.equal(symbols.symbolGeom(label.data).pins.pin.dir, 'right')
  const node = doc.nodes[0]
  node.data.rotation = 270
  node.data.flip = true
  const saved = serializeSchematic(doc)
  const json = JSON.parse(saved)
  assert.equal(json.version, 3)
  assert.deepEqual(parseSchematicFile(saved), doc)
  assert.throws(() => parseSchematicFile(JSON.stringify({ ...json, version: 2 })), SchematicFileError)
  json.schematic.nodes[0].data.rotation = 45
  assert.throws(() => parseSchematicFile(JSON.stringify(json)), SchematicFileError)

  delete node.data.rotation
  assert.equal(JSON.parse(serializeSchematic(doc)).version, 3)
})

test('all samples preserve their generated netlists after saving and restoring', () => {
  for (const id of samples.SAMPLE_IDS) {
    const sample = samples.buildSampleNetlist(id)
    assert.match(sample, /\*\*\* Analysis\n\.tran [^\n]+\n\*\*\* End of analysis\n\.end\n$/)
    const doc = converter.netlistToSchematic(sample, {
      skipTitle: true,
      onUnsupportedElement: () => assert.fail('Built-in SPICE infrastructure must not be drawn as a component'),
    })
    assert.ok(doc, id)
    assert.equal(doc.analysis.type, 'tran', id)
    const restored = parseSchematicFile(serializeSchematic(doc))
    assert.equal(netlist.schematicToNetlist(restored), netlist.schematicToNetlist(doc), id)
    assert.deepEqual(restored.nodes.map((n) => n.position), doc.nodes.map((n) => n.position))
  }
})

test('sample waveform defaults survive netlist generation and saving the schematic', () => {
  const expected = {
    ring31: ['n33', 'n34', 'n4', 'n62'],
    inv2Pulse: ['n1', 'n2', 'n3'],
    adder4: ['a0', 'a1', 'a2', 'a3', 'b0', 'b1', 'b2', 'b3', 'cin', 'cout', 's0', 's1', 's2', 's3'],
  }
  for (const id of samples.SAMPLE_IDS) {
    const source = samples.buildSampleNetlist(id)
    const doc = samples.sampleNetlistToSchematic(id, source)
    assert.ok(doc, id)
    const labelled = netlist.netlistWithWaveformLabels(source, doc)
    const regenerated = netlist.schematicToNetlist(parseSchematicFile(serializeSchematic(doc)))
    for (const text of [labelled, regenerated]) {
      const { labels } = netlistSignals.readNetlistSignals(text)
      const visible = [...labels].filter(([, label]) => label.showWaveform).map(([name]) => name).sort()
      assert.deepEqual(visible, expected[id], id)
      if (id === 'ring31') assert.equal(labels.get('n3')?.showWaveform, false)
      if (id === 'adder4') assert.equal(labels.get('c1')?.showWaveform, false)
    }
  }
})

test('netlist imports skip the SPICE title and report unsupported element lines', () => {
  const source = [
    'Rtitle first second 20k', 'V1 out 0 1.8', 'R1 out 0 1k', 'B1 extra 0 V=1',
    '.control', 'run', 'print v(out)', '.endc', '.OP', '.end', '',
  ].join('\n')
  let unsupported = 0
  const doc = converter.netlistToSchematic(source, { skipTitle: true, onUnsupportedElement: () => { unsupported += 1 } })
  assert.equal(unsupported, 1)
  assert.deepEqual(doc.analysis, { type: 'custom', params: '.control\nrun\nprint v(out)\n.endc\n.OP' })
  assert.deepEqual(doc.nodes.filter(({ data }) => data.kind === 'resistor').map(({ data }) => data.ref), ['R1'])
})

test('schematic descriptions round-trip as comments before the netlist body', () => {
  const doc = { ...converter.netlistToSchematic(samples.buildSampleNetlist('inv2Pulse')), title: '説明付き回路' }
  const notes = ['動作確認用', '', '  入力は矩形波  ', 'GA_IO OUT 0 scratch', '.end', 'GA_WIRED_BULK U1']
  const description = '動作確認用\r\n\r\n  入力は矩形波  \rGA_IO OUT 0 scratch\u2028.end\u001cGA_WIRED_BULK U1'
  const generated = netlist.schematicToNetlist({ ...doc, description })
  const [title, ...body] = netlist.schematicToNetlist(doc).split('\n')
  assert.deepEqual(generated.split('\n'), [
    title, ...notes.map((note) => note ? '* Description: ' + note : '* Description:'), ...body,
  ])
  assert.equal(converter.netlistToSchematic(generated.replaceAll('\n', '\r\n')).description, notes.join('\n'))
  assert.equal(converter.netlistToSchematic([title, ...body].join('\n')).description, undefined)
})

test('the SPICE appendix round-trips in version 3 and is inserted before the analysis comments', () => {
  const schematic = converter.netlistToSchematic(samples.buildSampleNetlist('inv2Pulse'))
  const doc = { ...parseSchematicFile(serializeSchematic(schematic)),
    spiceAppendix: '* 測定\r\n.meas tran vpeak MAX v(n3)\r\n\r\n.control\r\nrun\r\nwrite out.raw\r\n.endc' }
  const serialized = serializeSchematic(doc)
  assert.equal(JSON.parse(serialized).version, 3)
  assert.deepEqual(parseSchematicFile(serialized), doc)
  assert.throws(() => parseSchematicFile(JSON.stringify({ ...JSON.parse(serialized), version: 2 })), SchematicFileError)
  assert.throws(() => serializeSchematic({ ...doc, spiceAppendix: 42 }), SchematicFileError)

  const generated = netlist.schematicToNetlist(doc) + '* external footer\n'
  const { body, end } = netlist.splitNetlistEnd(generated)
  assert.match(body, /^\.ends\b/im)
  assert.equal(end, '.end\n* external footer\n')
  const withEdits = netlist.netlistWithSpiceAppendix(generated, doc.spiceAppendix)
  const { body: withEditsBody, end: withEditsEnd } = netlist.splitNetlistEnd(withEdits)
  assert.ok(withEditsBody.startsWith(body.slice(0, body.indexOf('*** Analysis'))))
  assert.match(withEditsBody, /\* 測定\n\.meas tran vpeak MAX v\(n3\)\n\n\.control\nrun\nwrite out\.raw\n\.endc\n/)
  assert.equal(withEditsEnd, end)
  assert.match(withEdits, /\n\n\*\*\* SPICE appendix\n/)
  assert.match(withEdits, /\n\*\*\* End of SPICE appendix\n\n\*\*\* Analysis\n\.tran [^\n]+\n\*\*\* End of analysis\n\.end\n/)
  const extracted = { netlist: generated, appendix: doc.spiceAppendix.replaceAll('\r\n', '\n') }
  assert.deepEqual(netlist.extractSpiceAppendix(withEdits), extracted)
  const legacyBlock = '*** User edits\n' + extracted.appendix + '\n*** End of user edits\n'
  const legacyBody = body.replace(/^\*\*\* (?:Analysis|End of analysis)\n/gm, '')
  const legacy = { ...extracted, netlist: legacyBody + end }
  assert.deepEqual(netlist.extractSpiceAppendix(legacyBody + '\n' + legacyBlock + '\n' + end), legacy)
  assert.deepEqual(netlist.extractSpiceAppendix(legacyBody + legacyBlock + end), legacy)
  assert.deepEqual(netlist.extractSpiceAppendix(withEdits.replace('SPICE appendix', 'User edits').replace('End of SPICE appendix', 'End of user edits')), extracted)
  const manual = netlist.netlistWithSpiceAppendix('* Manual deck\n.op', '.param x=1')
  assert.match(manual, /\*\*\* SPICE appendix\n\.param x=1\n\*\*\* End of SPICE appendix\n\n\.op\n\.end\n$/)
  assert.deepEqual(netlist.extractSpiceAppendix(manual), { netlist: '* Manual deck\n.op\n.end\n', appendix: '.param x=1' })
  assert.throws(() => netlist.assertValidSpiceAppendix(' .END ; end'), /\.end/)
})

test('the empty SPICE appendix can be filled from the netlist editor', () => {
  const source = samples.buildSampleNetlist('inv2Pulse')
  const blank = netlist.netlistWithSpiceAppendix(source)
  const emptySection = '*** SPICE appendix\n\n*** End of SPICE appendix'
  assert.ok(blank.includes(emptySection + '\n\n*** Analysis\n'))
  assert.deepEqual(netlist.extractSpiceAppendix(blank), { netlist: source, appendix: '' })

  const addition = '.param load=100f'
  const edited = blank.replace(emptySection, emptySection.replace('\n\n', '\n' + addition + '\n'))
  const schematic = converter.netlistToSchematic(edited)
  assert.equal(schematic.spiceAppendix, addition)
  assert.equal(schematic.analysis.type, 'tran')
  assert.equal(netlist.netlistWithSpiceAppendix(''), '')
})

test('waveform labels and bulk wiring comments precede the appendix and analysis', () => {
  const source = samples.buildSampleNetlist('inv2Pulse')
  const doc = converter.netlistToSchematic(source)
  const labelled = netlist.netlistWithWaveformLabels(source, doc)
  assert.match(labelled, /\* GA_LABEL n3 n3\n\n\*\*\* Analysis\n/)
  const legacy = source + '\n* GA_LABEL n3 OUT off\n* GA_WIRED_BULK U1\n'
  const displayed = netlist.netlistWithSpiceAppendix(legacy)
  assert.match(displayed, /\* GA_LABEL n3 OUT off\n\* GA_WIRED_BULK U1\n\n\*\*\* SPICE appendix\n/)
  assert.match(displayed, /\*\*\* End of SPICE appendix\n\n\*\*\* Analysis\n\.tran [^\n]+\n\*\*\* End of analysis\n\.end\s*$/)
  assert.equal(netlistSignals.readNetlistSignals(displayed).labels.get('n3').showWaveform, false)
})

test('direct analysis and the preceding SPICE appendix survive JSON and SPICE round-trips', () => {
  const schematic = converter.netlistToSchematic(samples.buildSampleNetlist('inv2Pulse'))
  const doc = {
    ...parseSchematicFile(serializeSchematic(schematic)),
    spiceAppendix: 'Cload n3 0 100f\n.param stop=1.8',
    analysis: { type: 'custom', params: '* DC transfer\n.dc V1 0 {stop} 1m\n\n.meas dc mid MAX v(n3)' },
  }
  const saved = JSON.parse(serializeSchematic(doc))
  assert.equal(saved.version, 3)
  assert.throws(() => parseSchematicFile(JSON.stringify({ ...saved, version: 2 })), SchematicFileError)
  const restored = parseSchematicFile(JSON.stringify(saved))
  assert.deepEqual(restored, doc)
  const source = netlist.schematicToNetlist(restored)
  const text = netlist.netlistWithSpiceAppendix(source, restored.spiceAppendix)
  assert.match(text, /\*\*\* End of SPICE appendix\n\n\*\*\* Analysis\n\* DC transfer\n\.dc /)
  assert.match(text, /\.meas dc mid MAX v\(n3\)\n\*\*\* End of analysis\n\.end\n$/)
  assert.doesNotMatch(text, /^\.tran /m)
  assert.deepEqual(netlist.extractSpiceAppendix(text), { netlist: source, appendix: doc.spiceAppendix })
  const imported = converter.netlistToSchematic(text, { skipTitle: true })
  assert.deepEqual(imported.analysis, doc.analysis)
  assert.equal(imported.spiceAppendix, doc.spiceAppendix)
  assert.ok(imported.nodes.every(({ data }) => data.ref !== 'Cload'))
  assert.throws(() => netlist.schematicToNetlist({ ...doc, analysis: { type: 'custom', params: '.end' } }), /\.end/)

  const unmarked = source.replace(/^\*\*\* (?:Analysis|End of analysis)\n/gm, '')
  assert.deepEqual(converter.netlistToSchematic(unmarked).analysis, {
    type: 'custom', params: '.dc V1 0 {stop} 1m\n.meas dc mid MAX v(n3)',
  })
})

test('netlist import chooses a preset only when it represents the whole analysis', () => {
  const doc = converter.netlistToSchematic(samples.buildSampleNetlist('inv2Pulse'))
  const cases = [
    ['.tran 1p 10n', { type: 'tran', params: '1p 10n' }],
    ['.AC dec 10 1 1meg', { type: 'ac', params: 'dec 10 1 1meg' }],
    ['.OP', { type: 'op', params: '' }],
    ['.tran 1p 10n\n.meas tran peak MAX v(n3)', { type: 'custom', params: '.tran 1p 10n\n.meas tran peak MAX v(n3)' }],
    ['.dc V1 0 1.8 1m', { type: 'custom', params: '.dc V1 0 1.8 1m' }],
    ['', { type: 'custom', params: '' }],
  ]
  for (const [commands, expected] of cases) {
    const source = netlist.schematicToNetlist({ ...doc, analysis: { type: 'custom', params: commands } })
    assert.deepEqual(converter.netlistToSchematic(source).analysis, expected)
  }

  const source = netlist.schematicToNetlist(doc)
  const oldHeading = source.replace('*** Analysis\n', '*** Analysis (.tran)\n')
  assert.deepEqual(converter.netlistToSchematic(oldHeading).analysis, doc.analysis)
  const extra = '.meas tran peak MAX v(n3)'
  const withExtra = source.replace(/^\.end$/m, extra + '\n.end')
  assert.deepEqual(converter.netlistToSchematic(withExtra).analysis, {
    type: 'custom', params: `.tran ${doc.analysis.params}\n${extra}`,
  })
})

test('a connected label is case-insensitive, and distinct labels on the same wire are rejected', () => {
  const make = (id, kind, value) => ({ id, type: kind, position: { x: 0, y: 0 }, data: { kind, ref: id, value } })
  const doc = {
    ...document(), nodes: [make('R1', 'resistor', '1k'), make('L1', 'net_label', 'OUT'), make('L2', 'net_label', 'out')],
    edges: ['L1', 'L2'].map((source) => ({ id: source, source, sourceHandle: 'pin', target: 'R1', targetHandle: 'a' })),
  }
  assert.match(netlist.schematicToNetlist(doc), /^R1 OUT /m)
  doc.nodes[2].data.value = 'Scope'
  assert.throws(() => netlist.schematicToNetlist(doc), /OUT.*Scope/)
})

test('a label can start hidden without losing its voltage or its name', () => {
  const make = (id, kind, value, showWaveform) => ({
    id, type: kind, position: { x: 0, y: 0 }, data: { kind, ref: id, value, showWaveform },
  })
  const doc = {
    ...document(),
    nodes: [make('R1', 'resistor', '1k'), make('L1', 'net_label', 'OUT'),
      make('L2', 'net_label', 'out', false), make('L3', 'net_label', 'IN'), make('L4', 'net_label', 'open', false)],
    edges: [['L1', 'a'], ['L2', 'a'], ['L3', 'b']].map(([source, targetHandle]) => ({
      id: source, type: 'wire', source, sourceHandle: 'pin', target: 'R1', targetHandle,
    })),
  }
  const saved = serializeSchematic(doc)
  assert.equal(JSON.parse(saved).version, 3)
  const restored = parseSchematicFile(saved)
  assert.equal(restored.nodes[2].data.showWaveform, false)
  const generated = netlist.schematicToNetlist(restored)
  assert.match(generated, /^\* GA_LABEL out OUT off$/m)
  assert.match(generated, /^\* GA_LABEL open open open off$/m)
  const imported = converter.netlistToSchematic(generated)
  assert.ok(imported.nodes.some(({ data }) => data.netName === 'OUT' && data.showWaveform === false))
  const names = ['time', 'v(out)', 'v(in)']
  const data = names.map((name, i) => ({ name, type: i === 0 ? 'time' : 'voltage', values: [0, 1] }))
  const plot = waveform.resultToWaveform({ variableNames: names, numPoints: 2, dataType: 'real', data }, netlistSignals.readNetlistSignals(generated))
  assert.deepEqual(plot.traces.map((trace) => [trace.name, trace.initiallyVisible]), [['v(OUT)', false], ['v(IN)', true]])
})

test('edited and imported netlists draw declared labels and keep unlabelled networks connected', () => {
  const source = [
    '* Named nets',
    'V1 Drive 0 dc 1.8',
    'R1 Drive Shared 1k',
    ...Array.from({ length: 30 }, (_, i) => `R${i + 2} shared load${i + 1} 2k`),
    '* GA_LABEL drive IN off',
    '* GA_LABEL load1 OUT',
    '* GA_LABEL loose Spare open off',
    '.tran 1p 10n',
    '.end',
  ].join('\n')
  const imported = converter.netlistToSchematic(source, { onlyDeclaredLabels: true })
  const doc = parseSchematicFile(serializeSchematic(imported))
  const labels = doc.nodes.filter(({ data }) => data.kind === 'net_label')
  assert.deepEqual(new Set(labels.map(({ data }) => data.netName)), new Set(['IN', 'OUT', 'Spare']))
  assert.ok(labels.filter(({ data }) => data.netName === 'IN').every(({ data }) => data.showWaveform === false))
  assert.equal(labels.find(({ data }) => data.netName === 'OUT').data.showWaveform, undefined)
  const spare = labels.find(({ data }) => data.netName === 'Spare')
  assert.equal(spare.data.showWaveform, false)
  assert.ok(!doc.edges.some(({ source, target }) => source === spare.id || target === spare.id))

  const byId = new Map(doc.nodes.map((node) => [node.id, node]))
  const sharedEdges = doc.edges.filter((edge) => {
    const a = byId.get(edge.source).data.importedNetNames?.[edge.sourceHandle]
    const b = byId.get(edge.target).data.importedNetNames?.[edge.targetHandle]
    return a === 'Shared' && b === 'Shared'
  })
  const crossRow = sharedEdges.find(({ source, target }) => byId.get(source).position.y !== byId.get(target).position.y)
  assert.ok(crossRow)
  assert.equal(sharedEdges.length, 30)

  const generated = netlist.schematicToNetlist(doc)
  assert.match(generated, /^R1 Drive Shared 1k$/m)
  assert.match(generated, /^R2 Shared load1 2k$/m)
  assert.match(generated, /^R31 Shared load30 2k$/m)
  assert.match(generated, /^\* GA_LABEL drive IN off$/m)
  assert.match(generated, /^\* GA_LABEL load1 OUT$/m)
  assert.match(generated, /^\* GA_LABEL loose Spare open off$/m)
  assert.doesNotMatch(generated, /^\* GA_LABEL shared /mi)

  const disconnected = netlist.schematicToNetlist({ ...doc, edges: doc.edges.filter(({ id }) => id !== crossRow.id) })
  const branches = new Set([...disconnected.matchAll(/^R(?:[2-9]|[1-3]\d) (\S+) load\d+ 2k$/gm)].map((match) => match[1]))
  assert.equal(branches.size, 2)
  assert.ok(branches.has('Shared'))
})

test('netlist edits keep existing block positions, orientations and equivalent wiring', () => {
  const source = '* Layout edit\nR1 in mid 1k\nR2 mid 0 2k\n.tran 1p 10n\n.end\n'
  const parse = (text) => converter.netlistToSchematic(text, { onlyDeclaredLabels: true })
  const current = parse(source)
  const r1 = current.nodes.find(({ data }) => data.ref === 'R1')
  const oldId = r1.id
  r1.id = 'manual-resistor'
  r1.position = { x: 620, y: -270 }
  r1.data.rotation = 270
  r1.data.flip = true
  current.edges = current.edges.map((edge) => ({
    ...edge,
    id: 'manual-' + edge.id,
    source: edge.source === oldId ? r1.id : edge.source,
    target: edge.target === oldId ? r1.id : edge.target,
  }))
  const editedText = source.replace('R1 in mid 1k', 'r1 in mid 4k').replace('.tran 1p 10n', '.tran 2p 20n')
  const incoming = parse(editedText)
  const result = layout.preserveNetlistLayout(incoming, current)
  const block = result.nodes.find(({ data }) => data.ref === 'r1')
  assert.equal(block.id, r1.id)
  assert.deepEqual(block.position, r1.position)
  assert.equal(block.data.rotation, 270)
  assert.equal(block.data.flip, true)
  assert.equal(block.data.value, '4k')
  assert.equal(result.analysis.params, '2p 20n')
  assert.equal(result.edges, current.edges)
  assert.match(netlist.schematicToNetlist(result), /^r1 in mid 4k$/m)
  assert.notDeepEqual(incoming.nodes.find(({ data }) => data.ref === 'r1').position, r1.position)

  const withoutR1 = layout.preserveNetlistLayout(parse(source.replace('R1 in mid 1k\n', '')), current)
  const restored = layout.preserveNetlistLayout(incoming, withoutR1, current)
  assert.deepEqual(restored.nodes.find(({ id }) => id === r1.id).position, r1.position)
  assert.equal(restored.nodes.find(({ id }) => id === r1.id).data.rotation, 270)

  const rewired = parse(source.replace('R1 in mid 1k', 'R1 in different 1k'))
  const { nodes, edges } = layout.preserveNetlistLayout(rewired, current)
  assert.deepEqual(nodes.find(({ id }) => id === r1.id).position, r1.position)
  assert.match(netlist.schematicToNetlist({ ...rewired, nodes, edges }), /^R1 in different 1k$/m)

  const withNewBlock = parse(source.replace('.tran', 'R3 mid 0 3k\n.tran'))
  const automaticPosition = withNewBlock.nodes.find(({ data }) => data.ref === 'R3').position
  const occupied = { ...current, nodes: current.nodes.map((node) =>
    node.id === r1.id ? { ...node, position: automaticPosition } : node) }
  const placed = layout.preserveNetlistLayout(withNewBlock, occupied)
  assert.deepEqual(placed.nodes.find(({ id }) => id === r1.id).position, automaticPosition)
  assert.notDeepEqual(placed.nodes.find(({ data }) => data.ref === 'R3').position, automaticPosition)
})

test('probe and label names are preserved while SPICE uses distinct safe nodes', () => {
  const make = (id, kind, value) => ({ id, type: kind, position: { x: 0, y: 0 }, data: { kind, ref: id, value } })
  const doc = {
    ...document(),
    nodes: [
      make('IP1', 'current_probe', ''), make('R1', 'resistor', '1k'), make('V1', 'voltage_dc', '1.2'),
      make('IN', 'net_label', '入力'), make('OUT', 'net_label', '出力'), make('G', 'ground', '0'),
    ],
    edges: [
      ['V1', 'a', 'IP1', 'a'], ['IP1', 'b', 'R1', 'a'], ['IN', 'pin', 'IP1', 'a'],
      ['OUT', 'pin', 'IP1', 'b'], ['V1', 'b', 'G', 'pin'], ['R1', 'b', 'G', 'pin'],
    ].map(([source, sourceHandle, target, targetHandle], i) => ({ id: 'wire' + i, source, sourceHandle, target, targetHandle })),
  }
  const json = JSON.parse(serializeSchematic(doc))
  assert.equal(json.version, 3)
  assert.throws(() => parseSchematicFile(JSON.stringify({ ...json, version: 2 })), SchematicFileError)
  const generated = netlist.schematicToNetlist(parseSchematicFile(JSON.stringify(json)))
  const [, input, output] = /^VIP1 (\w+) (\w+) 0$/m.exec(generated)
  assert.notEqual(input, output)
  const signals = netlistSignals.readNetlistSignals(generated)
  assert.equal(signals.labels.get(input).name, '入力')
  assert.equal(signals.labels.get(output).name, '出力')
  assert.equal(signals.probes.get('vip1'), 'IP1')
  doc.nodes[0].data.rotation = 90
  doc.nodes[0].data.flip = true
  assert.equal(netlist.schematicToNetlist(parseSchematicFile(serializeSchematic(doc))), generated)
  const imported = converter.netlistToSchematic(generated)
  assert.ok(imported.nodes.some((node) => node.data.kind === 'current_probe' && node.data.ref === 'IP1'))
  assert.ok(imported.nodes.some((node) => node.data.netName === '出力'))
  const names = ['time', 'v(' + output + ')', 'v(other)', 'i(v1)', 'i(vip1)']
  const data = names.map((name, i) => ({
    name, type: i === 0 ? 'time' : i < 3 ? 'voltage' : 'current',
    values: [[0, 1], [1.2, 1.2], [0, 1], [1, 2], [0.0012, 0.0012]][i],
  }))
  const plot = waveform.resultToWaveform({ variableNames: names, numPoints: 2, dataType: 'real', data }, signals)
  assert.deepEqual(plot.traces.map((trace) => [trace.name, trace.initiallyVisible]), [
    ['v(出力)', true], ['v(other)', false], ['I(IP1)', true],
  ])
  assert.deepEqual(plot.missing, [{ name: 'v(入力)', open: false }])
  assert.equal(waveform.formatSiValue(-0.0012, 'A'), '-1.2 mA')

  doc.edges.push({ id: 'bypass', source: 'IP1', sourceHandle: 'a', target: 'IP1', targetHandle: 'b' })
  assert.throws(() => netlist.schematicToNetlist(doc), /入力.*出力/)
  doc.edges.splice(3, 1)
  assert.throws(() => netlist.schematicToNetlist(doc), /IP1/)
})

test('generated netlists use fixed bulk rails and restore open pins when imported', () => {
  const makeNode = (kind, ref, value) => ({
    id: ref, type: kind, position: { x: 0, y: 0 }, data: { kind, ref, value },
  })
  const doc = {
    title: 'Bulk connections',
    analysis: { type: 'op', params: '' },
    nodes: [makeNode('nmos', 'U1', 'NMOS'), makeNode('pmos', 'U2', 'PMOS'),
      makeNode('pmos', 'U3', 'PMOS'), makeNode('nmos', 'U4', 'NMOS'),
      makeNode('vdd', 'VDD', '1.8'), makeNode('net_label', 'Body', 'BIAS')],
    edges: [
      { id: 'explicit-vdd', source: 'U3', sourceHandle: 'bulk', target: 'VDD', targetHandle: 'pin' },
      { id: 'explicit-bias', source: 'U4', sourceHandle: 'bulk', target: 'Body', targetHandle: 'pin' },
    ],
  }
  const generated = netlist.schematicToNetlist(doc)
  assert.match(generated, /^XU1 \S+ \S+ \S+ 0 NMOS$/m)
  assert.match(generated, /^XU2 \S+ \S+ \S+ VDD PMOS$/m)
  assert.match(generated, /^XU4 \S+ \S+ \S+ BIAS NMOS$/m)
  assert.match(netlist.netlistWithBulkWiring(generated, doc), /^\* GA_WIRED_BULK U3 U4$/m)
  const bulkPins = (deck) => new Set(converter.netlistToSchematic(deck).edges.flatMap((edge) => [
    ...(edge.sourceHandle === 'bulk' ? [edge.source] : []),
    ...(edge.targetHandle === 'bulk' ? [edge.target] : []),
  ]))
  assert.deepEqual(bulkPins(generated), new Set(['n_U3', 'n_U4']))
  const edited = generated.replace(/^(XU2 \S+ \S+ \S+) VDD PMOS$/m, '$1 0 PMOS')
  assert.ok(bulkPins(edited).has('n_U2'))
})

test('parallel blocks expand to unique instances and stay grouped after saving or editing the netlist', () => {
  const makeNode = (kind, ref, parallelCount) => ({
    id: ref, type: kind, position: { x: 0, y: 0 }, data: { kind, ref, value: '1p', parallelCount },
  })
  const doc = {
    title: 'Parallel devices',
    analysis: { type: 'op', params: '' },
    nodes: [makeNode('moscap', 'U1', 3), makeNode('nmos', 'u1-2'), makeNode('capacitor', 'C1', 2)],
    edges: [],
  }
  const restored = parseSchematicFile(serializeSchematic(doc))
  const generated = netlist.schematicToNetlist(restored)
  assert.match(generated, /^\* GA_PARALLEL VSS XU1 XU1-3 XU1-4$/m)
  const [moscap, second, third] = generated.match(/^XU1(?:-3|-4)? .* MOSCAP$/gm)
  assert.match(moscap, /^XU1 \S+ \S+ 0 MOSCAP$/)
  assert.equal(second, moscap.replace('XU1 ', 'XU1-3 '))
  assert.equal(third, moscap.replace('XU1 ', 'XU1-4 '))
  assert.match(generated, /^C1 (\S+ \S+ 1p)\nC1-2 \1$/m)

  const imported = converter.netlistToSchematic(generated)
  const importedMoscap = imported.nodes.find(({ data }) => data.kind === 'moscap')
  assert.equal(importedMoscap.data.parallelCount, 3)
  assert.equal(imported.nodes.find(({ data }) => data.kind === 'capacitor').data.parallelCount, 2)
  assert.ok(!imported.edges.some((edge) => edge.target === importedMoscap.id && edge.targetHandle === 'vss' ||
    edge.source === importedMoscap.id && edge.sourceHandle === 'vss'))
  const manuallyChanged = generated.replace(third, third.replace(/^(\S+ )\S+/, '$1different'))
  assert.equal(converter.netlistToSchematic(manuallyChanged).nodes.filter(({ data }) => data.kind === 'moscap').length, 3)
})

test('empty and unfinished schematics can be saved without generating a netlist', () => {
  for (const type of ['tran', 'ac', 'op', 'custom']) {
    const doc = { title: '', analysis: { type, params: '' }, nodes: [], edges: [] }
    assert.deepEqual(parseSchematicFile(serializeSchematic(doc)), doc)
  }
})

test('temporary editor state and arbitrary React Flow options are not restored', () => {
  const doc = document()
  Object.assign(doc.nodes[0], { selected: true, dragging: true, measured: { width: 10 }, hidden: true })
  Object.assign(doc.edges[0], { selected: true, hidden: true, style: { display: 'none' } })
  const restored = parseSchematicFile(serializeSchematic(doc))
  assert.deepEqual(restored, document())
})

test('rejects broken, unrelated and unsupported files', () => {
  for (const text of ['{', 'null', '[]', '{}', JSON.stringify(document())]) {
    assert.throws(() => parseSchematicFile(text), SchematicFileError)
  }
  const saved = JSON.parse(serializeSchematic(document()))
  saved.version = 4
  assert.throws(() => parseSchematicFile(JSON.stringify(saved)), SchematicFileError)
})

test('rejects invalid nodes, analysis, references and pin handles without mutating input', () => {
  const mutations = [
    (d) => { d.analysis.type = 'invalid' },
    (d) => { d.analysis.params = null },
    (d) => { d.description = {} },
    (d) => { d.nodes[0].data.kind = 'unknown' },
    (d) => { d.nodes[0].type = 'inv' },
    (d) => { d.nodes[0].position.x = null },
    (d) => { d.nodes[0].data.value = {} },
    (d) => { d.nodes[0].data.flip = 'true' },
    (d) => { d.nodes[0].data.netName = [] },
    (d) => { d.nodes[0].data.padIndex = 13 },
    (d) => { d.nodes[0].data.padIndex = 1.5 },
    (d) => { d.nodes[0].data.parallelCount = 0 },
    (d) => { d.nodes[0].data.parallelCount = 1.5 },
    (d) => { d.nodes[0].data.parallelCount = 316 },
    (d) => { d.nodes.find((node) => node.data.kind === 'vdd').data.parallelCount = 2 },
    (d) => { d.nodes[1].id = d.nodes[0].id },
    (d) => { d.edges[0].source = 'missing' },
    (d) => { d.edges[0].targetHandle = 'missing' },
    (d) => { delete d.edges[0].sourceHandle },
    (d) => { d.edges.push({ ...d.edges[0] }) },
  ]
  for (const mutate of mutations) {
    const saved = JSON.parse(serializeSchematic(document()))
    mutate(saved.schematic)
    const before = structuredClone(saved)
    assert.throws(() => parseSchematicFile(JSON.stringify(saved)), SchematicFileError)
    assert.deepEqual(saved, before)
  }
})

test('filenames preserve Japanese titles and replace characters unsuitable for local files', () => {
  assert.equal(schematicFilename('回路図'), '回路図.json')
  assert.equal(schematicFilename('回路図.json'), '回路図.json')
  assert.equal(schematicFilename('回路図 (2).json'), '回路図 (2).json')
  assert.equal(schematicFilename('a/b:c\\d?'), 'a_b_c_d_.json')
  assert.equal(schematicFilename(' .. '), 'schematic.json')
})

test('downloads the complete schematic using the filename as its title without file-system access', async (t) => {
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document')
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let blob, clicked = false, removed = false, release
  const link = {
    href: '', download: '',
    click: () => { clicked = true },
    remove: () => { removed = true },
  }
  t.mock.method(URL, 'createObjectURL', (value) => { blob = value; return 'blob:schematic' })
  const revoke = t.mock.method(URL, 'revokeObjectURL', () => {})
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement: () => link,
    body: { appendChild: () => {} },
  } })
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    setTimeout: (callback) => { release = callback },
  } })
  try {
    const doc = { ...document(), description: '回路の説明\n2行目' }
    const before = structuredClone(doc)
    saveFile.downloadSchematic(doc, '自分の回路.json')
    assert.equal(link.download, '自分の回路.json')
    assert.equal(clicked, true)
    assert.equal(removed, true)
    assert.equal(blob.type, 'application/json')
    assert.deepEqual(parseSchematicFile(await blob.text()), { ...before, title: '自分の回路' })
    assert.deepEqual(doc, before)
    assert.equal(revoke.mock.callCount(), 0)
    release()
    assert.equal(revoke.mock.calls[0].arguments[0], 'blob:schematic')
  } finally {
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument)
    else delete globalThis.document
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow)
    else delete globalThis.window
  }
})
