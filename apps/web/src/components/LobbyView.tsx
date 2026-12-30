import { useState } from 'react'
import { ArrowRight, Plus, RotateCcw } from 'lucide-react'
import type { Game } from '../hooks/useGameSocket'
import { Mascots } from './Mascots'
export function LobbyView({ game: g }: { game: Game }) {
  const [name, setName] = useState('')
  const [code, setCode] = useState(g.invite)
  const disabled = g.connection !== 'Connected' || g.pending
  return (
    <>
      <header>
        <Mascots />
        <h1>Tic Tac Toe</h1>
        <p>Two players. Three in a row.</p>
      </header>
      <section className="panel">
        {g.saved && !g.invite && (
          <button
            className="resume"
            disabled={disabled}
            onClick={() => g.resume()}
          >
            <RotateCcw size={18} />
            Resume game · {g.saved.code}
          </button>
        )}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (disabled) return
            if (code) g.send({ type: 'join', name, code })
            else g.send({ type: 'create', name })
          }}
        >
          <label htmlFor="name">Your name</label>
          <input
            id="name"
            placeholder="Enter your name"
            autoComplete="nickname"
            maxLength={24}
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
            pattern=".*\S.*"
          />
          {!g.invite && (
            <>
              <button
                type="button"
                className="primary"
                disabled={disabled || !name.trim()}
                onClick={() => g.send({ type: 'create', name })}
              >
                <Plus />
                Create game
              </button>
              <div className="divider">or join a friend</div>
            </>
          )}
          <label htmlFor="code">Room code</label>
          <div className="join">
            <input
              id="code"
              value={code}
              placeholder="6 characters"
              autoComplete="off"
              spellCheck="false"
              maxLength={6}
              minLength={6}
              required={!!g.invite}
              onChange={(e) =>
                setCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, ''))
              }
            />
            <button
              type="submit"
              aria-label="Join game"
              className={g.invite ? 'primary' : 'secondary'}
              disabled={disabled || !name.trim() || code.length !== 6}
            >
              Join game <ArrowRight size={18} />
            </button>
          </div>
          {g.invite && (
            <button
              type="button"
              className="quiet"
              disabled={g.pending}
              onClick={() => {
                setCode('')
                g.home()
              }}
            >
              Back to lobby
            </button>
          )}
        </form>
      </section>
    </>
  )
}
