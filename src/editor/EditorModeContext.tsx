import * as React from 'react';

export type EditorMode = 'session' | 'template';

const EditorModeContext = React.createContext<EditorMode>('session');

export const EditorModeProvider = EditorModeContext.Provider;

export function useEditorMode(): EditorMode {
  return React.useContext(EditorModeContext);
}
