import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
})
let resultToCsv, resultToWaveform, formatLogFrequencyTicks
try {
  const [csv, waveform] = await Promise.all([
    server.ssrLoadModule('/src/lib/waveformCsv.ts'),
    server.ssrLoadModule('/src/lib/waveform.ts'),
  ])
  resultToCsv = csv.resultToCsv
  resultToWaveform = waveform.resultToWaveform
  formatLogFrequencyTicks = waveform.formatLogFrequencyTicks
} finally {
  await server.close()
}

function result(dataType, data) {
  return { header: '', numVariables: data.length, numPoints: data[0]?.values.length ?? 0,
    variableNames: data.map((s) => s.name), dataType, data }
}

test('transient CSV includes the time axis, units, constant rails and all unrounded data points', () => {
  const data = result('real', [
    { name: 'time', type: 'time', values: [0, 1e-12, 2e-12] },
    { name: 'v(out)', type: 'voltage', values: [0, 1.2345678901234567, -1] },
    { name: 'i(v1)', type: 'current', values: [0, -0.00001, 0.00001] },
    { name: 'v(vdd)', type: 'voltage', values: [1.8, 1.8, 1.8] },
  ])
  assert.equal(resultToCsv(data),
    'time (s),v(out) (V),i(v1) (A),v(vdd) (V)\r\n' +
    '0,0,0,1.8\r\n1e-12,1.2345678901234567,-0.00001,1.8\r\n2e-12,-1,0.00001,1.8\r\n')
})

test('a descending DC sweep plots each sample at its ascending X position and keeps CSV in sweep order', () => {
  const data = result('real', [
    { name: 'v-sweep', type: 'voltage', values: [1.8, 0.9, 0] },
    { name: 'v(out)', type: 'voltage', values: [0.9, 0.45, 0] },
    { name: 'i(vprobe)', type: 'current', values: [-0.2, 0.5, 0.7] },
  ])
  const signals = { labels: new Map(), probes: new Map([['vprobe', 'IP1']]) }
  const plot = resultToWaveform(data, signals)
  assert.deepEqual(plot.x, [0, 0.9, 1.8])
  assert.equal(plot.xUnit, 'V')
  assert.deepEqual(plot.traces.map((trace) => trace.values), [[0, 0.45, 0.9], [0.7, 0.5, -0.2]])
  assert.equal(resultToCsv(data), 'v-sweep (V),v(out) (V),i(vprobe) (A)\r\n1.8,0.9,-0.2\r\n0.9,0.45,0.5\r\n0,0,0.7\r\n')
})

test('AC CSV preserves real and imaginary components instead of reducing them to magnitude', () => {
  const data = result('complex', [
    { name: 'frequency', type: 'frequency', values: [{ real: 100, img: 0 }, { real: 1000, img: 0 }] },
    { name: 'v(out)', type: 'voltage', values: [{ real: 3, img: -4 }, { real: 0, img: 2 }] },
  ])
  assert.equal(resultToCsv(data),
    'frequency.real (Hz),frequency.imag (Hz),v(out).real (V),v(out).imag (V)\r\n' +
    '100,0,3,-4\r\n1000,0,0,2\r\n')
})

test('CSV selection follows the raw series behind visible labels and probes', () => {
  const data = result('complex', [
    { name: 'frequency', type: 'frequency', values: [{ real: 100, img: 0 }, { real: 1000, img: 0 }] },
    { name: 'v(input)', type: 'voltage', values: [{ real: 1, img: 0 }, { real: 1, img: 0 }] },
    { name: 'i(vbias)', type: 'current', values: [{ real: 1e-3, img: 0 }, { real: 1e-3, img: 0 }] },
    { name: 'v(sense)', type: 'voltage', values: [{ real: 3, img: -4 }, { real: 0, img: 2 }] },
    { name: 'i(vprobe)', type: 'current', values: [{ real: 0.001, img: 0 }, { real: 0, img: 0.002 }] },
  ])
  const signals = {
    labels: new Map([['sense', { name: 'OUT', showWaveform: true, open: false }]]),
    probes: new Map([['vprobe', 'IP1']]),
  }
  const plot = resultToWaveform(data, signals)
  const shown = plot.traces.filter((trace) => trace.initiallyVisible)
  assert.deepEqual(shown.map((trace) => trace.name), ['v(OUT)', 'I(IP1)'])
  assert.equal(resultToCsv(data, new Set([plot.axisIndex, ...shown.map((trace) => trace.sourceIndex)])),
    'frequency.real (Hz),frequency.imag (Hz),v(sense).real (V),v(sense).imag (V),i(vprobe).real (A),i(vprobe).imag (A)\r\n' +
    '100,0,3,-4,0.001,0\r\n1000,0,0,2,0,0.002\r\n')
  assert.equal(resultToCsv(data, new Set()), '')
})

test('AC waveforms use real frequencies and convert voltage and probe current to magnitude, dB and degrees', () => {
  const data = result('complex', [
    { name: 'frequency', type: 'frequency', values: [{ real: 100, img: 1 }, { real: 1000, img: 0 }] },
    { name: 'v(out)', type: 'voltage', values: [{ real: 3, img: -4 }, { real: 0, img: 0 }] },
    { name: 'i(vsense)', type: 'current', values: [{ real: 0, img: 0.001 }, { real: -1, img: 0 }] },
  ])
  const signals = { labels: new Map(), probes: new Map([['vsense', 'IP1']]) }
  const plot = resultToWaveform(data, signals)
  assert.deepEqual(plot.x, [100, 1000])
  assert.equal(plot.ac.canUseLogFrequency, true)
  const [voltage, current] = plot.traces
  assert.deepEqual(voltage.values, [5, 0])
  assert.deepEqual(voltage.ac.decibels, [20 * Math.log10(5), null])
  assert.ok(Math.abs(voltage.ac.phase[0] - (-53.130102354156)) < 1e-9)
  assert.equal(voltage.ac.phase[1], null)
  assert.equal(current.name, 'I(IP1)')
  assert.deepEqual(current.ac.decibels, [-60, 0])
  assert.deepEqual(current.ac.phase, [90, 180])

  data.data[0].values[0].real = 0
  assert.equal(resultToWaveform(data, signals).ac.canUseLogFrequency, false)
})

test('log-frequency ticks keep skipped labels blank and use the SI prefix of each frequency', () => {
  assert.deepEqual(formatLogFrequencyTicks([1e4, null, 1e5, null, 1e6, 2e6]),
    ['10 kHz', '', '100 kHz', '', '1 MHz', '2 MHz'])
  assert.deepEqual(formatLogFrequencyTicks([5e5, null, 1e6, 2e6]),
    ['500 kHz', '', '1 MHz', '2 MHz'])
})

test('signal names with commas, quotes, newlines and Japanese text are preserved and escaped', () => {
  const data = result('real', [
    { name: 'v(入力,出力)', type: 'voltage', values: [1] },
    { name: 'a"b\nc', type: 'unknown', values: [2] },
  ])
  assert.equal(resultToCsv(data), '"v(入力,出力) (V)","a""b\nc"\r\n1,2\r\n')
})

test('missing or non-finite values stay empty without shifting columns or losing later points', () => {
  const data = result('real', [
    { name: 'time', type: 'time', values: [0, 1] },
    { name: 'signal', type: 'unknown', values: [NaN, Infinity, 4] },
  ])
  assert.equal(resultToCsv(data), 'time (s),signal\r\n0,\r\n1,\r\n,4\r\n')
  assert.equal(resultToCsv(result('real', [])), '')
})
