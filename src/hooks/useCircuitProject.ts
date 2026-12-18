import { useCallback, useRef, useState } from 'react'
import type { SchematicDocument } from '../schematic/types'
import { DEFAULT_SCHEMATIC, EMPTY_SCHEMATIC } from '../schematic/defaultSchematic'
import { buildSampleNetlist, DEFAULT_NETLIST, sampleNetlistToSchematic, type SampleId } from '../samples/circuits'
import { netlistToSchematic } from '../schematic/netlistToSchematic'
import { preserveNetlistLayout } from '../schematic/preserveNetlistLayout'
import { assertValidSpiceAppendix, extractSpiceAppendix, hasSchematicComponents, netlistWithBulkWiring, netlistWithSpiceAppendix, netlistWithWaveformLabels, schematicToNetlist } from '../schematic/netlist'
import { schematicTitle, serializeSchematic } from '../schematic/file'
import type { DesignTab } from '../components/DesignPane'

/** 回路図の編集を取り消し履歴に積むときの情報 */
export type SchematicUndoPoint = {
  /** この編集の直前の回路図（取り消すとここへ戻る） */
  before: SchematicDocument
  /** 同じキーの編集が続けて来たら 1 手にまとめる（プロパティ入力の 1 文字ごと等） */
  mergeKey?: string
}

const UNDO_LIMIT = 100
const MERGE_MS = 1000
const INITIAL_NETLIST = netlistWithWaveformLabels(DEFAULT_NETLIST, DEFAULT_SCHEMATIC)

/** 空の回路図は空文字列、部品があっても生成できない回路図は null。 */
function netlistOf(doc: SchematicDocument): string | null {
  try {
    return netlistWithBulkWiring(schematicToNetlist(doc), doc)
  } catch {
    return hasSchematicComponents(doc) ? null : ''
  }
}

