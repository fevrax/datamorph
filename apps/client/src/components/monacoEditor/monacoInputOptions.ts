// Keep the established textarea input path across Chromium and desktop/uTools
// WebViews. The newer experimental EditContext is not enabled by this upgrade.
export const monacoInputOptions = { editContext: false } as const;
