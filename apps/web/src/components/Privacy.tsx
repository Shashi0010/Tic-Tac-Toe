import { useRef, useState } from 'react'
import { ShieldCheck, X } from 'lucide-react'
import { available, choose } from '../analytics'
import { clearSeats } from '../seats'

export function Privacy({ tracking }: { tracking: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [failed, setFailed] = useState(false)
  const [clear, setClear] = useState<'idle' | 'confirm' | 'done' | 'failed'>(
    'idle',
  )
  return (
    <>
      <button
        className="privacy-link"
        aria-haspopup="dialog"
        onClick={() => {
          setClear('idle')
          dialog.current?.showModal()
        }}
      >
        <ShieldCheck size={16} aria-hidden />
        Privacy
      </button>
      <dialog className="privacy" ref={dialog} aria-labelledby="privacy-title">
        <div className="privacy-head">
          <h2 id="privacy-title">Your privacy</h2>
          <button
            aria-label="Close privacy"
            onClick={() => dialog.current?.close()}
          >
            <X size={20} />
          </button>
        </div>
        <p>
          No account needed. Your opponent sees the name you enter. The server
          holds names, boards and scores in memory until the room closes or the
          server restarts.
        </p>
        <h3>On this device</h3>
        <p>
          This browser saves a room code and private key so you can return. We
          clean up keys after seven days of inactivity when you open the app.
          Rooms may expire sooner. Your theme choice stays on this device.
        </p>
        <h3>Game statistics</h3>
        <p>
          We use PostHog to count game milestones with random room IDs and
          monitor errors and connection times. These are separate from optional
          browser analytics. Names, room codes and boards stay out of analytics.
        </p>
        {available && (
          <>
            <label>
              <input
                type="checkbox"
                checked={tracking}
                onChange={(e) => setFailed(!choose(e.target.checked))}
              />
              Allow optional browser analytics
            </label>
            <p>
              Share visits, invites and play activity with PostHog using a
              random ID saved here. Uncheck to remove the ID and stop future
              sharing. Earlier events remain.
            </p>
            {failed && (
              <p role="alert">
                Could not save your choice. Check browser storage.
              </p>
            )}
          </>
        )}
        <p>
          Vercel and Render host the game and may log requests, including IP
          addresses and invitation paths.
        </p>
        {clear === 'confirm' ? (
          <section className="confirm-clear">
            <p role="alert">
              Clear recovery keys for all games in this browser? You may lose
              your seat after leaving or refreshing. This keeps your analytics
              choice and doesn’t end the match.
            </p>
            <button className="secondary" onClick={() => setClear('idle')}>
              Cancel
            </button>
            <button
              className="erase"
              onClick={() => setClear(clearSeats() ? 'done' : 'failed')}
            >
              Clear keys
            </button>
          </section>
        ) : clear === 'done' ? (
          <p role="status">Saved game keys cleared.</p>
        ) : (
          <>
            <button className="erase" onClick={() => setClear('confirm')}>
              Clear saved game data
            </button>
            {clear === 'failed' && (
              <p role="alert">
                Could not clear all keys. Check browser storage.
              </p>
            )}
          </>
        )}
      </dialog>
    </>
  )
}
