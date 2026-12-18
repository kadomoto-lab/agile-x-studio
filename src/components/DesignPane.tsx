import { useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { LayoutGrid, FileCode2, Save, Layers, Loader2, Download, FolderOpen } from 'lucide-react'
import { CodeEditor } from './CodeEditor'
import { SchematicEditor } from './SchematicEditor'
import { GdsViewer } from './GdsViewer'
import type { SchematicDocument } from '../schematic/types'
import type { SchematicUndoPoint } from '../hooks/useCircuitProject'
import { hasSchematicComponents, netlistWithBulkWiring, netlistWithSpiceAppendix, schematicToNetlist } from '../schematic/netlist'
import { parseSchematicFile, SchematicFileError } from '../schematic/file'
import { syncLayout } from '../lib/layoutApi'
import { messages } from '../i18n'

export type DesignTab = 'schematic' | 'netlist' | 'gds'

type DesignPaneProps = {
  activeTab: DesignTab
  onTabChange: (tab: DesignTab) => void
  schematic: SchematicDocument
  /** 回路図を取り込み直すたびに増える。変わると全体表示に戻す */
  schematicRevision: number
  onSchematicChange: (doc: SchematicDocument, undo?: SchematicUndoPoint) => void
  onCircuitOpen: (openPicker: () => void) => void
  onSchematicImport: (doc: SchematicDocument, fileName: string) => void
  onSchematicSave: () => void
  onSchematicUndo: () => void
  onSchematicRedo: () => void
  netlist: string
  backendNetlist: string
  onNetlistEditStart: () => void
  onNetlistChange: (value: string) => void
  onNetlistImport: (text: string, fileName: string) => void
  onNetlistSave: () => void
  schematicDirty: boolean
  layoutUnsynced: boolean
  layoutAvailable: boolean
  gdsRevision: number
  onSaveFromSchematic: (netlist: string, backendNetlist: string) => void
  onLayoutSynced: (revision: number, syncedNetlist: string, fromSchematic: boolean) => void
  onLayoutSyncFailed: (message: string) => void
  onPendingChange: (pending: boolean) => void
  readOnly?: boolean
}

export function DesignPane({
  activeTab,
  onTabChange,
  schematic,
  schematicRevision,
  onSchematicChange,
  onCircuitOpen,
  onSchematicImport,
  onSchematicSave,
  onSchematicUndo,
  onSchematicRedo,
  netlist,
  backendNetlist,
  onNetlistEditStart,
  onNetlistChange,
  onNetlistImport,
  onNetlistSave,
  schematicDirty,
  layoutUnsynced,
  layoutAvailable,
  gdsRevision,
  onSaveFromSchematic,
  onLayoutSynced,
  onLayoutSyncFailed,
  onPendingChange,
  readOnly,
}: DesignPaneProps) {
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [importing, setImporting] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const [netlistFileError, setNetlistFileError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const netlistFileInput = useRef<HTMLInputElement>(null)

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setImporting(true)
    onPendingChange(true)
    setFileError(null)
    try {
      const doc = parseSchematicFile(await file.text())
      onSchematicImport(doc, file.name)
      setSaveError(null)
    } catch (error) {
      setFileError(error instanceof SchematicFileError
        ? messages.design.schematicFileInvalid
        : messages.design.schematicImportFailed)
    } finally {
      setImporting(false)
      onPendingChange(false)
    }
  }

  const handleNetlistImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    setImporting(true)
    onPendingChange(true)
    setNetlistFileError(null)
    try {
      const text = await file.text()
      if (!text.trim() || text.includes('\0')) {
        setNetlistFileError(messages.design.netlistFileInvalid)
        return
      }
      onNetlistImport(text, file.name)
    } catch {
      setNetlistFileError(messages.design.netlistImportFailed)
    } finally {
      setImporting(false)
      onPendingChange(false)
    }
  }

  const handleLayoutSync = async (fromSchematic: boolean) => {
    setSaving(true)
    onPendingChange(true)
    setSaveError(null)
    try {
      let netlistText = backendNetlist
      if (fromSchematic) {
        const generated = schematicToNetlist(schematic)
        netlistText = netlistWithBulkWiring(generated, schematic)
        onSaveFromSchematic(generated, netlistText)
      }
      const layout = await syncLayout(netlistText)
      onLayoutSynced(layout.revision, netlistText, fromSchematic)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      setSaveError(message)
      onLayoutSyncFailed(message)
    } finally {
      setSaving(false)
      onPendingChange(false)
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-stretch justify-between gap-3 border-b border-hairline bg-surface pl-1 pr-2">
        <div role="tablist" className="flex items-stretch">
          <TabButton
            active={activeTab === 'schematic'}
            onClick={() => onTabChange('schematic')}
            icon={<LayoutGrid className="h-3.5 w-3.5" />}
            label={messages.design.tabSchematic}
          />
          <TabButton
            active={activeTab === 'netlist'}
            onClick={() => onTabChange('netlist')}
            icon={<FileCode2 className="h-3.5 w-3.5" />}
            label={messages.design.tabNetlist}
            badge={
              schematicDirty ? messages.design.badgeUnsynced : undefined
            }
          />
          <TabButton
            active={activeTab === 'gds'}
            onClick={() => onTabChange('gds')}
            icon={<Layers className="h-3.5 w-3.5" />}
            label={messages.design.tabLayout}
            badge={
              layoutUnsynced ? messages.design.badgeUnsynced : undefined
            }
          />
        </div>

        {activeTab === 'schematic' && (
          <div className="flex items-center gap-2.5">
            {schematicDirty && <StatusMark label={messages.design.modified} />}
            {saveError && (
              <span className="max-w-[240px] truncate text-[11px] text-danger" title={saveError}>
                {saveError}
              </span>
            )}
            <button
              type="button"
              disabled={readOnly || saving || importing || !hasSchematicComponents(schematic)}
              onClick={() => void handleLayoutSync(true)}
              className={SECONDARY_BTN}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {messages.design.syncToNetlistAndLayout}
            </button>
          </div>
        )}

        {(activeTab === 'netlist' || activeTab === 'gds') && (
          <div className="flex items-center gap-2.5">
            {saveError && (
              <span className="max-w-[240px] truncate text-[11px] text-danger" title={saveError}>
                {saveError}
              </span>
            )}
            <button
              type="button"
              disabled={readOnly || saving || importing || !backendNetlist.trim()}
              onClick={() => void handleLayoutSync(false)}
              className={SECONDARY_BTN}
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Layers className="h-3.5 w-3.5" />
              )}
              {messages.design.syncLayout}
            </button>
          </div>
        )}
      </div>

      {activeTab === 'schematic' && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline bg-surface px-3 py-1.5">
          <button type="button" className={SECONDARY_BTN} onClick={onSchematicSave} disabled={importing || saving}>
            <Download className="h-3.5 w-3.5" />
            {messages.design.saveSchematic}
          </button>
          <button
            type="button"
            className={SECONDARY_BTN}
            onClick={() => onCircuitOpen(() => fileInput.current?.click())}
            disabled={readOnly || saving || importing}
            title={messages.design.importSchematicHint}
          >
            {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}
            {messages.design.importSchematic}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            aria-label={messages.design.importSchematic}
            className="hidden"
            onChange={(event) => void handleImport(event)}
            disabled={readOnly || saving || importing}
          />
          {fileError && <span role="alert" className="text-[11px] text-danger">{fileError}</span>}
        </div>
      )}

      <div className="min-h-0 flex-1">
        {activeTab === 'schematic' && (
          <SchematicEditor
            key={schematicRevision}
            document={schematic}
            onDocumentChange={onSchematicChange}
            onUndo={onSchematicUndo}
            onRedo={onSchematicRedo}
          />
        )}
        {activeTab === 'netlist' && (
          <NetlistPane
            value={netlistWithSpiceAppendix(netlist, schematic.spiceAppendix)}
            onEditStart={onNetlistEditStart}
            onChange={onNetlistChange}
            readOnly={readOnly}
            fileActions={(
              <>
                <button type="button" className={SECONDARY_BTN} onClick={onNetlistSave} disabled={importing || saving || !netlist.trim()}>
                  <Download className="h-3.5 w-3.5" />
                  {messages.design.saveNetlist}
                </button>
                <button
                  type="button"
                  className={SECONDARY_BTN}
                  onClick={() => onCircuitOpen(() => netlistFileInput.current?.click())}
                  disabled={readOnly || saving || importing}
                >
                  {importing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FolderOpen className="h-3.5 w-3.5" />}
                  {messages.design.openNetlist}
                </button>
                <input
                  ref={netlistFileInput}
                  type="file"
                  aria-label={messages.design.openNetlist}
                  className="hidden"
                  onChange={(event) => void handleNetlistImport(event)}
                  disabled={readOnly || saving || importing}
                />
                {netlistFileError && <span role="alert" className="text-[11px] text-danger">{netlistFileError}</span>}
              </>
            )}
          />
        )}
        {activeTab === 'gds' && (layoutAvailable ? (
          <GdsViewer revision={gdsRevision} />
        ) : (
          <div className="grid h-full place-items-center px-4 text-center text-sm text-muted">
            {messages.design.layoutEmpty}
          </div>
        ))}
      </div>
    </div>
  )
}

