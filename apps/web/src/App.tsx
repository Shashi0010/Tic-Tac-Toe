import { ThemeSwitch } from './components/ThemeSwitch'
import { Privacy } from './components/Privacy'
import { ConnectionHelp } from './components/ConnectionHelp'
import { useGameSocket } from './hooks/useGameSocket'
import { LobbyView } from './components/LobbyView'
import { GameBoardView } from './components/GameBoardView'
import { Mascots } from './components/Mascots'
export default function App() {
  const game = useGameSocket()
  const { room, you, connection } = game
  const busy = connection === 'Open elsewhere'
  return (
    <main
      className={
        room && !busy
          ? room.players.length === 2
            ? 'game playing'
            : 'game'
          : 'lobby'
      }
    >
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
              No recovery key saved. Refreshing may lose your seat.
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
      {(connection === 'Connecting' || connection === 'Reconnecting') && (
        <ConnectionHelp retry={game.retry} />
      )}
      <footer>
        <Privacy tracking={game.tracking} />
        <ThemeSwitch />
      </footer>
    </main>
  )
}
