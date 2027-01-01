import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Copy, Link2, Share2, RotateCw } from 'lucide-react'
import type { Mark, Room } from '@tic-tac-toe/shared'
import type { Game } from '../hooks/useGameSocket'
import { Mascots } from './Mascots'
import { signal } from '../analytics'
import { report } from '../monitoring/diagnostics'

function Piece({ mark }: { mark: Mark }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 60 60"
      className={'piece ' + mark}
      fill="none"
      stroke="currentColor"
      strokeWidth="10"
      strokeLinecap="round"
    >
      {mark === 'X' ? (
        <path d="M11 11l38 38M49 11L11 49" />
      ) : (
        <circle cx="30" cy="30" r="21" />
      )}
    </svg>
  )
}
function Invitation({ code, large }: { code: string; large: boolean }) {
  const [note, setNote] = useState('')
  useEffect(() => {
    if (note) {
      const timer = setTimeout(() => setNote(''), 3500)
      return () => clearTimeout(timer)
    }
  }, [note])
  const link = location.origin + '/room/' + code
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      signal(value === code ? 'invite_code_copied' : 'invite_link_copied')
      setNote(value === code ? 'Code copied' : 'Link copied')
    } catch {
      report({ kind: 'clipboard_failure' })
      setNote('Copy unavailable. Select the room code instead.')
    }
  }
  return (
    <div className={large ? 'invitation large' : 'invitation'}>
      <div className="code">
        <span>{code}</span>
        <button
          aria-label="Copy room code"
          title="Copy code"
          onClick={() => copy(code)}
        >
          <Copy size={18} />
        </button>
      </div>
      <button
        className="link"
        aria-label="Copy invite link"
        onClick={() => copy(link)}
      >
        <Link2 size={20} />
        {large && 'Copy link'}
      </button>
      {large && typeof navigator.share === 'function' && (
        <button
          className="link"
          onClick={() =>
            navigator
              .share({ title: 'Tic Tac Toe', url: link })
              .then(() => signal('invite_shared'))
              .catch((e) => {
                if (e.name !== 'AbortError')
                  setNote('Sharing unavailable. Copy the link instead.')
              })
          }
        >
          <Share2 size={18} />
          Share
        </button>
      )}
      {note && (
        <span role="status" className="feedback">
          {note}
        </span>
      )}
    </div>
  )
}
export function GameBoardView({
  game: g,
  room: r,
  you,
}: {
  game: Game
  room: Room
  you: Mark
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const disabled = g.connection !== 'Connected' || g.pending
  const ready = !disabled && r.phase === 'active'
  const name = (mark: Mark) => r.players.find((p) => p.mark === mark)?.name
  const waiting = r.players.length === 1
  const absent = r.players.find((p) => !p.online)
  const message =
    g.connection !== 'Connected'
      ? g.connection + '…'
      : absent
        ? 'Waiting for ' + absent.name + ' to reconnect'
        : r.result === 'draw'
          ? 'It’s a draw!'
          : r.result
            ? name(r.result) + ' wins!'
            : you === r.turn
              ? 'Your turn'
              : name(r.turn) + '’s turn'
  return (
    <>
      <nav>
        <button className="quiet" onClick={() => dialog.current?.showModal()}>
          <ArrowLeft size={18} />
          Leave room
        </button>
        {!waiting && <Invitation code={r.code} large={false} />}
      </nav>
      {waiting ? (
        <section className="panel center">
          <Mascots />
          <h1>Your game is ready</h1>
          <p>Share this code with a friend</p>
          <Invitation code={r.code} large />
          <p className="waiting" role="status">
            Waiting for your opponent
          </p>
        </section>
      ) : (
        <>
          <h1>Tic Tac Toe</h1>
          <section className="scores">
            {(['X', 'draw', 'O'] as const).map((mark) => (
              <div
                key={mark}
                className={
                  !r.result && r.turn === mark ? 'current ' + mark : mark
                }
              >
                <span>
                  {mark === 'draw'
                    ? 'Draws'
                    : name(mark) + (mark === you ? ' (you)' : '')}
                </span>
                <strong>
                  {mark !== 'draw' && <Piece mark={mark} />}
                  <span key={r.scores[mark]} data-testid={'score-' + mark}>
                    {r.scores[mark]}
                  </span>
                </strong>
              </div>
            ))}
          </section>
          <div className="caption" aria-live="polite">
            <span>Round {r.round}</span>
            <strong key={message}>{message}</strong>
          </div>
          <section className="board" aria-label="Game board">
            {r.board.map((mark, i) => (
              <button
                key={i}
                className={r.line.includes(i) ? 'win' : ''}
                aria-label={'Cell ' + (i + 1) + ', ' + (mark || 'empty')}
                disabled={!ready || !!r.result || r.turn !== you || !!mark}
                onClick={() =>
                  g.send({
                    type: 'move',
                    round: r.round,
                    revision: r.revision,
                    cell: i,
                  })
                }
              >
                {mark && <Piece mark={mark} />}
              </button>
            ))}
          </section>
          {absent ? (
            <p className="pause">
              Game paused. Your board and scores are saved until{' '}
              {r.expiresAt &&
                new Date(r.expiresAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              .
            </p>
          ) : (
            r.result && (
              <button
                className="primary"
                disabled={!ready}
                onClick={() => g.send({ type: 'rematch', round: r.round })}
              >
                <RotateCw size={19} />
                Play again
              </button>
            )
          )}
        </>
      )}
      <dialog ref={dialog}>
        <h2>Leave this room?</h2>
        <p>This ends the match for both players and clears the score.</p>
        <button
          className="primary"
          disabled={disabled}
          onClick={() => {
            dialog.current?.close()
            g.send({ type: 'leave' })
          }}
        >
          End match
        </button>
        <button className="quiet" onClick={() => dialog.current?.close()}>
          Keep playing
        </button>
      </dialog>
    </>
  )
}
