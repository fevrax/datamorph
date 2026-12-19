import { monacoInputOptions } from "@/components/monacoEditor/monacoInputOptions";
import { useEffect, useRef } from "react";
import type { editor } from "monaco-editor";
import { initMonacoGlobally } from "./decorations/decorationInit";

interface LocalTextEditorProps {
  ariaLabel: string;
  value: string;
  theme: string;
  onChange: (value: string) => void;
  onEditorChange: (instance: editor.IStandaloneCodeEditor | null) => void;
}

export default function LocalTextEditor(props: LocalTextEditorProps) {
  const { ariaLabel, theme, value } = props;
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<editor.IStandaloneCodeEditor | null>(null);
  const syncing = useRef(false);
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    let disposed = false;
    let model: editor.ITextModel | undefined;
    let subscription: { dispose(): void } | undefined;
    void initMonacoGlobally().then((monaco) => {
      if (disposed || !host.current) return;

      const current = latest.current;
      model = monaco.editor.createModel(current.value, "plaintext");
      const localEditor = monaco.editor.create(host.current, {
        ...monacoInputOptions,
        model,
        ariaLabel: current.ariaLabel,
        theme: current.theme,
        automaticLayout: true,
        bracketPairColorization: { enabled: false },
        contextmenu: true,
        cursorBlinking: "smooth",
        folding: false,
        fontSize: 14,
        formatOnPaste: false,
        lineNumbers: "on",
        links: false,
        minimap: { enabled: false },
        padding: { top: 12, bottom: 12 },
        quickSuggestions: false,
        renderLineHighlight: "line",
        renderValidationDecorations: "off",
        scrollBeyondLastLine: false,
        suggestOnTriggerCharacters: false,
        tabSize: 2,
        wordBasedSuggestions: "off",
        wordWrap: "on",
      });
      instance.current = localEditor;
      subscription = localEditor.onDidChangeModelContent(() => {
        if (!syncing.current) latest.current.onChange(localEditor.getValue());
      });
      current.onEditorChange(localEditor);
    });

    return () => {
      disposed = true;
      subscription?.dispose();
      if (instance.current) {
        latest.current.onEditorChange(null);
        instance.current.dispose();
        instance.current = null;
      }
      model?.dispose();
    };
  }, []);

  useEffect(() => {
    instance.current?.updateOptions({ ariaLabel, theme });
  }, [ariaLabel, theme]);

  useEffect(() => {
    const localEditor = instance.current;
    const model = localEditor?.getModel();
    if (!localEditor || !model || model.getValue() === value) return;

    // Keep undo history while syncing results from the other panel.
    syncing.current = true;
    try {
      localEditor.pushUndoStop();
      localEditor.executeEdits("datamorph-controlled-value", [
        { range: model.getFullModelRange(), text: value },
      ]);
      localEditor.pushUndoStop();
    } finally {
      syncing.current = false;
    }
  }, [value]);

  return <div ref={host} className="h-full min-h-0 w-full" />;
}