export function useCircuitProject(initialTitle: string) {
  const [schematic, setSchematicState] = useState<SchematicDocument>(() => ({ ...DEFAULT_SCHEMATIC, title: initialTitle }))
  const [initialSnapshot] = useState(() => ({
    file: serializeSchematic(schematic),
    netlist: netlistOf(schematic),
  }))
  const [netlist, setNetlist] = useState(INITIAL_NETLIST)
  const [backendNetlist, setBackendNetlist] = useState(INITIAL_NETLIST)
  const [designTab, setDesignTab] = useState<DesignTab>('schematic')
  const [schematicEdited, setSchematicEdited] = useState(false)
  const [netlistUnparsed, setNetlistUnparsed] = useState(false)
  // ファイルを読み込んだときにブロック図を表示し直す合図
  const [importRevision, setImportRevision] = useState(0)
  const [projectRevision, setProjectRevision] = useState(0)

  // 取り消し／やり直しとファイル保存は最新の回路図に対して行う。
  const schematicRef = useRef(schematic)
  const netlistEditStart = useRef<SchematicDocument | null>(null)
  const savedSchematic = useRef(initialSnapshot.file)
  const netlistBeforeEdits = useRef(INITIAL_NETLIST)
  const editedNetlist = useRef(false)
  // 最後にネットリストを読み込んだか更新した時点の回路図を基準にする。
  // 手書きネットリストの書式や React Flow の寸法通知は回路図の編集に数えない。
  const schematicBaseline = useRef(initialSnapshot.netlist)
  const updateSchematicEdited = useCallback((doc: SchematicDocument, edited = false) => {
    const generated = netlistOf(doc)
    const changed = generated !== schematicBaseline.current
    setSchematicEdited((previous) => changed || (generated === null && (edited || previous)))
  }, [])
  const resetSchematicBaseline = useCallback((doc: SchematicDocument) => {
    schematicBaseline.current = netlistOf(doc)
    setSchematicEdited(false)
  }, [])
  const history = useRef({
    past: [] as SchematicDocument[],
    future: [] as SchematicDocument[],
    lastKey: undefined as string | undefined,
    lastAt: 0,
  })

  const setSchematic = useCallback((doc: SchematicDocument) => {
    schematicRef.current = doc
    setSchematicState(doc)
  }, [])

  /** ネットリストから作り直した回路図には、それ以前の編集を戻せない */
  const resetHistory = useCallback(() => {
    history.current = { past: [], future: [], lastKey: undefined, lastAt: 0 }
  }, [])

  const onSchematicChange = useCallback(
    (doc: SchematicDocument, undo?: SchematicUndoPoint) => {
      if (undo) {
        const h = history.current
        const now = Date.now()
        const merge =
          undo.mergeKey !== undefined &&
          undo.mergeKey === h.lastKey &&
          now - h.lastAt < MERGE_MS
        if (!merge) {
          h.past.push(undo.before)
          if (h.past.length > UNDO_LIMIT) h.past.shift()
        }
        h.future = []
        h.lastKey = undo.mergeKey
        h.lastAt = now
      }
      setSchematic(doc)
      updateSchematicEdited(doc, Boolean(undo))
    },
    [setSchematic, updateSchematicEdited],
  )

  const stepHistory = useCallback(
    (from: 'past' | 'future') => {
      const h = history.current
      const doc = h[from].pop()
      if (!doc) return
      h[from === 'past' ? 'future' : 'past'].push(schematicRef.current)
      h.lastKey = undefined
      setSchematic(doc)
      updateSchematicEdited(doc, true)
    },
    [setSchematic, updateSchematicEdited],
  )
  const undoSchematic = useCallback(() => stepHistory('past'), [stepHistory])
  const redoSchematic = useCallback(() => stepHistory('future'), [stepHistory])

  const beginNetlistEdit = useCallback(() => {
    netlistEditStart.current = schematicRef.current
  }, [])

  const onNetlistChange = useCallback(
    (value: string) => {
      const section = extractSpiceAppendix(value)
      const source = section?.netlist ?? value
      const spiceAppendix = section?.appendix || undefined
      setNetlist(source)
      editedNetlist.current = source !== netlistBeforeEdits.current
      const imported = netlistToSchematic(source, { onlyDeclaredLabels: true })
      setBackendNetlist(imported ? netlistWithWaveformLabels(source, imported) : source)
      setNetlistUnparsed(!imported)
      if (imported) {
        const before = schematicRef.current
        const doc = { ...imported, title: before.title, description: imported.description ?? before.description, spiceAppendix }
        setSchematic(preserveNetlistLayout(doc, before, netlistEditStart.current ?? before))
        resetHistory()
      } else if (schematicRef.current.spiceAppendix !== spiceAppendix) {
        setSchematic({ ...schematicRef.current, spiceAppendix })
      }
      resetSchematicBaseline(schematicRef.current)
    },
    [setSchematic, resetHistory, resetSchematicBaseline],
  )

  const saveFromSchematic = useCallback((generated: string, forBackend: string) => {
    setNetlist(generated)
    setBackendNetlist(forBackend)
    schematicBaseline.current = forBackend
    setSchematicEdited(false)
    setNetlistUnparsed(false)
    netlistBeforeEdits.current = generated
    editedNetlist.current = false
  }, [])

  const importSchematic = useCallback((doc: SchematicDocument, fileName: string) => {
    const imported = { ...doc, title: schematicTitle(fileName) }
    onSchematicChange(imported, { before: schematicRef.current })
    savedSchematic.current = serializeSchematic(imported)
    setImportRevision((r) => r + 1)
  }, [onSchematicChange])

  const noteSchematicSaved = useCallback((fileName: string) => {
    const doc = { ...schematicRef.current, title: schematicTitle(fileName) }
    savedSchematic.current = serializeSchematic(doc)
    setSchematic(doc)
    updateSchematicEdited(doc, true)
  }, [setSchematic, updateSchematicEdited])

  const getUnsavedChanges = useCallback(() => ({
    schematic: serializeSchematic(schematicRef.current) !== savedSchematic.current,
    netlist: editedNetlist.current,
  }), [])

  const openCircuit = useCallback((doc: SchematicDocument, source: string, backend = source, tab: DesignTab = 'schematic') => {
    netlistEditStart.current = null
    setSchematic(doc)
    setNetlist(source)
    setBackendNetlist(backend)
    setDesignTab(tab)
    resetHistory()
    setProjectRevision((r) => r + 1)
    resetSchematicBaseline(doc)
    setNetlistUnparsed(false)
    savedSchematic.current = serializeSchematic(doc)
    netlistBeforeEdits.current = source
    editedNetlist.current = false
  }, [setSchematic, resetHistory, resetSchematicBaseline])

  const openNetlist = useCallback((text: string, fileName: string) => {
    const normalized = text.replace(/\r\n?/g, '\n')
    const section = extractSpiceAppendix(normalized)
    const source = section?.netlist ?? normalized
    let unsupported = 0
    const imported = netlistToSchematic(source, {
      skipTitle: true,
      onlyDeclaredLabels: true,
      onUnsupportedElement: () => { unsupported += 1 },
    })
    const title = fileName.replace(/\.[^.]+$/, '') || fileName
    const doc = { ...(imported ?? EMPTY_SCHEMATIC), title, spiceAppendix: section?.appendix || undefined }
    openCircuit(doc, source, imported ? netlistWithWaveformLabels(source, doc) : source, 'netlist')
    setNetlistUnparsed(!imported || unsupported > 0)
    return { hasSchematic: Boolean(imported), unsupported }
  }, [openCircuit])

  const noteNetlistSaved = useCallback(() => {
    netlistBeforeEdits.current = netlist
    editedNetlist.current = false
  }, [netlist])

  const newCircuit = useCallback(() => openCircuit(EMPTY_SCHEMATIC, ''), [openCircuit])

  const loadSample = useCallback(
    (id: SampleId, title: string) => {
      const generated = buildSampleNetlist(id)
      const imported = sampleNetlistToSchematic(id, generated)
      if (imported) openCircuit({ ...imported, title }, netlistWithWaveformLabels(generated, imported))
    },
    [openCircuit],
  )

  const prepareSimulationNetlist = useCallback(() => {
    const doc = schematicRef.current
    assertValidSpiceAppendix(doc.spiceAppendix)
    if (!schematicEdited) return netlistWithSpiceAppendix(backendNetlist, doc.spiceAppendix)
    const generated = schematicToNetlist(doc)
    const forBackend = netlistWithBulkWiring(generated, doc)
    const simulationNetlist = netlistWithSpiceAppendix(forBackend, doc.spiceAppendix)
    saveFromSchematic(generated, forBackend)
    return simulationNetlist
  }, [backendNetlist, saveFromSchematic, schematicEdited])

  return {
    schematic,
    netlist,
    backendNetlist,
    designTab,
    schematicDirty: schematicEdited || netlistUnparsed,
    canSimulate: schematicEdited ? hasSchematicComponents(schematic) : Boolean(backendNetlist.trim()),
    prepareSimulationNetlist,
    importRevision,
    projectRevision,
    setDesignTab,
    onSchematicChange,
    undoSchematic,
    redoSchematic,
    beginNetlistEdit,
    onNetlistChange,
    saveFromSchematic,
    importSchematic,
    noteSchematicSaved,
    getUnsavedChanges,
    newCircuit,
    loadSample,
    openNetlist,
    noteNetlistSaved,
  }
}
