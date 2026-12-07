import { lazy, Suspense, useState } from 'react'
import { Maximize2, Shapes } from 'lucide-react'
import { emptyBoard, type Board } from '../../data/board'
import { useTranslation } from '../../i18n'
import { BoardPreview } from './BoardArtwork'
import { useBoardImages, type BoardAssets } from './board-images'

const BoardEditor = lazy(() => import('./BoardEditor'))

export function BoardBlock({ board = emptyBoard, active, change, deactivate, assets, addImage, report }: {
  board?: Board; active: boolean; change: (board: Board) => void; deactivate: () => void
  assets: BoardAssets; addImage: (file: File) => Promise<string>; report: (message: string) => void
}) {
  const t = useTranslation()
  const [opened, setOpened] = useState(false)
  const filled = board.shapes.length > 0
  const images = useBoardImages(board.shapes, assets)
  return <>
    <div className="board-block" onDoubleClick={() => setOpened(true)}>
      {filled ? <BoardPreview shapes={board.shapes} images={images} /> : <div className="board-empty" aria-hidden="true">
        <Shapes size={26} strokeWidth={1.5} /><span>{t('画板')}</span>
      </div>}
      <button type="button" className="board-open" onClick={() => setOpened(true)} aria-label={t('编辑画板')}>
        <Maximize2 size={15} /><span>{t('编辑画板')}</span>
      </button>
    </div>
    {(opened || active) && <Suspense fallback={null}>
      <BoardEditor board={board} change={change} assets={assets} images={images} addImage={addImage} report={report} close={() => { setOpened(false); deactivate() }} />
    </Suspense>}
  </>
}
