import { useEffect, useState } from 'react'
import { RotateCw } from 'lucide-react'
export function ConnectionHelp({ retry }: { retry: () => void }) {
  const [stage, setStage] = useState(0)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    const slow = setTimeout(() => setStage(1), 4000)
    const delayed = setTimeout(() => setStage(2), 20000)
    return () => {
      clearTimeout(slow)
      clearTimeout(delayed)
    }
  }, [])
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setWaiting(false), 5000)
    return () => clearTimeout(timer)
  }, [waiting])
  return (
    <div className="connection-help">
      <p aria-live="polite">
        {stage === 1
          ? 'The game server may need a moment to start. Keep this page open.'
          : stage === 2
            ? 'Still connecting. Check your internet connection or retry here.'
            : ''}
      </p>
      {stage === 2 && (
        <button
          className="secondary"
          disabled={waiting}
          onClick={() => {
            setWaiting(true)
            retry()
          }}
        >
          <RotateCw size={16} />
          {waiting ? 'Retrying…' : 'Retry'}
        </button>
      )}
    </div>
  )
}
