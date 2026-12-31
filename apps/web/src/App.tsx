import { available, choose } from './analytics'
import { useState } from 'react'
import { useGameSocket } from './hooks/useGameSocket'
import { LobbyView } from './components/LobbyView'
import { GameBoardView } from './components/GameBoardView'
import { Mascots } from './components/Mascots'
export default function App() {
  const game = useGameSocket()
  const [failed, setFailed] = useState(false)
  const { room, you, connection } = game
  const busy = connection === 'Open elsewhere'
  return (
    <main className={room ? 'game' : 'lobby'}>
      {busy ? (
        <section className="panel center">
          <Mascots />
          <h1>Game open elsewhere</h1>
          <p>{game.error}</p>
          <button className="primary" onClick={() => game.resume(true)}>
            Play in this tab
          </button>
          <button className="quiet" onClick={game.home}>
            Back to lobby
          </button>
        </section>
      ) : (
        <>
          {room && you ? (
            <GameBoardView game={game} room={room} you={you} />
          ) : connection === 'Restoring game' ? (
            <h1>Restoring game…</h1>
          ) : (
            <LobbyView key={game.invite} game={game} />
          )}
          {game.error && (
            <p role="alert" className="notice">
              {game.error}
            </p>
          )}
          {game.volatile && room && (
            <p role="alert">
              Storage is disabled. Refreshing will lose your seat.
            </p>
          )}
          <div
            role="status"
            className={
              'connection ' + (connection === 'Connected' ? '' : 'offline')
            }
          >
            {connection === 'Connected' && room?.phase === 'active'
              ? 'Both connected'
              : connection}
          </div>
        </>
      )}
      {available && (
        <details className="privacy">
          <summary>Analytics preferences</summary>
          <p>
            We count game milestones in PostHog using a random room ID. Names,
            room codes and boards stay out of analytics.
          </p>
          <label>
            <input
              type="checkbox"
              checked={game.tracking}
              onChange={(e) => setFailed(!choose(e.target.checked))}
            />{' '}
            Allow optional browser analytics
          </label>
          <p>
            Share visits, invites and gameplay milestones with PostHog using a
            random ID saved in this browser. Uncheck to stop and remove the ID.
          </p>
          {failed && (
            <p role="alert">
              Could not save your preference. Check browser storage.
            </p>
          )}
        </details>
      )}
    </main>
  )
}
