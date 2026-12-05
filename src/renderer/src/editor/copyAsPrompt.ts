import type { EditorState } from 'prosemirror-state';
import { useStore } from '../store';

export function copyAsPrompt({ doc, selection }: EditorState): void {
  if (selection.empty) return;

  // One newline per text block boundary preserves intentionally empty blocks.
  const text = doc.textBetween(selection.from, selection.to, '\n', (node) =>
    node.type.name === 'hardBreak' ? '\n' : ''
  );
  if (text === '') return;

  void window.api.clipboard.writeText(text).then(
    () => {
      useStore.getState().showStatusHud('已複製為提示詞');
      window.api.sound.playPop();
    },
    (error: unknown) => {
      console.error('無法複製為提示詞', error);
    }
  );
}
