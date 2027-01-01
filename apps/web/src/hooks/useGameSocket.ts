import { useEffect, useRef, useState } from 'react'
import { attach, preference, signal } from '../analytics'
import { io } from 'socket.io-client'
import type { Action, Mark, Reply, Room } from '@tic-tac-toe/shared'

import { endpoint, observeSocket } from '../monitoring/diagnostics'
import { read, save, forget, type Seat } from '../seats'

const route = () =>
  location.pathname.match(/^\/room\/([A-Z2-9]{6})\/?$/i)?.[1].toUpperCase() ||
  ''
type Connection =
  | 'Connecting'
  | 'Connected'
  | 'Reconnecting'
  | 'Restoring game'
  | 'Syncing game'
  | 'Open elsewhere'
function path(code: string) {
  return code ? '/room/' + code : '/'
}

export function useGameSocket() {
  const [tracking, setTracking] = useState(() => !!preference())
  const [room, setRoom] = useState<Room | null>(null)
  const [you, setYou] = useState<Mark | null>(null)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const [connection, status] = useState<Connection>('Connecting')
  const [invite, setInvite] = useState(route)
  const [saved, setSaved] = useState(() => read())
  const [volatile, setVolatile] = useState(false)
  const controller = useRef<{
    send: (a: Action) => void
    resume: (s: Seat, takeover: boolean) => void
    retry: () => void
    home: () => void
  } | null>(null)

  useEffect(() => {
    const monitor = observeSocket()
    const socket = io(endpoint, {
      autoConnect: false,
      transports: ['websocket'],
    })
    let seat = route() ? read(route()) : null
    const detach = attach(socket, !!route() && !seat, setTracking)
    let generation = 0
    let busy = false
    let blocked = false
    let retry: number | undefined
    let active = true
    function reset() {
      generation++
      clearTimeout(retry)
      busy = false
      setPending(false)
    }
    function update(next: Room) {
      monitor.state(next)
      setRoom((old) =>
        old && old.code === next.code && old.revision > next.revision
          ? old
          : next,
      )
    }
    function lobby(message: string, remove: boolean) {
      monitor.reset()
      reset()
      if (remove && seat) forget(seat)
      if (route()) history.replaceState(null, '', '/')
      setSaved(read())
      seat = null
      blocked = false
      setYou(null)
      setInvite('')
      setRoom(null)
      setError(message)
      status(socket.connected ? 'Connected' : 'Reconnecting')
    }
    function sync() {
      if (!busy && seat && !blocked && socket.connected) send({ type: 'sync' })
    }
    function send(action: Action) {
      if (busy || !socket.connected) return
      const id = ++generation
      clearTimeout(retry)
      busy = true
      setPending(true)
      if (action.type !== 'sync') setError('')
      const observe = monitor.begin(action)
      socket
        .timeout(6000)
        .emit('action', action, (err: Error | null, reply: Reply) => {
          if (!active || generation !== id || !socket.connected) return
          observe(!!err, reply)
          reset()
          if (
            !err &&
            (reply.reason === 'limited' || reply.reason === 'capacity')
          ) {
            setError(reply.error || 'Please try again shortly.')
            if (action.type === 'resume') {
              if (reply.reason === 'capacity')
                return lobby(reply.error || 'Please try again shortly.', false)
              status('Restoring game')
              retry = window.setTimeout(() => send(action), 5000)
            } else status('Connected')
            return
          }
          if (err || reply.reason === 'offline') {
            if (action.type === 'join' && reply?.reason === 'offline') {
              status('Connected')
              setError(reply.error || 'Please try again.')
              return
            }
            setError(
              reply?.error || 'The server took too long. Checking your game…',
            )
            status('Syncing game')
            retry = window.setTimeout(() => {
              if (action.type === 'resume') send(action)
              else send({ type: 'sync' })
            }, 1200)
            return
          }
          if (reply.reason === 'busy') {
            blocked = true
            status('Open elsewhere')
            setError(reply.error || '')
            // During a short outage the server may still be waiting for the old socket's heartbeat.
            retry = window.setTimeout(() => {
              if (seat && blocked && socket.connected) resume(seat)
            }, 5000)
            return
          }
          if (reply.reason === 'gone' && action.type !== 'join') {
            lobby(reply.error || 'Game unavailable.', true)
            return
          }
          if (action.type === 'leave' && !reply.error) {
            lobby('', true)
            return
          }
          status('Connected')
          if (reply.room) {
            const r = reply.room
            const hadSeat = !!seat
            if (reply.token && reply.you) {
              seat = {
                code: r.code,
                token: reply.token,
              }
              const stored = save(
                seat,
                action.type === 'join' ||
                  action.type === 'create' ||
                  (action.type === 'sync' && !hadSeat),
                action.type === 'resume',
              )
              setVolatile(!stored)
              setSaved(stored ? seat : null)
              setYou(reply.you)
              if (route() !== r.code) history.pushState(null, '', path(r.code))
              setInvite(r.code)
            }
            update(r)
          }
          setError(reply.error || '')
        })
    }
    function resume(previous: Seat, takeover = false) {
      if (busy || !socket.connected) return
      seat = previous
      setSaved(previous)
      blocked = false
      status('Restoring game')
      send({
        type: 'resume',
        code: previous.code,
        token: previous.token,
        takeover,
      })
    }
    function connect() {
      monitor.connected()
      reset()
      if (blocked) {
        status('Open elsewhere')
        return
      }
      if (seat) resume(seat)
      else status('Connected')
    }
    function reconnect(isError: boolean) {
      if (isError || socket.active) monitor.interrupted(isError)
      reset()
      status('Reconnecting')
    }
    function navigate() {
      monitor.navigating()
      monitor.reset()
      reset()
      blocked = false
      socket.disconnect()
      const code = route()
      const previous = seat
      seat = code ? (previous?.code === code ? previous : read(code)) : null
      setSaved(read())
      setInvite(code)
      setRoom(null)
      setYou(null)
      setError('')
      status('Connecting')
      socket.connect()
    }
    function hide() {
      reset()
      socket.disconnect()
    }
    function show(e: PageTransitionEvent) {
      if (e.persisted) navigate()
    }
    function visible() {
      if (!document.hidden) sync()
    }
    socket.on('connect', connect)
    socket.on('protocol', monitor.protocol)
    socket.on('connect_error', () => reconnect(true))
    socket.on('disconnect', () => reconnect(false))
    socket.on('state', (r: Room) => {
      if (r.code === seat?.code) update(r)
    })
    socket.on('closed', (message: string) => lobby(message, true))
    socket.on('replaced', () => {
      reset()
      blocked = true
      status('Open elsewhere')
      setError('This game moved to another tab.')
    })
    function storageChanged(e: Event) {
      if (
        e instanceof StorageEvent &&
        e.key &&
        !e.key.startsWith('ttt-seat-') &&
        e.key !== 'ttt-last'
      )
        return
      setSaved(read())
      if (seat) setVolatile(read(seat.code)?.token !== seat.token)
    }
    window.addEventListener('storage', storageChanged)
    window.addEventListener('ttt-cleared', storageChanged)
    controller.current = {
      send,
      resume,
      retry: () => {
        if (!socket.connected) socket.connect()
      },
      home: () => lobby('', false),
    }
    window.addEventListener('popstate', navigate)
    window.addEventListener('pagehide', hide)
    window.addEventListener('pageshow', show)
    document.addEventListener('visibilitychange', visible)
    const timer = setInterval(sync, 30000)
    socket.connect()
    return () => {
      detach()
      window.removeEventListener('storage', storageChanged)
      window.removeEventListener('ttt-cleared', storageChanged)
      active = false
      controller.current = null
      clearInterval(timer)
      clearTimeout(retry)
      window.removeEventListener('popstate', navigate)
      window.removeEventListener('pagehide', hide)
      window.removeEventListener('pageshow', show)
      document.removeEventListener('visibilitychange', visible)
      socket.removeAllListeners()
      socket.disconnect()
    }
  }, [])
  return {
    room,
    you,
    invite,
    saved,
    error,
    pending,
    connection,
    volatile,
    tracking,
    send: (a: Action) => {
      if (a.type === 'leave') signal('leave_selected')
      const existing = a.type === 'join' ? read(a.code) : null
      if (existing) {
        signal('resume_selected')
        controller.current?.resume(existing, false)
      } else controller.current?.send(a)
    },
    resume: (takeover = false) => {
      const previous = takeover && invite ? read(invite) || saved : saved
      if (previous) {
        signal('resume_selected')
        controller.current?.resume(previous, takeover)
      }
    },
    retry: () => controller.current?.retry(),
    home: () => controller.current?.home(),
  }
}
export type Game = ReturnType<typeof useGameSocket>
