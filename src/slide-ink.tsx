import { useRef, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import { Excalidraw, exportToSvg, getCommonBounds } from '@excalidraw/excalidraw';

type Board = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];
type Scene = ReturnType<Board['getSceneElements']>;
type SceneEntry = { elements: Scene; files: ReturnType<Board['getFiles']>; revision: string; timer?: ReturnType<typeof setTimeout> };
const sceneWidth = 960;

export async function renderSlideInk({ elements, files }: Pick<SceneEntry, 'elements' | 'files'>, aspect: number) {
  const svg = await exportToSvg({ elements, files, exportPadding: 0, appState: { exportBackground: false } });
  // Excalidraw crops to the elements. Restore the slide coordinate space.
  const [x, y] = getCommonBounds(elements);
  const height = sceneWidth / aspect;
  svg.setAttribute('viewBox', `${-x} ${-y} ${sceneWidth} ${height}`);
  svg.setAttribute('width', String(sceneWidth));
  svg.setAttribute('height', String(height));
  return new XMLSerializer().serializeToString(svg);
}

export function useSlideInk() {
  const scenes = useRef(new Map<string, SceneEntry>());
  const [previews, setPreviews] = useState<Record<string, string>>({});

  function save(key: string, elements: Scene, files: ReturnType<Board['getFiles']>, aspect: number) {
    const revision = elements.map(element => `${element.id}:${element.versionNonce}`).join('|');
    const previous = scenes.current.get(key);
    if ((previous?.revision ?? '') === revision) return;
    clearTimeout(previous?.timer);
    const scene: SceneEntry = { elements, files, revision };
    scenes.current.set(key, scene);
    if (!elements.length) {
      setPreviews(previous => ({ ...previous, [key]: '' }));
      return;
    }
    // Save the scene immediately, but coalesce redraws during a stroke or drag.
    scene.timer = setTimeout(() => {
      void renderSlideInk(scene, aspect).then(svg => {
        if (scenes.current.get(key) !== scene) return;
        setPreviews(previous => ({ ...previous, [key]: `data:image/svg+xml,${encodeURIComponent(svg)}` }));
      }).catch((error: unknown) => console.warn('Could not render slide annotation preview', error));
    }, 80);
  }

  return { previews, load: (key: string) => scenes.current.get(key), save };
}

export type SlideInkStore = ReturnType<typeof useSlideInk>;

export function SlideInk({ slideKey, ink, aspect, toolbar }: {
  slideKey: string; ink: SlideInkStore; aspect: number;
  toolbar: (board: Board | undefined, tool: string) => ReactNode;
}) {
  const [board, setBoard] = useState<Board>();
  const [tool, setTool] = useState('selection');
  const [initial] = useState(() => ink.load(slideKey));
  return <div className="slide-ink">
    <Excalidraw excalidrawAPI={setBoard} initialData={{ elements: initial?.elements, files: initial?.files, appState: { viewBackgroundColor: 'transparent' } }}
      onChange={(elements, state, files) => {
        const zoom = Math.min(30, Math.max(.1, state.width / sceneWidth)) as typeof state.zoom.value;
        if (state.scrollX || state.scrollY || state.zoom.value !== zoom) {
          board?.updateScene({ appState: { scrollX: 0, scrollY: 0, zoom: { value: zoom } } });
        }
        setTool(state.activeTool.type);
        ink.save(slideKey, elements.filter(element => !element.isDeleted) as Scene, files, aspect);
      }} />
    {toolbar(board, tool)}
  </div>;
}
