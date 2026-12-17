import Editor, { type BeforeMount } from '@monaco-editor/react'

type CodeEditorProps = {
  value: string
  onChange: (value: string) => void
  readOnly?: boolean
}

const defineViewTheme: BeforeMount = (monaco) => {
  monaco.editor.defineTheme('netlist-view', {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#f2f5f8',
      'editorGutter.background': '#f2f5f8',
    },
  })
}

export function CodeEditor({ value, onChange, readOnly }: CodeEditorProps) {
  return (
    <Editor
      height="100%"
      language="plaintext"
      theme={readOnly ? 'netlist-view' : 'vs'}
      value={value}
      onChange={(text) => { if (!readOnly && text !== undefined && text !== value) onChange(text) }}
      beforeMount={defineViewTheme}
      options={{
        readOnly,
        fontFamily: "'IBM Plex Mono', monospace",
        fontSize: 13,
        lineHeight: 20,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        padding: { top: 12, bottom: 12 },
        renderLineHighlight: readOnly ? 'none' : 'line',
        bracketPairColorization: { enabled: true },
        automaticLayout: true,
        tabSize: 2,
        wordWrap: 'on',
      }}
    />
  )
}
