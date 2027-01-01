import { useState } from 'react'
import { ArrowRight, Plus, RotateCcw } from 'lucide-react'
import type { Game } from '../hooks/useGameSocket'
import { Mascots } from './Mascots'
function parseInvite(input: string) {
  const text = input.trim()
  if (/^[A-Za-z2-9 ]*$/.test(text))
    return text.replaceAll(' ', '').toUpperCase()
  const link = text.match(/^(https?:\/\/[^/?#\\]+)\/room\/([a-z2-9]{6})\/?$/i)
  if (
    link &&
    [
      location.origin,
      'https://xomatch.vercel.app',
      'https://tic-tac-toe-web-ybv5.vercel.app',
    ].includes(link[1].toLowerCase())
  )
    return link[2].toUpperCase()
  return text
}
export function LobbyView({ game: g }: { game: Game }) {
  const [name, setName] = useState('')
  const [code, setCode] = useState(g.invite)
  const valid = /^[A-Z2-9]{6}$/.test(code)
  const invalid = !!code && !/^[A-Z2-9]{1,6}$/.test(code)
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
            if (disabled || !name.trim() || ((code || g.invite) && !valid))
              return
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
          <label htmlFor="code">Room code or invite link</label>
          <div className="join">
            <input
              id="code"
              value={code}
              placeholder="6 characters"
              autoComplete="off"
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text')
                if (pasted.trim().length >= 6) {
                  e.preventDefault()
                  setCode(parseInvite(pasted))
                }
              }}
              spellCheck="false"
              maxLength={256}
              aria-invalid={invalid}
              aria-describedby={invalid ? 'invite-error' : undefined}
              minLength={6}
              required={!!g.invite}
              onChange={(e) => setCode(parseInvite(e.target.value))}
            />
            <button
              type="submit"
              aria-label="Join game"
              className={g.invite ? 'primary' : 'secondary'}
              disabled={disabled || !name.trim() || !valid}
            >
              Join game <ArrowRight size={18} />
            </button>
          </div>
          {invalid && (
            <p className="input-error" role="alert" id="invite-error">
              Enter a six-character code or a link from XO Match.
            </p>
          )}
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
