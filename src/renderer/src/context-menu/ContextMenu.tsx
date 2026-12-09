import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface Props {
  editor: any;
  containerRef?: React.RefObject<HTMLElement | null>;
}

interface MenuState {
  x: number;
  y: number;
  hasSelection: boolean;
}

export function ContextMenu({ editor, containerRef }: Props): JSX.Element | null {
  const [menu, setMenu] = useState<MenuState | null>(null);
  // Position the menu is actually drawn at, clamped to stay inside the viewport
  // (the raw click point can sit too close to the right/bottom edge for a long
  // menu). Starts at the click point, then a layout effect nudges it on-screen.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onContext(e: MouseEvent) {
      // Scope to this editor's own container so that with several tabs or panes
      // open the right-click menu only fires for the editor the click landed in.
      const root = containerRef?.current ?? document.querySelector('.bn-container');
      if (!root || !root.contains(e.target as Node)) return;
      e.preventDefault();
      const sel = window.getSelection();
      const hasSelection = !!sel && !sel.isCollapsed && sel.toString().length > 0;
      setMenu({ x: e.clientX, y: e.clientY, hasSelection });
      setPos({ left: e.clientX, top: e.clientY });
    }
    function onClick() {
      setMenu(null);
    }
    window.addEventListener('contextmenu', onContext);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('contextmenu', onContext);
      window.removeEventListener('mousedown', onClick);
    };
  }, []);

  const close = () => setMenu(null);

  // Once the menu is laid out, clamp it so it never spills past the viewport
  // edges. If it's taller than the screen, pin it to the top margin and let the
  // CSS max-height + overflow scroll handle the rest.
  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const margin = 8;
    const rect = menuRef.current.getBoundingClientRect();
    let left = menu.x;
    let top = menu.y;
    if (left + rect.width + margin > window.innerWidth) {
      left = Math.max(margin, window.innerWidth - rect.width - margin);
    }
    if (top + rect.height + margin > window.innerHeight) {
      top = Math.max(margin, window.innerHeight - rect.height - margin);
    }
    if (left !== pos?.left || top !== pos?.top) setPos({ left, top });
  }, [menu]); // eslint-disable-line react-hooks/exhaustive-deps

  const clearFormatting = () => {
    const tipTap = editor._tiptapEditor;
    tipTap.chain().focus().unsetAllMarks().run();
  };

  const stripLinks = () => {
    const { state, view } = editor._tiptapEditor;
    const linkMark = state.schema.marks.link;
    if (!linkMark) return;
    const tr = state.tr.removeMark(0, state.doc.content.size, linkMark);
    if (tr.docChanged) view.dispatch(tr);
  };

  // Open a web search for the selected text. window.open is intercepted by the
  // main process's setWindowOpenHandler, which routes it to the system browser
  // via shell.openExternal (see src/main/index.ts).
  const searchSelection = (buildUrl: (query: string) => string) => {
    const text = (window.getSelection()?.toString() ?? '').trim();
    if (!text) return;
    window.open(buildUrl(encodeURIComponent(text)), '_blank');
  };

  // 固定的三個指令，依序顯示。
  const items: { label: string; disabled: boolean; onClick: () => void }[] = [
    {
      label: '移除超連結',
      disabled: false,
      onClick: () => {
        stripLinks();
        close();
      },
    },
    {
      label: '轉成純文字',
      disabled: !menu?.hasSelection,
      onClick: () => {
        clearFormatting();
        close();
      },
    },
    {
      label: '在 Google 搜尋',
      disabled: !menu?.hasSelection,
      onClick: () => {
        searchSelection((q) => `https://www.google.com/search?q=${q}`);
        close();
      },
    },
  ];

  return (
    <>
      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          style={{ position: 'fixed', top: pos?.top ?? menu.y, left: pos?.left ?? menu.x }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {items.map((item) => (
            <button
              key={item.label}
              className="context-menu-item"
              disabled={item.disabled}
              onClick={item.onClick}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