/** 二次的な操作（同期）のボタン。主ボタン（シミュレーション実行）より控えめにする */
const SECONDARY_BTN =
  'flex h-7 items-center gap-1.5 self-center rounded-md border border-accent/45 bg-surface px-2.5 text-[12px] font-semibold text-accent-ink transition-colors hover:border-accent hover:bg-accent/[0.06] disabled:cursor-not-allowed disabled:opacity-45'

function NetlistPane({ value, onEditStart, onChange, fileActions, readOnly }: {
  value: string
  onEditStart: () => void
  onChange: (value: string) => void
  fileActions: ReactNode
  readOnly?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const editing = draft !== null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">{fileActions}</div>
        <div role="group" aria-label={messages.design.netlistMode} className="ml-auto flex h-7 shrink-0 items-stretch rounded-md border border-accent/45 bg-surface p-0.5">
          {([[false, messages.design.netlistView], [true, messages.design.netlistEdit]] as const).map(([target, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={target === editing}
              onClick={() => {
                if (target === editing) return
                if (target) onEditStart()
                setDraft(target ? value : null)
              }}
              className="rounded px-2 text-xs text-muted hover:bg-surface-inset aria-pressed:bg-accent/10 aria-pressed:font-semibold aria-pressed:text-accent-ink"
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1">
        <CodeEditor
          value={draft ?? value}
          onChange={(text) => {
            setDraft(text)
            onChange(text)
          }}
          readOnly={!editing || Boolean(readOnly)}
        />
      </div>
    </div>
  )
}

/** 「未同期」「変更あり」の目印（色だけに頼らず文字でも示す） */
function StatusMark({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-highlight-ink">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-highlight" />
      {label}
    </span>
  )
}

function TabButton({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean
  onClick: () => void
  icon: React.ReactNode
  label: string
  badge?: string
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={`relative flex items-center gap-1.5 px-3 text-[13px] transition-colors after:absolute after:inset-x-2 after:bottom-[-1px] after:h-0.5 after:rounded-full after:content-[''] ${
        active
          ? 'font-semibold text-foreground after:bg-accent'
          : 'text-muted hover:text-foreground after:bg-transparent'
      }`}
    >
      <span className={active ? 'text-accent' : 'text-muted-light'}>{icon}</span>
      {label}
      {badge && <StatusMark label={badge} />}
    </button>
  )
}
