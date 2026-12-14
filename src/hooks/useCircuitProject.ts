import { useCallback, useRef, useState } from 'react'
import type { SchematicDocument } from '../schematic/types'
import { DEFAULT_SCHEMATIC, EMPTY_SCHEMATIC } from '../schematic/defaultSchematic'
import { buildSampleNetlist, DEFAULT_NETLIST, type SampleId } from '../samples/circuits'
import { netlistToSchematic } from '../schematic/netlistToSchematic'
import { netlistWithBulkWiring, schematicToNetlist } from '../schematic/netlist'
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

/** 回路図から生成されるネットリスト（生成できない回路図は null） */
function netlistOf(doc: SchematicDocument): string | null {
  try {
    return netlistWithBulkWiring(schematicToNetlist(doc), doc)
  } catch {
    return null
  }
}

export function useCircuitProject(initialTitle: string) {
  const [schematic, setSchematicState] = useState<SchematicDocument>(() => ({ ...DEFAULT_SCHEMATIC, title: initialTitle }))
  const [initialSnapshot] = useState(() => ({
    file: serializeSchematic(schematic),
    netlist: netlistOf(schematic),
  }))
  const [netlist, setNetlist] = useState(DEFAULT_NETLIST)
  const [backendNetlist, setBackendNetlist] = useState(DEFAULT_NETLIST)
  const [designTab, setDesignTab] = useState<DesignTab>('schematic')
  const [schematicDirty, setSchematicDirty] = useState(false)
  // ネットリストから回路図を作り直した回数（ブロック図の表示範囲を合わせ直す合図）
  const [importRevision, setImportRevision] = useState(0)
  const [projectRevision, setProjectRevision] = useState(0)

  // 取り消し／やり直しとファイル保存は最新の回路図に対して行う。
  const schematicRef = useRef(schematic)
  const savedSchematic = useRef(initialSnapshot.file)
  const netlistBeforeEdits = useRef(DEFAULT_NETLIST)
  const editedNetlist = useRef(false)
  // 最後にネットリストと揃えた時点の回路図が生成するネットリスト。
  // 未同期かどうかはネットリスト本文（サンプルはコメント付きの手書き書式）ではなく
  // これと比べる。React Flow が表示時に寸法を通知しても未同期にならない
  const syncedSchematicNetlist = useRef(initialSnapshot.netlist)
  const isDirty = useCallback(
    (doc: SchematicDocument) => netlistOf(doc) !== syncedSchematicNetlist.current,
    [],
  )
  const markSynced = useCallback((doc: SchematicDocument) => {
    syncedSchematicNetlist.current = netlistOf(doc)
    setSchematicDirty(false)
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
      setSchematicDirty(isDirty(doc))
    },
    [setSchematic, isDirty],
  )

  const stepHistory = useCallback(
    (from: 'past' | 'future') => {
      const h = history.current
      const doc = h[from].pop()
      if (!doc) return
      h[from === 'past' ? 'future' : 'past'].push(schematicRef.current)
      h.lastKey = undefined
      setSchematic(doc)
      setSchematicDirty(isDirty(doc))
    },
    [setSchematic, isDirty],
  )
  const undoSchematic = useCallback(() => stepHistory('past'), [stepHistory])
  const redoSchematic = useCallback(() => stepHistory('future'), [stepHistory])

  const onNetlistChange = useCallback(
    (value: string) => {
      setNetlist(value)
      setBackendNetlist(value)
      editedNetlist.current = value !== netlistBeforeEdits.current
      const imported = netlistToSchematic(value)
      if (imported) {
        const { title, description } = schematicRef.current
        const doc = { ...imported, title, description: imported.description ?? description }
        setSchematic(doc)
        resetHistory()
        setImportRevision((r) => r + 1)
        // 取り込んだ回路図はこのネットリストと揃っている
        markSynced(doc)
      } else {
        setSchematicDirty(true)
      }
    },
    [setSchematic, resetHistory, markSynced],
  )

  const saveFromSchematic = useCallback((generated: string, forBackend: string) => {
    setNetlist(generated)
    setBackendNetlist(forBackend)
    syncedSchematicNetlist.current = forBackend
    setSchematicDirty(false)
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
    setSchematicDirty(isDirty(doc))
  }, [isDirty, setSchematic])

  const getUnsavedChanges = useCallback(() => ({
    schematic: serializeSchematic(schematicRef.current) !== savedSchematic.current,
    netlist: editedNetlist.current,
  }), [])

  const openCircuit = useCallback((doc: SchematicDocument, source: string) => {
    setSchematic(doc)
    setNetlist(source)
    setBackendNetlist(source)
    setDesignTab('schematic')
    resetHistory()
    setProjectRevision((r) => r + 1)
    markSynced(doc)
    savedSchematic.current = serializeSchematic(doc)
    netlistBeforeEdits.current = source
    editedNetlist.current = false
  }, [setSchematic, resetHistory, markSynced])

  const newCircuit = useCallback(() => openCircuit(EMPTY_SCHEMATIC, ''), [openCircuit])

  const loadSample = useCallback(
    (id: SampleId, title: string) => {
      const generated = buildSampleNetlist(id)
      const imported = netlistToSchematic(generated)
      if (imported) openCircuit({ ...imported, title }, generated)
    },
    [openCircuit],
  )

  return {
    schematic,
    netlist,
    backendNetlist,
    designTab,
    schematicDirty,
    importRevision,
    projectRevision,
    setDesignTab,
    onSchematicChange,
    undoSchematic,
    redoSchematic,
    onNetlistChange,
    saveFromSchematic,
    importSchematic,
    noteSchematicSaved,
    getUnsavedChanges,
    newCircuit,
    loadSample,
  }
}
